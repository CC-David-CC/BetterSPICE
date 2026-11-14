"""Deliver a real Windows key press to the WebView2 of a test app started by tools/qa/real-exe.py (hidden desktop).

  python tools/qa/real_keys.py <app pid> <desktop name> ctrl+shift+c [--hold-ms 250] [--list]

CDP input (puppeteer page.keyboard) goes straight to the renderer and skips WebView2's own key handling (browser
accelerator keys such as Ctrl+Shift+C, F5, Ctrl+F). This posts WM_KEYDOWN / WM_KEYUP to the Chrome_RenderWidgetHostHWND
of the app's msedgewebview2.exe, the window the browser process reads keyboard input from, with the modifier keys held in
the key state of that window's thread (AttachThreadInput + SetKeyboardState; Chromium reads Ctrl / Shift / Alt with
GetKeyState). No SendInput: nothing reaches the input desktop or the owner's screen. Only this helper's own thread is
put on the hidden desktop (SetThreadDesktop); the desktop is never switched to.
"""
import ctypes, ctypes.wintypes as wt, sys, time

U = ctypes.WinDLL('user32', use_last_error=True)
K = ctypes.WinDLL('kernel32', use_last_error=True)
WNDENUMPROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
U.OpenDesktopW.restype = wt.HANDLE
U.OpenDesktopW.argtypes = [wt.LPCWSTR, wt.DWORD, wt.BOOL, wt.DWORD]
U.EnumDesktopWindows.argtypes = [wt.HANDLE, WNDENUMPROC, wt.LPARAM]
U.EnumChildWindows.argtypes = [wt.HWND, WNDENUMPROC, wt.LPARAM]
U.GetClassNameW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
U.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
U.GetWindowThreadProcessId.restype = wt.DWORD
U.SetThreadDesktop.argtypes = [wt.HANDLE]
U.AttachThreadInput.argtypes = [wt.DWORD, wt.DWORD, wt.BOOL]
U.GetKeyboardState.argtypes = [ctypes.c_void_p]
U.SetKeyboardState.argtypes = [ctypes.c_void_p]
U.PostMessageW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
U.MapVirtualKeyW.argtypes = [wt.UINT, wt.UINT]
U.IsWindowVisible.argtypes = [wt.HWND]
K.CreateToolhelp32Snapshot.restype = wt.HANDLE
K.CreateToolhelp32Snapshot.argtypes = [wt.DWORD, wt.DWORD]


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [('dwSize', wt.DWORD), ('cntUsage', wt.DWORD), ('th32ProcessID', wt.DWORD), ('th32DefaultHeapID', ctypes.c_size_t),
                ('th32ModuleID', wt.DWORD), ('cntThreads', wt.DWORD), ('th32ParentProcessID', wt.DWORD), ('pcPriClassBase', ctypes.c_long),
                ('dwFlags', wt.DWORD), ('szExeFile', ctypes.c_wchar * 260)]


