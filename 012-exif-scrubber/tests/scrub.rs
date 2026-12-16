use exifscrub::{crc32, detect, inspect, scrub, tiff, Error, Format, Options};

const JPG: &[u8] = include_bytes!("../samples/phone-photo.jpg");
const PNG: &[u8] = include_bytes!("../samples/edited-screenshot.png");
const WEBP: &[u8] = include_bytes!("../samples/chat-image.webp");

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-4
}

#[test]
fn every_sample_reveals_location_then_comes_out_clean() {
    let expected = [(JPG, 12.971611, 77.594611, 920.0), (PNG, 28.613939, 77.209021, 216.0), (WEBP, 19.07609, 72.877426, 14.0)];
    for (data, lat, lon, alt) in expected {
        let o = scrub(data, &Options::default()).unwrap();
        let g = o.before.gps.clone().expect("sample has GPS");
        assert!(close(g.lat, lat) && close(g.lon, lon), "{g:?}");
        assert_eq!(g.altitude, Some(alt));
        assert!(o.before.xmp_location);
        assert!(o.before.fields.iter().any(|(l, _)| l == "Camera serial number"));
        assert_eq!(o.before.risk(), "location");
        assert!(o.after.is_clean(), "{:?}", o.after);
        assert_eq!(o.after.risk(), "clean");
        assert!(o.output.len() < data.len());
        assert_eq!(o.bytes_before - o.output.len(), o.removed.iter().map(|r| r.bytes).sum::<usize>() - inserted(&o));
        // Idempotent: cleaning a clean file changes nothing.
        let again = scrub(&o.output, &Options::default()).unwrap();
        assert_eq!(again.output, o.output);
        assert!(again.removed.is_empty());
    }
}

/// Bytes of the replacement orientation block written back in (JPEG only here).
fn inserted(o: &exifscrub::Outcome) -> usize {
    if o.kept.iter().any(|k| k.starts_with("Orientation")) { 4 + 6 + tiff::orientation_only(1).len() } else { 0 }
}

#[test]
fn jpeg_keeps_orientation_by_default_and_can_drop_it() {
    let o = scrub(JPG, &Options::default()).unwrap();
    assert_eq!(o.before.orientation, Some(6));
    assert_eq!(o.after.orientation, Some(6));
    let o = scrub(JPG, &Options { keep_orientation: false, ..Options::default() }).unwrap();
    assert_eq!(o.after.orientation, None);
    assert!(o.kept.is_empty());
}

#[test]
fn jpeg_image_data_is_copied_byte_for_byte() {
    let o = scrub(JPG, &Options { keep_orientation: false, keep_icc: true }).unwrap();
    // Everything from the first quantisation table onwards is unchanged.
    let dqt = JPG.windows(2).position(|w| w == [0xFF, 0xDB]).unwrap();
    assert!(o.output.ends_with(&JPG[dqt..]));
    assert_eq!(&o.output[..2], &[0xFF, 0xD8]);
}

#[test]
fn jpeg_trailing_data_and_comments_are_removed() {
    let mut d = JPG.to_vec();
    d.extend_from_slice(b"\0\0\0\x18ftypmp42 pretend motion-photo video with its own GPS");
    let o = scrub(&d, &Options::default()).unwrap();
    assert!(o.removed.iter().any(|r| r.what.starts_with("Data after end of image") && r.bytes == d.len() - JPG.len()));
    assert!(o.output.ends_with(&[0xFF, 0xD9]));
    assert_eq!(o.before.comments, vec!["Sample: shared from home wifi".to_string()]);
}

fn with_segment_after_soi(marker: u8, payload: &[u8]) -> Vec<u8> {
    let mut d = JPG[..2].to_vec();
    d.extend_from_slice(&[0xFF, marker]);
    d.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
    d.extend_from_slice(payload);
    d.extend_from_slice(&JPG[2..]);
    d
}

