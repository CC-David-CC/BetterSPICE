#!/usr/bin/env python3
"""Make the import fixtures of the UI suite (B3-29): small circuits written in the file formats of KiCad 6 to 10, EasyEDA Pro (V2
.epro) and LTspice (.asc), with the numbers each one must give written down BEFORE the importer sees it (expected.json).

    python tests/fixtures/import/make_fixtures.py          (rewrites the files next to this script)

Every circuit is built from a small netlist description: two-pin parts, each pin sitting on a named net, so the expected part
count, net count and DC operating point follow from the description, not from what an importer produced. Written by hand for
this suite: no vendor file, no library part and no one's design is in here.

expected.json: { "<file>": { "parts": n, "nets": n, "op": { "<net>": volts, ... }, "unmatched": [..] } } and "bad": the three
damaged files, each with the words its message must contain.
"""
import json, os, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))

# name -> (title, [(ref, kind, value, pin1 net, pin2 net)], {net: volts expected from a DC solve (hand calculated)})
# kinds: R C L D V (V: pin1 is +). Ground is the net "0".
CIRCUITS = {
    'divider10k': ('Divider 10 V 10k 10k', [('V1', 'V', '10', 'IN', '0'), ('R1', 'R', '10k', 'IN', 'MID'), ('R2', 'R', '10k', 'MID', '0')], {'IN': 10.0, 'MID': 5.0}),
    'divider_1k_3k': ('Divider 12 V 1k 3k', [('V1', 'V', '12', 'IN', '0'), ('R1', 'R', '1k', 'IN', 'OUT'), ('R2', 'R', '3k', 'OUT', '0')], {'OUT': 9.0}),
    'rc_lowpass': ('RC low pass, DC', [('V1', 'V', '5', 'IN', '0'), ('R1', 'R', '1k', 'IN', 'OUT'), ('C1', 'C', '1u', 'OUT', '0')], {'OUT': 5.0}),
    'rl_dc': ('RL, the inductor is a short at DC', [('V1', 'V', '6', 'IN', '0'), ('R1', 'R', '100', 'IN', 'X'), ('L1', 'L', '10m', 'X', '0')], {'X': 0.0}),
    'series3': ('Three in series 9 V', [('V1', 'V', '9', 'A', '0'), ('R1', 'R', '1k', 'A', 'B'), ('R2', 'R', '2k', 'B', 'C'), ('R3', 'R', '3k', 'C', '0')], {'B': 7.5, 'C': 4.5}),
    'parallel': ('Parallel pair then a series resistor', [('V1', 'V', '10', 'A', '0'), ('R1', 'R', '1k', 'A', 'B'), ('R2', 'R', '1k', 'A', 'B'), ('R3', 'R', '500', 'B', '0')], {'B': 5.0}),
    'diode_drop': ('Resistor and diode', [('V1', 'V', '5', 'A', '0'), ('R1', 'R', '1k', 'A', 'K'), ('D1', 'D', '1N4148', 'K', '0')], {}),
    'bridge_div': ('Two dividers from one supply', [('V1', 'V', '8', 'A', '0'), ('R1', 'R', '1k', 'A', 'L'), ('R2', 'R', '3k', 'L', '0'), ('R3', 'R', '3k', 'A', 'M'), ('R4', 'R', '1k', 'M', '0')], {'L': 6.0, 'M': 2.0}),
    'rlc_series': ('Series R L C, DC', [('V1', 'V', '5', 'A', '0'), ('R1', 'R', '220', 'A', 'B'), ('L1', 'L', '1m', 'B', 'C'), ('C1', 'C', '10n', 'C', '0')], {'C': 5.0}),
    'two_sources': ('Two sources, one divider between them', [('V1', 'V', '10', 'A', '0'), ('V2', 'V', '4', 'B', '0'), ('R1', 'R', '3k', 'A', 'M'), ('R2', 'R', '3k', 'M', 'B')], {'M': 7.0}),
}
KICAD = [  # (circuit, file stem, version number, generator_version) KiCad 6, 7, 8, 9, 10
    ('divider10k', 'kicad6_divider', 20211123, None), ('divider_1k_3k', 'kicad7_divider', 20230121, '7.0'), ('rc_lowpass', 'kicad8_rc', 20231120, '8.0'),
    ('series3', 'kicad9_series3', 20250114, '9.0'), ('bridge_div', 'kicad10_bridge', 20260101, '10.0'), ('rl_dc', 'kicad8_rl', 20231120, '8.0'),
    ('parallel', 'kicad7_parallel', 20230121, '7.0'), ('diode_drop', 'kicad9_diode', 20250114, '9.0'), ('rlc_series', 'kicad6_rlc', 20211123, None),
    ('two_sources', 'kicad10_two_sources', 20260101, '10.0'),
]
EASYEDA = [('divider10k', 'easyeda_divider'), ('divider_1k_3k', 'easyeda_divider2'), ('series3', 'easyeda_series3'), ('parallel', 'easyeda_parallel'), ('bridge_div', 'easyeda_bridge')]
LTSPICE = [('divider10k', 'lt_divider'), ('divider_1k_3k', 'lt_divider2'), ('rc_lowpass', 'lt_rc'), ('rl_dc', 'lt_rl'), ('series3', 'lt_series3'), ('parallel', 'lt_parallel'),
           ('diode_drop', 'lt_diode'), ('bridge_div', 'lt_bridge'), ('rlc_series', 'lt_rlc'), ('two_sources', 'lt_two_sources')]


