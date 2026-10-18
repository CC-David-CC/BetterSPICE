//! Minimal ZIP reader (central directory; stored and deflate entries) for .zip projects and EasyEDA .epro files.
//! Pure Rust, works in WASM.

fn u16le(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*b.get(i)?, *b.get(i + 1)?]))
}
fn u32le(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes([*b.get(i)?, *b.get(i + 1)?, *b.get(i + 2)?, *b.get(i + 3)?]))
}

/// All file entries (directories skipped) as (name, bytes).
pub fn read(b: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    // end of central directory record: search backwards for PK\x05\x06
    let min = b.len().saturating_sub(22 + 65535);
    let mut eocd = None;
    let mut i = b.len().saturating_sub(22);
    loop {
        if b.get(i..i + 4) == Some(&[0x50, 0x4b, 0x05, 0x06]) {
            eocd = Some(i);
            break;
        }
        if i == min || i == 0 {
            break;
        }
        i -= 1;
    }
    let e = eocd.ok_or("not a ZIP archive (no end-of-directory record)")?;
    let count = u16le(b, e + 10).ok_or("truncated ZIP directory")? as usize;
    let mut off = u32le(b, e + 16).ok_or("truncated ZIP directory")? as usize;
    let mut out = Vec::new();
    for _ in 0..count {
        if b.get(off..off + 4) != Some(&[0x50, 0x4b, 0x01, 0x02]) {
            return Err(format!("damaged ZIP central directory at byte {off}"));
        }
        let method = u16le(b, off + 10).ok_or("truncated entry")?;
        let csize = u32le(b, off + 20).ok_or("truncated entry")? as usize;
        let usize_ = u32le(b, off + 24).ok_or("truncated entry")? as usize;
        let nlen = u16le(b, off + 28).ok_or("truncated entry")? as usize;
        let xlen = u16le(b, off + 30).ok_or("truncated entry")? as usize;
        let clen = u16le(b, off + 32).ok_or("truncated entry")? as usize;
        let local = u32le(b, off + 42).ok_or("truncated entry")? as usize;
        let name_b = b.get(off + 46..off + 46 + nlen).ok_or("truncated entry name")?;
        let name = String::from_utf8_lossy(name_b).replace('\\', "/");
        off += 46 + nlen + xlen + clen;
        if name.ends_with('/') {
            continue;
        }
        if b.get(local..local + 4) != Some(&[0x50, 0x4b, 0x03, 0x04]) {
            return Err(format!("damaged ZIP entry header for {name}"));
        }
        let ln = u16le(b, local + 26).ok_or("truncated local header")? as usize;
        let lx = u16le(b, local + 28).ok_or("truncated local header")? as usize;
        let start = local + 30 + ln + lx;
        let data = b.get(start..start + csize).ok_or_else(|| format!("ZIP entry {name} is truncated"))?;
        let bytes = match method {
            0 => data.to_vec(),
            8 => miniz_oxide::inflate::decompress_to_vec(data).map_err(|e| format!("ZIP entry {name}: deflate error {e:?}"))?,
            m => return Err(format!("ZIP entry {name} uses compression method {m}; only store and deflate are supported")),
        };
        let _ = usize_;
        out.push((name, bytes));
    }
    Ok(out)
}
