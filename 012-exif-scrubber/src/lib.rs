//! exifscrub — remove location and identifying metadata from photos.
//!
//! Works on JPEG, PNG and WebP by copying the file block by block and leaving
//! out the metadata blocks. Pixels are never decoded or re-encoded, so quality
//! and file size are untouched apart from the removed bytes. Pure Rust, no
//! dependencies: the same code is the CLI and (compiled to WebAssembly) the
//! browser demo.

mod jpeg;
pub mod json;
mod png;
pub mod tiff;
mod webp;
#[cfg(target_arch = "wasm32")]
mod wasm;

use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Jpeg,
    Png,
    Webp,
}

impl Format {
    pub fn name(self) -> &'static str {
        match self {
            Format::Jpeg => "JPEG",
            Format::Png => "PNG",
            Format::Webp => "WebP",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    /// A format this tool recognises but cannot clean (HEIC, TIFF, GIF...).
    Unsupported(String),
    /// Not an image, or damaged in a way that makes a safe copy impossible.
    Malformed(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Error::Unsupported(s) => write!(f, "unsupported format: {s}"),
            Error::Malformed(s) => write!(f, "cannot read image: {s}"),
        }
    }
}

impl std::error::Error for Error {}

/// What to keep. Everything else that is not needed to draw the image goes.
#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Keep the EXIF Orientation tag (in a fresh, otherwise empty EXIF block)
    /// so portrait phone photos are not shown sideways after cleaning.
    pub keep_orientation: bool,
    /// Keep the ICC colour profile (carries no personal data; dropping it can
    /// shift colours on wide-gamut photos).
    pub keep_icc: bool,
}

impl Default for Options {
    fn default() -> Self {
        Options { keep_orientation: true, keep_icc: true }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Gps {
    pub lat: f64,
    pub lon: f64,
    pub altitude: Option<f64>,
}

/// Privacy-relevant metadata found in a file.
#[derive(Clone, Debug, Default)]
pub struct Findings {
    pub gps: Option<Gps>,
    /// XMP packet mentions coordinates or a location.
    pub xmp_location: bool,
    /// (label, value) pairs such as camera model, serial number, capture time.
    pub fields: Vec<(String, String)>,
    pub comments: Vec<String>,
    pub orientation: Option<u16>,
    pub thumbnail_bytes: usize,
    pub maker_note_bytes: usize,
    pub has_xmp: bool,
    pub has_iptc: bool,
    /// Blocks that could not be parsed (they are removed regardless).
    pub problems: Vec<String>,
}

impl Findings {
    pub fn add_field(&mut self, label: &str, value: String) {
        if !self.fields.iter().any(|(l, v)| l == label && *v == value) {
            self.fields.push((label.to_string(), value));
        }
    }

    pub fn reveals_location(&self) -> bool {
        self.gps.is_some() || self.xmp_location
    }

    /// True when nothing but (optionally) an orientation flag is left.
    pub fn is_clean(&self) -> bool {
        !self.reveals_location()
            && self.fields.is_empty()
            && self.comments.is_empty()
            && self.thumbnail_bytes == 0
            && self.maker_note_bytes == 0
            && !self.has_xmp
            && !self.has_iptc
    }

    /// "location", "identifying" or "clean": the headline for a file.
    pub fn risk(&self) -> &'static str {
        if self.reveals_location() {
            "location"
        } else if self.is_clean() {
            "clean"
        } else {
            "identifying"
        }
    }
}

/// A removed block type and how many bytes of it were dropped.
#[derive(Clone, Debug, PartialEq)]
pub struct Removed {
    pub what: String,
    pub bytes: usize,
}

pub(crate) fn note_removed(list: &mut Vec<Removed>, what: &str, bytes: usize) {
    match list.iter_mut().find(|r| r.what == what) {
        Some(r) => r.bytes += bytes,
        None => list.push(Removed { what: what.to_string(), bytes }),
    }
}

/// What a format handler produces: the cleaned bytes plus bookkeeping.
pub(crate) struct Pass {
    pub out: Vec<u8>,
    pub removed: Vec<Removed>,
    pub kept: Vec<String>,
}

pub struct Outcome {
    pub format: Format,
    pub before: Findings,
    pub removed: Vec<Removed>,
    /// Non-pixel blocks deliberately kept (orientation, colour profile).
    pub kept: Vec<String>,
    pub output: Vec<u8>,
    /// Findings when the cleaned output is read back (should be clean).
    pub after: Findings,
    pub bytes_before: usize,
}

/// Identifies the container from its first bytes.
pub fn detect(d: &[u8]) -> Result<Format, Error> {
    if d.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Ok(Format::Jpeg);
    }
    if d.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Ok(Format::Png);
    }
    if d.len() >= 12 && &d[0..4] == b"RIFF" && &d[8..12] == b"WEBP" {
        return Ok(Format::Webp);
    }
    let other = if d.len() >= 12 && &d[4..8] == b"ftyp" {
        match &d[8..12] {
            b"heic" | b"heix" | b"mif1" | b"msf1" | b"hevc" => "HEIC/HEIF (convert to JPEG first, or set the camera to 'Most Compatible')",
            b"avif" => "AVIF",
            _ => "MP4/MOV video",
        }
    } else if d.starts_with(b"II*\0") || d.starts_with(b"MM\0*") {
        "TIFF / camera RAW"
    } else if d.starts_with(b"GIF8") {
        "GIF"
    } else {
        return Err(Error::Malformed("not a JPEG, PNG or WebP image".into()));
    };
    Err(Error::Unsupported(other.into()))
}