def nets_of(parts):
    return sorted({n for p in parts for n in (p[3], p[4])})


def values_of(parts):
    return {p[0]: si(p[2]) for p in parts if p[1] in 'RCLV'}


def bare3(parts):
    """Resistors whose value is a bare three-digit number such as "500": KiCad and LTspice mean ohms there."""
    return [p[0] for p in parts if p[1] == 'R' and p[2].isdigit() and len(p[2]) == 3]


def si(v):
    m = {'p': 1e-12, 'n': 1e-9, 'u': 1e-6, 'm': 1e-3, 'k': 1e3, 'meg': 1e6}
    for s in ('meg', 'p', 'n', 'u', 'm', 'k'):
        if v.endswith(s):
            return float(v[:-len(s)]) * m[s]
    return float(v)


# ------------------------------------------------------------------------------------------------------------- KiCad
LIB = {
    'R': ('Device:R', 'R', 3.81, '(pin_numbers hide) (pin_names (offset 0))', '(rectangle (start -1.016 -2.54) (end 1.016 2.54) (stroke (width 0.254) (type default)) (fill (type none)))', ('1', '2')),
    'C': ('Device:C', 'C', 3.81, '(pin_numbers hide) (pin_names (offset 0.254))', '(polyline (pts (xy -2.032 -0.762) (xy 2.032 -0.762)) (stroke (width 0.508) (type default)) (fill (type none)))', ('1', '2')),
    'L': ('Device:L', 'L', 3.81, '(pin_numbers hide) (pin_names (offset 1.016) hide)', '(arc (start 0 -2.54) (mid 0.635 -1.905) (end 0 -1.27) (stroke (width 0) (type default)) (fill (type none)))', ('1', '2')),
    'D': ('Device:D', 'D', 3.81, '(pin_numbers hide) (pin_names (offset 1.016) hide)', '(polyline (pts (xy -1.27 1.27) (xy -1.27 -1.27) (xy 1.27 0) (xy -1.27 1.27)) (stroke (width 0.254) (type default)) (fill (type none)))', ('1', '2')),
    'V': ('Simulation_SPICE:VDC', 'V', 5.08, '(pin_numbers hide) (pin_names (offset 0.0254))', '(circle (center 0 0) (radius 2.54) (stroke (width 0.254) (type default)) (fill (type none)))', ('1', '2')),
}


