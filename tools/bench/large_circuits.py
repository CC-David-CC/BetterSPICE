#!/usr/bin/env python3
"""Measure one analysis per circuit in bspice (its own engine) and in ngspice, side by side.

For every circuit below this script runs the same workload twice:

  a) `bspice op|tran|ac <file.bsc> ... --out result.json`      (the circuit as drawn, own engine)
  b) `bspice export-spice <file.bsc> -o deck.cir` once, then
     `bspice ngspice deck.cir --analysis "<card>" --out result.json`  (the same deck in ngspice)

one warm-up run each, then `--runs` timed runs each (median). The set has 18 circuits: 12 small and
medium example/verification circuits (13-51 schematic nets) and 6 large ones (168 to 20,001 netlist
nodes): the biggest example with a complete deck, generated resistor chains, an RC ladder and a mesh
(written as normal .bsc files, so both routes get the same circuit).

It also reports the largest difference of the circuit's main signal between the two engines, so a fast
but wrong answer is visible. For the circuits whose waveforms switch, an edge-aware check follows the raw
maximum: the number of edges, how many ns each edge moves, the level difference once the native trace is
shifted by the median edge delay (measured between edges, where the signal is settled), and how far each
engine's own answer moves when its step is refined. It refuses to time anything while a build runs (any
cargo.exe / rustc.exe) or while less than `--min-free-gb` of RAM is free: a build next to a timing makes
the number invalid. Another worker's simulator process is recorded in the load data (`sims`) but is not a
build; it takes at most one thread and does not make the number invalid.

The result is written as JSON (machine, source/executable stamp, load, every run, medians, differences,
edge checks); a markdown table is printed as well, and `--plot` writes a log-log SVG of time against
netlist nodes for both engines. `--out` defaults to `target/bench/large_circuits.json`; the folder is
created. The headline ratio is solver against solver: bspice run / ngspice run; route (b) total (the export
median plus the ngspice run) is kept as its own column, so the fixed export cost is visible too.

Usage:
  python tools/bench/large_circuits.py [--bspice PATH] [--out FILE] [--runs 5] [--only TEXT]
                                       [--timeout SEC] [--min-free-gb 6] [--keep] [--no-guard]
                                       [--plot FILE] [--resume] [--source-commit SHA]

`--bspice` defaults to `BSPICE_BIN`, else `<repo>/target/release/bspice.exe`. The ngspice library and
the vendor model folder are taken from the environment (`BSPICE_NGSPICE`, `BSPICE_MODELS`), exactly as
`bspice` itself takes them; this script never hard-codes a path and records whether `BSPICE_MODELS` was
set (`models_env`) because the vendor-model circuits need it. `--keep` keeps the temporary decks and
results (printed at the end); `--no-guard` skips the quiet-machine check (the JSON then says so);
`--resume` keeps the circuits already measured in `--out` and runs only the missing ones (a set measured
with a different `--runs` starts fresh, so one row's median always comes from the stated run count);
`--source-commit` is stamped into the JSON and into every row (default `BSPICE_SOURCE`).
"""

import argparse
import ctypes
import hashlib
import json
import math
import os
import platform
import statistics
import subprocess
import sys
import tempfile
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))

# One entry per circuit: the file, the size/kind it stands for, the one analysis measured, its settings
# and the main output signal. The settings come from the circuit's saved Simulate/Analysis settings; they
# are written out here so every run of this script measures exactly the same workload.
CIRCUITS = [
    dict(name='rc-ladder-50', file='verification/circuits/rc_ladder50.bsc', kind='linear',
         analysis='ac', ac=dict(source='V1', fstart='1k', fstop='100meg', ppd=20), signal='V(N50)'),
    dict(name='offline-flyback-uc3843', file='examples/vendor-chip-regulators/offline-flyback-uc3843-230vac-12v.bsc',
         kind='vendor model', analysis='tran', tran=dict(stop='2m', max_step='200n'), signal='V(OUT)'),
    dict(name='jk-ripple-counter', file='examples/latches-and-flip-flops/jk-ripple-counter.bsc',
         kind='digital/mixed', analysis='tran', tran=dict(stop='10m', max_step='4u'), signal='V(Q1)'),
    dict(name='pga-instrumentation', file='examples/op-amp-circuits/programmable-gain-instrumentation-amplifier.bsc',
         kind='linear', analysis='op', signal='V(OUT)'),
    dict(name='phase-shift-full-bridge-deadtime', file='examples/power-and-drives/phase-shift-full-bridge-two-deadtime-blocks.bsc',
         kind='switching converter', analysis='tran', tran=dict(stop='300u', max_step='20n'), signal='V(SWB)',
         edges=True, fine_step='5n'),
    dict(name='half-bridge-dead-time', file='examples/power-and-drives/half-bridge-dead-time-shoot-through.bsc',
         kind='switching converter', analysis='tran', tran=dict(stop='24u', max_step='2n'), signal='V(SW2)'),
    dict(name='pipeline-adc', file='examples/discrete-data-converters/pipeline-adc-three-1p5bit-stages.bsc',
         kind='digital/mixed', analysis='tran', tran=dict(stop='4m', max_step='20u'), signal='V(DN2)'),
    dict(name='dlatch-bus-hold-port', file='examples/latches-and-flip-flops/dlatch-bus-hold-port.bsc',
         kind='digital/mixed', analysis='tran', tran=dict(stop='3.2m', max_step='4u'), signal='V(P2)',
         edges=True, fine_step='1u'),
    dict(name='full-bridge-center-tapped', file='examples/transformers/full-bridge-center-tapped-secondary.bsc',
         kind='switching converter', analysis='tran', tran=dict(stop='1.5m', max_step='100n'), signal='V(OUT)'),
    dict(name='three-phase-inverter', file='examples/power-and-drives/three-phase-inverter-six-step.bsc',
         kind='switching converter', analysis='tran', tran=dict(stop='6m', max_step='1u'), signal='V(STAR)',
         edges=True, fine_step='250n'),
    dict(name='bessel-vs-butterworth', file='examples/filters/bessel-vs-butterworth-4th-order-low-pass-step-overshoot.bsc',
         kind='linear', analysis='tran', tran=dict(stop='20m', max_step='10u'), signal='V(BESSEL)'),
    dict(name='johnson-counter-4stage', file='examples/counters-and-registers/johnson-counter-4stage.bsc',
         kind='digital/mixed', analysis='tran', tran=dict(stop='16m', max_step='10u'), signal='V(Q3)'),
    # Large cases: the biggest examples whose exported deck is complete, then generated chains and a mesh.
    # Their size is the netlist node count (deck nodes), which for a lumped transmission line is much larger
    # than the schematic net count.
    dict(name='long-coax-cable', group='large', file='examples/transmission-lines/long-coax-cable.bsc',
         kind='transmission line', analysis='tran', tran=dict(stop='1.2u', max_step='1n'),
         signal='V(END_MATCHED)', edges=True, fine_step='250p'),
    dict(name='chain-1000', group='large', gen=dict(kind='chain', n=1000), kind='generated ladder', analysis='op',
         signal='V(OUT)'),
    dict(name='chain-5000', group='large', gen=dict(kind='chain', n=5000), kind='generated ladder', analysis='op',
         signal='V(OUT)'),
    dict(name='chain-20000', group='large', gen=dict(kind='chain', n=20000), kind='generated ladder', analysis='op',
         signal='V(OUT)'),
    dict(name='ladder-10000', group='large', gen=dict(kind='ladder', n=10000), kind='generated ladder', analysis='op',
         signal='V(OUT)'),
    dict(name='mesh-64', group='large', gen=dict(kind='mesh', n=64), kind='generated mesh', analysis='op',
         signal='V(OUT)'),
]

BUILD_PROCS = ('cargo.exe', 'rustc.exe', 'ngspice.exe', 'bspice.exe')
SIM_PROCS = ('ngspice.exe', 'bspice.exe')


