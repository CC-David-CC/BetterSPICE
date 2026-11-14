//! Keys another program on this PC holds as a global hotkey (Windows RegisterHotKey). Windows hands such a key to that
//! program and no window ever sees it: a graphics driver's recording keys (Ctrl+Shift+C, S, G, M on AMD Radeon
//! Software's defaults) silently took Calculators, Save as, Generate report and Quick model from the app.
//!
//! `held(keys)` probes each key in the app's hotkey form ("Ctrl+Shift+C", "Alt+3", "F5", "Shift+]") from a hidden
//! message-only window on its own thread: RegisterHotKey with MOD_NOREPEAT, and UnregisterHotKey at once when it worked.
//! It failing with ERROR_HOTKEY_ALREADY_REGISTERED means another program holds the key. Only keys a global hotkey can
//! sensibly be are probed (with Ctrl, Alt or Win, or a function key): a plain letter is never registered, even for a
//! moment, so typing in another program cannot lose a key to the probe. Plain F12 is skipped (Windows keeps it for the
//! debugger, it fails for every program). On macOS and Linux nothing is held.
//!
//! Test hook: `BSPICE_TEST_HELD_KEYS` (comma separated, e.g. "Ctrl+Shift+C,Ctrl+Shift+S") reports those keys as held
//! too, on every OS, for UI tests on a machine where no program holds them.
//!
//! No dependencies (the few user32 calls are declared here), so `rustc --test src/hotkeys.rs` runs the tests alone.

/// MOD_ALT, MOD_CONTROL, MOD_SHIFT, MOD_WIN as RegisterHotKey wants them
const ALT: u32 = 1;
const CTRL: u32 = 2;
const SHIFT: u32 = 4;
const WIN: u32 = 8;

/// A key in the app's hotkey form to (modifiers, virtual-key code). None for a key that cannot be a global hotkey here.
pub fn parse(key: &str) -> Option<(u32, u32)> {
    let parts: Vec<&str> = key.split('+').map(str::trim).collect();
    // "Ctrl++" (the plus key): the last part is empty
    let (mods_s, k) = if key.trim_end().ends_with("++") { (&parts[..parts.len() - 2], "+") } else { (&parts[..parts.len() - 1], *parts.last()?) };
    let mut mods = 0;
    for m in mods_s {
        mods |= match m.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => CTRL,
            "alt" => ALT,
            "shift" => SHIFT,
            "win" | "meta" | "cmd" => WIN,
            _ => return None,
        };
    }
    let (extra, vk) = vk_of(k)?;
    Some((mods | extra, vk))
}

/// The virtual-key code of a key name (US layout for punctuation; a shifted symbol brings its Shift).
fn vk_of(k: &str) -> Option<(u32, u32)> {
    let b = k.as_bytes();
    if b.len() == 1 {
        let c = b[0].to_ascii_uppercase();
        if c.is_ascii_uppercase() || c.is_ascii_digit() {
            return Some((0, c as u32));
        }
        let plain = |vk| Some((0, vk));
        let shifted = |vk| Some((SHIFT, vk));
        return match b[0] {
            b'=' => plain(0xBB),
            b'+' => shifted(0xBB),
            b'-' => plain(0xBD),
            b'_' => shifted(0xBD),
            b'[' => plain(0xDB),
            b'{' => shifted(0xDB),
            b']' => plain(0xDD),
            b'}' => shifted(0xDD),
            b'/' => plain(0xBF),
            b'?' => shifted(0xBF),
            b'.' => plain(0xBE),
            b'>' => shifted(0xBE),
            b',' => plain(0xBC),
            b'<' => shifted(0xBC),
            b';' => plain(0xBA),
            b':' => shifted(0xBA),
            b'\'' => plain(0xDE),
            b'"' => shifted(0xDE),
            b'\\' => plain(0xDC),
            b'|' => shifted(0xDC),
            b'`' => plain(0xC0),
            b'~' => shifted(0xC0),
            _ => None,
        };
    }
    if let Some(n) = k.strip_prefix(['F', 'f']).and_then(|n| n.parse::<u32>().ok()) {
        return (1..=24).contains(&n).then_some((0, 0x6F + n));
    }
    let vk = match k.to_ascii_lowercase().as_str() {
        "space" => 0x20,
        "tab" => 0x09,
        "backspace" => 0x08,
        "del" | "delete" => 0x2E,
        "ins" | "insert" => 0x2D,
        "esc" | "escape" => 0x1B,
        "enter" | "return" => 0x0D,
        "home" => 0x24,
        "end" => 0x23,
        "pageup" => 0x21,
        "pagedown" => 0x22,
        "left" => 0x25,
        "up" => 0x26,
        "right" => 0x27,
        "down" => 0x28,
        _ => return None,
    };
    Some((0, vk))
}

