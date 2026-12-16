//! exifscrub CLI: check or clean whole folders of photos.

use exifscrub::{human_bytes, inspect, json, scrub, Error, Findings, Options};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

const USAGE: &str = "exifscrub — strip GPS location and identifying metadata from photos

USAGE:
  exifscrub check <file|folder>... [--json]
      Report what each photo reveals. Exit code 1 if any photo has a location.
  exifscrub clean <file|folder>... (--out <dir> | --in-place) [options]
      Write cleaned copies (folder structure mirrored under --out), or replace
      the originals safely (--in-place writes a temp file, then renames).

OPTIONS:
  --drop-orientation  also remove the rotation flag (portrait photos may show sideways)
  --drop-icc          also remove the colour profile
  --json              machine-readable report on stdout
  -h, --help          this help

Supports JPEG, PNG and WebP. Pixels are copied untouched (no re-encoding).";

const EXTS: [&str; 5] = ["jpg", "jpeg", "jpe", "png", "webp"];
const UNSUPPORTED_EXTS: [&str; 6] = ["heic", "heif", "avif", "tif", "tiff", "dng"];

struct Args {
    clean: bool,
    paths: Vec<PathBuf>,
    out: Option<PathBuf>,
    in_place: bool,
    json: bool,
    opts: Options,
}

fn parse_args(raw: Vec<String>) -> Result<Args, String> {
    let mut it = raw.into_iter();
    let clean = match it.next().as_deref() {
        Some("check") => false,
        Some("clean") => true,
        Some("-h" | "--help") | None => return Err(String::new()),
        Some(other) => return Err(format!("unknown command '{other}' (expected check or clean)")),
    };
    let mut a = Args { clean, paths: vec![], out: None, in_place: false, json: false, opts: Options::default() };
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--out" | "-o" => a.out = Some(it.next().ok_or("--out needs a folder")?.into()),
            "--in-place" => a.in_place = true,
            "--json" => a.json = true,
            "--drop-orientation" => a.opts.keep_orientation = false,
            "--drop-icc" => a.opts.keep_icc = false,
            "-h" | "--help" => return Err(String::new()),
            s if s.starts_with('-') => return Err(format!("unknown option {s}")),
            _ => a.paths.push(arg.into()),
        }
    }
    if a.paths.is_empty() {
        return Err("give at least one file or folder".into());
    }
    if a.clean && a.out.is_some() == a.in_place {
        return Err("clean needs exactly one of --out <dir> or --in-place".into());
    }
    Ok(a)
}

/// (file, path relative to the argument it came from, explicitly named?)
fn collect(root: &Path, out: &mut Vec<(PathBuf, PathBuf, bool)>, skipped: &mut Vec<(PathBuf, String)>) {
    if root.is_file() {
        let name = root.file_name().map(PathBuf::from).unwrap_or_default();
        out.push((root.to_path_buf(), name, true));
        return;
    }
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else {
            skipped.push((dir, "cannot read folder".into()));
            continue;
        };
        let mut entries: Vec<_> = rd.flatten().map(|e| e.path()).collect();
        entries.sort();
        for p in entries {
            if p.is_dir() {
                stack.push(p);
                continue;
            }
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
            if EXTS.contains(&ext.as_str()) {
                let rel = p.strip_prefix(root).unwrap_or(&p).to_path_buf();
                out.push((p, rel, false));
            } else if UNSUPPORTED_EXTS.contains(&ext.as_str()) {
                skipped.push((p, format!(".{ext} is not supported yet; convert to JPEG first")));
            }
        }
    }
}

fn describe(f: &Findings) -> Vec<String> {
    let mut lines = Vec::new();
    if let Some(g) = &f.gps {
        let alt = g.altitude.map(|a| format!(", {a:.0} m altitude")).unwrap_or_default();
        lines.push(format!(
            "LOCATION {:.5}, {:.5}{alt}  https://www.openstreetmap.org/?mlat={:.5}&mlon={:.5}&zoom=17",
            g.lat, g.lon, g.lat, g.lon
        ));
    }
    if f.xmp_location {
        lines.push("LOCATION also stored in XMP".into());
    }
    for (l, v) in &f.fields {
        lines.push(format!("{l}: {v}"));
    }
    for c in &f.comments {
        lines.push(format!("Text: {c}"));
    }
    if f.thumbnail_bytes > 0 {
        lines.push(format!("Embedded thumbnail ({}) — an unedited copy of the photo", human_bytes(f.thumbnail_bytes)));
    }
    if f.maker_note_bytes > 0 {
        lines.push(format!("Maker notes ({}) — vendor data, often incl. serial numbers", human_bytes(f.maker_note_bytes)));
    }
    if f.has_xmp && !f.xmp_location {
        lines.push("XMP metadata (edit history, tags)".into());
    }
    if f.has_iptc {
        lines.push("IPTC captions/keywords".into());
    }
    for p in &f.problems {
        lines.push(format!("Unreadable block: {p}"));
    }
    lines
}