def kicad_lib(kind, with_sim):
    lib_id, ref, py, head, body, nums = LIB[kind]
    short = lib_id.split(':')[1]
    sim = ''
    if kind == 'V':
        sim = '(property "Sim.Device" "V" (at 0 0 0) (effects (font (size 1.27 1.27)) hide)) (property "Sim.Type" "DC" (at 0 0 0) (effects (font (size 1.27 1.27)) hide)) (property "Sim.Pins" "1=+ 2=-" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))'
    if kind == 'D':
        sim = '(property "Sim.Device" "D" (at 0 0 0) (effects (font (size 1.27 1.27)) hide)) (property "Sim.Pins" "1=K 2=A" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))'
    plen = 2.54 if kind == 'V' else 1.27
    return (f'    (symbol "{lib_id}" {head} (in_bom yes) (on_board yes)\n'
            f'      (property "Reference" "{ref}" (at 2.032 0 90) (effects (font (size 1.27 1.27))))\n'
            f'      (property "Value" "{ref}" (at 0 0 90) (effects (font (size 1.27 1.27))))\n      {sim}\n'
            f'      (symbol "{short}_0_1" {body})\n'
            f'      (symbol "{short}_1_1"\n'
            f'        (pin passive line (at 0 {py} 270) (length {plen}) (name "~" (effects (font (size 1.27 1.27)))) (number "{nums[0]}" (effects (font (size 1.27 1.27)))))\n'
            f'        (pin passive line (at 0 {-py} 90) (length {plen}) (name "~" (effects (font (size 1.27 1.27)))) (number "{nums[1]}" (effects (font (size 1.27 1.27)))))))')


GND_LIB = '''    (symbol "power:GND" (power) (pin_names (offset 0)) (in_bom yes) (on_board yes)
      (property "Reference" "#PWR" (at 0 -6.35 0) (effects (font (size 1.27 1.27)) hide))
      (property "Value" "GND" (at 0 -3.81 0) (effects (font (size 1.27 1.27))))
      (symbol "GND_0_1" (polyline (pts (xy 0 0) (xy 0 -1.27) (xy 1.27 -1.27) (xy 0 -2.54) (xy -1.27 -1.27) (xy 0 -1.27)) (stroke (width 0) (type default)) (fill (type none))))
      (symbol "GND_1_1" (pin power_in line (at 0 0 270) (length 0) hide (name "GND" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))))'''


def kicad_sch(key, version, gen):
    title, parts, _ = CIRCUITS[key]
    kinds = sorted({p[1] for p in parts})
    uid = [0]

    def u():
        uid[0] += 1
        return f'"{uid[0]:08x}-0000-0000-0000-{uid[0]:012x}"'
    head = f'(kicad_sch (version {version}) (generator "eeschema")' + (f' (generator_version "{gen}")' if gen else '') + f'\n  (uuid {u()})\n  (paper "A4")\n  (title_block (title "{title}"))\n  (lib_symbols\n'
    head += '\n'.join(kicad_lib(k, True) for k in kinds) + '\n' + GND_LIB + '\n  )\n'
    body, gnd, n = '', 0, 0
    # parts on a grid: column i at x = 40 + 30 i, centre y = 80
    for i, (ref, kind, val, a, b) in enumerate(parts):
        x, y = 40.64 + 30.48 * i, 80.01
        py = LIB[kind][2]
        lib_id = LIB[kind][0]
        simp = f'\n    (property "Sim.Params" "dc={si(val)}" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))' if kind == 'V' else ''
        body += (f'  (symbol (lib_id "{lib_id}") (at {x} {y} 0) (unit 1) (in_bom yes) (on_board yes) (dnp no) (uuid {u()})\n'
                 f'    (property "Reference" "{ref}" (at {x + 2.54} {y} 0) (effects (font (size 1.27 1.27))))\n'
                 f'    (property "Value" "{val}" (at {x + 2.54} {y + 2.54} 0) (effects (font (size 1.27 1.27)))){simp}\n'
                 f'    (pin "1" (uuid {u()})) (pin "2" (uuid {u()}))\n'
                 f'    (instances (project "fx" (path "/" (reference "{ref}") (unit 1)))))\n')
        # pin 1 sits at y - py (top), pin 2 at y + py (bottom): a net per pin
        for (px, py_, net) in ((x, y - py, a), (x, y + py, b)):
            if net == '0':
                gnd += 1
                body += (f'  (symbol (lib_id "power:GND") (at {px} {py_} 0) (unit 1) (in_bom yes) (on_board yes) (dnp no) (uuid {u()})\n'
                         f'    (property "Reference" "#PWR0{gnd}" (at {px} {py_} 0) (effects (font (size 1.27 1.27)) hide))\n'
                         f'    (property "Value" "GND" (at {px} {py_} 0) (effects (font (size 1.27 1.27))))\n    (pin "1" (uuid {u()}))\n'
                         f'    (instances (project "fx" (path "/" (reference "#PWR0{gnd}") (unit 1)))))\n')
            else:
                body += f'  (label "{net}" (at {px} {py_} 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid {u()}))\n'
    return head + body + '  (sheet_instances (path "/" (page "1")))\n)\n'