/// Whether a key is probed at all: with Ctrl, Alt or Win, or a function key (not plain F12).
pub fn probed(mods: u32, vk: u32) -> bool {
    let fkey = (0x70..=0x87).contains(&vk);
    (mods & (CTRL | ALT | WIN) != 0 || fkey) && !(mods == 0 && vk == 0x7B)
}

/// The keys of `keys` that the test hook (`BSPICE_TEST_HELD_KEYS`, comma separated) says are held.
pub fn injected(keys: &[String], hook: Option<&str>) -> Vec<String> {
    let Some(h) = hook else { return Vec::new() };
    let norm = |s: &str| parse(s);
    let set: Vec<Option<(u32, u32)>> = h.split(',').map(str::trim).filter(|s| !s.is_empty()).map(norm).collect();
    keys.iter().filter(|k| norm(k).is_some() && set.contains(&norm(k))).cloned().collect()
}

/// The keys of `keys` another program holds (each key once, in the order given), plus those the test hook names.
pub fn held(keys: &[String]) -> Vec<String> {
    let mut out = probe(keys);
    for k in injected(keys, std::env::var("BSPICE_TEST_HELD_KEYS").ok().as_deref()) {
        if !out.contains(&k) {
            out.push(k);
        }
    }
    let mut seen = Vec::new();
    out.retain(|k| {
        let p = parse(k);
        let fresh = !seen.contains(&p);
        seen.push(p);
        fresh
    });
    out
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    pub type Hwnd = *mut c_void;
    #[link(name = "user32")]
    extern "system" {
        pub fn RegisterHotKey(hwnd: Hwnd, id: i32, mods: u32, vk: u32) -> i32;
        pub fn UnregisterHotKey(hwnd: Hwnd, id: i32) -> i32;
        pub fn CreateWindowExW(ex: u32, class: *const u16, name: *const u16, style: u32, x: i32, y: i32, w: i32, h: i32, parent: Hwnd, menu: *mut c_void, inst: *mut c_void, param: *mut c_void) -> Hwnd;
        pub fn DestroyWindow(hwnd: Hwnd) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        pub fn GetLastError() -> u32;
    }
    /// HWND_MESSAGE: the parent of a message-only window (never shown, no input, not enumerated)
    pub const HWND_MESSAGE: Hwnd = -3isize as Hwnd;
    pub const MOD_NOREPEAT: u32 = 0x4000;
    pub const ERROR_HOTKEY_ALREADY_REGISTERED: u32 = 1409;
}

#[cfg(windows)]
fn probe(keys: &[String]) -> Vec<String> {
    let keys = keys.to_vec();
    // its own thread: the message-only window and its hotkeys belong to the thread that made them, and end with it
    std::thread::spawn(move || {
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let hwnd = unsafe { win::CreateWindowExW(0, class.as_ptr(), std::ptr::null(), 0, 0, 0, 0, 0, win::HWND_MESSAGE, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut()) };
        let mut out = Vec::new();
        for k in &keys {
            let Some((mods, vk)) = parse(k) else { continue };
            if !probed(mods, vk) {
                continue;
            }
            const ID: i32 = 0xB5C1;
            if unsafe { win::RegisterHotKey(hwnd, ID, mods | win::MOD_NOREPEAT, vk) } != 0 {
                unsafe { win::UnregisterHotKey(hwnd, ID) };
            } else if unsafe { win::GetLastError() } == win::ERROR_HOTKEY_ALREADY_REGISTERED {
                out.push(k.clone());
            }
        }
        if !hwnd.is_null() {
            unsafe { win::DestroyWindow(hwnd) };
        }
        out
    })
    .join()
    .unwrap_or_default()
}

