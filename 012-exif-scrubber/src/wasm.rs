//! WebAssembly entry points for the browser demo (no wasm-bindgen needed).
//!
//! JS calls `alloc`, copies the image in, calls `scrub_image`, and gets back a
//! pointer to: [u32 total length][u32 JSON length][JSON report][clean image].
//! It then frees that buffer with `dealloc`.

use crate::{json, scrub, Options};

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr`/`len` must come from `alloc` or `scrub_image`.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
}

/// flags: bit 0 = drop orientation, bit 1 = drop ICC profile.
///
/// # Safety
/// `ptr` must point to `len` bytes allocated with `alloc`; they are freed here.
#[no_mangle]
pub unsafe extern "C" fn scrub_image(ptr: *mut u8, len: usize, flags: u32) -> *mut u8 {
    let input = Vec::from_raw_parts(ptr, len, len.max(1));
    let opts = Options { keep_orientation: flags & 1 == 0, keep_icc: flags & 2 == 0 };
    let (report, image) = match scrub(&input, &opts) {
        Ok(o) => (json::outcome(&o), o.output),
        Err(e) => (format!("{{\"error\":{}}}", json::esc(&e.to_string())), Vec::new()),
    };
    let total = 8 + report.len() + image.len();
    let mut buf = Vec::with_capacity(total);
    buf.extend_from_slice(&(total as u32).to_le_bytes());
    buf.extend_from_slice(&(report.len() as u32).to_le_bytes());
    buf.extend_from_slice(report.as_bytes());
    buf.extend_from_slice(&image);
    let mut buf = std::mem::ManuallyDrop::new(buf);
    buf.shrink_to_fit();
    buf.as_mut_ptr()
}
