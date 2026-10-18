//! Minimal read-only SQLite reader (rowid tables only) for EasyEDA Pro local projects (`.eprj`).
//! Pure Rust so it also runs in WASM. Supports: any page size, table b-tree interior / leaf pages, overflow
//! chains, all record serial types. Not supported (not needed here): WITHOUT ROWID tables, indexes, WAL files
//! (the reader sees the last checkpointed state).

use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
pub enum Val {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
    Blob(Vec<u8>),
}

impl Val {
    pub fn text(&self) -> Option<&str> {
        match self {
            Val::Text(s) => Some(s),
            _ => None,
        }
    }
    pub fn as_string(&self) -> String {
        match self {
            Val::Text(s) => s.clone(),
            Val::Int(i) => i.to_string(),
            Val::Real(r) => r.to_string(),
            Val::Blob(b) => String::from_utf8_lossy(b).into_owned(),
            Val::Null => String::new(),
        }
    }
    pub fn int(&self) -> Option<i64> {
        match self {
            Val::Int(i) => Some(*i),
            Val::Real(r) => Some(*r as i64),
            Val::Text(s) => s.parse().ok(),
            _ => None,
        }
    }
}

pub struct Db<'a> {
    b: &'a [u8],
    page_size: usize,
    usable: usize,
    /// table name -> (root page, column names)
    pub tables: HashMap<String, (u32, Vec<String>)>,
}

fn be16(b: &[u8], i: usize) -> Option<usize> {
    Some(((*b.get(i)? as usize) << 8) | *b.get(i + 1)? as usize)
}
fn be32(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_be_bytes([*b.get(i)?, *b.get(i + 1)?, *b.get(i + 2)?, *b.get(i + 3)?]))
}

/// SQLite varint at `i`: (value, length).
fn varint(b: &[u8], i: usize) -> Option<(u64, usize)> {
    let mut v: u64 = 0;
    for k in 0..9 {
        let c = *b.get(i + k)?;
        if k == 8 {
            v = (v << 8) | c as u64;
            return Some((v, 9));
        }
        v = (v << 7) | (c & 0x7f) as u64;
        if c & 0x80 == 0 {
            return Some((v, k + 1));
        }
    }
    None
}

/// Column names from a CREATE TABLE statement (good enough for EasyEDA's schema).
fn columns(sql: &str) -> Vec<String> {
    let Some(a) = sql.find('(') else { return vec![] };
    let body = &sql[a + 1..sql.rfind(')').unwrap_or(sql.len())];
    let mut out = Vec::new();
    let mut depth = 0;
    let mut cur = String::new();
    for ch in body.chars() {
        match ch {
            '(' => {
                depth += 1;
                cur.push(ch);
            }
            ')' => {
                depth -= 1;
                cur.push(ch);
            }
            ',' if depth == 0 => {
                out.push(std::mem::take(&mut cur));
            }
            _ => cur.push(ch),
        }
    }
    out.push(cur);
    out.iter()
        .filter_map(|d| {
            let t = d.trim();
            let first = t.split_whitespace().next()?;
            let up = first.to_ascii_uppercase();
            if matches!(up.as_str(), "PRIMARY" | "CONSTRAINT" | "UNIQUE" | "FOREIGN" | "CHECK") {
                return None;
            }
            Some(first.trim_matches(|c| c == '"' || c == '\'' || c == '`' || c == '[' || c == ']').to_string())
        })
        .collect()
}

impl<'a> Db<'a> {
    pub fn open(b: &'a [u8]) -> Result<Db<'a>, String> {
        if !b.starts_with(b"SQLite format 3\0") {
            return Err("not an SQLite database".into());
        }
        let ps = be16(b, 16).ok_or("truncated header")?;
        let page_size = if ps == 1 { 65536 } else { ps };
        let reserved = *b.get(20).ok_or("truncated header")? as usize;
        let mut db = Db { b, page_size, usable: page_size - reserved, tables: HashMap::new() };
        // sqlite_master: type, name, tbl_name, rootpage, sql
        let rows = db.scan(1)?;
        for r in rows {
            // r[0] is the rowid; then type, name, tbl_name, rootpage, sql
            if r.len() >= 6 && r[1].text() == Some("table") {
                let name = r[2].as_string();
                let root = r[4].int().unwrap_or(0) as u32;
                let sql = r[5].as_string();
                db.tables.insert(name, (root, columns(&sql)));
            }
        }
        Ok(db)
    }

    fn page(&self, n: u32) -> Result<&'a [u8], String> {
        let st = (n as usize - 1) * self.page_size;
        self.b.get(st..st + self.page_size).ok_or_else(|| format!("page {n} is past the end of the file"))
    }