#[cfg(not(windows))]
fn probe(_keys: &[String]) -> Vec<String> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    const S: fn(&str) -> String = |s| s.to_string();

    #[test]
    fn keys_in_the_app_form_parse() {
        assert_eq!(parse("Ctrl+Shift+C"), Some((CTRL | SHIFT, 0x43)));
        assert_eq!(parse("Ctrl+Alt+L"), Some((CTRL | ALT, 0x4C)));
        assert_eq!(parse("Alt+3"), Some((ALT, 0x33)));
        assert_eq!(parse("F5"), Some((0, 0x74)));
        assert_eq!(parse("Ctrl+F6"), Some((CTRL, 0x75)));
        assert_eq!(parse("Ctrl+="), Some((CTRL, 0xBB)));
        assert_eq!(parse("Ctrl+-"), Some((CTRL, 0xBD)));
        assert_eq!(parse("Ctrl++"), Some((CTRL | SHIFT, 0xBB)));
        assert_eq!(parse("Shift+]"), Some((SHIFT, 0xDD)));
        assert_eq!(parse("?"), Some((SHIFT, 0xBF)));
        assert_eq!(parse("Ctrl+Shift+Backspace"), Some((CTRL | SHIFT, 0x08)));
        assert_eq!(parse("Ctrl+Shift+Tab"), Some((CTRL | SHIFT, 0x09)));
        assert_eq!(parse("Del"), Some((0, 0x2E)));
        assert_eq!(parse("Hyper+C"), None);
        assert_eq!(parse("Ctrl+Wheel"), None);
        assert_eq!(parse(""), None);
    }

    #[test]
    fn only_global_hotkey_shapes_are_probed() {
        let p = |k: &str| parse(k).map(|(m, v)| probed(m, v)).unwrap_or(false);
        assert!(p("Ctrl+Shift+C") && p("Alt+1") && p("Ctrl+K") && p("F5") && p("Ctrl+F12"));
        // typing keys are never registered, not even for a moment; F12 alone is the debugger's
        assert!(!p("E") && !p("Shift+E") && !p("Space") && !p("Esc") && !p("?") && !p("F12"));
    }

    #[test]
    fn the_test_hook_names_held_keys_in_any_spelling() {
        let keys = vec![S("Ctrl+Shift+C"), S("Ctrl+K"), S("Ctrl+Shift+S")];
        assert_eq!(injected(&keys, Some("ctrl+shift+c, Ctrl+Shift+S")), vec![S("Ctrl+Shift+C"), S("Ctrl+Shift+S")]);
        assert!(injected(&keys, None).is_empty());
        assert!(injected(&keys, Some("")).is_empty());
    }

    /// Another program's global hotkey, played by another thread of this test: the probe reports it, a free key is
    /// not reported, and the probe leaves nothing registered behind.
    #[cfg(windows)]
    #[test]
    fn a_key_held_elsewhere_is_reported_and_free_keys_stay_free() {
        use std::sync::mpsc;
        let (held_tx, held_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel::<()>();
        // Ctrl+Alt+Shift+F22 / F21: keys no program on a normal PC holds
        let other = std::thread::spawn(move || {
            let ok = unsafe { win::RegisterHotKey(std::ptr::null_mut(), 7, CTRL | ALT | SHIFT | win::MOD_NOREPEAT, 0x6F + 22) } != 0;
            held_tx.send(ok).unwrap();
            done_rx.recv().unwrap();
            unsafe { win::UnregisterHotKey(std::ptr::null_mut(), 7) };
        });
        assert!(held_rx.recv().unwrap(), "the stand-in program could not take Ctrl+Alt+Shift+F22");
        let keys = vec![S("Ctrl+Alt+Shift+F22"), S("Ctrl+Alt+Shift+F21")];
        assert_eq!(probe(&keys), vec![S("Ctrl+Alt+Shift+F22")]);
        done_tx.send(()).unwrap();
        other.join().unwrap();
        assert!(probe(&keys).is_empty(), "free again once the other program let it go");
        // the probe unregistered what it took: this thread can register both keys now
        for (id, vk) in [(8, 0x6F + 22), (9, 0x6F + 21)] {
            assert!(unsafe { win::RegisterHotKey(std::ptr::null_mut(), id, CTRL | ALT | SHIFT | win::MOD_NOREPEAT, vk) } != 0);
            unsafe { win::UnregisterHotKey(std::ptr::null_mut(), id) };
        }
    }
}