# ------------------------------------------------------------------------------------------------------------- LTspice
LT = {'R': ('res', (16, 16), (16, 96)), 'C': ('cap', (16, 0), (16, 64)), 'L': ('ind', (16, 16), (16, 96)), 'D': ('diode', (16, 0), (16, 64)), 'V': ('voltage', (0, 16), (0, 96))}


def ltspice(key):
    title, parts, _ = CIRCUITS[key]
    out = ['Version 4', 'SHEET 1 1200 680']
    flags = []
    for i, (ref, kind, val, a, b) in enumerate(parts):
        sym, p1, p2 = LT[kind]
        x, y = 96 + 160 * i, 96
        out.append(f'SYMBOL {sym} {x} {y} R0')
        out.append(f'SYMATTR InstName {ref}')
        out.append(f'SYMATTR Value {val}')
        for (dx, dy), net in ((p1, a), (p2, b)):
            flags.append(f'FLAG {x + dx} {y + dy} {net}')
    return '\n'.join(out + flags) + '\n'


# Minimal LTspice symbols (.asy), written next to the schematics: the LTspice importer takes a symbol from the folder of the schematic
# or from an installed LTspice, and the suite must not depend on an installation. Only a drawing and the pins (where LTspice has them).
ASY = {
    'res': ('R', [(16, 16, 16, 32), (16, 32, 16, 80), (16, 80, 16, 96)], (16, 16), (16, 96)),
    'cap': ('C', [(16, 0, 16, 24), (0, 24, 32, 24), (0, 40, 32, 40), (16, 40, 16, 64)], (16, 0), (16, 64)),
    'ind': ('L', [(16, 16, 16, 32), (16, 32, 16, 80), (16, 80, 16, 96)], (16, 16), (16, 96)),
    'diode': ('D', [(16, 0, 16, 20), (0, 20, 32, 20), (16, 20, 16, 44), (16, 44, 16, 64)], (16, 0), (16, 64)),
    'voltage': ('V', [(0, 16, 0, 40), (0, 56, 0, 96)], (0, 16), (0, 96)),
}


def asy(name):
    prefix, lines, p1, p2 = ASY[name]
    out = ['Version 4', 'SymbolType CELL']
    out += [f'LINE Normal {a} {b} {c} {d}' for a, b, c, d in lines]
    out += [f'PIN {p1[0]} {p1[1]} NONE 0', 'PINATTR PinName 1', 'PINATTR SpiceOrder 1', f'PIN {p2[0]} {p2[1]} NONE 0', 'PINATTR PinName 2', 'PINATTR SpiceOrder 2',
            f'SYMATTR Prefix {prefix}', f'SYMATTR InstName {prefix}1']
    return ''.join(x + '\r\n' for x in out)


