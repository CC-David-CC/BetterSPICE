//! Hostile-file regressions for the importers (fuzz review FR2, findings F3, F4, F9): small crafted files, built here,
//! must be refused or imported with memory and time in proportion to the file, and never panic.
//! Run: cargo test -p bs-import --test hostile --release -- --nocapture
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::sync::Mutex;

struct Count;
static CUR: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);
static BIGGEST: AtomicUsize = AtomicUsize::new(0);
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        let c = CUR.fetch_add(l.size(), SeqCst) + l.size();
        PEAK.fetch_max(c, SeqCst);
        BIGGEST.fetch_max(l.size(), SeqCst);
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        CUR.fetch_sub(l.size(), SeqCst);
        System.dealloc(p, l)
    }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
        if n > l.size() {
            let c = CUR.fetch_add(n - l.size(), SeqCst) + n - l.size();
            PEAK.fetch_max(c, SeqCst);
            BIGGEST.fetch_max(n, SeqCst);
        } else {
            CUR.fetch_sub(l.size() - n, SeqCst);
        }
        System.realloc(p, l, n)
    }
}
#[global_allocator]
static A: Count = Count;
fn reset() {
    PEAK.store(CUR.load(SeqCst), SeqCst);
    BIGGEST.store(0, SeqCst);
}
fn peak_mb() -> f64 {
    PEAK.load(SeqCst) as f64 / 1048576.0
}

const LETTER: u8 = 65;
/// Peak-heap measurements share one counter: the tests of this file run one at a time.
static SERIAL: Mutex<()> = Mutex::new(());
fn opts() -> bs_import::Options {
    bs_import::Options { add_supplies: true, flat: false, schematic: None }
}

/// A v3 compound file whose directory is a chain of n nested storages (entry i's child is i+1).
fn nested_cfb(n: usize) -> Vec<u8> {
    const SS: usize = 512;
    let dir_sectors = (n + 1).div_ceil(4);
    let mut fat_sectors = 1;
    while fat_sectors * 128 < fat_sectors + dir_sectors {
        fat_sectors += 1;
    }
    assert!(fat_sectors <= 109);
    let mut f = vec![0u8; SS];
    f[..8].copy_from_slice(&bs_import::cfb::SIGNATURE);
    f[0x18..0x1A].copy_from_slice(&0x3Eu16.to_le_bytes());
    f[0x1A..0x1C].copy_from_slice(&3u16.to_le_bytes());
    f[0x1C..0x1E].copy_from_slice(&0xFFFEu16.to_le_bytes());
    f[0x1E..0x20].copy_from_slice(&9u16.to_le_bytes());
    f[0x20..0x22].copy_from_slice(&6u16.to_le_bytes());
    f[0x2C..0x30].copy_from_slice(&(fat_sectors as u32).to_le_bytes());
    f[0x30..0x34].copy_from_slice(&(fat_sectors as u32).to_le_bytes()); // the directory starts after the FAT
    f[0x38..0x3C].copy_from_slice(&4096u32.to_le_bytes());
    f[0x3C..0x40].copy_from_slice(&0xFFFF_FFFEu32.to_le_bytes());
    f[0x44..0x48].copy_from_slice(&0xFFFF_FFFEu32.to_le_bytes());
    for k in 0..109 {
        let v: u32 = if k < fat_sectors { k as u32 } else { 0xFFFF_FFFF };
        f[0x4C + 4 * k..0x50 + 4 * k].copy_from_slice(&v.to_le_bytes());
    }
    let mut fat = vec![0xFFFF_FFFFu32; fat_sectors * 128];
    for k in 0..fat_sectors {
        fat[k] = 0xFFFF_FFFD;
    }
    for k in 0..dir_sectors {
        fat[fat_sectors + k] = if k + 1 < dir_sectors { (fat_sectors + k + 1) as u32 } else { 0xFFFF_FFFE };
    }
    for v in &fat {
        f.extend(v.to_le_bytes());
    }
    for i in 0..dir_sectors * 4 {
        let mut e = vec![0u8; 128];
        e[0x44..0x48].copy_from_slice(&0xFFFF_FFFFu32.to_le_bytes());
        e[0x48..0x4C].copy_from_slice(&0xFFFF_FFFFu32.to_le_bytes());
        e[0x4C..0x50].copy_from_slice(&0xFFFF_FFFFu32.to_le_bytes());
        if i <= n {
            for k in 0..32 {
                e[2 * k] = LETTER;
            }
            e[0x40..0x42].copy_from_slice(&64u16.to_le_bytes());
            e[0x42] = if i == 0 { 5 } else { 1 };
            let child: u32 = if i < n { (i + 1) as u32 } else { 0xFFFF_FFFF };
            e[0x4C..0x50].copy_from_slice(&child.to_le_bytes());
            e[0x74..0x78].copy_from_slice(&0xFFFF_FFFEu32.to_le_bytes());
        }
        f.extend(e);
    }
    f
}

