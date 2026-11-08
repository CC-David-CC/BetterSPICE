"""Build tools/model-index/datasheet-figures.json and mirror it to ui/src/panels/library/datasheet-figures.json.

The datasheet column of the Key figures section (ui/src/panels/library/keyfigures.ts, crates/bs-models/src/info.rs).
Sources: the overnight audit tables (audit_ics_specs.OPAMP_DS: GBW and slew; audit_mos_datasheets.json: Vth, Rds(on);
audit_bjt_jfet_specs.json: JFET Idss and Vgs(off)) and EXTRA below. `read` says how a row was obtained:
  fetched     the maker's PDF was fetched and the number read from its table
  audit       the audit re-read it from the maker's PDF (audit_ics_specs.FETCHED, `read: re-read`)
  remembered  typical value of the maker's datasheet written from memory, not re-read
Usage: python tools/model-index/datasheet_figures.py [--check]
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'datasheet-figures.json')
DST = os.path.normpath(os.path.join(HERE, '..', '..', 'ui', 'src', 'panels', 'library', 'datasheet-figures.json'))


def norm(s):
    return re.sub(r'[^A-Z0-9]', '', (s or '').upper())


TI = 'https://www.ti.com/lit/ds/symlink/{}.pdf'
# typ / min / max per figure id (ids are the `ds` keys of key-figures.json), SI units
EXTRA = {
    'LM358': dict(kind='opamp', doc='TI LM358 datasheet SLOS068AB, 5 V table', url=TI.format('lm358'), read='fetched',
                  fig={'gbw': {'typ': 0.7e6}, 'slew': {'typ': 0.3e6}, 'vos': {'typ': 2e-3, 'max': 7e-3}, 'ib': {'typ': 20e-9, 'max': 250e-9},
                       'iq': {'typ': 350e-6, 'max': 600e-6}, 'noise': {'typ': 40e-9}, 'a0_db': {'typ': 100}, 'vsupply': {'min': 3, 'max': 32}},
                  note={'iq': 'per amplifier, VS = 5 V', 'a0_db': 'VS = 15 V, RL 2 kOhm'}),
    'TL072': dict(kind='opamp', doc='TI TL07x datasheet (TL07xH, the current TL072 die), 5 V to 40 V table', url=TI.format('tl072'), read='fetched',
                  fig={'gbw': {'typ': 5.25e6}, 'slew': {'typ': 20e6}, 'vos': {'typ': 1e-3, 'max': 4e-3}, 'ib': {'typ': 1e-12, 'max': 300e-12}},
                  note={'vos': 'TL07xH, VS = 40 V', 'ib': 'TL07xH, DCK and DBV packages'}),
    'OPA2134': dict(kind='opamp', doc='TI OPA134 / OPA2134 datasheet', url=TI.format('opa2134'), read='remembered',
                    fig={'vos': {'typ': 0.5e-3, 'max': 2e-3}, 'ib': {'typ': 5e-12}, 'noise': {'typ': 8e-9}, 'vsupply': {'min': 5, 'max': 36}},
                    note={}),
    'LM393': dict(kind='comparator', doc='TI LM393 datasheet', url=TI.format('lm393'), read='remembered',
                  fig={'vos': {'typ': 2e-3, 'max': 5e-3}, 'iq': {'typ': 0.4e-3, 'max': 1e-3}, 'vsupply': {'min': 2, 'max': 36}},
                  text={'out_type': 'open collector'}, note={'iq': 'both comparators'}),
    'LM7805': dict(kind='regulator', doc='TI LM340 / LM78xx datasheet SNOSBT0L, LM340A 5 V table', url=TI.format('lm7800'), read='fetched',
                   fig={'vout': {'typ': 5.0, 'min': 4.9, 'max': 5.1}, 'vdo': {'typ': 2.0}, 'iq': {'max': 6e-3}, 'iout_max': {'typ': 1.5}},
                   note={'vout': 'TJ = 25 C, IO = 1 A, VI = 10 V', 'vdo': 'at 1 A', 'iq': 'TJ = 25 C'}),
    'LM317': dict(kind='regulator', doc='TI LM317 datasheet', url=TI.format('lm317'), read='remembered',
                  fig={'iq': {'typ': 50e-6, 'max': 100e-6}, 'iout_max': {'typ': 1.5}, 'vin_max': {'max': 40}},
                  note={'iq': 'adjust pin current, not a quiescent current'}),
    'TL431': dict(kind='reference', doc='TI TL431 datasheet, TL431C table', url=TI.format('tl431'), read='fetched',
                  fig={'vref': {'typ': 2.495, 'min': 2.44, 'max': 2.55}, 'zka': {'typ': 0.2, 'max': 0.5}, 'imin': {'typ': 0.4e-3, 'max': 1e-3}},
                  note={'vref': 'TL431C, VKA = Vref, IKA = 10 mA', 'zka': 'IKA = 1 mA to 100 mA, f below 1 kHz'}),
    'IRF540N': dict(kind='nmos', doc='Infineon IRF540N datasheet', url='https://www.infineon.com/dgdl/irf540n.pdf', read='remembered',
                    fig={'vth': {'min': 2.0, 'max': 4.0}, 'rds': {'max': 0.044}, 'vds': {'min': 100}, 'id': {'typ': 33}, 'ciss': {'typ': 1960e-12},
                         'coss': {'typ': 250e-12}, 'crss': {'typ': 40e-12}, 'qg': {'max': 71e-9}, 'vsd': {'max': 1.2}},
                    note={'vth': 'Id = 250 uA', 'rds': 'Vgs = 10 V, Id = 16 A', 'id': 'Tc = 25 C', 'ciss': 'Vds = 25 V', 'qg': 'Vgs = 10 V'}),
    '2N3904': dict(kind='npn', doc='onsemi 2N3904 datasheet', url='https://www.onsemi.com/pdf/datasheet/2n3903-d.pdf', read='remembered',
                   fig={'hfe_1m': {'min': 70}, 'hfe_10m': {'min': 100, 'max': 300}, 'vcesat': {'max': 0.2}, 'vbe': {'min': 0.65, 'max': 0.85},
                        'ft': {'min': 300e6}, 'vceo': {'min': 40}, 'ic': {'typ': 0.2}},
                   note={'vcesat': 'Ic = 10 mA, Ib = 1 mA', 'vbe': 'Ic = 10 mA, Ib = 1 mA', 'hfe_1m': 'Vce = 1 V', 'hfe_10m': 'Vce = 1 V'}),
    '1N4148': dict(kind='diode', doc='onsemi / Fairchild 1N4148 datasheet', url='https://www.onsemi.com/pdf/datasheet/1n4148-d.pdf', read='remembered',
                   fig={'vf_10m': {'max': 1.0}, 'ir': {'max': 25e-9}, 'vrrm': {'typ': 100}, 'cj': {'max': 4e-12}, 'trr': {'max': 4e-9}, 'if_max': {'typ': 0.2}},
                   note={'ir': 'VR = 20 V, not 5 V', 'cj': 'VR = 0, 1 MHz'}),
    '1N4733A': dict(kind='zener', doc='onsemi 1N4728A-1N4764A datasheet', url='https://www.onsemi.com/pdf/datasheet/1n4728a-d.pdf', read='remembered',
                    fig={'vz': {'typ': 5.1}, 'ir': {'max': 10e-6}},
                    note={'vz': 'at Izt = 49 mA, 1 W part', 'ir': 'VR = 1 V'}),
}


def build():
    parts = {}
    sys.path.insert(0, HERE)
    try:
        import audit_ics_specs as S
        for mpn, (gbw, sr, url) in S.OPAMP_DS.items():
            parts[norm(mpn)] = dict(kind='opamp', doc=f'{mpn} datasheet', url=url, read='audit' if mpn in S.FETCHED else 'remembered',
                                    fig={'gbw': {'typ': gbw}, 'slew': {'typ': sr}})
        for mpn, (typ, url) in S.CMP_DS.items():
            parts[norm(mpn)] = dict(kind='comparator', doc=f'{mpn} datasheet', url=url, read='audit' if mpn in S.FETCHED else 'remembered',
                                    fig={}, text={'out_type': 'open collector' if typ == 'oc' else 'push-pull'})
    except Exception as e:  # the audit module needs the catalog tools; the rest still builds
        print('audit_ics_specs not usable:', e)
    d = json.load(open(os.path.join(HERE, 'audit_mos_datasheets.json'), encoding='utf-8'))
    for p in d['parts']:
        fig = {}
        if p.get('vth'):
            fig['vth'] = {'min': p['vth'][0], 'max': p['vth'][1]}
        if p.get('rds'):
            fig['rds'] = {'max': p['rds'][0]}
            if p.get('rds_typ'):
                fig['rds']['typ'] = p['rds_typ']
        note = {'rds': f'Vgs = {p["rds"][1]:g} V'} if p.get('rds') else {}
        parts[norm(p['mpn'])] = dict(kind=p['kind'], doc=f'{p["mpn"]} datasheet', url=p['url'], read='audit' if p.get('read') == 're-read' else 'remembered', fig=fig, note=note)
    j = json.load(open(os.path.join(HERE, 'audit_bjt_jfet_specs.json'), encoding='utf-8')).get('jfet', {})
    for k, v in j.items():
        if k.startswith('_') or not isinstance(v, dict):
            continue
        fig = {}
        if v.get('idss'):
            fig['idss'] = {a: x for a, x in zip(('min', 'max'), v['idss']) if x is not None}
        if v.get('vgsoff'):
            fig['vgsoff'] = {a: x for a, x in zip(('min', 'max'), v['vgsoff']) if x is not None}
        parts[norm(k)] = dict(kind='jfet', doc=f'{k} datasheet', url=v.get('url', ''), read='audit' if v.get('fetched') else 'remembered', fig=fig)
    for k, v in EXTRA.items():
        cur = parts.get(norm(k), {})
        merged = dict(cur)
        merged.update(v)
        merged['fig'] = {**cur.get('fig', {}), **v['fig']}
        if cur and cur.get('read') != v['read']:
            # figures that came from the audit table keep the audit's reading; the rest are this table's
            merged['reads'] = {f: cur['read'] for f in cur.get('fig', {}) if f not in v['fig']}
        parts[norm(k)] = merged
    return {'schema': 1,
            'about': 'Datasheet figures for the Key figures section, keyed by the part number with only A-Z and 0-9. Built by tools/model-index/datasheet_figures.py. fig: figure id -> {typ, min, max} in SI units; note: figure id -> test condition; text: words. reads: figure id -> read, where it differs from the entry. read: fetched (number read from the maker PDF), audit (re-read in the model audit), remembered (from memory of the datasheet, not re-read).',
            'parts': dict(sorted(parts.items()))}


if __name__ == '__main__':
    d = build()
    text = json.dumps(d, indent=1) + '\n'
    if '--check' in sys.argv:
        ok = os.path.exists(DST) and open(DST, encoding='utf-8').read() == text and open(SRC, encoding='utf-8').read() == text
        print('ok' if ok else 'stale')
        sys.exit(0 if ok else 1)
    open(SRC, 'w', encoding='utf-8', newline='\n').write(text)
    open(DST, 'w', encoding='utf-8', newline='\n').write(text)
    print(len(d['parts']), 'parts')