# ---------------------------------------------------------------- machine and load


def _mem_status():
    """(total bytes, available bytes) on Windows; (0, 0) elsewhere."""
    class MEMORYSTATUSEX(ctypes.Structure):
        _fields_ = [('dwLength', ctypes.c_ulong), ('dwMemoryLoad', ctypes.c_ulong),
                    ('ullTotalPhys', ctypes.c_ulonglong), ('ullAvailPhys', ctypes.c_ulonglong),
                    ('ullTotalPageFile', ctypes.c_ulonglong), ('ullAvailPageFile', ctypes.c_ulonglong),
                    ('ullTotalVirtual', ctypes.c_ulonglong), ('ullAvailVirtual', ctypes.c_ulonglong),
                    ('ullAvailExtendedVirtual', ctypes.c_ulonglong)]

    s = MEMORYSTATUSEX()
    s.dwLength = ctypes.sizeof(s)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s)):
        return 0, 0
    return int(s.ullTotalPhys), int(s.ullAvailPhys)


def free_ram_gb():
    if os.name == 'nt':
        total, avail = _mem_status()
        return avail / 2**30
    try:
        for line in open('/proc/meminfo', encoding='ascii'):
            if line.startswith('MemAvailable:'):
                return int(line.split()[1]) / 2**20
    except OSError:
        pass
    return 0.0


def total_ram_gb():
    if os.name == 'nt':
        total, _ = _mem_status()
        return total / 2**30
    try:
        for line in open('/proc/meminfo', encoding='ascii'):
            if line.startswith('MemTotal:'):
                return int(line.split()[1]) / 2**20
    except OSError:
        pass
    return 0.0


def cpu_busy_pct(secs=0.3):
    """CPU use of the whole machine over `secs` seconds, 0-100 (None when it cannot be read)."""
    if os.name != 'nt':
        try:
            def snap():
                v = [int(x) for x in open('/proc/stat', encoding='ascii').readline().split()[1:]]
                return v[3], sum(v)
            i0, t0 = snap()
            time.sleep(secs)
            i1, t1 = snap()
            return max(0.0, min(100.0, 100.0 * (1 - (i1 - i0) / max(1, t1 - t0))))
        except OSError:
            return None

    def snap():
        idle, kernel, user = (ctypes.c_ulonglong() for _ in range(3))
        ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user))
        return idle.value, kernel.value + user.value  # kernel time includes idle time

    i0, t0 = snap()
    time.sleep(secs)
    i1, t1 = snap()
    return max(0.0, min(100.0, 100.0 * (1 - (i1 - i0) / max(1, t1 - t0))))


def foreign_procs():
    """Names of processes that make a timing invalid (another build or simulator), lower case."""
    found = []
    if os.name == 'nt':
        try:
            out = subprocess.run(['tasklist', '/FO', 'CSV', '/NH'], stdin=subprocess.DEVNULL,
                                 capture_output=True, text=True, timeout=20,
                                 creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0)).stdout
            for line in out.splitlines():
                name = line.split('","')[0].strip('"').strip().lower()
                if name in BUILD_PROCS and name not in found:
                    found.append(name)
        except (OSError, subprocess.SubprocessError):
            pass
    else:
        try:
            out = subprocess.run(['ps', '-eo', 'comm'], stdin=subprocess.DEVNULL, capture_output=True,
                                 text=True, timeout=20).stdout
            for name in out.split():
                name = os.path.basename(name).lower()
                if name in [p[:-4] for p in BUILD_PROCS] and name + '.exe' not in found:
                    found.append(name)
        except (OSError, subprocess.SubprocessError):
            pass
    return sorted(found)


def machine_info():
    cpu = platform.processor()
    logical = os.cpu_count() or 0
    cores = None
    if os.name == 'nt':
        try:
            import winreg
            view = winreg.KEY_READ | getattr(winreg, 'KEY_WOW64_64KEY', 0)
            key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                                 r'HARDWARE\DESCRIPTION\System\CentralProcessor\0', 0, view)
            cpu = winreg.QueryValueEx(key, 'ProcessorNameString')[0].strip()
            try:
                cores = int(winreg.QueryValueEx(key, 'NumberOfCores')[0])
            except OSError:
                cores = None
        except OSError:
            pass
    if cores is None:
        try:  # the registry does not name the physical cores on every CPU; psutil is optional
            import psutil
            cores = psutil.cpu_count(logical=False)
        except Exception:
            cores = None
    return {'cpu': cpu, 'cores': cores, 'logical_processors': logical,
            'ram_gb': round(total_ram_gb(), 1), 'os': platform.platform(),
            'os_version': platform.version(), 'python': platform.python_version()}


def ngspice_info():
    """Version of the ngspice library from the VERSION.txt next to it, when BSPICE_NGSPICE is set."""
    d = os.environ.get('BSPICE_NGSPICE')
    info = {'env': 'BSPICE_NGSPICE' if d else None, 'version': None}
    if d:
        for cand in (os.path.join(d, 'VERSION.txt'), os.path.join(d, '..', 'VERSION.txt')):
            try:
                info['version'] = open(cand, encoding='utf-8').read().strip().splitlines()[0]
                break
            except (OSError, IndexError):
                continue
    return info


# ---------------------------------------------------------------- circuit size


class _Dsu:
    def __init__(self):
        self.p = {}

    def add(self, x):
        if x not in self.p:
            self.p[x] = x

    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        self.add(a)
        self.add(b)
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.p[rb] = ra


_GROUND_NAMES = {'GND', 'GNDA', 'GNDD', 'AGND', 'DGND', '0'}


def _count_nets(doc):
    """Nets of one document by the netlist rule: equal pin coordinates/wire ends join, equal label names
    join, a gnd part and a label named GND/0 are ground (not counted)."""
    dsu = _Dsu()
    ground = set()
    for part in doc.get('parts') or []:
        pts = [tuple(q) for q in (part.get('pins') or [])]
        for q in pts:
            dsu.add(q)
        if part.get('type') == 'gnd':
            ground.update(pts)
    for wire in doc.get('wires') or []:
        if isinstance(wire, (list, tuple)) and len(wire) >= 4:
            dsu.union((wire[0], wire[1]), (wire[2], wire[3]))
    named = {}
    for label in doc.get('labels') or []:
        at = label.get('at')
        name = label.get('name')
        if not at or not name:
            continue
        at = tuple(at)
        dsu.add(at)
        named.setdefault(name, []).append(at)
        if name.upper() in _GROUND_NAMES:
            ground.add(at)
    for points in named.values():
        for q in points[1:]:
            dsu.union(points[0], q)
    for flag in doc.get('power') or []:
        at, name = flag.get('at'), flag.get('net')
        if at and name:
            at = tuple(at)
            dsu.add(at)
            named.setdefault('_power_' + name, []).append(at)
            if flag.get('style') == 'gnd':
                ground.add(at)
    for key in doc.get('globals') or []:
        at, name = key.get('at'), key.get('name')
        if at and name:
            at = tuple(at)
            dsu.add(at)
            named.setdefault('_global_' + name, []).append(at)
    for points in named.values():
        for q in points[1:]:
            dsu.union(points[0], q)
    roots = {dsu.find(q) for q in dsu.p}
    ground_roots = {dsu.find(q) for q in ground}
    return len(roots - ground_roots)


def circuit_size(path):
    """(parts, nets, sheets) of a circuit, its sheets flattened: a sheet's nets that reach a parent pin
    merge with the parent net, so only its other nets are added."""
    with open(path, encoding='utf-8-sig') as fh:
        doc = json.load(fh)
    return _circuit_size_doc(doc, os.path.dirname(path))