    /// All rows of the table b-tree rooted at `root` (rowid alias columns come back as Null; see `rows`).
    fn scan(&self, root: u32) -> Result<Vec<Vec<Val>>, String> {
        let mut out = Vec::new();
        let mut stack = vec![root];
        let mut guard = 0usize;
        while let Some(pn) = stack.pop() {
            guard += 1;
            if guard > 10_000_000 {
                return Err("b-tree loop".into());
            }
            let p = self.page(pn)?;
            let hdr = if pn == 1 { 100 } else { 0 };
            let kind = p[hdr];
            let ncell = be16(p, hdr + 3).ok_or("bad page")?;
            match kind {
                0x05 => {
                    let right = be32(p, hdr + 8).ok_or("bad page")?;
                    let mut kids = Vec::new();
                    for k in 0..ncell {
                        let off = be16(p, hdr + 12 + 2 * k).ok_or("bad cell")?;
                        kids.push(be32(p, off).ok_or("bad cell")?);
                    }
                    kids.push(right);
                    for c in kids.into_iter().rev() {
                        stack.push(c);
                    }
                }
                0x0d => {
                    let mut rows = Vec::new();
                    for k in 0..ncell {
                        let off = be16(p, hdr + 8 + 2 * k).ok_or("bad cell")?;
                        let (plen, l1) = varint(p, off).ok_or("bad cell")?;
                        let (rowid, l2) = varint(p, off + l1).ok_or("bad cell")?;
                        let payload = self.payload(p, off + l1 + l2, plen as usize)?;
                        let mut rec = record(&payload)?;
                        rec.insert(0, Val::Int(rowid as i64));
                        rows.push(rec);
                    }
                    out.extend(rows);
                }
                _ => return Err(format!("unexpected b-tree page type {kind:#x} on page {pn}")),
            }
        }
        Ok(out)
    }

    fn payload(&self, p: &[u8], at: usize, len: usize) -> Result<Vec<u8>, String> {
        let u = self.usable;
        let x = u - 35;
        if len <= x {
            return Ok(p.get(at..at + len).ok_or("bad payload")?.to_vec());
        }
        let m = ((u - 12) * 32 / 255) - 23;
        let mut k = m + (len - m) % (u - 4);
        if k > x {
            k = m;
        }
        let mut v = p.get(at..at + k).ok_or("bad payload")?.to_vec();
        let mut next = be32(p, at + k).ok_or("bad overflow pointer")?;
        while v.len() < len && next != 0 {
            let op = self.page(next)?;
            next = be32(op, 0).ok_or("bad overflow page")?;
            let take = (len - v.len()).min(u - 4);
            v.extend_from_slice(op.get(4..4 + take).ok_or("bad overflow page")?);
        }
        Ok(v)
    }

    /// Rows of a table as column-name maps. The INTEGER PRIMARY KEY alias gets the rowid.
    pub fn rows(&self, table: &str) -> Result<Vec<HashMap<String, Val>>, String> {
        let (root, cols) = self.tables.get(table).ok_or_else(|| format!("table {table} not found"))?;
        let raw = self.scan(*root)?;
        Ok(raw
            .into_iter()
            .map(|r| {
                let mut m = HashMap::new();
                let rowid = r[0].clone();
                for (i, c) in cols.iter().enumerate() {
                    let v = r.get(i + 1).cloned().unwrap_or(Val::Null);
                    let v = if v == Val::Null && i == 0 { rowid.clone() } else { v };
                    m.insert(c.clone(), v);
                }
                m
            })
            .collect())
    }
}

fn record(b: &[u8]) -> Result<Vec<Val>, String> {
    let (hlen, l) = varint(b, 0).ok_or("bad record")?;
    let mut types = Vec::new();
    let mut i = l;
    while i < hlen as usize {
        let (t, n) = varint(b, i).ok_or("bad record header")?;
        types.push(t);
        i += n;
    }
    let mut pos = hlen as usize;
    let mut out = Vec::new();
    for t in types {
        let (v, n) = match t {
            0 => (Val::Null, 0),
            1..=6 => {
                let n = [0, 1, 2, 3, 4, 6, 8][t as usize];
                let bytes = b.get(pos..pos + n).ok_or("bad record body")?;
                let mut x: i64 = if bytes[0] & 0x80 != 0 { -1 } else { 0 };
                for &c in bytes {
                    x = (x << 8) | c as i64;
                }
                (Val::Int(x), n)
            }
            7 => {
                let bytes = b.get(pos..pos + 8).ok_or("bad record body")?;
                (Val::Real(f64::from_be_bytes(bytes.try_into().unwrap())), 8)
            }
            8 => (Val::Int(0), 0),
            9 => (Val::Int(1), 0),
            t if t >= 12 && t % 2 == 0 => {
                let n = ((t - 12) / 2) as usize;
                (Val::Blob(b.get(pos..pos + n).ok_or("bad blob")?.to_vec()), n)
            }
            t if t >= 13 => {
                let n = ((t - 13) / 2) as usize;
                (Val::Text(String::from_utf8_lossy(b.get(pos..pos + n).ok_or("bad text")?).into_owned()), n)
            }
            _ => (Val::Null, 0),
        };
        out.push(v);
        pos += n;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn varints() {
        assert_eq!(varint(&[0x7f], 0), Some((127, 1)));
        assert_eq!(varint(&[0x81, 0x00], 0), Some((128, 2)));
    }
    #[test]
    fn create_table_columns() {
        let c = columns("CREATE TABLE \"documents\" (\n \"uuid\" varchar PRIMARY KEY NOT NULL,\n \"title\" varchar NOT NULL, \"dataStr\" text DEFAULT (''), PRIMARY KEY (a, b))");
        assert_eq!(c, vec!["uuid", "title", "dataStr"]);
    }
}