fn run(d: &[u8], opts: &Options, f: &mut Findings) -> Result<(Format, Pass), Error> {
    let fmt = detect(d)?;
    let pass = match fmt {
        Format::Jpeg => jpeg::process(d, opts, f)?,
        Format::Png => png::process(d, opts, f)?,
        Format::Webp => webp::process(d, opts, f)?,
    };
    Ok((fmt, pass))
}

/// Lists the privacy-relevant metadata in an image without changing it.
pub fn inspect(d: &[u8]) -> Result<(Format, Findings), Error> {
    let mut f = Findings::default();
    let (fmt, _) = run(d, &Options::default(), &mut f)?;
    Ok((fmt, f))
}

/// Cleans an image and verifies the result by reading it back.
pub fn scrub(d: &[u8], opts: &Options) -> Result<Outcome, Error> {
    let mut before = Findings::default();
    let (format, pass) = run(d, opts, &mut before)?;
    let (_, after) = inspect(&pass.out)?;
    if !after.is_clean() {
        return Err(Error::Malformed("cleaned copy still contains metadata; refusing to write it".into()));
    }
    Ok(Outcome { format, before, removed: pass.removed, kept: pass.kept, output: pass.out, after, bytes_before: d.len() })
}

/// CRC-32 (ISO-HDLC), as used by PNG chunks.
pub fn crc32(parts: &[&[u8]]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for part in parts {
        for &b in *part {
            c ^= b as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
            }
        }
    }
    !c
}

/// Human-readable byte count: 912 B, 14.2 KB, 3.1 MB.
pub fn human_bytes(n: usize) -> String {
    if n < 1024 {
        format!("{n} B")
    } else if n < 1024 * 1024 {
        format!("{:.1} KB", n as f64 / 1024.0)
    } else {
        format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc_matches_png_iend() {
        assert_eq!(crc32(&[b"IEND"]), 0xAE42_6082);
    }

    #[test]
    fn detects_formats_and_names_unsupported_ones() {
        assert_eq!(detect(b"\xFF\xD8\xFF\xE0"), Ok(Format::Jpeg));
        assert!(matches!(detect(b"\0\0\0\x18ftypheic\0\0\0\0"), Err(Error::Unsupported(s)) if s.starts_with("HEIC")));
        assert!(matches!(detect(b"GIF89a"), Err(Error::Unsupported(_))));
        assert!(matches!(detect(b"hello"), Err(Error::Malformed(_))));
        assert!(matches!(detect(b""), Err(Error::Malformed(_))));
    }

    #[test]
    fn human_sizes() {
        assert_eq!(human_bytes(912), "912 B");
        assert_eq!(human_bytes(14_540), "14.2 KB");
    }
}