def _circuit_size_doc(doc, base):
    parts = len(doc.get('parts') or [])
    nets = _count_nets(doc)
    sheets = doc.get('sheets') or []
    count = len(sheets)
    for sheet in sheets:
        child = sheet.get('doc')
        if child is None and sheet.get('file'):
            child = os.path.join(base, sheet['file'])
        if child is None:
            continue
        if isinstance(child, str):
            with open(child, encoding='utf-8-sig') as fh:
                child = json.load(fh)
        cparts, cnets, csheets = _circuit_size_doc(child, base)
        parts += cparts
        nets += max(0, cnets - len(child.get('ports') or []))
        count += csheets
    return parts, nets, count


def gen_doc(spec):
    """A .bsc document for a generated chain, RC ladder or resistor mesh. Pins abut on the same grid point,
    so no wires are needed; the far node carries the label OUT (the main signal of the op)."""
    kind = spec['kind']
    n = int(spec.get('n', 1000))
    parts = []
    if kind == 'chain':
        parts.append(dict(id='V1', type='vdc', pins=[[0, 0], [0, -4]], p={'v': 5}))
        for i in range(n):
            parts.append(dict(id='R%d' % i, type='res', pins=[[4 * i, 0], [4 * i + 4, 0]], p={'r': 1e3}))
        parts.append(dict(id='GND', type='gnd', pins=[[0, -4]]))
        out = [4 * n, 0]
    elif kind == 'ladder':
        parts.append(dict(id='V1', type='vdc', pins=[[0, 0], [0, -4]], p={'v': 5}))
        for i in range(n):
            parts.append(dict(id='R%d' % i, type='res', pins=[[4 * i, 0], [4 * i + 4, 0]], p={'r': 1e3}))
            parts.append(dict(id='C%d' % i, type='cap', pins=[[4 * i + 4, 0], [0, -4]], p={'c': 1e-9}))
        parts.append(dict(id='GND', type='gnd', pins=[[0, -4]]))
        out = [4 * n, 0]
    elif kind == 'mesh':
        for i in range(n):
            for j in range(n):
                if i + 1 < n:
                    parts.append(dict(id='RH%d_%d' % (i, j), type='res',
                                      pins=[[4 * i, 4 * j], [4 * i + 4, 4 * j]], p={'r': 100.0}))
                if j + 1 < n:
                    parts.append(dict(id='RV%d_%d' % (i, j), type='res',
                                      pins=[[4 * i, 4 * j], [4 * i, 4 * j + 4]], p={'r': 100.0}))
        parts.append(dict(id='V1', type='vdc', pins=[[0, 0], [0, -4]], p={'v': 5}))
        parts.append(dict(id='GND', type='gnd', pins=[[0, -4]]))
        out = [4 * (n - 1), 4 * (n - 1)]
    else:
        raise ValueError('unknown generated circuit kind %r' % kind)
    return {'bsc': 1, 'name': '%s-%d' % (kind, n), 'parts': parts, 'wires': [],
            'labels': [{'name': 'OUT', 'at': out}],
            'probes': [{'label': 'OUT', 'kind': 'v', 'at': out}],
            'sim': {'simulate': {'stop': 1e-3, 'maxStep': 1e-6}}}


_NODE_TOKENS = {'r': 2, 'c': 2, 'l': 2, 'v': 2, 'i': 2, 'd': 2, 'e': 4, 'f': 4, 'g': 4, 'h': 4,
                'm': 4, 'q': 3, 'j': 3, 't': 4, 'b': 2, 's': 4, 'w': 2}


def _deck_nodes(text):
    """Netlist nodes of an exported deck: the distinct node tokens of its element cards, ground not counted.
    This is the size the two solvers factor (a lumped transmission line has many more of these than the
    schematic has nets)."""
    nodes = set()
    for line in text.splitlines():
        line = line.strip()
        if not line or line[0] in '*.':
            continue
        toks = line.replace('(', ' ').replace(')', ' ').split()
        if not toks:
            continue
        kind = toks[0][0].lower()
        if kind == 'x':
            for tok in toks[1:-1]:
                nodes.add(tok)
        elif kind in _NODE_TOKENS:
            for tok in toks[1:1 + _NODE_TOKENS[kind]]:
                nodes.add(tok.split('=')[0])
    nodes.discard('0')
    return len(nodes)


# ---------------------------------------------------------------- running and comparing


def _sha256(path):
    """SHA-256 of a file (used to stamp every row with the exact bspice binary)."""
    h = hashlib.sha256()
    try:
        with open(path, 'rb') as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b''):
                h.update(chunk)
    except OSError:
        return None
    return h.hexdigest()


def _run(cmd, timeout, env):
    t0 = time.perf_counter()
    try:
        p = subprocess.run(cmd, cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
                           capture_output=True, text=True, encoding='utf-8', errors='replace',
                           timeout=timeout, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        return (time.perf_counter() - t0) * 1000.0, p.returncode, (p.stdout or '')[-4000:], (p.stderr or '')[-4000:]
    except subprocess.TimeoutExpired:
        return None, 'timeout', '', 'timed out after %s s' % timeout
    except OSError as ex:
        return None, 'error', '', str(ex)


_SI = {'t': 1e12, 'g': 1e9, 'meg': 1e6, 'k': 1e3, 'm': 1e-3, 'u': 1e-6, 'n': 1e-9, 'p': 1e-12, 'f': 1e-15}


def _si(text):
    """'2m', '100n', '1.5k' -> the number in SI units (what bspice's own options take)."""
    s = str(text).strip()
    low = s.lower()
    for suffix in ('meg', 't', 'g', 'k', 'm', 'u', 'n', 'p', 'f'):
        if low.endswith(suffix) and len(s) > len(suffix):
            try:
                return float(s[:-len(suffix)]) * _SI[suffix]
            except ValueError:
                break
    return float(s)


def _sci(text):
    """A number for an ngspice card: scientific, because ngspice reads `100n` in a `.tran` tstep as a
    different step than 1e-07 and can fail where the same step written as 1e-07 runs."""
    return '%.10g' % _si(text)


def _native_cmd(bspice, circ, out, path=None):
    cmd = [bspice, circ['analysis'], path or os.path.join(ROOT, circ['file'])]
    t = circ.get('tran')
    if circ['analysis'] == 'tran' and t:
        cmd += ['--stop', t['stop'], '--max-step', t['max_step'], '--probes', circ['signal']]
    a = circ.get('ac')
    if circ['analysis'] == 'ac' and a:
        cmd += ['--source', a['source'], '--fstart', a['fstart'], '--fstop', a['fstop'], '--ppd', str(a['ppd'])]
    cmd += ['--out', out]
    return cmd


def _ngspice_cmd(bspice, circ, deck, out):
    t = circ.get('tran')
    a = circ.get('ac')
    if circ['analysis'] == 'tran':
        card = '.tran %s %s' % (_sci(t['max_step']), _sci(t['stop']))
    elif circ['analysis'] == 'ac':
        card = '.ac dec %d %s %s' % (a['ppd'], _sci(a['fstart']), _sci(a['fstop']))
    else:
        card = '.op'
    return [bspice, 'ngspice', deck, '--analysis', card, '--out', out]


def _deck_has_node(deck_text, signal):
    """True when the net of `V(NAME)` is a token of the exported deck."""
    net = signal
    if net.upper().startswith('V(') and net.endswith(')'):
        net = net[2:-1]
    low = net.lower()
    for line in deck_text.splitlines():
        line = line.strip()
        if not line or line[0] in '*.':
            continue
        tokens = line.replace('(', ' ').replace(')', ' ').replace(',', ' ').split()
        if low in [t.lower() for t in tokens]:
            return True
    return False


def _deck_omitted(deck_text):
    """Number of cards of the exported deck that name a part the export leaves out (an approximate-class
    part: bspice simulates it, ngspice would not even see it, so the two would run different circuits)."""
    return deck_text.count('approximate-class model, not exported') + deck_text.count('left out')


def _save_deck(deck, signal, out):
    """A copy of the exported deck with `.save <signal>` before its final `.end`: both engines then write the
    main signal only, so the timing measures the run and not the size of the JSON (the native side uses
    `--probes` for the same reason). `.ends` of a subcircuit is not touched: the last exact `.end` is used."""
    text = open(deck, encoding='utf-8', errors='replace').read()
    lines = text.splitlines()
    at = None
    for i, line in enumerate(lines):
        if line.strip().lower() == '.end':
            at = i
    if at is None:
        lines.append('.end')
        at = len(lines) - 1
    lines.insert(at, '.save %s' % signal)
    with open(out, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines) + '\n')
    return out