K.Process32FirstW.argtypes = [wt.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
K.Process32NextW.argtypes = [wt.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]

WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP = 0x100, 0x101, 0x104, 0x105
VK = {'ctrl': 0x11, 'shift': 0x10, 'alt': 0x12}
VK_SIDE = {'ctrl': 0xA2, 'shift': 0xA0, 'alt': 0xA4}  # left-hand keys
NAMED = {**{f'f{i}': 0x6F + i for i in range(1, 13)}, 'enter': 0x0D, 'esc': 0x1B, 'tab': 0x09, 'space': 0x20, 'backspace': 0x08,
         'delete': 0x2E, 'plus': 0xBB, 'equals': 0xBB, 'minus': 0xBD, 'lbracket': 0xDB, 'rbracket': 0xDD, 'slash': 0xBF, 'period': 0xBE}


def descendants(pid):
    snap = K.CreateToolhelp32Snapshot(0x2, 0)
    e = PROCESSENTRY32W()
    e.dwSize = ctypes.sizeof(e)
    kids, names = {}, {}
    ok = K.Process32FirstW(snap, ctypes.byref(e))
    while ok:
        kids.setdefault(e.th32ParentProcessID, []).append(e.th32ProcessID)
        names[e.th32ProcessID] = e.szExeFile
        ok = K.Process32NextW(snap, ctypes.byref(e))
    K.CloseHandle(snap)
    out, todo = set(), [pid]
    while todo:
        p = todo.pop()
        if p in out:
            continue
        out.add(p)
        todo.extend(kids.get(p, []))
    return out, names


def windows(desk, pids):
    found = []

    def cls(h):
        b = ctypes.create_unicode_buffer(256)
        U.GetClassNameW(h, b, 256)
        return b.value

    def child(h, _):
        p = wt.DWORD()
        U.GetWindowThreadProcessId(h, ctypes.byref(p))
        if p.value in pids:
            found.append((h, cls(h), p.value, bool(U.IsWindowVisible(h))))
        return True

    def top(h, _):
        child(h, 0)
        U.EnumChildWindows(h, WNDENUMPROC(child), 0)
        return True

    U.EnumDesktopWindows(desk, WNDENUMPROC(top), 0)
    return found


def lparam(vk, up):
    scan = U.MapVirtualKeyW(vk, 0)
    lp = 1 | (scan << 16)
    if up:
        lp |= (1 << 30) | (1 << 31)
    return lp


def main():
    a = sys.argv[1:]
    pid, desk_name, combo = int(a[0]), a[1], a[2].lower()
    hold = int(a[a.index('--hold-ms') + 1]) / 1000 if '--hold-ms' in a else 0.25
    pids, names = descendants(pid)
    desk = U.OpenDesktopW(desk_name, 0, False, 0x10000000)  # GENERIC_ALL
    if not desk:
        raise SystemExit(f'real_keys: OpenDesktop {desk_name} failed ({ctypes.get_last_error()})')
    wins = windows(desk, pids)
    if '--list' in a:
        for h, c, p, vis in wins:
            print(f'{h:#x} {c} pid {p} {names.get(p)} visible={vis}')
    if combo == 'none':
        return
    rw = sorted([w for w in wins if w[1] == 'Chrome_RenderWidgetHostHWND'], key=lambda w: not w[3])  # the shown one first
    if not rw:
        raise SystemExit('real_keys: no Chrome_RenderWidgetHostHWND among the app windows')
    hwnd = rw[0][0]
    tid = U.GetWindowThreadProcessId(hwnd, None)
    # this helper's thread joins the hidden desktop (it has no windows); input queues attach only on one desktop
    if not U.SetThreadDesktop(desk):
        raise SystemExit(f'real_keys: SetThreadDesktop failed ({ctypes.get_last_error()})')
    me = K.GetCurrentThreadId()
    if not U.AttachThreadInput(me, tid, True):
        raise SystemExit(f'real_keys: AttachThreadInput failed ({ctypes.get_last_error()})')
    try:
        parts = combo.split('+')
        mods, key = [m for m in parts[:-1]], parts[-1]
        vk = NAMED.get(key) or ord(key.upper())
        alt = 'alt' in mods
        down, upm = (WM_SYSKEYDOWN, WM_SYSKEYUP) if alt else (WM_KEYDOWN, WM_KEYUP)
        st = (ctypes.c_ubyte * 256)()
        U.GetKeyboardState(st)
        for m in mods:
            st[VK[m]] = 0x80
            st[VK_SIDE[m]] = 0x80
        U.SetKeyboardState(st)
        for m in mods:
            U.PostMessageW(hwnd, down, VK[m], lparam(VK[m], False))
        U.PostMessageW(hwnd, down, vk, lparam(vk, False))
        time.sleep(hold)
        U.PostMessageW(hwnd, upm, vk, lparam(vk, True))
        time.sleep(0.05)
        for m in reversed(mods):
            U.PostMessageW(hwnd, upm if m == 'alt' else WM_KEYUP, VK[m], lparam(VK[m], True))
        time.sleep(hold)
        for m in mods:
            st[VK[m]] = 0
            st[VK_SIDE[m]] = 0
        U.SetKeyboardState(st)
        print(f'real_keys: {combo} posted to {hwnd:#x} (thread {tid}, {names.get(rw[0][2])})')
    finally:
        U.AttachThreadInput(me, tid, False)


if __name__ == '__main__':
    main()
