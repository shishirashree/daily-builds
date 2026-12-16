//! Reads the parts of an EXIF/TIFF block that matter for privacy, and builds
//! the tiny replacement block that keeps only the Orientation tag.

use crate::{Findings, Gps};

/// One IFD entry: tag, type, count and the absolute offset of its value bytes.
struct Entry {
    tag: u16,
    typ: u16,
    count: u32,
    at: usize,
}

struct Tiff<'a> {
    d: &'a [u8],
    le: bool,
}

fn type_size(typ: u16) -> usize {
    match typ {
        1 | 2 | 6 | 7 => 1,
        3 | 8 => 2,
        4 | 9 | 11 => 4,
        5 | 10 | 12 => 8,
        _ => 0,
    }
}

impl<'a> Tiff<'a> {
    fn u16(&self, o: usize) -> Option<u16> {
        let b = self.d.get(o..o + 2)?;
        Some(if self.le { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) })
    }

    fn u32(&self, o: usize) -> Option<u32> {
        let b = self.d.get(o..o + 4)?;
        let a = [b[0], b[1], b[2], b[3]];
        Some(if self.le { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) })
    }

    /// Parses the IFD at `off`; returns its entries and the next-IFD offset.
    fn ifd(&self, off: usize) -> Option<(Vec<Entry>, usize)> {
        let n = self.u16(off)? as usize;
        if n == 0 || n > 1000 {
            return None;
        }
        let mut out = Vec::with_capacity(n);
        for k in 0..n {
            let p = off + 2 + k * 12;
            let tag = self.u16(p)?;
            let typ = self.u16(p + 2)?;
            let count = self.u32(p + 4)?;
            let size = type_size(typ).checked_mul(count as usize)?;
            let at = if size <= 4 { p + 8 } else { self.u32(p + 8)? as usize };
            if size > 0 && at.checked_add(size).is_none_or(|e| e > self.d.len()) {
                continue; // value points outside the block: skip just this entry
            }
            out.push(Entry { tag, typ, count, at });
        }
        let next = self.u32(off + 2 + n * 12).unwrap_or(0) as usize;
        Some((out, next))
    }

    fn bytes(&self, e: &Entry) -> &'a [u8] {
        let size = type_size(e.typ) * e.count as usize;
        self.d.get(e.at..e.at + size).unwrap_or(&[])
    }

    fn text(&self, e: &Entry) -> Option<String> {
        if e.typ != 2 && e.typ != 1 && e.typ != 7 {
            return None;
        }
        clean_text(self.bytes(e))
    }

    fn uint(&self, e: &Entry) -> Option<u32> {
        match e.typ {
            1 | 7 => self.d.get(e.at).map(|&b| b as u32),
            3 => self.u16(e.at).map(u32::from),
            4 => self.u32(e.at),
            _ => None,
        }
    }

    fn rationals(&self, e: &Entry) -> Vec<f64> {
        if e.typ != 5 && e.typ != 10 {
            return Vec::new();
        }
        (0..e.count as usize)
            .filter_map(|k| {
                let (n, d) = (self.u32(e.at + k * 8)?, self.u32(e.at + k * 8 + 4)?);
                let (n, d) = if e.typ == 10 { (n as i32 as f64, d as i32 as f64) } else { (n as f64, d as f64) };
                if d == 0.0 { None } else { Some(n / d) }
            })
            .collect()
    }
}

/// Lossy text from metadata bytes: stops at NUL, trims, drops control chars.
pub fn clean_text(b: &[u8]) -> Option<String> {
    let end = b.iter().position(|&c| c == 0).unwrap_or(b.len());
    let s: String = String::from_utf8_lossy(&b[..end]).chars().filter(|c| !c.is_control()).collect();
    let s = s.trim();
    if s.is_empty() {
        None
    } else if s.chars().count() > 200 {
        Some(s.chars().take(200).collect::<String>() + "…")
    } else {
        Some(s.to_string())
    }
}

fn degrees(v: &[f64]) -> Option<f64> {
    match v {
        [d, m, s, ..] => Some(d + m / 60.0 + s / 3600.0),
        [d, m] => Some(d + m / 60.0),
        [d] => Some(*d),
        [] => None,
    }
}