def _series(doc):
    return {str(s.get('name', '')).upper(): s for s in doc.get('series') or []}


def _interp(xs, ys, x):
    """Linear interpolation of (xs, ys) at x; xs ascending."""
    lo, hi = 0, len(xs) - 1
    if x <= xs[0]:
        return ys[0]
    if x >= xs[hi]:
        return ys[-1]
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if xs[mid] <= x:
            lo = mid
        else:
            hi = mid
    x0, x1, y0, y1 = xs[lo], xs[hi], ys[lo], ys[hi]
    return y0 if x1 == x0 else y0 + (y1 - y0) * (x - x0) / (x1 - x0)


def _compare(circ, native, ng):
    """Largest difference of the main signal: volts (op/tran) or dB (ac). Returns None when it cannot be
    compared, else {signal, max_abs, points, note}."""
    wanted = circ['signal'].upper()
    ngs = _series(ng)

    if circ['analysis'] == 'op':
        # the operating point result of the own engine is {net_names, node_v}, ngspice's is a list of vectors
        net_wanted = wanted[2:-1] if wanted.startswith('V(') and wanted.endswith(')') else wanted
        nets = [str(n).upper() for n in native.get('net_names') or []]
        name = net_wanted if net_wanted in nets and wanted in ngs else None
        if name is None:
            common = sorted(n for n in nets if ('V(%s)' % n) in ngs and n not in ('0',) and not n.startswith('N@'))
            if not common:
                return None
            name = common[0]
        idx = nets.index(name)
        vals = native.get('node_v') or []
        ng_vals = (ngs.get(wanted) or ngs.get('V(%s)' % name) or {}).get('values') or []
        if idx >= len(vals) or not ng_vals:
            return None
        note = '' if ('V(%s)' % name) == wanted else 'the circuit has no %s in both results; the first common node is used' % circ['signal']
        diff = abs(vals[idx] - ng_vals[0])
        return dict(signal='V(%s)' % name, max_abs=diff, rms_abs=diff, points=1, unit='V', note=note)

    nat = _series(native)
    name = wanted if wanted in nat and wanted in ngs else None
    if name is None:
        common = sorted(n for n in nat if n in ngs and n.startswith('V('))
        if not common:
            return None
        name = common[0]
    note = '' if name == wanted else 'the circuit has no %s in both results; the first common node is used' % circ['signal']

    if circ['analysis'] == 'tran':
        x0 = native.get('t') or []
        x1 = ng.get('x') or []
        y0 = nat[name].get('values') or []
        y1 = ngs[name].get('values') or []
        if len(x0) < 2 or len(x1) < 2 or len(x0) != len(y0) or len(x1) != len(y1):
            return None
        worst, sumsq = 0.0, 0.0
        for t, v in zip(x1, y1):
            d = _interp(x0, y0, t) - v
            worst = max(worst, abs(d))
            sumsq += d * d
        rng = max(y1) - min(y1)
        return dict(signal=nat[name].get('name'), max_abs=worst, rms_abs=(sumsq / len(y1)) ** 0.5,
                    points=len(x1), unit='V', max_rel_of_range=(worst / rng if rng else None),
                    range=rng, note=note)

    # ac: magnitude in dB, phase in degrees, on the common frequency grid (interpolated in log10 f when the
    # grids differ, as an AC sweep is logarithmic)
    f0 = native.get('f') or []
    f1 = ng.get('x') or []
    nat_s = nat[name]
    ng_s = ngs[name]
    m0 = nat_s.get('mag_db') or []
    nre = ng_s.get('values') or []
    nim = ng_s.get('imag') or [0.0] * len(nre)
    m1 = [20.0 * math.log10(max(1e-300, math.hypot(re, nim[i]))) for i, re in enumerate(nre)]
    if len(f0) < 2 or len(f1) < 2 or len(m0) != len(f0) or len(m1) != len(f1):
        return None
    worst = 0.0
    sumsq = 0.0
    if len(f0) == len(f1) and all(abs(a - b) <= 1e-9 * max(1.0, abs(a)) for a, b in zip(f0, f1)):
        for a, b in zip(m0, m1):
            if a > -299.0 and b > -299.0:
                worst = max(worst, abs(a - b))
                sumsq += (a - b) ** 2
    else:
        lx = [math.log10(x) for x in f0]
        for f, b in zip(f1, m1):
            a = _interp(lx, m0, math.log10(f))
            if a > -299.0 and b > -299.0:
                worst = max(worst, abs(a - b))
                sumsq += (a - b) ** 2
    return dict(signal=nat_s.get('name'), max_abs=worst, rms_abs=(sumsq / max(1, len(f1))) ** 0.5,
                points=len(f1), unit='dB', note=note)


# ---------------------------------------------------------------- benchmark


def guard(args, where, sample_cpu=False):
    """Refuse a run next to a build or with too little free memory (the two conditions that make a wall time
    invalid); another simulator is recorded (it takes at most a thread of this machine) but is not a build."""
    procs = foreign_procs()
    builds = [p for p in procs if p not in SIM_PROCS]
    sims = [p for p in procs if p in SIM_PROCS]
    load = {'free_gb': round(free_ram_gb(), 2),
            'cpu_pct': round(cpu_busy_pct(0.2), 1) if sample_cpu else None,
            'builds': builds, 'sims': sims}
    bad = []
    if load['free_gb'] < args.min_free_gb:
        bad.append('free RAM %.1f GB < %.1f GB' % (load['free_gb'], args.min_free_gb))
    if builds:
        bad.append('build processes ' + ','.join(builds))
    if bad and not args.no_guard:
        raise RuntimeError('%s is not quiet: %s' % (where, '; '.join(bad)))
    return load


def _crossings(x, y):
    """Times where y crosses the middle of its range, with a 10 % hysteresis band: [(time, +1 rising / -1 falling)]."""
    lo, hi = min(y), max(y)
    if hi <= lo:
        return []
    thr, band = lo + 0.5 * (hi - lo), 0.1 * (hi - lo)
    out, state, armed = [], (1 if y[0] > thr else -1), True
    for i in range(1, len(y)):
        if armed and state < 0 and y[i] >= thr and y[i - 1] < thr:
            out.append((x[i - 1] + (thr - y[i - 1]) * (x[i] - x[i - 1]) / (y[i] - y[i - 1]), +1))
            state, armed = +1, False
        elif armed and state > 0 and y[i] <= thr and y[i - 1] > thr:
            out.append((x[i - 1] + (thr - y[i - 1]) * (x[i] - x[i - 1]) / (y[i] - y[i - 1]), -1))
            state, armed = -1, False
        if not armed and abs(y[i] - thr) > band:
            armed = True
    return out


