"""Start the real BetterSPICE exe on a private, hidden Windows desktop (CG harness).

Nothing here switches desktops (no SwitchDesktop / SetThreadDesktop), so no window can appear on the user's screen and
none can take focus. The process runs inside a job object (kill-on-close): stopping it ends exactly the processes this
harness started (the app, its WebView2 children, ngspice workers), by job and PID, never by name.

Safety guards (refuse to start otherwise):
  * the exe must carry a private Tauri identifier (default app.betterspice.cgharness, set at build time with the
    environment variable TAURI_CONFIG={"identifier":"app.betterspice.cgharness"}): the single-instance plugin derives its
    mutex and message window from the identifier, so a build with the owner's identifier would signal / focus the
    owner's window;
  * APPDATA, LOCALAPPDATA, WEBVIEW2_USER_DATA_FOLDER, TEMP, TMP, TEMP, TMP point under a scratch folder.
"""
import ctypes, ctypes.wintypes as wt, json, os, shutil, socket, time, urllib.request

K = ctypes.WinDLL('kernel32', use_last_error=True)
U = ctypes.WinDLL('user32', use_last_error=True)
K.CreateJobObjectW.restype = wt.HANDLE
K.CreateJobObjectW.argtypes = [ctypes.c_void_p, wt.LPCWSTR]
U.CreateDesktopW.restype = wt.HANDLE
U.CreateDesktopW.argtypes = [wt.LPCWSTR, wt.LPCWSTR, ctypes.c_void_p, wt.DWORD, wt.DWORD, ctypes.c_void_p]
U.CloseDesktop.argtypes = [wt.HANDLE]
K.CreateProcessW.argtypes = [wt.LPCWSTR, wt.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, wt.BOOL, wt.DWORD, ctypes.c_void_p, wt.LPCWSTR, ctypes.c_void_p, ctypes.c_void_p]
K.AssignProcessToJobObject.argtypes = [wt.HANDLE, wt.HANDLE]
K.ResumeThread.argtypes = [wt.HANDLE]
K.TerminateJobObject.argtypes = [wt.HANDLE, wt.UINT]
K.TerminateProcess.argtypes = [wt.HANDLE, wt.UINT]
K.CloseHandle.argtypes = [wt.HANDLE]
K.WaitForSingleObject.argtypes = [wt.HANDLE, wt.DWORD]
K.SetInformationJobObject.argtypes = [wt.HANDLE, ctypes.c_int, ctypes.c_void_p, wt.DWORD]
K.GetExitCodeProcess.argtypes = [wt.HANDLE, ctypes.POINTER(wt.DWORD)]


class STARTUPINFOW(ctypes.Structure):
    _fields_ = [('cb', wt.DWORD), ('lpReserved', wt.LPWSTR), ('lpDesktop', wt.LPWSTR), ('lpTitle', wt.LPWSTR),
                ('dwX', wt.DWORD), ('dwY', wt.DWORD), ('dwXSize', wt.DWORD), ('dwYSize', wt.DWORD),
                ('dwXCountChars', wt.DWORD), ('dwYCountChars', wt.DWORD), ('dwFillAttribute', wt.DWORD),
                ('dwFlags', wt.DWORD), ('wShowWindow', wt.WORD), ('cbReserved2', wt.WORD), ('lpReserved2', ctypes.c_void_p),
                ('hStdInput', wt.HANDLE), ('hStdOutput', wt.HANDLE), ('hStdError', wt.HANDLE)]


class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [('hProcess', wt.HANDLE), ('hThread', wt.HANDLE), ('dwProcessId', wt.DWORD), ('dwThreadId', wt.DWORD)]


class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [('PerProcessUserTimeLimit', ctypes.c_int64), ('PerJobUserTimeLimit', ctypes.c_int64), ('LimitFlags', wt.DWORD),
                ('MinimumWorkingSetSize', ctypes.c_size_t), ('MaximumWorkingSetSize', ctypes.c_size_t), ('ActiveProcessLimit', wt.DWORD),
                ('Affinity', ctypes.c_size_t), ('PriorityClass', wt.DWORD), ('SchedulingClass', wt.DWORD)]