/// Reads a TIFF-structured EXIF block (with or without the "Exif\0\0"
/// prefix) into `f`. Returns the Orientation value if one is present.
pub fn read_exif(block: &[u8], f: &mut Findings) -> Result<Option<u16>, String> {
    let d = block.strip_prefix(b"Exif\0\0").unwrap_or(block);
    let le = match d.get(0..4) {
        Some(b"II*\0") => true,
        Some(b"MM\0*") => false,
        _ => return Err("EXIF block has no valid TIFF header".into()),
    };
    let t = Tiff { d, le };
    let first = t.u32(4).ok_or("EXIF block is truncated")? as usize;
    let (ifd0, next) = t.ifd(first).ok_or("EXIF main directory is unreadable")?;

    let mut orientation = None;
    let (mut exif_at, mut gps_at) = (None, None);
    for e in &ifd0 {
        let label = match e.tag {
            0x010F => "Camera make",
            0x0110 => "Camera model",
            0x0131 => "Software",
            0x0132 => "Date modified",
            0x013B => "Artist",
            0x8298 => "Copyright",
            0x010E => "Description",
            0x0112 => {
                orientation = t.uint(e).map(|v| v as u16);
                continue;
            }
            0x8769 => {
                exif_at = t.uint(e);
                continue;
            }
            0x8825 => {
                gps_at = t.uint(e);
                continue;
            }
            _ => continue,
        };
        if let Some(v) = t.text(e) {
            f.add_field(label, v);
        }
    }

    if let Some((sub, _)) = exif_at.and_then(|o| t.ifd(o as usize)) {
        for e in &sub {
            let label = match e.tag {
                0x9003 => "Date taken",
                0xA431 => "Camera serial number",
                0xA435 => "Lens serial number",
                0xA434 => "Lens model",
                0xA430 => "Camera owner",
                0xA420 => "Unique image ID",
                0x927C => {
                    f.maker_note_bytes += t.bytes(e).len();
                    continue;
                }
                0x9286 => {
                    // UserComment: 8-byte charset id, then the text.
                    let b = t.bytes(e);
                    if b.len() > 8 && &b[..5] == b"ASCII" {
                        if let Some(c) = clean_text(&b[8..]) {
                            f.comments.push(c);
                        }
                    }
                    continue;
                }
                _ => continue,
            };
            if let Some(v) = t.text(e) {
                f.add_field(label, v);
            }
        }
    }

    if let Some((g, _)) = gps_at.and_then(|o| t.ifd(o as usize)) {
        let find = |tag: u16| g.iter().find(|e| e.tag == tag);
        let sign = |tag: u16, neg: u8| match find(tag).map(|e| t.bytes(e)) {
            Some(b) if b.first() == Some(&neg) => -1.0,
            _ => 1.0,
        };
        let lat = find(2).and_then(|e| degrees(&t.rationals(e)));
        let lon = find(4).and_then(|e| degrees(&t.rationals(e)));
        if let (Some(lat), Some(lon)) = (lat, lon) {
            let altitude = find(6).and_then(|e| t.rationals(e).first().copied()).map(|a| {
                if find(5).and_then(|e| t.uint(e)) == Some(1) { -a } else { a }
            });
            f.gps = Some(Gps { lat: lat * sign(1, b'S'), lon: lon * sign(3, b'W'), altitude });
        } else if !g.is_empty() {
            f.add_field("GPS data", format!("{} GPS tags (no usable coordinates)", g.len()));
        }
        if let Some(v) = find(29).and_then(|e| t.text(e)) {
            f.add_field("GPS date", v);
        }
    }

    // IFD1 holds the embedded thumbnail: a second, unscrubbed copy of the photo.
    if next != 0 {
        if let Some((ifd1, _)) = t.ifd(next) {
            if let Some(len) = ifd1.iter().find(|e| e.tag == 0x0202).and_then(|e| t.uint(e)) {
                f.thumbnail_bytes += len as usize;
            }
        }
    }
    if orientation.is_some() {
        f.orientation = orientation;
    }
    Ok(orientation)
}

/// A minimal big-endian TIFF block holding only Orientation, so phones and
/// browsers still show a portrait photo the right way up after scrubbing.
pub fn orientation_only(o: u16) -> Vec<u8> {
    let mut v = b"MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01".to_vec();
    v.extend_from_slice(&o.to_be_bytes());
    v.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
    v
}

/// True when an XMP packet carries coordinates.
pub fn xmp_has_location(xmp: &[u8]) -> bool {
    let s = String::from_utf8_lossy(xmp);
    s.contains("GPSLatitude") || s.contains("GPSLongitude") || s.contains("LocationCreated") || s.contains("LocationShown")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orientation_block_reads_back() {
        let mut f = Findings::default();
        let o = read_exif(&orientation_only(6), &mut f).unwrap();
        assert_eq!(o, Some(6));
        assert!(f.is_clean(), "an orientation-only block must count as clean: {f:?}");
    }

    #[test]
    fn rejects_garbage_without_panicking() {
        let mut f = Findings::default();
        assert!(read_exif(b"Exif\0\0nonsense", &mut f).is_err());
        assert!(read_exif(b"II*\0\xff\xff\xff\xff", &mut f).is_err());
        // An IFD claiming values far outside the block: entries are skipped, no panic.
        let mut d = b"II*\0\x08\0\0\0\x01\0\x0f\x01\x02\0\xff\xff\0\0\x10\0\0\0".to_vec();
        d.extend_from_slice(&[0; 4]);
        assert!(read_exif(&d, &mut f).is_ok());
        assert!(f.fields.is_empty());
    }

    #[test]
    fn dms_to_degrees() {
        assert!((degrees(&[12.0, 58.0, 17.8]).unwrap() - 12.971611).abs() < 1e-5);
        assert_eq!(degrees(&[]), None);
    }
}
