//! JPEG: walk the marker segments, drop metadata segments, copy the rest.

use crate::{note_removed, tiff, Error, Findings, Options, Pass};

const XMP_ID: &[u8] = b"http://ns.adobe.com/xap/1.0/\0";
const XMP_EXT_ID: &[u8] = b"http://ns.adobe.com/xmp/extension/\0";

enum Verdict {
    Keep(Option<&'static str>),
    Drop(&'static str),
}

fn classify(marker: u8, p: &[u8], opts: &Options, f: &mut Findings, orient: &mut Option<u16>) -> Verdict {
    use Verdict::*;
    match marker {
        0xE0 if p.starts_with(b"JFIF\0") => Keep(None),
        0xE0 if p.starts_with(b"JFXX\0") => Drop("JFIF thumbnail"),
        0xE1 if p.starts_with(b"Exif\0\0") => {
            match tiff::read_exif(p, f) {
                Ok(o) => *orient = orient.or(o),
                Err(e) => f.problems.push(e),
            }
            Drop("EXIF block (GPS, camera, dates, thumbnail)")
        }
        0xE1 if p.starts_with(XMP_ID) => {
            f.has_xmp = true;
            f.xmp_location |= tiff::xmp_has_location(&p[XMP_ID.len()..]);
            Drop("XMP metadata")
        }
        0xE1 if p.starts_with(XMP_EXT_ID) => {
            f.has_xmp = true;
            f.xmp_location |= tiff::xmp_has_location(p);
            Drop("XMP metadata")
        }
        0xE2 if p.starts_with(b"ICC_PROFILE\0") => {
            if opts.keep_icc { Keep(Some("ICC colour profile")) } else { Drop("ICC colour profile") }
        }
        0xE2 if p.starts_with(b"MPF\0") => Drop("Multi-picture index (MPF)"),
        0xED => {
            f.has_iptc = true;
            Drop("Photoshop/IPTC block (captions, keywords, place names)")
        }
        // Adobe APP14 tells decoders how to convert colours: needed.
        0xEE if p.starts_with(b"Adobe") => Keep(None),
        0xE0..=0xEF => Drop("Other APP blocks (maker/vendor data)"),
        0xFE => {
            if let Some(c) = tiff::clean_text(p) {
                f.comments.push(c);
            }
            Drop("JPEG comment")
        }
        _ => Keep(None),
    }
}

pub fn process(d: &[u8], opts: &Options, f: &mut Findings) -> Result<Pass, Error> {
    let bad = |s: String| Err(Error::Malformed(s));
    if d.len() < 4 || d[0] != 0xFF || d[1] != 0xD8 {
        return bad("missing JPEG start marker".into());
    }
    let mut out = Vec::with_capacity(d.len());
    out.extend_from_slice(&[0xFF, 0xD8]);
    let (mut removed, mut kept) = (Vec::new(), Vec::new());
    let mut orient_written = false;
    let mut seen_scan = false;
    let mut i = 2;

    loop {
        if i >= d.len() {
            if seen_scan {
                f.problems.push("file is truncated (no end-of-image marker)".into());
                break;
            }
            return bad("file ends before the image data".into());
        }
        if d[i] != 0xFF {
            return bad(format!("expected a marker at byte {i}"));
        }
        while i < d.len() && d[i] == 0xFF {
            i += 1; // fill bytes
        }
        let Some(&m) = d.get(i) else { continue };
        i += 1;
        match m {
            0xD9 => {
                out.extend_from_slice(&[0xFF, 0xD9]);
                if i < d.len() {
                    note_removed(&mut removed, "Data after end of image (motion-photo video, extra images, maker data)", d.len() - i);
                }
                break;
            }
            0xD0..=0xD7 | 0x01 => {
                out.extend_from_slice(&[0xFF, m]);
                continue;
            }
            0xD8 => return bad("unexpected second start marker".into()),
            _ => {}
        }
        let Some(len) = d.get(i..i + 2).map(|b| u16::from_be_bytes([b[0], b[1]]) as usize) else {
            return bad("segment header truncated".into());
        };
        if len < 2 || i + len > d.len() {
            return bad(format!("segment at byte {} runs past the end of the file", i - 2));
        }
        let payload = &d[i + 2..i + len];
        let mut orient = None;
        match classify(m, payload, opts, f, &mut orient) {
            Verdict::Keep(label) => {
                out.extend_from_slice(&[0xFF, m]);
                out.extend_from_slice(&d[i..i + len]);
                if let Some(l) = label {
                    if !kept.iter().any(|k| k == l) {
                        kept.push(l.to_string());
                    }
                }
            }
            Verdict::Drop(what) => {
                let mut replaced_identically = false;
                if let Some(o @ 2..=8) = orient.filter(|_| opts.keep_orientation && !orient_written) {
                    let t = tiff::orientation_only(o);
                    replaced_identically = payload[6..] == t[..];
                    out.extend_from_slice(&[0xFF, 0xE1]);
                    out.extend_from_slice(&((t.len() + 8) as u16).to_be_bytes());
                    out.extend_from_slice(b"Exif\0\0");
                    out.extend_from_slice(&t);
                    orient_written = true;
                    kept.push(format!("Orientation ({o}), so the photo is not shown sideways"));
                }
                if !replaced_identically {
                    note_removed(&mut removed, what, len + 2);
                }
            }
        }
        i += len;
        if m == 0xDA {
            // Entropy-coded scan data: runs until the next marker that is not
            // a stuffed 0xFF00 or a restart marker.
            seen_scan = true;
            let start = i;
            while i < d.len() {
                if d[i] == 0xFF && i + 1 < d.len() && d[i + 1] != 0x00 && !(0xD0..=0xD7).contains(&d[i + 1]) {
                    break;
                }
                i += 1;
            }
            out.extend_from_slice(&d[start..i]);
        }
    }
    Ok(Pass { out, removed, kept })
}