class IO_COUNTERS(ctypes.Structure):
    _fields_ = [(n, ctypes.c_uint64) for n in ('r', 'w', 'o', 'rb', 'wb', 'ob')]


class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [('Basic', JOBOBJECT_BASIC_LIMIT_INFORMATION), ('Io', IO_COUNTERS), ('ProcessMemoryLimit', ctypes.c_size_t),
                ('JobMemoryLimit', ctypes.c_size_t), ('PeakProcessMemoryUsed', ctypes.c_size_t), ('PeakJobMemoryUsed', ctypes.c_size_t)]


CREATE_SUSPENDED = 0x4
CREATE_UNICODE_ENVIRONMENT = 0x400
CREATE_BREAKAWAY_FROM_JOB = 0x01000000
JOB_KILL_ON_CLOSE = 0x2000
JobObjectExtendedLimitInformation = 9
GENERIC_ALL = 0x10000000
DEFAULT_IDENTIFIER = 'app.betterspice.cgharness'


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def check_exe(exe, identifier=DEFAULT_IDENTIFIER):
    exe = os.path.abspath(exe)
    if not os.path.isfile(exe):
        raise SystemExit(f'real-exe: {exe} not found')
    owner = os.path.normcase(os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'target', 'release')))
    if os.path.normcase(os.path.dirname(exe)) == owner:
        raise SystemExit("real-exe: refusing to start an exe from target/release (the owner's app)")
    with open(exe, 'rb') as f:
        data = f.read()
    if identifier.encode() not in data and identifier.encode('utf-16-le') not in data:
        raise SystemExit(f'real-exe: {exe} does not carry the private identifier {identifier}; a build with the default '
                         "identifier would signal the owner's running app (single instance). Build with TAURI_CONFIG set to "
                         '{"identifier":"%s"}.' % identifier)
    return exe