// ---- DCL bit writer (LSB first), for a Multisim container whose block unpacks past the stated total
struct Bw {
    out: Vec<u8>,
    acc: u32,
    n: u32,
}
impl Bw {
    fn bits(&mut self, v: u32, k: u32) {
        for i in 0..k {
            self.acc |= ((v >> i) & 1) << self.n;
            self.n += 1;
            if self.n == 8 {
                self.out.push(self.acc as u8);
                self.acc = 0;
                self.n = 0;
            }
        }
    }
    fn done(mut self) -> Vec<u8> {
        if self.n > 0 {
            self.out.push(self.acc as u8);
        }
        self.out
    }
}
fn dcl_run(len_out: usize) -> Vec<u8> {
    let mut w = Bw { out: vec![0, 4], acc: 0, n: 0 };
    w.bits(0, 1);
    w.bits(LETTER as u32, 8); // one literal
    let mut made = 1;
    while made < len_out {
        // match: length symbol 15 (seven 0 bits), 8 extra bits = 254 (length 518), distance symbol 0 (two 1 bits), 4 low bits 0
        w.bits(1, 1);
        w.bits(0, 7);
        w.bits(254, 8);
        w.bits(3, 2);
        w.bits(0, 4);
        made += 518;
    }
    w.bits(1, 1);
    w.bits(0, 7);
    w.bits(255, 8); // end
    w.done()
}


#[test]
fn cfb_nested_storages_cost_memory_in_proportion_to_the_file() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    // before the fix: n=6000 (757 KB) peaked at 2269 MB and took 19 s; memory grew with the square of the size
    let mut peaks = vec![];
    for n in [3000usize, 6000, 12000] {
        let f = nested_cfb(n);
        reset();
        let t = std::time::Instant::now();
        let r = bs_import::import("evil.SchDoc", &f, &bs_import::MemFiles::default(), &opts());
        let (mb, s) = (peak_mb(), t.elapsed().as_secs_f64());
        println!("CFB n={n}: file {} KB, peak heap {mb:.1} MB, {s:.2} s, ok={}", f.len() / 1024, r.is_ok());
        assert!(r.is_err(), "a chain of {n} nested storages is not an Altium file");
        assert!(mb < 4.0 * f.len() as f64 / 1048576.0 + 16.0, "peak heap {mb} MB for a {} KB file", f.len() / 1024);
        assert!(s < 5.0, "{s} s");
        peaks.push(mb);
    }
    // doubling the file must not quadruple the memory
    assert!(peaks[2] < 3.0 * peaks[1] + 4.0, "memory grew faster than the file: {peaks:?}");
}

#[test]
fn cfb_nesting_deeper_than_64_is_refused_with_a_message() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let f = nested_cfb(200);
    let d = bs_import::import("deep.SchDoc", &f, &bs_import::MemFiles::default(), &opts()).err().expect("refused");
    assert!(d.iter().any(|x| x.message.contains("nests storages too deep")), "{:?}", d.iter().map(|x| &x.message).collect::<Vec<_>>());
}