#[test]
fn jpeg_icc_profile_kept_unless_asked() {
    let d = with_segment_after_soi(0xE2, b"ICC_PROFILE\0\x01\x01fake-profile-bytes");
    let o = scrub(&d, &Options::default()).unwrap();
    assert!(o.kept.contains(&"ICC colour profile".to_string()));
    assert!(o.output.windows(12).any(|w| w == b"ICC_PROFILE\0"));
    let o = scrub(&d, &Options { keep_icc: false, ..Options::default() }).unwrap();
    assert!(!o.output.windows(12).any(|w| w == b"ICC_PROFILE\0"));
}

#[test]
fn jpeg_photoshop_iptc_and_vendor_blocks_are_removed() {
    let d = with_segment_after_soi(0xEB, b"vendor stuff");
    let o = scrub(&d, &Options::default()).unwrap();
    assert!(o.removed.iter().any(|r| r.what.starts_with("Other APP")));
    let d2 = with_segment_after_soi(0xED, b"Photoshop 3.0\08BIM");
    let (_, f) = inspect(&d2).unwrap();
    assert!(f.has_iptc);
}

fn png_chunks(d: &[u8]) -> Vec<(String, bool)> {
    let mut i = 8;
    let mut v = vec![];
    while i + 12 <= d.len() {
        let len = u32::from_be_bytes(d[i..i + 4].try_into().unwrap()) as usize;
        let typ = &d[i + 4..i + 8];
        let crc = u32::from_be_bytes(d[i + 8 + len..i + 12 + len].try_into().unwrap());
        v.push((String::from_utf8_lossy(typ).to_string(), crc == crc32(&[typ, &d[i + 8..i + 8 + len]])));
        i += 12 + len;
    }
    v
}

#[test]
fn png_output_has_valid_chunks_and_rewritten_orientation() {
    // Put an orientation-bearing eXIf chunk right after IHDR.
    let ihdr_end = 8 + 12 + 13;
    let exif = tiff::orientation_only(8);
    let mut d = PNG[..ihdr_end].to_vec();
    d.extend_from_slice(&(exif.len() as u32).to_be_bytes());
    d.extend_from_slice(b"eXIf");
    d.extend_from_slice(&exif);
    d.extend_from_slice(&crc32(&[b"eXIf", &exif]).to_be_bytes());
    d.extend_from_slice(&PNG[ihdr_end..]);
    let o = scrub(&d, &Options::default()).unwrap();
    let chunks = png_chunks(&o.output);
    assert!(chunks.iter().all(|(_, ok)| *ok), "{chunks:?}");
    let names: Vec<_> = chunks.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(names.first(), Some(&"IHDR"));
    assert_eq!(names.last(), Some(&"IEND"));
    assert!(!names.contains(&"tEXt") && !names.contains(&"iTXt"));
    assert_eq!(o.after.orientation, Some(8));
    let again = scrub(&o.output, &Options::default()).unwrap();
    assert!(again.removed.is_empty() && again.output == o.output);
    assert!(o.before.comments.iter().any(|c| c.starts_with("Author: Sample Person")));
}

#[test]
fn webp_flags_and_riff_size_are_fixed() {
    let o = scrub(WEBP, &Options::default()).unwrap();
    let d = &o.output;
    assert_eq!(u32::from_le_bytes(d[4..8].try_into().unwrap()) as usize, d.len() - 8);
    assert_eq!(&d[12..16], b"VP8X");
    assert_eq!(d[20] & 0x0C, 0, "EXIF/XMP flags must be cleared");
    assert!(!d.windows(4).any(|w| w == b"EXIF" || w == b"XMP "));
}

