//! Minimal ZIP reader (central directory; stored and deflate entries) for .zip projects and EasyEDA .epro files.
//! Pure Rust, works in WASM.

fn u16le(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*b.get(i)?, *b.get(i + 1)?]))
}
fn u32le(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes([*b.get(i)?, *b.get(i + 1)?, *b.get(i + 2)?, *b.get(i + 3)?]))
}

/// Largest entry [`read`] inflates (a zip bomb of a few MB would otherwise fill the memory).
pub const MAX_ENTRY: usize = 256 << 20;
/// Largest sum of all entries: many directory records can point at one and the same 256 MB entry, and running out of
/// memory ends the program without a word.
pub const MAX_TOTAL: usize = 1 << 30;

/// All file entries (directories skipped) as (name, bytes).
pub fn read(b: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    read_with_limit(b, MAX_ENTRY)
}

/// [`read`] with a limit on the size of one inflated entry.
pub fn read_with_limit(b: &[u8], max_entry: usize) -> Result<Vec<(String, Vec<u8>)>, String> {
    read_with_limits(b, max_entry, MAX_TOTAL)
}

fn read_with_limits(b: &[u8], max_entry: usize, max_total: usize) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut total = 0usize;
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
            8 => miniz_oxide::inflate::decompress_to_vec_with_limit(data, max_entry).map_err(|e| format!("ZIP entry {name}: deflate error {e:?} (an entry may not inflate to more than {} MB)", max_entry >> 20))?,
            m => return Err(format!("ZIP entry {name} uses compression method {m}; only store and deflate are supported")),
        };
        let _ = usize_;
        total += bytes.len();
        if total > max_total {
            return Err(format!("the archive unpacks to more than {} MB (at {name}), too much for a schematic project", max_total >> 20));
        }
        out.push((name, bytes));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One deflated entry, as a minimal zip.
    fn deflated_zip(name: &str, data: &[u8]) -> Vec<u8> {
        let c = miniz_oxide::deflate::compress_to_vec(data, 6);
        let mut out = vec![0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        out.extend((c.len() as u32).to_le_bytes());
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((name.len() as u16).to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out.extend(name.as_bytes());
        out.extend(&c);
        let cd_off = out.len() as u32;
        let mut cd = vec![0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        cd.extend((c.len() as u32).to_le_bytes());
        cd.extend((data.len() as u32).to_le_bytes());
        cd.extend((name.len() as u16).to_le_bytes());
        cd.extend([0u8; 12]);
        cd.extend(0u32.to_le_bytes());
        cd.extend(name.as_bytes());
        out.extend(&cd);
        out.extend([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 1, 0, 1, 0]);
        out.extend((cd.len() as u32).to_le_bytes());
        out.extend(cd_off.to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out
    }

    /// A directory that lists one entry again and again: each record stays under the entry limit, their sum does not.
    #[test]
    fn many_records_of_one_entry_stop_at_the_total_limit() {
        let one = deflated_zip("a.txt", &vec![0u8; 1 << 20]);
        let eocd = one.len() - 22;
        let cd_off = u32::from_le_bytes(one[eocd + 16..eocd + 20].try_into().unwrap()) as usize;
        let rec = one[cd_off..eocd].to_vec();
        let mut z = one[..cd_off].to_vec();
        let n = 20u16;
        for _ in 0..n {
            z.extend(&rec);
        }
        let mut end = one[eocd..].to_vec();
        end[8..10].copy_from_slice(&n.to_le_bytes());
        end[10..12].copy_from_slice(&n.to_le_bytes());
        z.extend(&end);
        assert_eq!(read(&z).unwrap().len(), 20, "within the default limits");
        let e = read_with_limits(&z, MAX_ENTRY, 5 << 20).unwrap_err();
        assert!(e.contains("unpacks to more than 5 MB"), "{e}");
    }

    #[test]
    fn an_entry_that_inflates_past_the_limit_is_an_error() {
        let z = deflated_zip("a.txt", &vec![0u8; 4 << 20]);
        assert!(z.len() < 20_000, "the bomb is {} bytes", z.len());
        assert_eq!(read(&z).unwrap()[0].1.len(), 4 << 20);
        let e = read_with_limit(&z, 1 << 20).unwrap_err();
        assert!(e.contains("a.txt") && e.contains("may not inflate"), "{e}");
    }
}