# ------------------------------------------------------------------------------------------------------------- EasyEDA Pro V2
RES_SYM = '''["DOCTYPE","SYMBOL","1.1"]
["HEAD",{"symbolType":2,"originX":0,"originY":0,"version":"0.13.0"}]
["PART","RES.1",{"BBOX":[-10,-5,10,5]}]
["PIN","e4",1,1,-20,0,10,0,null,0,0,1]
["ATTR","e5","e4","NAME","1",false,false,-6,-1.9,0,"st4",0]
["ATTR","e6","e4","NUMBER","1",false,false,-14,2.1,0,"st5",0]
["PIN","e10",1,1,20,0,10,180,null,0,0,1]
["ATTR","e11","e10","NAME","2",false,false,6,-1.9,0,"st5",0]
["ATTR","e12","e10","NUMBER","2",false,false,14,2.1,0,"st4",0]
'''
GND_SYM = '''["DOCTYPE","SYMBOL","1.0"]
["HEAD",{"originX":0,"originY":0,"version":"1.5.21","symbolType":18}]
["PART","",{"BBOX":[-10,-10,10,-19]}]
["ATTR","e46","","Global Net Name","GND",0,1,0,-25,0,"st2",0]
["PIN","e15",1,1,0,0,10,270,null,0,0]
["ATTR","e16","e15","NAME","Pin1",0,0,0,-10,90,"st3",0]
["ATTR","e17","e15","NUMBER","1",0,0,-1,-10,90,"st4",0]
'''


def power_sym(name, up):
    return f'''["DOCTYPE","SYMBOL","1.0"]
["HEAD",{{"originX":0,"originY":0,"version":"1.5.21","symbolType":18}}]
["PART","",{{"BBOX":[-10,10,10,19]}}]
["ATTR","e46","","Global Net Name","{name}",0,1,0,25,0,"st2",0]
["PIN","e15",1,1,0,0,10,90,null,0,0]
["ATTR","e16","e15","NAME","Pin1",0,0,0,10,90,"st3",0]
["ATTR","e17","e15","NUMBER","1",0,0,-1,10,90,"st4",0]
'''


def zip_store(path, entries):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_STORED) as z:
        for n, d in entries:
            zi = zipfile.ZipInfo(n, (2026, 1, 1, 0, 0, 0))
            z.writestr(zi, d)


def easyeda(key, path):
    """Resistors only, the supply as a power port named after the voltage: +10V and so on. One page, vertical parts (rotation 90)."""
    title, parts, _ = CIRCUITS[key]
    rs = [p for p in parts if p[1] == 'R']
    supply = [p for p in parts if p[1] == 'V'][0]
    vname = '+%gV' % si(supply[2])
    syms = {'symR': {'title': 'RES', 'type': 2}, 'symG': {'title': 'GND', 'type': 18}, 'symV': {'title': vname, 'type': 18}}
    devs = {'devR': {'title': '0603WAF', 'attributes': {'Symbol': 'symR', 'Value': '', 'Designator': 'R?'}},
            'devG': {'title': 'GND', 'attributes': {'Symbol': 'symG', 'Global Net Name': 'GND'}},
            'devV': {'title': vname, 'attributes': {'Symbol': 'symV', 'Global Net Name': vname}}}
    proj = {'schematics': {'s1': {'name': title, 'sheets': [{'name': 'P1', 'id': 1, 'uuid': 'u1'}]}}, 'symbols': syms, 'devices': devs, 'footprints': {}}
    lines = ['["DOCTYPE","SCH","1.1"]', '["HEAD",{"originX":0,"originY":0,"version":"2.1"}]']
    n = [0]

    def nid(p='x'):
        n[0] += 1
        return f'{p}{n[0]}'

    def net_name(x):
        return {'0': 'GND', supply[3]: vname}.get(x, x)
    # a part per column, vertical: top pin at (X, 80), bottom pin at (X, 40)? V2 y is up: rot 90 puts pin1 at (X, Y-20), pin2 at (X, Y+20)
    for i, (ref, kind, val, a, b) in enumerate(rs):
        X, Y = 100 + 60 * i, 80
        c = nid('c')
        lines += [f'["COMPONENT","{c}","RES.1",{X},{Y},90,0,{{}},0]', f'["ATTR","{nid("a")}","{c}","Device","devR",0,0,null,null,0,"st1",0]',
                  f'["ATTR","{nid("a")}","{c}","Designator","{ref}",0,1,{X},{Y},0,"st1",0]', f'["ATTR","{nid("a")}","{c}","Value","{val}",0,0,null,null,0,"st1",0]']
        for (py, net) in ((Y - 20, a), (Y + 20, b)):
            nm = net_name(net)
            w = nid('w')
            d = -10 if py < Y else 10
            lines += [f'["WIRE","{w}",[[{X},{py},{X},{py + d}]],"st9",0]', f'["ATTR","{nid("n")}","{w}","NET","{nm}",0,0,{X},{py + d // 2},0,"st2",0]']
            if nm == 'GND':
                g = nid('c'); lines += [f'["COMPONENT","{g}","",{X},{py + d},0,0,{{}},0]', f'["ATTR","{nid("a")}","{g}","Device","devG",0,0,null,null,0,"st1",0]']
            elif nm == vname:
                v = nid('c'); lines += [f'["COMPONENT","{v}","",{X},{py + d},0,0,{{}},0]', f'["ATTR","{nid("a")}","{v}","Device","devV",0,0,null,null,0,"st1",0]']
    zip_store(path, [('project.json', json.dumps(proj)), ('SHEET/s1/1.esch', '\n'.join(lines) + '\n'), ('SYMBOL/symR.esym', RES_SYM), ('SYMBOL/symG.esym', GND_SYM), ('SYMBOL/symV.esym', power_sym(vname, True))])
    return vname