#[test]
fn southern_western_coordinates_are_negative() {
    // Big-endian TIFF: IFD0 -> GPS IFD with S/W refs.
    let mut t = b"MM\0*\0\0\0\x08".to_vec();
    t.extend_from_slice(&[0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0]);
    t.extend_from_slice(&[0, 4]);
    let ent = |tag: u16, typ: u16, n: u32, val: u32| [tag.to_be_bytes(), typ.to_be_bytes()].concat().into_iter().chain(n.to_be_bytes()).chain(val.to_be_bytes()).collect::<Vec<u8>>();
    t.extend(ent(1, 2, 2, u32::from_be_bytes(*b"S\0\0\0")));
    t.extend(ent(2, 5, 3, 80));
    t.extend(ent(3, 2, 2, u32::from_be_bytes(*b"W\0\0\0")));
    t.extend(ent(4, 5, 3, 104));
    t.extend_from_slice(&[0, 0, 0, 0]);
    for (n, d) in [(33u32, 1u32), (52, 1), (3, 1), (151, 1), (12, 1), (36, 1)] {
        t.extend_from_slice(&n.to_be_bytes());
        t.extend_from_slice(&d.to_be_bytes());
    }
    let mut f = exifscrub::Findings::default();
    tiff::read_exif(&t, &mut f).unwrap();
    let g = f.gps.unwrap();
    assert!(close(g.lat, -33.8675) && close(g.lon, -151.21), "{g:?}");
}

#[test]
fn unsupported_and_broken_files_give_errors_not_panics() {
    assert!(matches!(scrub(b"\0\0\0\x18ftypheic\0\0\0\0", &Options::default()), Err(Error::Unsupported(_))));
    assert!(matches!(scrub(b"plain text", &Options::default()), Err(Error::Malformed(_))));
    assert_eq!(detect(PNG), Ok(Format::Png));
    // Every truncation and many single-byte corruptions of every sample.
    for data in [JPG, PNG, WEBP] {
        for n in 0..data.len() {
            let _ = scrub(&data[..n], &Options::default());
        }
        let mut seed = 0x2545_F491u32;
        for _ in 0..3000 {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            let mut d = data.to_vec();
            let at = seed as usize % d.len();
            d[at] = (seed >> 8) as u8;
            if let Ok(o) = scrub(&d, &Options::default()) {
                assert!(o.after.is_clean());
            }
        }
    }
}

#[test]
fn cli_check_exit_codes_and_in_place_clean() {
    let bin = env!("CARGO_BIN_EXE_exifscrub");
    let dir = std::env::temp_dir().join(format!("exifscrub-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("trip/day1")).unwrap();
    std::fs::write(dir.join("trip/day1/a.JPG"), JPG).unwrap();
    std::fs::write(dir.join("trip/b.webp"), WEBP).unwrap();
    std::fs::write(dir.join("trip/notes.txt"), b"not a photo").unwrap();
    let run = |args: &[&str]| std::process::Command::new(bin).args(args).output().unwrap();
    let trip = dir.join("trip");
    let trip = trip.to_str().unwrap();

    let out = run(&["check", trip]);
    assert_eq!(out.status.code(), Some(1), "{}", String::from_utf8_lossy(&out.stdout));
    assert!(String::from_utf8_lossy(&out.stdout).contains("2 revealed a location"));

    let copy = dir.join("clean");
    let out = run(&["clean", trip, "--out", copy.to_str().unwrap()]);
    assert_eq!(out.status.code(), Some(0));
    assert!(copy.join("day1/a.JPG").exists(), "folder structure is mirrored");
    assert_eq!(std::fs::read(dir.join("trip/b.webp")).unwrap(), WEBP, "--out leaves originals alone");

    assert_eq!(run(&["clean", trip, "--in-place"]).status.code(), Some(0));
    let out = run(&["check", trip, "--json"]);
    assert_eq!(out.status.code(), Some(0));
    let json = String::from_utf8_lossy(&out.stdout);
    assert_eq!(json.matches("\"risk\":\"clean\"").count(), 2, "{json}");
    assert!(!std::fs::read_dir(dir.join("trip")).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().contains("tmp")));

    assert_eq!(run(&["clean", trip]).status.code(), Some(2), "needs --out or --in-place");
    let _ = std::fs::remove_dir_all(&dir);
}
