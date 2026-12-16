//! PNG: keep critical chunks and known rendering chunks; drop text, EXIF,
//! timestamps and unknown ancillary chunks.

use crate::{crc32, note_removed, tiff, Error, Findings, Options, Pass};

const SIG: &[u8] = b"\x89PNG\r\n\x1a\n";
const XMP_KEY: &str = "XML:com.adobe.xmp";

/// Ancillary chunks that affect how the image looks (colour, transparency,
/// animation) and carry no personal data.
const RENDERING: [&[u8; 4]; 15] = [
    b"sRGB", b"gAMA", b"cHRM", b"cICP", b"mDCV", b"cLLI", b"pHYs", b"sBIT", b"bKGD", b"tRNS", b"hIST", b"sPLT", b"acTL",
    b"fcTL", b"fdAT",
];

fn chunk(out: &mut Vec<u8>, typ: &[u8], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(typ);
    out.extend_from_slice(data);
    out.extend_from_slice(&crc32(&[typ, data]).to_be_bytes());
}

fn text_chunk(typ: &[u8], data: &[u8], f: &mut Findings) {
    let nul = data.iter().position(|&b| b == 0).unwrap_or(data.len());
    let key = String::from_utf8_lossy(&data[..nul]).to_string();
    let rest = data.get(nul + 1..).unwrap_or(&[]);
    let text: Option<String> = match typ {
        b"tEXt" => tiff::clean_text(rest),
        b"iTXt" if rest.first() == Some(&0) => {
            // flag, method, language\0, translated keyword\0, text
            let mut parts = rest.get(2..).unwrap_or(&[]).splitn(3, |&b| b == 0);
            let (_, _, body) = (parts.next(), parts.next(), parts.next());
            if key == XMP_KEY {
                f.has_xmp = true;
                f.xmp_location |= tiff::xmp_has_location(body.unwrap_or(&[]));
                return;
            }
            body.and_then(tiff::clean_text)
        }
        _ => Some("(compressed text)".into()),
    };
    if key == XMP_KEY {
        f.has_xmp = true;
        return;
    }
    if let Some(t) = text {
        f.comments.push(format!("{key}: {t}"));
    }
}

pub fn process(d: &[u8], opts: &Options, f: &mut Findings) -> Result<Pass, Error> {
    if !d.starts_with(SIG) {
        return Err(Error::Malformed("missing PNG signature".into()));
    }
    let mut out = SIG.to_vec();
    let (mut removed, mut kept) = (Vec::new(), Vec::new());
    let mut i = SIG.len();
    loop {
        let Some(h) = d.get(i..i + 8) else {
            return Err(Error::Malformed("file is truncated (no IEND chunk)".into()));
        };
        let len = u32::from_be_bytes([h[0], h[1], h[2], h[3]]) as usize;
        let typ: [u8; 4] = [h[4], h[5], h[6], h[7]];
        let Some(data) = d.get(i + 8..i + 8 + len).filter(|_| i + 12 + len <= d.len()) else {
            return Err(Error::Malformed(format!("chunk {} runs past the end of the file", String::from_utf8_lossy(&typ))));
        };
        let whole = &d[i..i + 12 + len];
        i += 12 + len;
        let critical = typ[0].is_ascii_uppercase();
        let drop: Option<&str> = match &typ {
            _ if critical => None,
            b"iCCP" => (!opts.keep_icc).then_some("ICC colour profile"),
            t if RENDERING.contains(&t) => None,
            b"eXIf" => match tiff::read_exif(data, f) {
                Ok(Some(o @ 2..=8)) if opts.keep_orientation => {
                    kept.push(format!("Orientation ({o}), so the image is not shown sideways"));
                    if data == tiff::orientation_only(o).as_slice() {
                        None // already just an orientation flag
                    } else {
                        chunk(&mut out, b"eXIf", &tiff::orientation_only(o));
                        Some("EXIF chunk (GPS, camera, dates)")
                    }
                }
                Ok(_) => Some("EXIF chunk (GPS, camera, dates)"),
                Err(e) => {
                    f.problems.push(e);
                    Some("EXIF chunk (GPS, camera, dates)")
                }
            },
            b"tEXt" | b"zTXt" | b"iTXt" => {
                text_chunk(&typ, data, f);
                Some("Text chunks (author, comments, XMP)")
            }
            b"tIME" => {
                if data.len() == 7 {
                    let y = u16::from_be_bytes([data[0], data[1]]);
                    f.add_field("Date modified", format!("{y:04}-{:02}-{:02} {:02}:{:02}:{:02}", data[2], data[3], data[4], data[5], data[6]));
                }
                Some("Modification time (tIME)")
            }
            _ => Some("Unknown ancillary chunks"),
        };
        match drop {
            Some(what) => note_removed(&mut removed, what, whole.len()),
            None => {
                out.extend_from_slice(whole);
                if &typ == b"iCCP" && !kept.iter().any(|k| k == "ICC colour profile") {
                    kept.push("ICC colour profile".into());
                }
            }
        }
        if &typ == b"IEND" {
            if i < d.len() {
                note_removed(&mut removed, "Data after end of image", d.len() - i);
            }
            break;
        }
    }
    Ok(Pass { out, removed, kept })
}