def _edge_stats(native, ng):
    """Edges of the two waveforms: how many, how far apart in time, and the level difference once the native
    trace is shifted by the median edge delay (measured at the middle of each interval between edges, where
    the signal is settled)."""
    xn, yn = native
    xg, yg = ng
    en, eg = _crossings(xn, yn), _crossings(xg, yg)
    shifts = []
    for k in range(min(len(en), len(eg))):
        if en[k][1] == eg[k][1]:
            shifts.append(en[k][0] - eg[k][0])
    shifts.sort()
    med = shifts[len(shifts) // 2] if shifts else 0.0
    mx = max((abs(s) for s in shifts), default=0.0)
    mids = []
    if len(eg) >= 2:
        mids = [(a[0] + b[0]) / 2 for a, b in zip(eg, eg[1:])]
    if eg:
        mids += [(xg[0] + eg[0][0]) / 2, (eg[-1][0] + xg[-1]) / 2]
    settled = 0.0
    used = 0
    for mid in mids:
        if xg[0] <= mid <= xg[-1]:
            settled = max(settled, abs(_interp(xn, yn, mid + med) - _interp(xg, yg, mid)))
            used += 1
    return {'edges_native': len(en), 'edges_ngspice': len(eg), 'matched': len(shifts),
            'shift_median_ns': med * 1e9, 'shift_max_ns': mx * 1e9,
            'settled_max_v': settled, 'settled_points': used,
            'range_v': max(yg) - min(yg)}


def _max_change(coarse, fine):
    """Largest change of one engine's own waveform from its coarse step to its fine step."""
    xc, yc = coarse
    xf, yf = fine
    return max(abs(_interp(xc, yc, t) - v) for t, v in zip(xf, yf))


def _main_series(doc, signal):
    name = signal.upper()
    series = _series(doc)
    if name not in series:
        return None
    return doc.get('t') or doc.get('x') or [], series[name].get('values') or []


def edge_analysis(circ, path, run_deck, native_doc, ng_doc, args, bspice, env, tmp):
    """Rerun one circuit at a finer step and compare edges and settled levels: how many ns each edge moves,
    what level difference is left after that shift, and how far each engine's own coarse answer moves when
    its step is refined (that says which coarse answer is off, not just that the two disagree)."""
    fine = circ['fine_step']
    fine_circ = dict(circ)
    fine_circ['tran'] = dict(circ['tran'], max_step=fine)
    nat_fine = os.path.join(tmp, 'native-%s-fine.json' % circ['name'])
    ng_fine = os.path.join(tmp, 'ngspice-%s-fine.json' % circ['name'])
    out = {'max_step': circ['tran']['max_step'], 'fine_step': fine, 'loads': []}
    for tag, cmd in (('bspice', _native_cmd(bspice, fine_circ, nat_fine, path)),
                     ('ngspice', _ngspice_cmd(bspice, fine_circ, run_deck, ng_fine))):
        try:
            out['loads'].append(guard(args, 'edge re-run (%s) of %s' % (tag, circ['name'])))
        except RuntimeError as ex:
            out.update(error='not quiet for the edge re-run: %s' % ex)
            return out
        ms, rc, text, err = _run(cmd, args.timeout, env)
        if ms is None or rc != 0:
            out.update(error='%s fine run failed: %s' % (tag, (err or text or str(rc))[-1500:]))
            return out
        out['%s_fine_ms' % tag] = round(ms, 3)
    try:
        nat_fine_doc = json.load(open(nat_fine, encoding='utf-8'))
        ng_fine_doc = json.load(open(ng_fine, encoding='utf-8'))
    except (OSError, ValueError) as ex:
        out.update(error='cannot read a fine result: %s' % ex)
        return out
    coarse_nat = _main_series(native_doc, circ['signal'])
    coarse_ng = _main_series(ng_doc, circ['signal'])
    fine_nat = _main_series(nat_fine_doc, circ['signal'])
    fine_ng = _main_series(ng_fine_doc, circ['signal'])
    if not all((coarse_nat, coarse_ng, fine_nat, fine_ng)):
        out.update(error='the main signal is missing from one of the edge runs')
        return out
    out['coarse'] = _edge_stats(coarse_nat, coarse_ng)
    out['fine'] = _edge_stats(fine_nat, fine_ng)
    out['self_change_v'] = {'bspice': _max_change(coarse_nat, fine_nat),
                            'ngspice': _max_change(coarse_ng, fine_ng)}
    out['fine_max_v'] = max(abs(_interp(fine_nat[0], fine_nat[1], t) - v) for t, v in zip(fine_ng[0], fine_ng[1]))
    for name in ('native_fine', 'ngspice_fine'):
        try:
            os.remove(os.path.join(tmp, '%s-%s-fine.json' % (name.split('_')[0], circ['name'])))
        except OSError:
            pass
    return out


def write_plot(path, rows):
    """Time against netlist nodes for both engines on one log-log SVG (and a CSV beside it)."""
    data = [r for r in rows if r.get('status') == 'ok' and r.get('netlist_nodes') and r.get('native_median_ms')]
    if not data:
        return None
    xs = [r['netlist_nodes'] for r in data]
    ys = [r['native_median_ms'] for r in data] + [r['ngspice_median_ms'] for r in data]
    x0, x1 = min(xs), max(xs)
    y0, y1 = max(0.5, min(ys) * 0.7), max(ys) * 1.5
    if x1 <= x0:
        x1 = x0 * 10

    def sx(v):
        return 90 + 820 * (math.log10(v) - math.log10(x0)) / (math.log10(x1) - math.log10(x0)) if x1 > x0 else 90

    def sy(v):
        return 520 - 420 * (math.log10(v) - math.log10(y0)) / (math.log10(y1) - math.log10(y0))

    def fmt(v):
        if v >= 1000:
            return '%gk' % (v / 1000) if v < 1e6 else '%gM' % (v / 1e6)
        return '%g' % v

    out = ['<svg xmlns="http://www.w3.org/2000/svg" width="980" height="640" font-family="Segoe UI,Arial" font-size="13">',
           '<rect width="980" height="640" fill="#ffffff"/>',
           '<text x="490" y="26" text-anchor="middle" font-size="17">Circuit size against run time (median of 5 runs, '
           'run only, no export), op / tran / ac</text>']
    # grid and ticks
    e = math.floor(math.log10(x0))
    while 10 ** e <= x1 * 1.001:
        x = 10 ** e
        if x >= x0:
            out.append('<line x1="%.0f" y1="90" x2="%.0f" y2="520" stroke="#e6e6e6"/>' % (sx(x), sx(x)))
            out.append('<text x="%.0f" y="540" text-anchor="middle" fill="#444">%s</text>' % (sx(x), fmt(x)))
        e += 1
    e = math.floor(math.log10(y0))
    while 10 ** e <= y1 * 1.001:
        y = 10 ** e
        if y >= y0:
            out.append('<line x1="90" y1="%.0f" x2="910" y2="%.0f" stroke="#e6e6e6"/>' % (sy(y), sy(y)))
            out.append('<text x="82" y="%.0f" text-anchor="end" fill="#444">%s</text>' % (sy(y), fmt(y)))
        e += 1
    out.append('<line x1="90" y1="520" x2="910" y2="520" stroke="#333"/>')
    out.append('<line x1="90" y1="90" x2="90" y2="520" stroke="#333"/>')
    out.append('<text x="500" y="580" text-anchor="middle" fill="#333">netlist nodes (deck nodes, log scale)</text>')
    out.append('<text x="24" y="305" text-anchor="middle" fill="#333" transform="rotate(-90 24 305)">median run wall time, ms (log scale)</text>')
    for key, color, shape in (('native_median_ms', '#1857a4', 'circle'), ('ngspice_median_ms', '#b3261e', 'square')):
        ordered = sorted(data, key=lambda r: r['netlist_nodes'])
        pts = ' '.join('%.1f,%.1f' % (sx(r['netlist_nodes']), sy(r[key])) for r in ordered)
        out.append('<polyline points="%s" fill="none" stroke="%s" stroke-width="1.4" opacity="0.75"/>' % (pts, color))
        for r in ordered:
            x, y = sx(r['netlist_nodes']), sy(r[key])
            if shape == 'circle':
                out.append('<circle cx="%.1f" cy="%.1f" r="3.4" fill="%s"/>' % (x, y, color))
            else:
                out.append('<rect x="%.1f" y="%.1f" width="6" height="6" fill="%s"/>' % (x - 3, y - 3, color))
    out.append('<circle cx="700" cy="36" r="4" fill="#1857a4"/><text x="710" y="40" fill="#333">bspice (own engine)</text>')
    out.append('<rect x="850" y="32" width="7" height="7" fill="#b3261e"/><text x="862" y="40" fill="#333">ngspice</text>')
    for r in sorted(data, key=lambda r: -r['netlist_nodes'])[:3]:
        out.append('<text x="%.0f" y="%.0f" fill="#555" font-size="11">%s</text>' % (
            sx(r['netlist_nodes']) - 40, sy(r['ngspice_median_ms']) - 8, r['name']))
    out.append('</svg>')
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(out) + '\n')
    with open(path + '.csv', 'w', encoding='utf-8') as fh:
        fh.write('circuit,kind,analysis,nets,netlist_nodes,parts,bspice_run_ms,ngspice_run_ms,export_ms,'
                 'route_b_total_ms,ratio,ratio_route_b,max_diff\n')
        for r in sorted(data, key=lambda r: r['netlist_nodes']):
            d = r.get('diff') or {}
            fh.write('%s,%s,%s,%d,%d,%d,%.3f,%.3f,%.3f,%.3f,%.3f,%.3f,%s\n' % (
                r['name'], r['kind'], r['analysis'], r['nets'], r['netlist_nodes'], r['parts'],
                r['native_median_ms'], r['ngspice_median_ms'], r.get('export_ms') or 0.0,
                r.get('route_b_total_ms') or r['ngspice_median_ms'], r.get('ratio') or 0,
                r.get('ratio_route_b') or 0,
                ('%.6g' % d['max_abs']) if d.get('max_abs') is not None else ''))
    return path


