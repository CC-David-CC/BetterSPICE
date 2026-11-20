//! Minimal reader for Microsoft Compound File Binary documents (OLE2 "structured storage", MS-CFB): the container
//! of Altium `.SchDoc` / `.PcbDoc` files. Read-only, pure Rust (works in WASM), versions 3 (512-byte sectors) and
//! 4 (4096-byte sectors), FAT with extra DIFAT sectors, the mini stream for small streams.
//!
//! Every chain is bounded by the number of sectors in the file, so a damaged or hostile file ends in an error, never
//! in a loop or an allocation larger than the file.

pub const SIGNATURE: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

const ENDOFCHAIN: u32 = 0xFFFF_FFFE;
const FREESECT: u32 = 0xFFFF_FFFF;
const NOSTREAM: u32 = 0xFFFF_FFFF;

/// True when the bytes start with the compound file signature.
pub fn is_cfb(b: &[u8]) -> bool {
    b.len() >= 512 && b[..8] == SIGNATURE
}

fn u16le(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*b.get(i)?, *b.get(i + 1)?]))
}
fn u32le(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes([*b.get(i)?, *b.get(i + 1)?, *b.get(i + 2)?, *b.get(i + 3)?]))
}
fn u64le(b: &[u8], i: usize) -> Option<u64> {
    Some(u32le(b, i)? as u64 | (u32le(b, i + 4)? as u64) << 32)
}

/// One directory entry with its full path ("FileHeader", "Pads6/Data").
#[derive(Clone, Debug)]
pub struct Entry {
    pub path: String,
    /// 1 storage, 2 stream, 5 root
    pub kind: u8,
    start: u32,
    pub size: u64,
}

pub struct Cfb<'a> {
    b: &'a [u8],
    ssize: usize,
    fat: Vec<u32>,
    minifat: Vec<u32>,
    ministream: Vec<u8>,
    cutoff: u64,
    pub entries: Vec<Entry>,
}

