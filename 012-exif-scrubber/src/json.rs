//! Tiny JSON writer for reports (shared by the CLI's --json and the browser).

use crate::{Findings, Outcome};

pub fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

fn list(items: impl Iterator<Item = String>) -> String {
    format!("[{}]", items.collect::<Vec<_>>().join(","))
}

fn num(v: f64) -> String {
    if v.is_finite() { format!("{}", (v * 1e6).round() / 1e6) } else { "null".into() }
}

pub fn findings(f: &Findings) -> String {
    let gps = match &f.gps {
        Some(g) => format!(
            "{{\"lat\":{},\"lon\":{},\"altitude\":{}}}",
            num(g.lat),
            num(g.lon),
            g.altitude.map_or("null".into(), num)
        ),
        None => "null".into(),
    };
    format!(
        "{{\"risk\":{},\"gps\":{},\"xmpLocation\":{},\"fields\":{},\"comments\":{},\"orientation\":{},\"thumbnailBytes\":{},\"makerNoteBytes\":{},\"xmp\":{},\"iptc\":{},\"problems\":{}}}",
        esc(f.risk()),
        gps,
        f.xmp_location,
        list(f.fields.iter().map(|(l, v)| format!("[{},{}]", esc(l), esc(v)))),
        list(f.comments.iter().map(|c| esc(c))),
        f.orientation.map_or("null".into(), |o| o.to_string()),
        f.thumbnail_bytes,
        f.maker_note_bytes,
        f.has_xmp,
        f.has_iptc,
        list(f.problems.iter().map(|p| esc(p))),
    )
}

pub fn outcome(o: &Outcome) -> String {
    format!(
        "{{\"format\":{},\"before\":{},\"removed\":{},\"kept\":{},\"after\":{},\"bytesBefore\":{},\"bytesAfter\":{}}}",
        esc(o.format.name()),
        findings(&o.before),
        list(o.removed.iter().map(|r| format!("{{\"what\":{},\"bytes\":{}}}", esc(&r.what), r.bytes))),
        list(o.kept.iter().map(|k| esc(k))),
        findings(&o.after),
        o.bytes_before,
        o.output.len(),
    )
}

#[cfg(test)]
mod tests {
    #[test]
    fn escapes_quotes_and_controls() {
        assert_eq!(super::esc("a\"b\\c\n\u{1}"), "\"a\\\"b\\\\c\\n\\u0001\"");
    }
}