def benchmark(circ, args, bspice, env, tmp, prev=None):
    if circ.get('gen'):
        # a generated chain / ladder / mesh: written as a normal .bsc, so both routes get the same circuit
        doc = gen_doc(circ['gen'])
        path = os.path.join(tmp, 'gen-%s.bsc' % circ['name'])
        with open(path, 'w', encoding='utf-8') as fh:
            json.dump(doc, fh, separators=(',', ':'))
        parts, nets, sheets = _circuit_size_doc(doc, tmp)
        rec = {'name': circ['name'], 'file': 'generated:%s' % json.dumps(circ['gen'], sort_keys=True),
               'kind': circ['kind'], 'analysis': circ['analysis'],
               'settings': circ.get('tran') or circ.get('ac') or {}, 'signal': circ['signal'],
               'parts': parts, 'nets': nets, 'sheets': sheets,
               'status': 'ok', 'native_runs_ms': [], 'ngspice_runs_ms': [], 'loads': []}
    else:
        path = os.path.join(ROOT, circ['file'])
        if not os.path.isfile(path):
            return {'name': circ['name'], 'file': circ['file'], 'status': 'missing file'}
        parts, nets, sheets = circuit_size(path)
        rec = {'name': circ['name'], 'file': circ['file'], 'kind': circ['kind'],
               'analysis': circ['analysis'], 'settings': circ.get('tran') or circ.get('ac') or {},
               'signal': circ['signal'], 'parts': parts, 'nets': nets, 'sheets': sheets,
               'status': 'ok', 'native_runs_ms': [], 'ngspice_runs_ms': [], 'loads': []}
    rec['models_env'] = bool(os.environ.get('BSPICE_MODELS'))
    deck = os.path.join(tmp, 'deck-%s.cir' % circ['name'])
    nat_out = os.path.join(tmp, 'native-%s.json' % circ['name'])
    ng_out = os.path.join(tmp, 'ngspice-%s.json' % circ['name'])

    # a record left as `partial` by an earlier attempt (a build appeared between two runs) is continued:
    # the runs it already has stay, the warm-up is not repeated, and only the missing runs are timed.
    # A partial record measured with another bspice binary is not mixed with this one.
    if isinstance(prev, dict) and prev.get('status') == 'partial':
        prev_sha = (prev.get('stamp') or {}).get('bspice_sha256')
        if prev_sha and getattr(args, 'bspice_sha', None) and prev_sha != args.bspice_sha:
            print('  %s: partial record came from another bspice binary, starting it fresh' % circ['name'])
            prev = None
    if isinstance(prev, dict) and prev.get('status') == 'partial':
        rec = dict(prev)
        rec.update(status='ok', native_runs_ms=list(prev.get('native_runs_ms') or []),
                   ngspice_runs_ms=list(prev.get('ngspice_runs_ms') or []), loads=list(prev.get('loads') or []))
        rec.pop('error', None)
        rec.pop('partial', None)
        rec['resumed_with'] = {'native_runs': len(rec['native_runs_ms']),
                               'ngspice_runs': len(rec['ngspice_runs_ms'])}
        resume = True
    else:
        resume = False

    rec['file_bytes'] = os.path.getsize(path)

    if resume:
        # the export was timed before; recreate the deck once (not timed) for the remaining runs
        ms, rc, out, err = _run([bspice, 'export-spice', path, '-o', deck], args.timeout, env)
        if ms is None or rc != 0:
            hint = '' if os.environ.get('BSPICE_MODELS') else ' BSPICE_MODELS is not set: a vendor-model circuit needs the model folder.'
            rec.update(status='export failed', error=(err or out or str(rc))[-2000:] + hint)
            return rec
    else:
        # export once (timed 5x: it is the fixed cost of the ngspice route, reported next to the run time)
        export_ms = []
        for _ in range(args.runs):
            ms, rc, out, err = _run([bspice, 'export-spice', path, '-o', deck], args.timeout, env)
            if ms is None or rc != 0:
                hint = '' if os.environ.get('BSPICE_MODELS') else ' BSPICE_MODELS is not set: a vendor-model circuit needs the model folder.'
                rec.update(status='export failed', error=(err or out or str(rc))[-2000:] + hint)
                return rec
            export_ms.append(round(ms, 3))
        rec['export_ms'] = round(statistics.median(export_ms), 3)
        rec['export_runs_ms'] = export_ms
    rec['deck_bytes'] = os.path.getsize(deck)
    rec['deck_lines'] = sum(1 for _ in open(deck, encoding='utf-8', errors='replace'))

    # Both engines write the main signal only: the native side by --probes, the ngspice side by a `.save`
    # before the deck's final `.end` (a copy of the exported deck; the circuit and the analysis are unchanged).
    # Without that, the result JSON of every step of every internal node dominates the wall time.
    text = open(deck, encoding='utf-8', errors='replace').read()
    rec['deck_omitted'] = _deck_omitted(text)
    rec['netlist_nodes'] = _deck_nodes(text)
    rec['deck_cards'] = sum(1 for line in text.splitlines() if line.strip() and line.strip()[0] not in '*.')
    if rec['deck_omitted']:
        rec.update(status='deck incomplete',
                   error='the exported deck leaves out %d approximate-class part card(s): the own engine simulates '
                         'them, ngspice does not, so the two would run different circuits and no difference would mean '
                         'anything' % rec['deck_omitted'])
        return rec
    run_deck = deck
    if circ['analysis'] == 'tran':
        if not _deck_has_node(text, circ['signal']):
            rec.update(status='main signal not in the deck',
                       error='the exported deck has no node %s; check the signal in the script' % circ['signal'])
            return rec
        run_deck = _save_deck(deck, circ['signal'], os.path.join(tmp, 'deck-%s-save.cir' % circ['name']))

    nat_cmd = _native_cmd(bspice, circ, nat_out, path)
    ng_cmd = _ngspice_cmd(bspice, circ, run_deck, ng_out)
    rec['native_cmd'] = ' '.join(os.path.basename(c) if i == 0 else c for i, c in enumerate(nat_cmd))
    rec['ngspice_cmd'] = ' '.join(os.path.basename(c) if i == 0 else c for i, c in enumerate(ng_cmd))

    # one warm-up run of each (its time is thrown away; not repeated when a partial record is continued)
    if not resume:
        warm = []
        for tag, cmd in (('native', nat_cmd), ('ngspice', ng_cmd)):
            ms, rc, out, err = _run(cmd, args.timeout, env)
            warm.append({'engine': tag, 'ms': round(ms, 3) if ms else None, 'exit': rc})
            if ms is None or rc != 0:
                rec.update(status='%s warm-up failed' % tag,
                           error=(err or out or str(rc))[-3000:])
                rec['warmup'] = warm
                return rec
        rec['warmup'] = warm

    # timed runs: the guard runs before every one, so a number taken next to a build cannot be mistaken
    # for a benchmark number. The last run of each engine keeps its result, for the comparison below.
    for tag, cmd, key, out_path in (('native', nat_cmd, 'native_runs_ms', nat_out),
                                    ('ngspice', ng_cmd, 'ngspice_runs_ms', ng_out)):
        start = len(rec[key])
        for i in range(start, args.runs):
            try:
                rec['loads'].append(guard(args, '%s run %d of %s' % (tag, i + 1, circ['name']),
                                          sample_cpu=(i == 0)))
            except RuntimeError:
                rec['status'] = 'partial'
                rec['partial'] = {'engine': tag, 'next_run': i + 1, 'of': args.runs}
                return rec
            ms, rc, out, err = _run(cmd, args.timeout, env)
            if ms is None or rc != 0:
                rec.update(status='%s run %d failed' % (tag, i + 1),
                           error=(err or out or str(rc))[-3000:])
                return rec
            rec[key].append(round(ms, 3))
            if i != args.runs - 1:
                try:
                    os.remove(out_path)
                except OSError:
                    pass
        if start < args.runs:
            try:
                rec['loads'].append(guard(args, 'after the %s runs of %s' % (tag, circ['name'])))
            except RuntimeError:
                rec['status'] = 'partial'
                rec['partial'] = {'engine': tag, 'next_run': args.runs, 'of': args.runs}
                return rec

    rec['native_median_ms'] = round(statistics.median(rec['native_runs_ms']), 3)
    rec['ngspice_median_ms'] = round(statistics.median(rec['ngspice_runs_ms']), 3)
    # the headline ratio is solver against solver (both runs); route (b) total (the ngspice run plus the
    # export it needs) is kept as its own column, so the fixed export cost is visible next to the run ratio
    rec['route_b_total_ms'] = round((rec.get('export_ms') or 0.0) + rec['ngspice_median_ms'], 3)
    rec['ratio'] = (round(rec['native_median_ms'] / rec['ngspice_median_ms'], 3)
                    if rec['ngspice_median_ms'] else None)
    rec['ratio_route_b'] = (round(rec['native_median_ms'] / rec['route_b_total_ms'], 3)
                            if rec['route_b_total_ms'] else None)
    rec['free_gb_min'] = min(x['free_gb'] for x in rec['loads'])
    rec['builds_seen'] = sorted({p for x in rec['loads'] for p in x.get('builds') or []})
    rec['sims_seen'] = sorted({p for x in rec['loads'] for p in x.get('sims') or []})
    rec['cpu_pct'] = [x['cpu_pct'] for x in rec['loads'] if x['cpu_pct'] is not None]

    # the results of the last timed run of each engine are the ones the difference is taken from
    try:
        native_doc = json.load(open(nat_out, encoding='utf-8'))
        ng_doc = json.load(open(ng_out, encoding='utf-8'))
    except (OSError, ValueError) as ex:
        rec.update(status='cannot read a result', error=str(ex))
        return rec
    rec['native_points'] = len(native_doc.get('t') or native_doc.get('f') or []) or 1
    rec['ngspice_points'] = len(ng_doc.get('x') or []) or 1
    rec['native_analysis'] = native_doc.get('analysis')
    rec['ngspice_analysis'] = ng_doc.get('analysis')
    rec['ngspice_warnings'] = (ng_doc.get('warnings') or [])[:8]
    diff = _compare(circ, native_doc, ng_doc)
    rec['diff'] = diff
    if circ.get('edges') and circ['analysis'] == 'tran':
        rec['edges'] = edge_analysis(circ, path, run_deck, native_doc, ng_doc, args, bspice, env, tmp)
    return rec