def main():
    exp = {}
    for key, stem, ver, gen in KICAD:
        title, parts, op = CIRCUITS[key]
        open(os.path.join(HERE, stem + '.kicad_sch'), 'w', encoding='utf-8', newline='\n').write(kicad_sch(key, ver, gen))
        exp[stem + '.kicad_sch'] = {'parts': len(parts), 'nets': len(nets_of(parts)), 'op': op, 'kind': 'kicad', 'version': ver, 'values': values_of(parts), 'bare3': bare3(parts)}
    for n in ASY:
        open(os.path.join(HERE, n + '.asy'), 'w', encoding='utf-8', newline='').write(asy(n))
    for key, stem in LTSPICE:
        title, parts, op = CIRCUITS[key]
        open(os.path.join(HERE, stem + '.asc'), 'w', encoding='utf-8', newline='\r\n').write(ltspice(key))
        exp[stem + '.asc'] = {'parts': len(parts), 'nets': len(nets_of(parts)), 'op': op, 'kind': 'ltspice', 'values': values_of(parts), 'bare3': bare3(parts)}
    for key, stem in EASYEDA:
        title, parts, op = CIRCUITS[key]
        vname = easyeda(key, os.path.join(HERE, stem + '.epro'))
        rs = [p for p in parts if p[1] == 'R']
        # EasyEDA: the supply is a power port, not a part, so the parts are the resistors; nets are those of the resistors
        nets = sorted({n for p in rs for n in (p[3], p[4])})
        sup = [p for p in parts if p[1] == 'V'][0][3]
        exp[stem + '.epro'] = {'parts': len(rs), 'nets': len(nets), 'op': {(vname if k == sup else k): v for k, v in op.items()}, 'kind': 'easyeda', 'supplyPort': vname, 'supplies': 1, 'values': values_of(rs), 'bare3': bare3(rs)}
    # three damaged files: each must give a plain message (the words it must contain), no crash, nothing opened
    open(os.path.join(HERE, 'bad_truncated.kicad_sch'), 'w', encoding='utf-8', newline='\n').write(kicad_sch('divider10k', 20231120, '8.0')[:900])
    open(os.path.join(HERE, 'bad_binary.asc'), 'wb').write(bytes(range(256)) * 4)
    zip_store(os.path.join(HERE, 'bad_empty.epro'), [('readme.txt', 'not a project')])
    exp['bad'] = {'bad_truncated.kicad_sch': ['schematic'], 'bad_binary.asc': [], 'bad_empty.epro': []}
    json.dump(exp, open(os.path.join(HERE, 'expected.json'), 'w'), indent=1, sort_keys=True)
    print(f'{len(KICAD)} KiCad, {len(LTSPICE)} LTspice, {len(EASYEDA)} EasyEDA Pro files and 3 bad ones in {HERE}')


if __name__ == '__main__':
    main()
