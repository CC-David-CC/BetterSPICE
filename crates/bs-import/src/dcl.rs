//! PKWARE Data Compression Library "explode" (the decompressor for DCL "implode" data), used by Multisim's
//! `.msNN` container. A Rust port of the algorithm in Mark Adler's `blast.c` (zlib contrib, zlib licence:
//! "Copyright (C) 2003, 2012, 2013 Mark Adler"), table for table.

const MAXBITS: usize = 13;

struct Huffman {
    count: [u16; MAXBITS + 1],
    symbol: Vec<u16>,
}

/// Build a canonical code from blast's compact length list: each byte is (repeat - 1) << 4 | bit length.
fn construct(rep: &[u8]) -> Huffman {
    let mut length: Vec<usize> = Vec::new();
    for &b in rep {
        let left = (b >> 4) as usize + 1;
        for _ in 0..left {
            length.push((b & 15) as usize);
        }
    }
    let mut count = [0u16; MAXBITS + 1];
    for &l in &length {
        count[l] += 1;
    }
    let mut offs = [0usize; MAXBITS + 2];
    for len in 1..MAXBITS {
        offs[len + 1] = offs[len] + count[len] as usize;
    }
    let mut symbol = vec![0u16; length.len()];
    for (s, &l) in length.iter().enumerate() {
        if l != 0 {
            symbol[offs[l]] = s as u16;
            offs[l] += 1;
        }
    }
    Huffman { count, symbol }
}

struct Bits<'a> {
    data: &'a [u8],
    pos: usize,
    buf: u32,
    cnt: u32,
}

impl Bits<'_> {
    fn bits(&mut self, need: u32) -> Result<u32, String> {
        while self.cnt < need {
            let b = *self.data.get(self.pos).ok_or("compressed data ends early")?;
            self.pos += 1;
            self.buf |= (b as u32) << self.cnt;
            self.cnt += 8;
        }
        let v = self.buf & ((1u32 << need) - 1);
        self.buf >>= need;
        self.cnt -= need;
        Ok(v)
    }
    /// Codes are stored bit-inverted, first bit most significant.
    fn decode(&mut self, h: &Huffman) -> Result<u16, String> {
        let (mut code, mut first, mut index) = (0i32, 0i32, 0i32);
        for len in 1..=MAXBITS {
            code |= (self.bits(1)? as i32) ^ 1;
            let count = h.count[len] as i32;
            if code < first + count {
                return Ok(h.symbol[(index + code - first) as usize]);
            }
            index += count;
            first += count;
            first <<= 1;
            code <<= 1;
        }
        Err("bad code in compressed data".into())
    }
}

const LITLEN: [u8; 98] = [
    11, 124, 8, 7, 28, 7, 188, 13, 76, 4, 10, 8, 12, 10, 12, 10, 8, 23, 8, 9, 7, 6, 7, 8, 7, 6, 55, 8, 23, 24, 12, 11, 7, 9, 11, 12, 6, 7, 22, 5, 7, 24, 6, 11, 9, 6, 7, 22, 7, 11, 38,
    7, 9, 8, 25, 11, 8, 11, 9, 12, 8, 12, 5, 38, 5, 38, 5, 11, 7, 5, 6, 21, 6, 10, 53, 8, 7, 24, 10, 27, 44, 253, 253, 253, 252, 252, 252, 13, 12, 45, 12, 45, 12, 61, 12, 45, 44, 173,
];
const LENLEN: [u8; 6] = [2, 35, 36, 53, 38, 23];
const DISTLEN: [u8; 7] = [2, 20, 53, 230, 247, 151, 248];
const BASE: [u32; 16] = [3, 2, 4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 40, 72, 136, 264];
const EXTRA: [u32; 16] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8];

