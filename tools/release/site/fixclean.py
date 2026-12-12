import re

UNITS = r'(µA|uA|mA|nA|A|mV|µV|uV|V|kΩ|MΩ|Ω|W|mW|Hz|kHz|MHz|nF|pF|µF|uF|nH|µH|uH|ns|µs|us|ms)'


def clean(t):
    t = t.replace('+-', '±').replace('+/-', '±')
    t = re.sub(r'\bohms?\b', 'Ω', t)
    # 1mA -> 1 mA
    t = re.sub(r'(\d)' + UNITS + r'(?![A-Za-z])', lambda m: m.group(1) + ' ' + m.group(2), t)
    # u prefix -> µ
    t = re.sub(r'(?<![A-Za-z])u(A|V|F|H|s|W)(?![A-Za-z])', r'µ\1', t)
    # 0.01-0.8 A -> 0.01 A to 0.8 A
    t = re.sub(r'(\d[\d.]*)\s*-\s*(\d[\d.]*)\s*((?:µ|m|k|M|n|p)?(?:A|V|W|Hz|s|Ω|F|H|%))(?![A-Za-z])',
               lambda m: f'{m.group(1)} {m.group(3)} to {m.group(2)} {m.group(3)}', t)
    t = re.sub(r'\s*;\s*', ', ', t)
    return t
