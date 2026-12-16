//! WebP: RIFF chunks; drop EXIF/XMP, fix the VP8X flags and RIFF size.

use crate::{note_removed, tiff, Error, Findings, Options, Pass};

const FLAG_ICC: u8 = 0x20;
const FLAG_EXIF: u8 = 0x08;
const FLAG_XMP: u8 = 0x04;

/// Chunks that make up the picture itself.
const IMAGE: [&[u8; 4]; 6] = [b"VP8 ", b"VP8L", b"VP8X", b"ALPH", b"ANIM", b"ANMF"];

fn push_chunk(out: &mut Vec<u8>, id: &[u8], data: &[u8]) {
    out.extend_from_slice(id);
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    if data.len() % 2 == 1 {
        out.push(0);
    }
}

pub fn process(d: &[u8], opts: &Options, f: &mut Findings) -> Result<Pass, Error> {
    if d.len() < 12 || &d[0..4] != b"RIFF" || &d[8..12] != b"WEBP" {
        return Err(Error::Malformed("missing RIFF/WEBP header".into()));
    }
    let riff_end = 8 + u32::from_le_bytes([d[4], d[5], d[6], d[7]]) as usize;
    if riff_end > d.len() {
        return Err(Error::Malformed("file is truncated (shorter than its RIFF header says)".into()));
    }
    let mut out = d[0..12].to_vec();
    let (mut removed, mut kept) = (Vec::new(), Vec::new());
    let mut vp8x_flags_at = None;
    let (mut has_exif, mut has_icc) = (false, false);
    let mut i = 12;
    while i + 8 <= riff_end {
        let id: [u8; 4] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
        let size = u32::from_le_bytes([d[i + 4], d[i + 5], d[i + 6], d[i + 7]]) as usize;
        let padded = size + size % 2;
        if i + 8 + size > riff_end {
            return Err(Error::Malformed(format!("chunk {} runs past the end of the file", String::from_utf8_lossy(&id))));
        }
        let data = &d[i + 8..i + 8 + size];
        let whole = &d[i..(i + 8 + padded).min(riff_end)];
        i += 8 + padded;
        let drop: Option<&str> = match &id {
            b"EXIF" => match tiff::read_exif(data, f) {
                Ok(Some(o @ 2..=8)) if opts.keep_orientation => {
                    kept.push(format!("Orientation ({o}), so the image is not shown sideways"));
                    has_exif = true;
                    if data == tiff::orientation_only(o).as_slice() {
                        None // already just an orientation flag
                    } else {
                        push_chunk(&mut out, b"EXIF", &tiff::orientation_only(o));
                        Some("EXIF chunk (GPS, camera, dates)")
                    }
                }
                Ok(_) => Some("EXIF chunk (GPS, camera, dates)"),
                Err(e) => {
                    f.problems.push(e);
                    Some("EXIF chunk (GPS, camera, dates)")
                }
            },
            b"XMP " => {
                f.has_xmp = true;
                f.xmp_location |= tiff::xmp_has_location(data);
                Some("XMP metadata")
            }
            b"ICCP" if !opts.keep_icc => Some("ICC colour profile"),
            b"ICCP" => {
                has_icc = true;
                kept.push("ICC colour profile".into());
                None
            }
            t if IMAGE.contains(&t) => None,
            _ => Some("Unknown chunks"),
        };
        match drop {
            Some(what) => note_removed(&mut removed, what, whole.len()),
            None => {
                if &id == b"VP8X" && size >= 10 {
                    vp8x_flags_at = Some(out.len() + 8);
                }
                out.extend_from_slice(whole);
                if whole.len() < 8 + padded {
                    out.push(0); // missing pad byte in the original
                }
            }
        }
    }
    if riff_end < d.len() {
        note_removed(&mut removed, "Data after end of image", d.len() - riff_end);
    }
    if let Some(at) = vp8x_flags_at {
        let mut flags = out[at] & !(FLAG_EXIF | FLAG_XMP | FLAG_ICC);
        if has_exif {
            flags |= FLAG_EXIF;
        }
        if has_icc {
            flags |= FLAG_ICC;
        }
        out[at] = flags;
    }
    let size = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&size.to_le_bytes());
    Ok(Pass { out, removed, kept })
}