fn write_atomic(dest: &Path, bytes: &[u8], perms_from: Option<&Path>) -> std::io::Result<()> {
    let name = dest.file_name().and_then(|n| n.to_str()).unwrap_or("photo");
    let tmp = dest.with_file_name(format!(".{name}.exifscrub-tmp"));
    fs::write(&tmp, bytes)?;
    if let Some(src) = perms_from {
        if let Ok(m) = fs::metadata(src) {
            let _ = fs::set_permissions(&tmp, m.permissions());
        }
    }
    fs::rename(&tmp, dest).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

fn main() -> ExitCode {
    let args = match parse_args(std::env::args().skip(1).collect()) {
        Ok(a) => a,
        Err(e) if e.is_empty() => {
            println!("{USAGE}");
            return ExitCode::SUCCESS;
        }
        Err(e) => {
            eprintln!("error: {e}\n\n{USAGE}");
            return ExitCode::from(2);
        }
    };

    let (mut files, mut skipped) = (Vec::new(), Vec::new());
    for p in &args.paths {
        if !p.exists() {
            skipped.push((p.clone(), "no such file or folder".into()));
            continue;
        }
        collect(p, &mut files, &mut skipped);
    }

    let (mut located, mut identifying, mut clean_count, mut errors, mut saved) = (0, 0, 0, 0usize, 0usize);
    let mut json_items = Vec::new();
    for (path, rel, explicit) in &files {
        let shown = path.display().to_string();
        let data = match fs::read(path) {
            Ok(d) => d,
            Err(e) => {
                errors += 1;
                eprintln!("{shown}: cannot read: {e}");
                continue;
            }
        };
        let fail = |e: &Error, errors: &mut usize, json_items: &mut Vec<String>| {
            if !explicit && matches!(e, Error::Malformed(_)) && data.len() < 4 {
                return; // empty placeholder file in a folder: not worth an error
            }
            *errors += 1;
            if args.json {
                json_items.push(format!("{{\"file\":{},\"error\":{}}}", json::esc(&shown), json::esc(&e.to_string())));
            } else {
                eprintln!("{shown}: {e}");
            }
        };

        let (findings, report_json) = if args.clean {
            match scrub(&data, &args.opts) {
                Ok(o) => {
                    let dest = match (&args.out, args.in_place) {
                        (Some(dir), _) => dir.join(rel),
                        _ => path.clone(),
                    };
                    if args.out.is_some() && fs::canonicalize(&dest).ok() == fs::canonicalize(path).ok() {
                        errors += 1;
                        eprintln!("{shown}: --out would overwrite the original; pick another folder or use --in-place");
                        continue;
                    }
                    if let Some(parent) = dest.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    let res = if o.removed.is_empty() && args.in_place {
                        Ok(()) // nothing to remove: leave the file untouched
                    } else {
                        write_atomic(&dest, &o.output, args.in_place.then_some(path.as_path()))
                    };
                    if let Err(e) = res {
                        errors += 1;
                        eprintln!("{}: cannot write: {e}", dest.display());
                        continue;
                    }
                    saved += o.bytes_before - o.output.len();
                    if !args.json {
                        let total: usize = o.removed.iter().map(|r| r.bytes).sum();
                        let what: Vec<_> = o.removed.iter().map(|r| format!("{} {}", r.what, human_bytes(r.bytes))).collect();
                        let summary = if what.is_empty() { "nothing to remove".into() } else { format!("removed {}", human_bytes(total)) };
                        println!("{shown} → {}  ({summary})", dest.display());
                        for w in what {
                            println!("    - {w}");
                        }
                        for k in &o.kept {
                            println!("    kept: {k}");
                        }
                    }
                    let j = format!("{{\"file\":{},\"output\":{},\"report\":{}}}", json::esc(&shown), json::esc(&dest.display().to_string()), json::outcome(&o));
                    (o.before, j)
                }
                Err(e) => {
                    fail(&e, &mut errors, &mut json_items);
                    continue;
                }
            }
        } else {
            match inspect(&data) {
                Ok((fmt, f)) => {
                    if !args.json {
                        println!("{shown}  [{}] {}", fmt.name(), f.risk().to_uppercase());
                        for l in describe(&f) {
                            println!("    {l}");
                        }
                    }
                    let j = format!("{{\"file\":{},\"format\":{},\"findings\":{}}}", json::esc(&shown), json::esc(fmt.name()), json::findings(&f));
                    (f, j)
                }
                Err(e) => {
                    fail(&e, &mut errors, &mut json_items);
                    continue;
                }
            }
        };
        json_items.push(report_json);
        match findings.risk() {
            "location" => located += 1,
            "clean" => clean_count += 1,
            _ => identifying += 1,
        }
    }

    for (p, why) in &skipped {
        if !args.json {
            eprintln!("skipped {}: {why}", p.display());
        }
    }
    let n = located + identifying + clean_count;
    if args.json {
        println!("[{}]", json_items.join(",\n "));
    } else {
        let verb = if args.clean { "cleaned" } else { "checked" };
        let mut s = format!("\n{n} photo(s) {verb}: {located} revealed a location, {identifying} had other identifying data, {clean_count} already clean");
        if args.clean {
            s += &format!("; {} removed in total", human_bytes(saved));
        }
        if errors > 0 {
            s += &format!("; {errors} error(s)");
        }
        if !skipped.is_empty() {
            s += &format!("; {} skipped", skipped.len());
        }
        println!("{s}.");
    }
    if errors > 0 {
        ExitCode::from(2)
    } else if !args.clean && located > 0 {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}