/// Decompress one DCL-imploded stream. `limit` caps the output (the size the container states).
pub fn explode(data: &[u8], limit: usize) -> Result<Vec<u8>, String> {
    let litcode = construct(&LITLEN);
    let lencode = construct(&LENLEN);
    let distcode = construct(&DISTLEN);
    let mut s = Bits { data, pos: 0, buf: 0, cnt: 0 };
    let lit = s.bits(8)?;
    if lit > 1 {
        return Err("not DCL data (literal mode)".into());
    }
    let dict = s.bits(8)?;
    if !(4..=6).contains(&dict) {
        return Err("not DCL data (dictionary size)".into());
    }
    let mut out: Vec<u8> = Vec::with_capacity(limit.min(64 << 20));
    loop {
        if out.len() > limit {
            return Err("compressed block is larger than its header says".into());
        }
        if s.bits(1)? == 1 {
            let sym = lencode_decode(&mut s, &lencode)?;
            let len = BASE[sym] + s.bits(EXTRA[sym])?;
            if len == 519 {
                break;
            }
            let sh = if len == 2 { 2 } else { dict };
            let mut dist = (s.decode(&distcode)? as u32) << sh;
            dist += s.bits(sh)?;
            dist += 1;
            let dist = dist as usize;
            if dist > out.len() {
                return Err("distance too far back in compressed data".into());
            }
            let start = out.len() - dist;
            for i in 0..len as usize {
                let b = out[start + i];
                out.push(b);
            }
        } else {
            let b = if lit == 1 { s.decode(&litcode)? as u8 } else { s.bits(8)? as u8 };
            out.push(b);
        }
    }
    Ok(out)
}

fn lencode_decode(s: &mut Bits, h: &Huffman) -> Result<usize, String> {
    Ok(s.decode(h)? as usize)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    /// blast.c's own self-test vector: "AIAIAIAIAIAIA".
    #[test]
    fn blast_test_vector() {
        let data = [0x00, 0x04, 0x82, 0x24, 0x25, 0x8f, 0x80, 0x7f];
        assert_eq!(explode(&data, 100).unwrap(), b"AIAIAIAIAIAIA");
    }

    /// Bits, least significant first, packed into bytes.
    fn pack(bits: &[u8]) -> Vec<u8> {
        let mut out = vec![0u8; bits.len().div_ceil(8)];
        for (i, &b) in bits.iter().enumerate() {
            out[i / 8] |= b << (i % 8);
        }
        out
    }

    /// A literal-only DCL stream (what an encoder with no matches writes), for container tests.
    pub fn implode_literals(data: &[u8]) -> Vec<u8> {
        // the code of length symbol 15 (base 264 + 8 extra bits = 519, the end marker), found by decoding
        let lencode = construct(&LENLEN);
        let mut end_code: Vec<u8> = Vec::new();
        'search: for len in 1..=7usize {
            for v in 0..(1u32 << len) {
                let bits: Vec<u8> = (0..len).map(|k| ((v >> k) & 1) as u8).collect();
                let mut b = Bits { data: &pack(&bits), pos: 0, buf: 0, cnt: 0 };
                if lencode_decode(&mut b, &lencode).ok() == Some(15) && b.pos * 8 - b.cnt as usize == len {
                    end_code = bits;
                    break 'search;
                }
            }
        }
        assert!(!end_code.is_empty());
        let mut bits: Vec<u8> = Vec::new();
        for byte in [0u8, 6u8] {
            bits.extend((0..8).map(|k| (byte >> k) & 1));
        }
        for &c in data {
            bits.push(0);
            bits.extend((0..8).map(|k| (c >> k) & 1));
        }
        bits.push(1);
        bits.extend(end_code);
        bits.extend([1u8; 8]);
        pack(&bits)
    }

    #[test]
    fn literal_stream_round_trip() {
        let text = b"<MSMElectronicsWorkbench Schema=\"67\"/>\n";
        assert_eq!(explode(&implode_literals(text), 1000).unwrap(), text);
    }
}
