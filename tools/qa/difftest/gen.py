"""Seeded generator of small circuits per device kind, each with op / dc / ac / tran analyses.
usage: python gen.py <out dir> <seed> <cases per kind> [kind letters]
Every circuit is written as <name>.bsc with a <name>.verify.json sidecar, so `bspice verify <dir>` runs it
against ngspice. Parameter draws are log-uniform over physically sensible ranges; the same seed gives the
same circuits.  Kind letters: see KINDS."""
import json, math, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
import bs

KINDS = {
    'd': 'diode (dc, ac, reverse recovery)', 'q': 'BJT Gummel-Poon', 'm': 'MOSFET level 1/2/3', 'j': 'JFET',
    'e': 'vcvs', 'g': 'vccs', 'h': 'ccvs', 'f': 'cccs', 's': 'switch',
    'x': 'coupled inductors (xfmr)', 't': 'transmission line', 'b': 'waveform sources (vsin vpulse vpwl vfunc vsquare isin ifunc)',
    'p': 'passives (L dcr, C esr, pot)', 'o': 'opamp', 'c': 'RLC with initial conditions (uic)',
    'r': 'diode rectifier / clamp circuits', 'i': 'CMOS inverter chain',
}
# Not compared: vswitch and comparator are 'approximate-class' (export-spice does not write them), so ngspice would
# simulate the circuit without the part.


