"""Compare bs-engine against ngspice (ngspice shared library, e.g. KiCad's ngspice.dll).
usage: cargo build --release -p bs-engine --example verify
       python ngcmp.py <abs path to target/release/examples/verify.exe> <file.bsc> op [reltol]
       python ngcmp.py ... <file.bsc> tran <stop> <max_step> [reltol]
       python ngcmp.py ... <file.bsc> ac <source> <f0> <f1> <pts/dec> [reltol]
Set NGSPICE_DIR to the folder holding ngspice.dll (default: KiCad 10).
"""
import ctypes, json, math, os, subprocess, sys
from ctypes import c_int, c_char_p, c_void_p, c_bool, c_double, c_short, POINTER, Structure, CFUNCTYPE

KICAD = os.environ.get("NGSPICE_DIR", r"C:\Program Files\KiCad\10.0\bin")
os.add_dll_directory(KICAD)
dll = ctypes.CDLL(os.path.join(KICAD, "ngspice.dll"))

class Cplx(Structure):
    _fields_ = [("re", c_double), ("im", c_double)]

class VecInfo(Structure):
    _fields_ = [("v_name", c_char_p), ("v_type", c_int), ("v_flags", c_short),
                ("v_realdata", POINTER(c_double)), ("v_compdata", POINTER(Cplx)), ("v_length", c_int)]

out_lines = []
SendChar = CFUNCTYPE(c_int, c_char_p, c_int, c_void_p)(lambda s, i, p: (out_lines.append(s.decode(errors="replace")), 0)[1])
SendStat = CFUNCTYPE(c_int, c_char_p, c_int, c_void_p)(lambda s, i, p: 0)
Exit = CFUNCTYPE(c_int, c_int, c_bool, c_bool, c_int, c_void_p)(lambda a, b, c, d, e: 0)
Data = CFUNCTYPE(c_int, c_void_p, c_int, c_int, c_void_p)(lambda a, b, c, d: 0)
Init = CFUNCTYPE(c_int, c_void_p, c_int, c_void_p)(lambda a, b, c: 0)
BG = CFUNCTYPE(c_int, c_bool, c_int, c_void_p)(lambda a, b, c: 0)
dll.ngSpice_Init(SendChar, SendStat, Exit, Data, Init, BG, None)
dll.ngGet_Vec_Info.restype = POINTER(VecInfo)
dll.ngSpice_CurPlot.restype = c_char_p
dll.ngSpice_AllVecs.restype = POINTER(c_char_p)

def run_ng(deck):
    lines = [l.encode() for l in deck.splitlines() if l.strip()]
    arr = (c_char_p * (len(lines) + 1))(*lines, None)
    dll.ngSpice_Command(b"destroy all")
    dll.ngSpice_Circ(arr)
    dll.ngSpice_Command(b"run")
    plot = dll.ngSpice_CurPlot()
    vecs = dll.ngSpice_AllVecs(plot)
    res = {}
    i = 0
    while vecs[i]:
        name = vecs[i].decode()
        info = dll.ngGet_Vec_Info(f"{plot.decode()}.{name}".encode()).contents
        n = info.v_length
        if info.v_realdata:
            res[name.lower()] = [info.v_realdata[k] for k in range(n)]
        else:
            res[name.lower()] = [complex(info.v_compdata[k].re, info.v_compdata[k].im) for k in range(n)]
        i += 1
    return res

def main():
    exe, bsc = sys.argv[1], sys.argv[2]
    mode = sys.argv[3:]
    j = json.loads(subprocess.check_output([exe, bsc] + mode))
    deck, ours = j["deck"], j["result"]
    ng = run_ng(deck)
    worst = 0.0
    report = []
    if mode[0] == "op":
        for name, v in zip(ours["net_names"][1:], ours["node_v"][1:]):
            key = name.lower()
            if key not in ng:
                report.append(f"  {name}: missing in ngspice"); continue
            ref = ng[key][0]
            err = abs(v - ref)
            worst = max(worst, err / max(1.0, abs(ref)))
            report.append(f"  {name}: ours {v:.9g} ngspice {ref:.9g} diff {err:.3g}")
        print(f"OP worst rel/abs err {worst:.3g}  {'PASS' if worst <= 1e-6 else 'FAIL'}")
    elif mode[0] == "tran":
        t_ng = ng["time"]
        for s in ours["series"]:
            if not s["name"].startswith("V("):
                continue
            key = s["name"][2:-1].lower()
            if key not in ng:
                continue
            vals = ng[key]
            rng = max(vals) - min(vals)
            rng = rng if rng > 0 else 1.0
            mx = 0.0
            tmx = 0.0
            k = 0
            for t, v in zip(ours["t"], s["values"]):
                while k + 1 < len(t_ng) - 1 and t_ng[k + 1] < t:
                    k += 1
                t0, t1 = t_ng[k], t_ng[min(k + 1, len(t_ng) - 1)]
                r = vals[k] if t1 == t0 else vals[k] + (vals[min(k + 1, len(vals) - 1)] - vals[k]) * (t - t0) / (t1 - t0)
                if abs(v - r) > mx:
                    mx = abs(v - r); tmx = t
            rel = mx / rng
            worst = max(worst, rel)
            report.append(f"  {s['name']}: max err {mx:.3g} ({100*rel:.4f} % of range {rng:.3g}), points ours {len(ours['t'])} ng {len(t_ng)}, at t={tmx:.6g}")
        print(f"TRAN worst {100*worst:.4f} % of range  {'PASS' if worst <= 1e-3 else 'FAIL'}")
    elif mode[0] == "ac":
        for s in ours["series"]:
            key = s["name"][2:-1].lower()
            if key not in ng:
                continue
            vals = ng[key]
            mdb = max(abs(20 * math.log10(max(abs(c), 1e-300)) - d) for c, d in zip(vals, s["mag_db"]))
            mph = 0.0
            for c, p in zip(vals, s["phase_deg"]):
                d = (math.degrees(math.atan2(c.imag, c.real)) - p + 180) % 360 - 180
                mph = max(mph, abs(d))
            worst = max(worst, mdb)
            report.append(f"  {s['name']}: max dB err {mdb:.3g}, max phase err {mph:.3g} deg")
        print(f"AC worst {worst:.3g} dB  {'PASS' if worst <= 0.01 else 'FAIL'}")
    print("\n".join(report))
    if worst > (1e-6 if mode[0] == "op" else 1e-3 if mode[0] == "tran" else 0.01):
        print("--- deck ---\n" + deck)
        print("--- ngspice output (tail) ---\n" + "\n".join(out_lines[-15:]))

main()