impl<'a> Cfb<'a> {
    pub fn open(b: &'a [u8]) -> Result<Cfb<'a>, String> {
        if !is_cfb(b) {
            return Err("not a compound document (no OLE signature)".into());
        }
        let shift = u16le(b, 0x1E).unwrap_or(9);
        if shift != 9 && shift != 12 {
            return Err(format!("unsupported sector size 2^{shift}"));
        }
        let ssize = 1usize << shift;
        let nsect = b.len().saturating_sub(ssize) / ssize + 1;
        let sector = |n: u32| -> Option<&[u8]> {
            let off = (n as usize).checked_add(1)?.checked_mul(ssize)?;
            b.get(off..off + ssize).or_else(|| b.get(off..)).filter(|s| !s.is_empty())
        };
        // DIFAT: 109 entries in the header, then a chain of DIFAT sectors
        let mut difat: Vec<u32> = (0..109).filter_map(|k| u32le(b, 0x4C + 4 * k)).filter(|&s| s != FREESECT && s != ENDOFCHAIN).collect();
        let mut ds = u32le(b, 0x44).unwrap_or(ENDOFCHAIN);
        let mut guard = 0;
        while ds != ENDOFCHAIN && ds != FREESECT {
            guard += 1;
            if guard > nsect {
                return Err("the DIFAT chain loops".into());
            }
            let s = sector(ds).ok_or("a DIFAT sector lies past the end of the file")?;
            let per = ssize / 4 - 1;
            for k in 0..per {
                if let Some(v) = u32le(s, 4 * k) {
                    if v != FREESECT && v != ENDOFCHAIN {
                        difat.push(v);
                    }
                }
            }
            ds = u32le(s, 4 * per).unwrap_or(ENDOFCHAIN);
        }
        let mut fat: Vec<u32> = Vec::new();
        for &fs in &difat {
            if fat.len() > nsect * 2 + 1024 {
                break;
            }
            let s = sector(fs).ok_or("a FAT sector lies past the end of the file")?;
            for k in 0..s.len() / 4 {
                fat.push(u32le(s, 4 * k).unwrap_or(FREESECT));
            }
        }
        let mut c = Cfb { b, ssize, fat, minifat: Vec::new(), ministream: Vec::new(), cutoff: u32le(b, 0x38).unwrap_or(4096) as u64, entries: Vec::new() };
        // directory
        let dir = c.chain_bytes(u32le(b, 0x30).unwrap_or(ENDOFCHAIN), None)?;
        let n = dir.len() / 128;
        struct Raw {
            name: String,
            kind: u8,
            left: u32,
            right: u32,
            child: u32,
            start: u32,
            size: u64,
        }
        let mut raw: Vec<Raw> = Vec::with_capacity(n);
        for i in 0..n {
            let e = &dir[i * 128..i * 128 + 128];
            let nl = (u16le(e, 0x40).unwrap_or(0) as usize).min(64);
            let units: Vec<u16> = (0..nl / 2).filter_map(|k| u16le(e, 2 * k)).take_while(|&u| u != 0).collect();
            let size = if shift == 9 { u32le(e, 0x78).unwrap_or(0) as u64 } else { u64le(e, 0x78).unwrap_or(0) };
            raw.push(Raw { name: String::from_utf16_lossy(&units), kind: e[0x42], left: u32le(e, 0x44).unwrap_or(NOSTREAM), right: u32le(e, 0x48).unwrap_or(NOSTREAM), child: u32le(e, 0x4C).unwrap_or(NOSTREAM), start: u32le(e, 0x74).unwrap_or(ENDOFCHAIN), size });
        }
        if raw.is_empty() || raw[0].kind != 5 {
            return Err("the directory has no root entry".into());
        }
        // walk the tree: siblings via left/right, children via child; bounded by the entry count
        let mut seen = vec![false; raw.len()];
        // Paths are shared (Rc) between siblings, depth and the total path bytes are bounded: a chain of nested
        // storages costs memory linear in the file, never quadratic.
        const MAX_DEPTH: usize = 64;
        let mut path_bytes = 0usize;
        let mut stack: Vec<(u32, std::rc::Rc<str>, usize)> = vec![(raw[0].child, "".into(), 0)];
        while let Some((id, prefix, depth)) = stack.pop() {
            if id == NOSTREAM || id as usize >= raw.len() || seen[id as usize] {
                continue;
            }
            seen[id as usize] = true;
            let r = &raw[id as usize];
            stack.push((r.left, prefix.clone(), depth));
            stack.push((r.right, prefix.clone(), depth));
            let path: std::rc::Rc<str> = if prefix.is_empty() { r.name.as_str().into() } else { format!("{prefix}/{}", r.name).into() };
            if r.kind == 1 {
                if depth >= MAX_DEPTH {
                    return Err("the compound file nests storages too deep".into());
                }
                stack.push((r.child, path.clone(), depth + 1));
            }
            if r.kind == 1 || r.kind == 2 {
                path_bytes += path.len();
                if path_bytes > b.len().max(1 << 20) {
                    return Err("the compound file's directory names are larger than the file".into());
                }
                c.entries.push(Entry { path: path.to_string(), kind: r.kind, start: r.start, size: r.size });
            }
        }
        c.entries.sort_by(|a, b| a.path.cmp(&b.path));
        // mini FAT and mini stream
        let mf = u32le(b, 0x3C).unwrap_or(ENDOFCHAIN);
        if mf != ENDOFCHAIN && mf != FREESECT {
            let bytes = c.chain_bytes(mf, None)?;
            c.minifat = (0..bytes.len() / 4).map(|k| u32le(&bytes, 4 * k).unwrap_or(FREESECT)).collect();
            c.ministream = c.chain_bytes(raw[0].start, Some(raw[0].size))?;
        }
        Ok(c)
    }

    fn chain_bytes(&self, start: u32, size: Option<u64>) -> Result<Vec<u8>, String> {
        let mut out = Vec::new();
        let mut s = start;
        let mut guard = 0usize;
        let want = size.map(|x| x as usize);
        if let Some(w) = want {
            if w > self.b.len() {
                return Err("a stream is larger than the file".into());
            }
        }
        let mut seen = vec![false; self.fat.len() + 1];
        while s != ENDOFCHAIN && s != FREESECT {
            guard += 1;
            if guard > self.fat.len() + 1 || seen.get(s as usize).copied().unwrap_or(false) {
                return Err("a sector chain loops".into());
            }
            if let Some(v) = seen.get_mut(s as usize) {
                *v = true;
            }
            let off = (s as usize + 1) * self.ssize;
            let Some(chunk) = self.b.get(off..(off + self.ssize).min(self.b.len())) else {
                return Err("a sector lies past the end of the file".into());
            };
            out.extend_from_slice(chunk);
            if let Some(w) = want {
                if out.len() >= w {
                    break;
                }
            }
            s = *self.fat.get(s as usize).ok_or("a sector chain leaves the FAT")?;
        }
        if let Some(w) = want {
            if out.len() < w {
                return Err("a stream ends early".into());
            }
            out.truncate(w);
        }
        Ok(out)
    }

    fn mini_bytes(&self, start: u32, size: u64) -> Result<Vec<u8>, String> {
        let mut out = Vec::new();
        let mut s = start;
        let mut guard = 0usize;
        let mut seen = vec![false; self.minifat.len() + 1];
        while s != ENDOFCHAIN && s != FREESECT && (out.len() as u64) < size {
            guard += 1;
            if guard > self.minifat.len() + 1 || seen.get(s as usize).copied().unwrap_or(false) {
                return Err("a mini sector chain loops".into());
            }
            if let Some(v) = seen.get_mut(s as usize) {
                *v = true;
            }
            let off = s as usize * 64;
            let chunk = self.ministream.get(off..(off + 64).min(self.ministream.len())).ok_or("a mini sector lies past the mini stream")?;
            out.extend_from_slice(chunk);
            s = *self.minifat.get(s as usize).ok_or("a mini sector chain leaves the mini FAT")?;
        }
        if (out.len() as u64) < size {
            return Err("a small stream ends early".into());
        }
        out.truncate(size as usize);
        Ok(out)
    }

    /// The bytes of a stream by path (case-insensitive, `/` between storages).
    pub fn read(&self, path: &str) -> Option<Result<Vec<u8>, String>> {
        let e = self.entries.iter().find(|e| e.kind == 2 && e.path.eq_ignore_ascii_case(path))?;
        Some(if e.size < self.cutoff { self.mini_bytes(e.start, e.size) } else { self.chain_bytes(e.start, Some(e.size)) })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Build a small v3 compound file by hand: one big stream (regular sectors) and one small (mini stream).
    pub fn build(streams: &[(&str, Vec<u8>)]) -> Vec<u8> {
        const SS: usize = 512;
        let mut sectors: Vec<Vec<u8>> = Vec::new();
        let mut fat: Vec<u32> = Vec::new();
        let put = |data: &[u8], sectors: &mut Vec<Vec<u8>>, fat: &mut Vec<u32>| -> u32 {
            if data.is_empty() {
                return ENDOFCHAIN;
            }
            let first = sectors.len() as u32;
            let n = data.len().div_ceil(SS);
            for k in 0..n {
                let mut s = data[k * SS..((k + 1) * SS).min(data.len())].to_vec();
                s.resize(SS, 0);
                sectors.push(s);
                fat.push(if k + 1 == n { ENDOFCHAIN } else { first + k as u32 + 1 });
            }
            first
        };
        // mini stream for small streams
        let mut mini: Vec<u8> = Vec::new();
        let mut minifat: Vec<u32> = Vec::new();
        let mut starts: Vec<(u32, u64)> = Vec::new();
        let mut big: Vec<usize> = Vec::new();
        for (i, (_, d)) in streams.iter().enumerate() {
            if d.len() < 4096 {
                let first = (mini.len() / 64) as u32;
                let n = d.len().div_ceil(64).max(1);
                for k in 0..n {
                    let mut s = d[(k * 64).min(d.len())..((k + 1) * 64).min(d.len())].to_vec();
                    s.resize(64, 0);
                    mini.extend(s);
                    minifat.push(if k + 1 == n { ENDOFCHAIN } else { first + k as u32 + 1 });
                }
                starts.push((first, d.len() as u64));
            } else {
                starts.push((0, d.len() as u64));
                big.push(i);
            }
        }
        for &i in &big {
            let s = put(&streams[i].1, &mut sectors, &mut fat);
            starts[i].0 = s;
        }
        let ms_start = put(&mini, &mut sectors, &mut fat);
        let mf_bytes: Vec<u8> = minifat.iter().flat_map(|v| v.to_le_bytes()).collect();
        let mf_start = put(&mf_bytes, &mut sectors, &mut fat);
        // directory: root + streams as a right-leaning chain of siblings
        let mut dir: Vec<u8> = Vec::new();
        let entry = |name: &str, kind: u8, left: u32, right: u32, child: u32, start: u32, size: u64| -> Vec<u8> {
            let mut e = vec![0u8; 128];
            let u: Vec<u16> = name.encode_utf16().collect();
            for (k, c) in u.iter().enumerate() {
                e[2 * k..2 * k + 2].copy_from_slice(&c.to_le_bytes());
            }
            e[0x40..0x42].copy_from_slice(&(((u.len() + 1) * 2) as u16).to_le_bytes());
            e[0x42] = kind;
            e[0x44..0x48].copy_from_slice(&left.to_le_bytes());
            e[0x48..0x4C].copy_from_slice(&right.to_le_bytes());
            e[0x4C..0x50].copy_from_slice(&child.to_le_bytes());
            e[0x74..0x78].copy_from_slice(&start.to_le_bytes());
            e[0x78..0x7C].copy_from_slice(&(size as u32).to_le_bytes());
            e
        };
        dir.extend(entry("Root Entry", 5, NOSTREAM, NOSTREAM, if streams.is_empty() { NOSTREAM } else { 1 }, ms_start, mini.len() as u64));
        for (i, (n, _)) in streams.iter().enumerate() {
            let right = if i + 1 < streams.len() { i as u32 + 2 } else { NOSTREAM };
            dir.extend(entry(n, 2, NOSTREAM, right, NOSTREAM, starts[i].0, starts[i].1));
        }
        let dir_start = put(&dir, &mut sectors, &mut fat);
        // FAT sectors at the end (one is enough for tests), marked FATSECT (0xFFFFFFFD)
        let fat_sector = sectors.len() as u32;
        fat.push(0xFFFF_FFFD);
        let mut fs: Vec<u8> = fat.iter().flat_map(|v| v.to_le_bytes()).collect();
        fs.resize(SS, 0xFF);
        sectors.push(fs);
        let mut h = vec![0u8; 512];
        h[..8].copy_from_slice(&SIGNATURE);
        h[0x18..0x1A].copy_from_slice(&0x3Eu16.to_le_bytes());
        h[0x1A..0x1C].copy_from_slice(&3u16.to_le_bytes());
        h[0x1C..0x1E].copy_from_slice(&0xFFFEu16.to_le_bytes());
        h[0x1E..0x20].copy_from_slice(&9u16.to_le_bytes());
        h[0x20..0x22].copy_from_slice(&6u16.to_le_bytes());
        h[0x2C..0x30].copy_from_slice(&1u32.to_le_bytes());
        h[0x30..0x34].copy_from_slice(&dir_start.to_le_bytes());
        h[0x38..0x3C].copy_from_slice(&4096u32.to_le_bytes());
        h[0x3C..0x40].copy_from_slice(&mf_start.to_le_bytes());
        h[0x40..0x44].copy_from_slice(&(if minifat.is_empty() { 0u32 } else { 1 }).to_le_bytes());
        h[0x44..0x48].copy_from_slice(&ENDOFCHAIN.to_le_bytes());
        for k in 0..109 {
            let v = if k == 0 { fat_sector } else { FREESECT };
            h[0x4C + 4 * k..0x50 + 4 * k].copy_from_slice(&v.to_le_bytes());
        }
        let mut out = h;
        for s in sectors {
            out.extend(s);
        }
        out
    }

    #[test]
    fn round_trip_big_and_small_streams() {
        let big: Vec<u8> = (0..10_000u32).map(|i| (i % 251) as u8).collect();
        let small = b"|HEADER=hello|".to_vec();
        let f = build(&[("FileHeader", big.clone()), ("Additional", small.clone())]);
        let c = Cfb::open(&f).unwrap();
        assert_eq!(c.read("FileHeader").unwrap().unwrap(), big);
        assert_eq!(c.read("additional").unwrap().unwrap(), small);
        assert!(c.read("Missing").is_none());
    }

    #[test]
    fn damaged_files_end_in_errors() {
        assert!(Cfb::open(b"not a cfb").is_err());
        let mut f = build(&[("FileHeader", vec![7u8; 6000])]);
        // point the directory start at a sector far past the end
        f[0x30..0x34].copy_from_slice(&0x00FF_FFFFu32.to_le_bytes());
        assert!(Cfb::open(&f).is_err());
        // a FAT that loops on itself
        let mut g = build(&[("FileHeader", vec![7u8; 6000])]);
        let fat_off = (u32le(&g, 0x4C).unwrap() as usize + 1) * 512;
        g[fat_off..fat_off + 4].copy_from_slice(&0u32.to_le_bytes());
        if let Ok(c) = Cfb::open(&g) {
            assert!(c.read("FileHeader").map(|r| r.is_err()).unwrap_or(true));
        }
    }
}