class RealExe:
    """with RealExe(exe, scratch) as app: app.cdp -> 'http://127.0.0.1:<port>'; app.stop() kills the whole job."""

    def __init__(self, exe, scratch, port=None, env=None, examples=None, identifier=DEFAULT_IDENTIFIER, seed=None, ready_timeout=90, args=''):
        self.exe = check_exe(exe, identifier)
        self.scratch = os.path.abspath(scratch)
        self.port = port or free_port()
        self.agent_port = free_port()
        while self.agent_port == self.port:
            self.agent_port = free_port()
        self.extra_env = env or {}
        self.examples = examples
        self.seed = seed          # dir copied into APPDATA/BetterSPICE before the start (damaged settings tests)
        self.ready_timeout = ready_timeout
        self.args = args
        self.pid = None
        self.job = None
        self.hproc = None
        self.desk = None
        self.cdp = f'http://127.0.0.1:{self.port}'

    def env_block(self):
        s = self.scratch
        home = {k: os.path.join(s, k.lower()) for k in ('APPDATA', 'LOCALAPPDATA', 'WEBVIEW2_USER_DATA_FOLDER', 'TEMP')}
        for d in home.values():
            os.makedirs(d, exist_ok=True)
        e = dict(os.environ)
        e.update(home)
        e['TMP'] = home['TEMP']
        e['TMPDIR'] = home['TEMP']
        # USERPROFILE is NOT redirected: with it moved, WebView2 / Chrome never open their remote debugging port (bisected, CG)
        # the app's control API gets a free port of its own, never 1: BSPICE_PORT=1 is how headless bspice runs (the CLI and
        # node tests) say "no window"; an exe on port 1 took their requests ("refused the connection: Not authenticated",
        # HX3 round 2). A caller's --env BSPICE_PORT=1 is moved the same way. The port is self.agent_port (BS_AGENT_PORT).
        e['BSPICE_PORT'] = str(self.agent_port)
        # the agent token lives under the user profile, which is not redirected here: a scratch file instead
        e['BSPICE_AGENT_TOKEN'] = os.path.join(s, 'agent-token')
        e['BSPICE_PSPICE'] = 'off'
        e['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = f'--remote-debugging-port={self.port}'
        if self.examples:
            e['BSPICE_EXAMPLES'] = self.examples
        e.update(self.extra_env)
        if e.get('BSPICE_PORT', '').strip() in ('', '1'):
            e['BSPICE_PORT'] = str(self.agent_port)
        self.agent_port = int(e['BSPICE_PORT']) if e['BSPICE_PORT'].isdigit() else self.agent_port
        self.paths = home
        return e

    def start(self):
        e = self.env_block()
        if self.seed:
            shutil.copytree(self.seed, os.path.join(self.paths['APPDATA'], 'BetterSPICE'), dirs_exist_ok=True)
        self.t0_ms = int(time.time() * 1000)  # for start-time tests (BS_T0)
        try:
            self._launch(e)
        except BaseException:
            self.stop()
            raise
        return self

    def _launch(self, e):
        # the job: everything the app starts dies with it
        self.job = K.CreateJobObjectW(None, None)
        info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.Basic.LimitFlags = JOB_KILL_ON_CLOSE
        if not K.SetInformationJobObject(self.job, JobObjectExtendedLimitInformation, ctypes.byref(info), ctypes.sizeof(info)):
            raise OSError(ctypes.get_last_error(), 'SetInformationJobObject')
        # the private desktop: never switched to
        name = f'bspice_cg_{os.getpid()}_{int(time.time())}'
        self.desk = U.CreateDesktopW(name, None, None, 0, GENERIC_ALL, None)
        if not self.desk:
            raise OSError(ctypes.get_last_error(), 'CreateDesktopW')
        self.desk_name = name
        block = ''.join(f'{k}={v}\0' for k, v in sorted(e.items(), key=lambda kv: kv[0].upper())) + '\0'
        envbuf = ctypes.create_unicode_buffer(block, len(block))
        si = STARTUPINFOW()
        si.cb = ctypes.sizeof(si)
        si.lpDesktop = name
        pi = PROCESS_INFORMATION()
        cmd = ctypes.create_unicode_buffer(f'"{self.exe}" {self.args}'.strip())
        ok = False
        for extra in (CREATE_BREAKAWAY_FROM_JOB, 0):
            ok = K.CreateProcessW(self.exe, cmd, None, None, False, CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | extra,
                                  envbuf, os.path.dirname(self.exe), ctypes.byref(si), ctypes.byref(pi))
            if ok:
                break
        if not ok:
            raise OSError(ctypes.get_last_error(), 'CreateProcessW')
        self.pid = pi.dwProcessId
        self.hproc = pi.hProcess
        if not K.AssignProcessToJobObject(self.job, pi.hProcess):
            err = ctypes.get_last_error()
            K.TerminateProcess(pi.hProcess, 1)
            raise OSError(err, 'AssignProcessToJobObject')
        K.ResumeThread(pi.hThread)
        K.CloseHandle(pi.hThread)
        t0 = time.time()
        while time.time() - t0 < self.ready_timeout:
            if not self.alive():
                raise SystemExit('real-exe: the app exited before its debug port opened (exit %s)' % self.exit_code())
            try:
                with urllib.request.urlopen(self.cdp + '/json/version', timeout=2) as r:
                    self.version = json.load(r)
                    return
            except Exception:
                time.sleep(0.5)
        raise SystemExit(f'real-exe: no debug port on {self.port} after {self.ready_timeout}s')

    def alive(self):
        return self.hproc is not None and self.exit_code() == 259  # STILL_ACTIVE

    def exit_code(self):
        c = wt.DWORD()
        K.GetExitCodeProcess(self.hproc, ctypes.byref(c))
        return c.value

    def targets(self):
        with urllib.request.urlopen(self.cdp + '/json/list', timeout=5) as r:
            return json.load(r)

    def stop(self):
        """Kill the job (the app and all its children), close the desktop. Safe to call twice."""
        if self.job:
            K.TerminateJobObject(self.job, 1)
            K.CloseHandle(self.job)
            self.job = None
        if self.hproc:
            K.WaitForSingleObject(self.hproc, 10000)
            K.CloseHandle(self.hproc)
            self.hproc = None
        if self.desk:
            time.sleep(0.5)
            U.CloseDesktop(self.desk)
            self.desk = None

    def __enter__(self):
        return self.start()

    def __exit__(self, *a):
        self.stop()