def make(seed, out, n, what):
    random.seed(seed)
    os.makedirs(out, exist_ok=True)
    U = random.uniform

    def lg(a, b):
        return 10 ** random.uniform(math.log10(a), math.log10(b))

    ch = random.choice

    def mk(name, parts, analyses, extra=None):
        json.dump(bs.build(name, parts), open(f'{out}/{name}.bsc', 'w'), indent=1)
        sc = {'note': name, 'analyses': analyses}
        sc.update(extra or {})
        json.dump(sc, open(f'{out}/{name}.verify.json', 'w'), indent=1)

    op = lambda: {'type': 'op'}
    dc = lambda s, a, b, st: {'type': 'dc', 'source': s, 'start': a, 'stop': b, 'step': st}
    tran = lambda stop, ms: {'type': 'tran', 'stop': stop, 'maxStep': ms}
    ac = lambda s, f0, f1, ppd=10: {'type': 'ac', 'source': s, 'fstart': f0, 'fstop': f1, 'ppd': ppd}

    def pick(spec):
        return {k: fn() for k, (prob, fn) in spec.items() if random.random() < prob}

    for i in range(n):
        if 'd' in what:
            p = pick({
                'is': (1, lambda: lg(1e-17, 1e-8)), 'n': (0.8, lambda: U(0.8, 3)), 'rs': (0.7, lambda: lg(1e-3, 100)),
                'cjo': (0.7, lambda: lg(1e-13, 1e-9)), 'vj': (0.5, lambda: U(0.3, 1.2)), 'm': (0.5, lambda: U(0.2, 0.9)),
                'fc': (0.3, lambda: U(0.2, 0.8)), 'tt': (0.5, lambda: lg(1e-10, 1e-6)), 'bv': (0.6, lambda: lg(3, 300)),
                'ibv': (0.4, lambda: lg(1e-6, 1e-1)), 'ikf': (0.3, lambda: lg(1e-3, 10)), 'isr': (0.3, lambda: lg(1e-14, 1e-8)),
                'nr': (0.3, lambda: U(1, 3)), 'temp': (0.3, lambda: U(-40, 150)), 'eg': (0.2, lambda: U(0.6, 1.2)),
                'xti': (0.2, lambda: U(1, 5)), 'area': (0.2, lambda: lg(0.1, 10)),
            })
            mk(f'dio{i}', [('V1', 'vdc', ['a', '0'], {'v': 2}), ('R1', 'res', ['a', 'k'], {'r': ch((1, 10, 100, 1000))}), ('D1', 'diode', ['k', '0'], p)],
               [op(), dc('V1', -20, 5, 0.25), ac('V1', 1e3, 1e9, 10)])
            mk(f'dior{i}', [('V1', 'vpulse', ['a', '0'], {'v1': -5, 'v2': 5, 'delay': 1e-7, 'rise': 3e-7, 'fall': 3e-7, 'width': 2e-6, 'period': 5e-6}),
                            ('R1', 'res', ['a', 'k'], {'r': ch((10, 100, 1000))}), ('D1', 'diode', ['k', '0'], p)], [tran(8e-6, 1e-8)])
        if 'q' in what:
            typ = ch(('npn', 'pnp'))
            p = pick({
                'is': (1, lambda: lg(1e-17, 1e-11)), 'bf': (1, lambda: lg(5, 1000)), 'br': (0.7, lambda: lg(0.1, 20)),
                'nf': (0.3, lambda: U(0.9, 1.3)), 'nr': (0.2, lambda: U(0.9, 1.3)), 'vaf': (0.6, lambda: lg(10, 300)),
                'var': (0.3, lambda: lg(5, 200)), 'ikf': (0.5, lambda: lg(1e-3, 1)), 'ikr': (0.3, lambda: lg(1e-3, 1)),
                'ise': (0.4, lambda: lg(1e-15, 1e-10)), 'ne': (0.4, lambda: U(1.2, 2.2)), 'isc': (0.3, lambda: lg(1e-15, 1e-10)),
                'nc': (0.3, lambda: U(1.2, 2.2)), 'rb': (0.6, lambda: lg(1, 200)), 'irb': (0.2, lambda: lg(1e-4, 1e-2)),
                'rbm': (0.2, lambda: lg(0.5, 50)), 're': (0.5, lambda: lg(0.05, 5)), 'rc': (0.5, lambda: lg(0.05, 10)),
                'cje': (0.6, lambda: lg(1e-13, 1e-10)), 'vje': (0.4, lambda: U(0.5, 1)), 'mje': (0.4, lambda: U(0.25, 0.5)),
                'cjc': (0.6, lambda: lg(1e-13, 1e-10)), 'vjc': (0.4, lambda: U(0.4, 1)), 'mjc': (0.4, lambda: U(0.25, 0.5)),
                'xcjc': (0.2, lambda: U(0.1, 1)), 'tf': (0.5, lambda: lg(1e-11, 1e-9)), 'xtf': (0.2, lambda: U(0, 5)),
                'vtf': (0.2, lambda: U(1, 10)), 'itf': (0.2, lambda: lg(1e-3, 1)), 'tr': (0.4, lambda: lg(1e-9, 1e-6)),
                'temp': (0.3, lambda: U(-40, 125)), 'area': (0.15, lambda: lg(0.5, 4)), 'fc': (0.2, lambda: U(0.3, 0.8)),
                'cjs': (0.2, lambda: lg(1e-13, 1e-11)),
            })
            s = 1 if typ == 'npn' else -1
            mk(f'bjt{i}', [('VC', 'vdc', ['vcc', '0'], {'v': s * 10}), ('VB', 'vdc', ['vb', '0'], {'v': s * 3}),
                           ('RB', 'res', ['vb', 'b'], {'r': ch((100, 1000, 10000))}), ('RC', 'res', ['vcc', 'c'], {'r': ch((10, 100, 1000))}),
                           ('Q1', typ, ['c', 'b', '0'], p)],
               [op(), dc('VB', 0 if s > 0 else -5, 5 if s > 0 else 0, 0.1), dc('VC', 0 if s > 0 else -12, 12 if s > 0 else 0, 0.25)])
            mk(f'bjts{i}', [('VC', 'vdc', ['vcc', '0'], {'v': s * 5}),
                            ('V1', 'vpulse', ['vb', '0'], {'v1': 0, 'v2': s * 4, 'delay': 1e-7, 'rise': 3e-7, 'fall': 3e-7, 'width': 1e-6, 'period': 3e-6}),
                            ('RB', 'res', ['vb', 'b'], {'r': ch((100, 1000, 10000))}), ('RC', 'res', ['vcc', 'c'], {'r': ch((100, 1000))}),
                            ('Q1', typ, ['c', 'b', '0'], p)], [tran(5e-6, 1e-8)])
            mk(f'bjta{i}', [('VC', 'vdc', ['vcc', '0'], {'v': s * 10}),
                            ('V1', 'vsin', ['vb', '0'], {'amp': 1e-3, 'freq': 1000, 'offset': s * 0.65}), ('RB', 'res', ['vb', 'b'], {'r': 1}),
                            ('RC', 'res', ['vcc', 'c'], {'r': 1000}), ('Q1', typ, ['c', 'b', '0'], p)], [op(), ac('V1', 1e3, 1e10, 10)])
        if 'm' in what:
            typ = ch(('nmos', 'pmos'))
            lvl = ch((1, 2, 3))
            s = 1 if typ == 'nmos' else -1
            p = {'level': lvl, 'vto': s * U(0.4, 3), 'kp': lg(1e-5, 2e-3) if lvl > 1 else lg(1e-3, 2), 'lambda': ch((0, 0.01, 0.05))}
            p.update(pick({
                'gamma': (0.5, lambda: U(0.1, 1.2)), 'phi': (0.5, lambda: U(0.4, 0.9)), 'rd': (0.3, lambda: lg(0.1, 20)),
                'rs': (0.3, lambda: lg(0.1, 20)), 'cgso': (0.5, lambda: lg(1e-12, 1e-9)), 'cgdo': (0.5, lambda: lg(1e-12, 1e-9)),
                'cbd': (0.3, lambda: lg(1e-13, 1e-11)), 'cbs': (0.3, lambda: lg(1e-13, 1e-11)), 'is': (0.3, lambda: lg(1e-16, 1e-12)),
                'pb': (0.3, lambda: U(0.5, 1)), 'cj': (0.2, lambda: lg(1e-5, 1e-3)), 'mj': (0.2, lambda: U(0.3, 0.6)),
                'temp': (0.3, lambda: U(-40, 125)),
            }))
            if lvl > 1:
                p.update({'w': ch((1e-5, 1e-4, 1e-3)), 'l': ch((1e-6, 2e-6, 1e-5)), 'tox': ch((1e-8, 2e-8, 5e-8)), 'uo': ch((300, 600, 1000)),
                          'nsub': ch((1e15, 1e16, 1e17))})
                p.pop('kp')
                if lvl == 2:
                    p.update(pick({'ucrit': (0.4, lambda: lg(1e3, 1e5)), 'uexp': (0.4, lambda: U(0, 0.3)), 'vmax': (0.3, lambda: lg(1e4, 1e6)),
                                   'delta': (0.3, lambda: U(0, 2)), 'xj': (0.3, lambda: U(1e-7, 5e-7))}))
                if lvl == 3:
                    p.update(pick({'theta': (0.5, lambda: U(0, 0.3)), 'eta': (0.4, lambda: U(0, 1)), 'kappa': (0.4, lambda: U(0, 0.5)),
                                   'vmax': (0.3, lambda: lg(1e4, 1e6)), 'delta': (0.3, lambda: U(0, 2))}))
            mk(f'mos{i}', [('VD', 'vdc', ['vd', '0'], {'v': s * 5}), ('VG', 'vdc', ['vg', '0'], {'v': s * 3}),
                           ('RD', 'res', ['vd', 'd'], {'r': ch((1, 10, 100))}), ('M1', typ, ['d', 'vg', '0', '0'], p)],
               [op(), dc('VG', 0, s * 5, s * 0.1) if s > 0 else dc('VG', -5, 0, 0.1), dc('VD', 0 if s > 0 else -8, 8 if s > 0 else 0, 0.2)])
            mk(f'moss{i}', [('VD', 'vdc', ['vd', '0'], {'v': s * 5}),
                            ('V1', 'vpulse', ['vg', '0'], {'v1': 0, 'v2': s * 5, 'delay': 1e-7, 'rise': 3e-7, 'fall': 3e-7, 'width': 1e-6, 'period': 3e-6}),
                            ('RD', 'res', ['vd', 'd'], {'r': ch((10, 100, 1000))}), ('M1', typ, ['d', 'vg', '0', '0'], p)], [tran(5e-6, 1e-8)])
        if 'j' in what:
            typ = ch(('njf', 'pjf'))
            s = 1 if typ == 'njf' else -1
            p = {'vto': -s * U(0.5, 4), 'beta': lg(1e-4, 5e-2), 'lambda': ch((0, 0.01, 0.05))}
            p.update(pick({'rd': (0.4, lambda: lg(0.5, 30)), 'rs': (0.4, lambda: lg(0.5, 30)), 'cgs': (0.6, lambda: lg(1e-12, 1e-10)),
                           'cgd': (0.6, lambda: lg(1e-12, 1e-10)), 'pb': (0.4, lambda: U(0.5, 1)), 'is': (0.4, lambda: lg(1e-16, 1e-12)),
                           'b': (0.3, lambda: U(0, 1.5)), 'fc': (0.3, lambda: U(0.3, 0.7)), 'temp': (0.3, lambda: U(-40, 125)),
                           'n': (0.2, lambda: U(0.9, 1.5))}))
            mk(f'jf{i}', [('VD', 'vdc', ['vd', '0'], {'v': s * 8}), ('VG', 'vdc', ['vg', '0'], {'v': 0}),
                          ('RD', 'res', ['vd', 'd'], {'r': ch((1, 10, 100))}), ('J1', typ, ['d', 'vg', '0'], p)],
               [op(), dc('VG', -s * 5, s * 1, s * 0.1) if s > 0 else dc('VG', -1, 5, 0.1), dc('VD', 0 if s > 0 else -12, 12 if s > 0 else 0, 0.25)])
            mk(f'jfs{i}', [('VD', 'vdc', ['vd', '0'], {'v': s * 8}),
                           ('V1', 'vpulse', ['vg', '0'], {'v1': -s * 4, 'v2': s * 0.5, 'delay': 1e-7, 'rise': 3e-7, 'fall': 3e-7, 'width': 1e-6, 'period': 3e-6}),
                           ('RD', 'res', ['vd', 'd'], {'r': ch((10, 100, 1000))}), ('J1', typ, ['d', 'vg', '0'], p)], [tran(5e-6, 1e-8)])
        # controlled sources: V1 -> R1 -> controlling port; output into RL (and CL)
        for L_, typ, key, lo, hi in (('e', 'vcvs', 'gain', 1e-3, 1e3), ('g', 'vccs', 'gm', 1e-6, 1e2),
                                     ('h', 'ccvs', 'rt', 1e-2, 1e5), ('f', 'cccs', 'gain', 1e-3, 1e3)):
            if L_ not in what:
                continue
            val = lg(lo, hi) * ch((1, -1))
            rl = lg(10, 1e5)
            cl = ch((0, lg(1e-12, 1e-6)))
            fr = ch((100, 1e3, 1e4))
            if typ in ('vcvs', 'vccs'):
                core = [('E1', typ, ['o', '0', 'c', '0'], {key: val})]
                ctrl = [('R2', 'res', ['c', '0'], {'r': lg(100, 1e5)})]
            else:  # sense port in series with R2 to ground
                core = [('E1', typ, ['o', '0', 'c', 's'], {key: val})]
                ctrl = [('R2', 'res', ['s', '0'], {'r': lg(10, 1e4)})]
            parts = [('V1', 'vsin', ['a', '0'], {'amp': lg(0.01, 2), 'freq': fr, 'offset': ch((0, U(-1, 1)))}), ('R1', 'res', ['a', 'c'], {'r': lg(10, 1e4)})] \
                + ctrl + core + [('RL', 'res', ['o', '0'], {'r': rl})] + ([('CL', 'cap', ['o', '0'], {'c': cl})] if cl else [])
            mk(f'{typ}{i}', parts, [op(), dc('V1', -2, 2, 0.25), ac('V1', 10, 1e7, 10), tran(3 / fr, 3 / fr / 1000)])
        if 's' in what:
            parts = [('V1', 'vdc', ['a', '0'], {'v': U(1, 12)}), ('R1', 'res', ['a', 'b'], {'r': lg(1, 1e4)}),
                     ('S1', 'switch', ['b', 'c'], {'closed': ch((0, 1)), 'ron': lg(1e-3, 100), 'roff': lg(1e4, 1e12)}), ('R2', 'res', ['c', '0'], {'r': lg(1, 1e5)})]
            mk(f'sw{i}', parts, [op(), dc('V1', 0, 12, 1)])
        if 'x' in what:
            fr = ch((50, 1e3, 1e4, 1e5))
            parts = [('V1', 'vsin', ['a', '0'], {'amp': U(1, 10), 'freq': fr}), ('R1', 'res', ['a', 'p'], {'r': lg(0.1, 100)}),
                     ('T1', 'xfmr', ['p', '0', 's', '0'], {'lp': lg(1e-6, 1e-1), 'ratio': lg(0.05, 20), 'k': ch((0.999, U(0.5, 0.999), U(0.9, 1.0 - 1e-6)))}),
                     ('RL', 'res', ['s', '0'], {'r': lg(1, 1e4)})]
            if random.random() < 0.4:
                parts.append(('CS', 'cap', ['s', '0'], {'c': lg(1e-10, 1e-6)}))
            mk(f'xf{i}', parts, [op(), ac('V1', 1, 1e7, 10), tran(4 / fr, 4 / fr / 800)])
        if 't' in what:
            z0, td = lg(20, 200), lg(1e-10, 1e-8)
            lossy = random.random() < 0.3
            tp = {'z0': z0, 'td': td, 'len': 1}
            if lossy:
                tp['r'] = U(0.1, 5)
            rs, rl = lg(10, 300), ch((lg(10, 1000), 1e6))
            tr = max(td / 5, 1e-10)
            parts = [('V1', 'vpulse', ['a', '0'], {'v1': 0, 'v2': 1, 'delay': 2e-9, 'rise': tr, 'fall': tr, 'width': 10 * td, 'period': 40 * td}),
                     ('R1', 'res', ['a', 'p'], {'r': rs}), ('T1', 'tline', ['p', '0', 'o', '0'], tp), ('RL', 'res', ['o', '0'], {'r': rl})]
            if random.random() < 0.3:
                parts.append(('CL', 'cap', ['o', '0'], {'c': lg(1e-13, 1e-10)}))
            mk(f'tl{i}', parts, [op(), tran(30 * td, td / 40)], {'tranTol': 0.03} if lossy else {})
            parts = [('V1', 'vsin', ['a', '0'], {'amp': 1, 'freq': 1e6}), ('R1', 'res', ['a', 'p'], {'r': rs}),
                     ('T1', 'tline', ['p', '0', 'o', '0'], {'z0': z0, 'td': td, 'len': 1}), ('RL', 'res', ['o', '0'], {'r': rl})]
            mk(f'tla{i}', parts, [op(), ac('V1', 1e5, 1e9, 20)])
        if 'b' in what:
            kind = ch(('vsin', 'vpulse', 'vpwl', 'vfunc', 'vsquare', 'isin', 'ifunc', 'vfunc'))
            fr = ch((1e3, 1e4, 1e5))
            T = 1 / fr
            var = None
            if kind == 'vsin':
                p = {'amp': lg(0.1, 10), 'freq': fr, 'offset': U(-2, 2), 'phase': U(-180, 180), 'delay': ch((0, T * U(0, 2)))}
            elif kind == 'vpulse':
                p = {'v1': U(-3, 1), 'v2': U(1, 8), 'delay': ch((0, T * U(0, 1))), 'rise': T * lg(0.001, 0.2), 'fall': T * lg(0.001, 0.2),
                     'width': T * U(0.05, 0.4), 'period': T}
            elif kind == 'vpwl':
                ts = sorted(set(round(T * U(0.01, 3), 9) for _ in range(random.randint(3, 6))))
                p = {'points': [[0, 0]] + [[t, U(-5, 5)] for t in ts], 'td': ch((0, T * U(0, 1)))}
                if random.random() < 0.3:
                    p['r'] = 0
            elif kind in ('vfunc', 'ifunc'):
                var = ch(('square', 'sine', 'triangle', 'sawtooth'))
                p = {'wave': var, 'freq': fr, 'levels': ch(('from0', 'centred')), 'duty': U(0.1, 0.9), 'rise': T * lg(0.001, 0.1),
                     'fall': T * lg(0.001, 0.1), 'phase': ch((0, U(0, 360))), 'delay': ch((0, T * U(0, 2)))}
                p['vpp' if kind == 'vfunc' else 'ipp'] = lg(0.5, 10) if kind == 'vfunc' else lg(1e-4, 1e-2)
            elif kind == 'vsquare':
                p = {'vlo': U(-2, 0), 'vhi': U(1, 8), 'freq': fr, 'duty': U(0.1, 0.9), 'delay': ch((0, T * U(0, 2)))}
            else:  # isin
                p = {'amp': lg(1e-4, 1e-2), 'freq': fr, 'offset': U(-1e-3, 1e-3), 'phase': U(-180, 180), 'delay': ch((0, T * U(0, 2)))}
            part = ('V1', kind, ['a', '0'], p) if var is None else ('V1', kind, ['a', '0'], p, var)
            if kind in ('isin', 'ifunc'):
                load = [('R2', 'res', ['a', '0'], {'r': lg(10, 1e4)}), ('C1', 'cap', ['a', '0'], {'c': lg(1e-10, 1e-7)})]
            else:
                load = [('R1', 'res', ['a', 'k'], {'r': lg(10, 1e3)}), ('R2', 'res', ['k', '0'], {'r': lg(10, 1e4)}), ('C1', 'cap', ['k', '0'], {'c': lg(1e-10, 1e-7)})]
            mk(f'src{i}', [part] + load, [op(), tran(3 * T, T / 400)] + ([ac('V1', 1e2, 1e7, 10)] if kind in ('vsin', 'vpulse', 'vfunc') else []))
        if 'p' in what:
            parts = [('V1', 'vsin', ['a', '0'], {'amp': 1, 'freq': 1e3}), ('R1', 'res', ['a', 'b'], {'r': lg(1, 1e4)}),
                     ('L1', 'ind', ['b', 'c'], {'l': lg(1e-6, 1e-1), 'dcr': ch((0, lg(1e-3, 10)))}),
                     ('C1', 'cap', ['c', 'd'], {'c': lg(1e-9, 1e-4), 'esr': ch((0, lg(1e-3, 10)))}),
                     ('R2', 'res', ['d', '0'], {'r': lg(1, 1e4)}),
                     ('P1', 'pot', ['c', '0', 'w'], {'r': lg(1e3, 1e5), 'pos': U(0.05, 0.95)}, ch((None, 'log', 'rlog'))),
                     ('R3', 'res', ['w', '0'], {'r': lg(1e3, 1e6)})]
            mk(f'pas{i}', parts, [op(), ac('V1', 1, 1e7, 10), tran(5e-3, 5e-6)])
        if 'o' in what:
            p = {'gain': lg(1e3, 1e6), 'gbw': lg(1e5, 1e8), 'slew': lg(1e5, 1e8), 'vos': ch((0, U(-5e-3, 5e-3))), 'rail': ch((0, U(0.5, 2))),
                 'rout': lg(1, 200)}
            fr = ch((1e3, 1e4, 1e5))
            parts = [('VS', 'vsin', ['a', '0'], {'amp': U(0.05, 2), 'freq': fr, 'offset': U(-1, 1)}),
                     ('RI', 'res', ['a', 'n'], {'r': lg(1e3, 1e5)}), ('RF', 'res', ['n', 'o'], {'r': lg(1e3, 1e6)}),
                     ('U1', 'opamp', ['0', 'n', 'o', 'vp', 'vn'], p, '5pin'), ('VP', 'vdc', ['vp', '0'], {'v': ch((5, 12, 15))}),
                     ('VN', 'vdc', ['vn', '0'], {'v': -ch((5, 12, 15))}), ('RL', 'res', ['o', '0'], {'r': lg(500, 1e5)})]
            mk(f'opa{i}', parts, [op(), dc('VS', -1, 1, 0.1), ac('VS', 10, 1e8, 10), tran(3 / fr, 3 / fr / 600)])
        if 'c' in what:
            l_, c_ = lg(1e-6, 1e-2), lg(1e-9, 1e-5)
            f0 = 1 / (2 * math.pi * math.sqrt(l_ * c_))
            parts = [('R1', 'res', ['a', 'b'], {'r': lg(0.01, 1e3)}), ('L1', 'ind', ['b', 'c'], {'l': l_, 'ic': ch((0, U(-1, 1)))}),
                     ('C1', 'cap', ['c', 'a'], {'c': c_, 'ic': U(-5, 5)}), ('R2', 'res', ['c', '0'], {'r': lg(10, 1e5)}), ('RG', 'res', ['a', '0'], {'r': 1e-3})]
            mk(f'ric{i}', parts, [tran(8 / f0, 8 / f0 / 800)])
        if 'r' in what:
            dp = pick({'is': (1, lambda: lg(1e-15, 1e-8)), 'n': (0.7, lambda: U(1, 2)), 'rs': (0.8, lambda: lg(0.01, 10)),
                       'cjo': (0.5, lambda: lg(1e-12, 1e-10)), 'tt': (0.4, lambda: lg(1e-9, 1e-6)), 'bv': (0.5, lambda: lg(5, 100))})
            fr = ch((50, 1e3, 1e4))
            parts = [('V1', 'vsin', ['a', '0'], {'amp': U(2, 20), 'freq': fr}), ('R1', 'res', ['a', 'p'], {'r': lg(0.1, 100)}),
                     ('D1', 'diode', ['p', 'o'], dp), ('C1', 'cap', ['o', '0'], {'c': lg(1e-7, 1e-3)}), ('RL', 'res', ['o', '0'], {'r': lg(10, 1e4)})]
            if random.random() < 0.4:
                parts.append(('D2', 'diode', ['0', 'p'], dp))
            mk(f'rect{i}', parts, [op(), tran(4 / fr, 4 / fr / 600)])
        if 'i' in what:
            lvl = ch((1, 3))
            pn = {'level': lvl, 'vto': U(0.5, 1.2), 'kp': lg(5e-5, 5e-4) if lvl == 3 else lg(1e-4, 1e-2), 'lambda': ch((0, 0.02)),
                  'cgso': lg(1e-12, 1e-10), 'cgdo': lg(1e-12, 1e-10)}
            pp = dict(pn, vto=-pn['vto'])
            if lvl == 3:
                for d_ in (pn, pp):
                    d_.update({'w': 1e-5, 'l': 1e-6, 'tox': 2e-8, 'uo': 400, 'theta': U(0, 0.2), 'vmax': 1e5})
            vdd = ch((3.3, 5, 1.8))
            parts = [('VD', 'vdc', ['vdd', '0'], {'v': vdd}),
                     ('VI', 'vpulse', ['in', '0'], {'v1': 0, 'v2': vdd, 'delay': 1e-9, 'rise': 1e-9, 'fall': 1e-9, 'width': 5e-9, 'period': 1.5e-8}),
                     ('MP', 'pmos', ['out', 'in', 'vdd', 'vdd'], pp), ('MN', 'nmos', ['out', 'in', '0', '0'], pn),
                     ('CL', 'cap', ['out', '0'], {'c': lg(1e-14, 1e-11)})]
            mk(f'cmosi{i}', parts, [op(), dc('VI', 0, vdd, vdd / 40), tran(6e-8, 2e-11)])
    return len([f for f in os.listdir(out) if f.endswith('.bsc')])


if __name__ == '__main__':
    out, seed = sys.argv[1], int(sys.argv[2])
    n = int(sys.argv[3]) if len(sys.argv) > 3 else 10
    what = sys.argv[4] if len(sys.argv) > 4 else ''.join(KINDS)
    if os.path.isdir(out):
        for f in os.listdir(out):
            if f.endswith(('.bsc', '.json')):
                os.remove(os.path.join(out, f))
    print(make(seed, out, n, what), 'circuits in', out)