def markdown(rows, machine, runs):
    lines = ['| circuit | kind | analysis | nets | nodes | parts | bspice run ms | ngspice run ms | export ms | route (b) total ms | ratio (bspice/ngspice run) | max diff |',
             '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|']
    for r in rows:
        if r.get('status') != 'ok':
            lines.append('| %s | %s | %s | %s | %s | %s | %s | %s | - | %s |' % (
                r['name'], r.get('kind', ''), r.get('analysis', ''), r.get('nets', ''), r.get('netlist_nodes', ''),
                r.get('parts', ''), 'failed', 'failed', r.get('status', 'error')))
            continue
        d = r.get('diff') or {}
        shown = '-' if d.get('max_abs') is None else ('%.3g %s' % (d['max_abs'], d.get('unit', '')))
        lines.append('| %s | %s | %s | %d | %s | %d | %.1f | %.1f | %.1f | %.1f | %.2f | %s |' % (
            r['name'], r['kind'], r['analysis'], r['nets'], r.get('netlist_nodes', ''),
            r['parts'], r['native_median_ms'], r['ngspice_median_ms'], r.get('export_ms') or 0.0,
            r.get('route_b_total_ms') or r['ngspice_median_ms'], r.get('ratio') or 0, shown))
    edge = [r for r in rows if r.get('edges') and not r['edges'].get('error')]
    if edge:
        lines += ['', 'Edge-aware check (raw max alone cannot tell an edge that arrives a few ns late from a wrong level):',
                  '| circuit | max diff | edges | shift median ns | shift max ns | settled level diff V | bspice coarse->fine V | ngspice coarse->fine V | fine max diff V |',
                  '|---|---:|---:|---:|---:|---:|---:|---:|---:|']
        for r in edge:
            e = r['edges']
            c, f = e['coarse'], e['fine']
            lines.append('| %s | %.3g V | %d | %.2f | %.2f | %.3g | %.3g | %.3g | %.3g |' % (
                r['name'], (r.get('diff') or {}).get('max_abs') or 0, c['matched'],
                c['shift_median_ns'], c['shift_max_ns'], c['settled_max_v'],
                e['self_change_v']['bspice'], e['self_change_v']['ngspice'], e['fine_max_v']))
    lines.append('')
    lines.append('ratio = bspice run / ngspice run (solver against solver; > 1 means the ngspice run is faster). '
                 'export ms and route (b) total (export + ngspice run) are their own columns. '
                 'Median of %d runs after one warm-up.' % runs)
    cores = ('%d cores / ' % machine['cores']) if machine.get('cores') else ''
    lines.append('Machine: %s, %s%d threads, %.0f GB RAM, %s.' % (
        machine['cpu'], cores, machine['logical_processors'], machine['ram_gb'], machine['os']))
    return '\n'.join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description='Time one analysis per circuit in bspice and in ngspice.')
    ap.add_argument('--bspice', default=os.environ.get('BSPICE_BIN')
                    or os.path.join(ROOT, 'target', 'release', 'bspice.exe'))
    ap.add_argument('--out', default=os.path.join(ROOT, 'target', 'bench', 'large_circuits.json'))
    ap.add_argument('--runs', type=int, default=5, help='timed runs per engine (default 5)')
    ap.add_argument('--only', default='', help='only circuits whose name contains this text')
    ap.add_argument('--group', default='', help='only circuits of this group (large / small, empty = all)')
    ap.add_argument('--timeout', type=float, default=300.0, help='seconds for one bspice run')
    ap.add_argument('--min-free-gb', type=float, default=6.0, help='refuse to time below this (default 6)')
    ap.add_argument('--keep', action='store_true', help='keep the temporary decks and results')
    ap.add_argument('--no-guard', action='store_true', help='do not refuse a busy machine (numbers become advisory)')
    ap.add_argument('--plot', default='', help='write a log-log SVG (and a CSV) of time against netlist nodes')
    ap.add_argument('--resume', action='store_true',
                    help='keep the circuits already measured in --out and run only the missing ones (a run that '
                         'stopped because another build started can be finished in the next quiet window)')
    ap.add_argument('--source-commit', default=os.environ.get('BSPICE_SOURCE', ''),
                    help='the source revision the bspice binary was built from; stamped into the JSON and every row')
    args = ap.parse_args(argv)

    bspice = os.path.abspath(args.bspice)
    if not os.path.isfile(bspice):
        print('no bspice at %s (build it or pass --bspice)' % bspice, file=sys.stderr)
        return 2
    chosen = [c for c in CIRCUITS if (not args.group or c.get('group', 'small') == args.group)
              and args.only.lower() in c['name'].lower()]
    if not chosen:
        print('--only %r matches no circuit' % args.only, file=sys.stderr)
        return 2

    tmp = tempfile.mkdtemp(prefix='large-circuits-')
    env = dict(os.environ, BSPICE_PORT='1')
    machine = machine_info()
    vs, rc, out, err = _run([bspice, '--version'], 60, env)
    version = (out or '').strip()
    source = args.source_commit or os.environ.get('BSPICE_SOURCE') or ''
    exe_sha = _sha256(bspice)
    args.bspice_sha = exe_sha
    stamp = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    previous = None
    if args.resume and os.path.isfile(args.out):
        try:
            previous = json.load(open(args.out, encoding='utf-8'))
        except (OSError, ValueError) as ex:
            print('cannot read %s (%s): starting fresh' % (args.out, ex), file=sys.stderr)
    if previous is not None and (previous.get('settings') or {}).get('runs') not in (None, args.runs):
        print('previous %s was measured with --runs %s, not %s: starting fresh' % (
            args.out, (previous.get('settings') or {}).get('runs'), args.runs), file=sys.stderr)
        previous = None
    done = {r['name']: r for r in ((previous or {}).get('circuits') or [])
            if r.get('status') == 'ok' and r.get('name')}
    prev_by_name = {r['name']: r for r in ((previous or {}).get('circuits') or []) if r.get('name')}
    order = {c['name']: i for i, c in enumerate(CIRCUITS)}
    chosen_names = {c['name'] for c in chosen}
    kept = [r for r in ((previous or {}).get('circuits') or [])
            if r.get('name') in order
            and (r.get('status') == 'ok' or (r.get('status') == 'partial' and r['name'] not in chosen_names))]
    chosen = [c for c in chosen if c['name'] not in done]
    if kept:
        print('resuming %s: %d circuit(s) already measured, %d to run' % (args.out, len(kept), len(chosen)))
    doc = {'tool': 'tools/bench/large_circuits.py', 'generated': stamp,
           'machine': machine, 'bspice': {'version': version, 'env': 'BSPICE_BIN' if os.environ.get('BSPICE_BIN') else 'default'},
           'ngspice': ngspice_info(), 'settings': {'runs': args.runs, 'warmup': 1,
                                                  'min_free_gb': args.min_free_gb, 'timeout_s': args.timeout},
           'source': {'commit': source, 'bspice_sha256': exe_sha, 'bspice_version': version,
                      'ngspice_version': ngspice_info().get('version')},
           'attempts': ((previous or {}).get('attempts') or []) + [stamp],
           'circuits': kept}
    if not chosen:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)) or '.', exist_ok=True)
        with open(args.out, 'w', encoding='utf-8') as fh:
            json.dump(doc, fh, indent=1)
        print('\n' + markdown(doc['circuits'], machine, args.runs))
        if args.plot:
            plotted = write_plot(args.plot, doc['circuits'])
            if plotted:
                print('wrote %s (and .csv)' % plotted)
        print('nothing to run: every selected circuit is already in %s' % args.out)
        return 0
    print('bspice: %s' % version)
    cores = ('%d cores / ' % machine['cores']) if machine.get('cores') else ''
    print('machine: %s, %s%d threads, %.0f GB RAM, %s' % (
        machine['cpu'], cores, machine['logical_processors'], machine['ram_gb'], machine['os']))
    print('runs per engine: %d after one warm-up; quiet machine required (>= %.0f GB free, no build)%s' % (
        args.runs, args.min_free_gb, ' - GUARD OFF' if args.no_guard else ''))
    if args.no_guard:
        doc['settings']['guard'] = 'off: the numbers are advisory'
    status = 0
    try:
        for circ in chosen:
            print('\n== %s (%s, %s)' % (circ['name'], circ['kind'], circ['analysis']), flush=True)
            try:
                rec = benchmark(circ, args, bspice, env, tmp, prev_by_name.get(circ['name']))
            except RuntimeError as ex:  # not quiet: stop, do not record an invalid number
                print('STOP: %s' % ex, file=sys.stderr)
                print('No number was taken for %s; run again when the machine is quiet.' % circ['name'], file=sys.stderr)
                status = 2
                break
            except Exception:
                rec = {'name': circ['name'], 'file': circ['file'], 'kind': circ['kind'],
                       'analysis': circ['analysis'], 'status': 'exception',
                       'error': traceback.format_exc()[-3000:]}
            rec['stamp'] = {'bspice_sha256': exe_sha, 'bspice_version': version,
                            'source_commit': source, 'ngspice_version': doc['ngspice'].get('version')}
            doc['circuits'].append(rec)
            if rec.get('status') == 'partial':
                print('  partial: %d/%d native and %d/%d ngspice runs kept for the next quiet window' % (
                    len(rec.get('native_runs_ms') or []), args.runs,
                    len(rec.get('ngspice_runs_ms') or []), args.runs))
                os.makedirs(os.path.dirname(os.path.abspath(args.out)) or '.', exist_ok=True)
                with open(args.out, 'w', encoding='utf-8') as fh:
                    json.dump(doc, fh, indent=1)
                status = 2
                break
            if rec.get('status') == 'ok':
                print('  %d nets, %d nodes, %d parts: bspice run %.1f ms, ngspice run %.1f ms (+ export %.1f = '
                      'route (b) %.1f), ratio %.2f, max diff %s %s' % (
                          rec['nets'], rec.get('netlist_nodes') or 0, rec['parts'], rec['native_median_ms'],
                          rec['ngspice_median_ms'], rec.get('export_ms') or 0,
                          rec.get('route_b_total_ms') or rec['ngspice_median_ms'], rec.get('ratio') or 0,
                          ('%.3g' % rec['diff']['max_abs']) if rec.get('diff') else 'n/a',
                          rec['diff'].get('unit') if rec.get('diff') else ''))
            else:
                print('  %s: %s' % (rec.get('status'), (rec.get('error') or '')[-500:]))
                status = status or 1
            os.makedirs(os.path.dirname(os.path.abspath(args.out)) or '.', exist_ok=True)
            with open(args.out, 'w', encoding='utf-8') as fh:
                json.dump(doc, fh, indent=1)
    finally:
        if not args.keep:
            import shutil
            shutil.rmtree(tmp, ignore_errors=True)
        else:
            print('kept %s' % tmp)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or '.', exist_ok=True)
    doc['circuits'].sort(key=lambda r: order.get(r.get('name'), len(order)))
    with open(args.out, 'w', encoding='utf-8') as fh:
        json.dump(doc, fh, indent=1)
    print('\n' + markdown(doc['circuits'], machine, args.runs))
    print('\nwrote %s' % args.out)
    if args.plot:
        plotted = write_plot(args.plot, doc['circuits'])
        if plotted:
            print('wrote %s (and .csv)' % plotted)
    failed = [r['name'] for r in doc['circuits'] if r.get('status') != 'ok']
    if failed:
        print('not measured: %s' % ', '.join(failed), file=sys.stderr)
    return status


if __name__ == '__main__':
    sys.exit(main())
