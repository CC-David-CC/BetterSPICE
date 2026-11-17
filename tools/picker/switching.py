"""The switching-regulator classifier of bs-models (ic.rs switching_pins / switching_part), the same rule in Python, and the
part-number base of the TI WEBENCH model names."""
import re

SW_PINS = set('sw lx ph vsw boot bst cb hg lg ho lo gate drv dr comp rt rtclk sync ilim cs isen hs hb l1 l2 l ll vbst swc swe drc ipk sc se tc cii isense ifb osc ton fsw dem l4a l4b drain'.split())
SW_PREFIX = [('LM25', 2), ('LM26', 2), ('TPS5', 1), ('TPS6', 1), ('MC3406', 1), ('MC3306', 1), ('NCP12', 2), ('UC38', 2), ('UC28', 2), ('UC18', 2), ('UCC38', 2)]


def norm(p):
    return re.sub(r'[^a-z0-9]', '', p.lower())


def switching_pins(pins):
    for p in pins:
        n = norm(p)
        b = n.rstrip('0123456789')
        if b in SW_PINS:
            return True
    return False


def switching_part(mpn, name, pins):
    if switching_pins(pins):
        return True
    for n in (mpn, name):
        u = n.upper()
        for p, k in SW_PREFIX:
            if u.startswith(p) and len(u) - len(p) >= k and u[len(p):len(p) + k].isdigit():
                return True
    return False


def base_part(mpn):
    """TPS54620_TRANS -> TPS54620, LM5155-Q1_AVG -> LM5155-Q1"""
    return re.split(r'_(?:TRANS|TRAN|AVG|AVERAGE|AVE|PS|PSPICE|SVCC|VCSS)', mpn, flags=re.I)[0].split('_')[0]