#[test]
fn multisim_block_larger_than_the_stated_total_is_refused_before_it_unpacks() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    // the header states 1000 bytes; the one block states (and would unpack to) 600 MB: before the fix 1031 MB of heap
    let un: usize = 600 << 20;
    let comp = dcl_run(un + 1024);
    let mut f = bs_import::multisim::SIG_MS.to_vec();
    f.extend(1000u32.to_le_bytes());
    f.extend(0u32.to_le_bytes());
    f.extend((un as u32).to_le_bytes());
    f.extend((comp.len() as u32).to_le_bytes());
    f.extend(&comp);
    reset();
    let held = CUR.load(SeqCst) as f64 / 1048576.0; // the test's own copies of the file
    let r = bs_import::multisim::unpack(&f);
    let mb = peak_mb() - held;
    println!("Multisim: file {} KB, header total 1000 bytes, peak heap {mb:.1} MB, result {r:?}", f.len() / 1024);
    assert!(r.unwrap_err().contains("larger than the file says"));
    assert!(mb < 1.0, "the importer allocated {mb} MB");
    // a block stating 4 GB
    let mut g = bs_import::multisim::SIG_MS.to_vec();
    g.extend(1000u32.to_le_bytes());
    g.extend(0u32.to_le_bytes());
    g.extend(0xFFFF_FFFFu32.to_le_bytes());
    g.extend((comp.len() as u32).to_le_bytes());
    g.extend(&comp);
    reset();
    let held = CUR.load(SeqCst) as f64 / 1048576.0;
    assert!(bs_import::multisim::unpack(&g).is_err());
    assert!(peak_mb() - held < 1.0);
}

#[test]
fn multisim_header_stating_a_huge_size_reserves_nothing() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    // before the fix: this 44-byte file reserved 512 MB
    let mut g = bs_import::multisim::SIG_MS.to_vec();
    g.extend((512u32 << 20).to_le_bytes());
    g.extend(0u32.to_le_bytes());
    reset();
    let r = bs_import::multisim::unpack(&g);
    println!("Multisim: file {} bytes, largest single allocation {} MB, result {r:?}", g.len(), BIGGEST.load(SeqCst) >> 20);
    assert!(r.is_err());
    assert!(BIGGEST.load(SeqCst) < 1 << 20);
    // a plausible stated size with no block still ends in a message, with a small reservation
    let mut h = bs_import::multisim::SIG_MS.to_vec();
    h.extend((100u32 << 20).to_le_bytes());
    h.extend(0u32.to_le_bytes());
    reset();
    assert!(bs_import::multisim::unpack(&h).is_err());
    assert!(BIGGEST.load(SeqCst) <= 8 << 20);
}

#[test]
fn ltspice_orientation_starting_with_a_non_ascii_character_does_not_panic() {
    let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let asy = "Version 4\nSymbolType CELL\nLINE Normal 16 16 16 96\nPIN 16 16 NONE 0\nPINATTR PinName 1\nPINATTR SpiceOrder 1\nPIN 16 96 NONE 0\nPINATTR PinName 2\nPINATTR SpiceOrder 2\nSYMATTR Prefix R\nSYMATTR InstName R\nSYMATTR Value R\n";
    let mut m = bs_import::MemFiles::default();
    m.insert("res.asy", asy.as_bytes().to_vec());
    // the review's 80-byte case, then more odd orientation tokens
    for o in ["\u{e9}0", "R", "M", "\u{2603}", "R9x", "M\u{e9}", "R90", "M270"] {
        let asc = format!("Version 4\nSHEET 1 880 680\nSYMBOL res 96 96 {o}\nSYMATTR InstName R1\nSYMATTR Value 1k\n");
        let r = bs_import::import("odd.asc", asc.as_bytes(), &m, &opts());
        println!("orientation {o:?}: ok={}", r.is_ok());
    }
}
