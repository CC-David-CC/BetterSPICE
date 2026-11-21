"""Writes divider.eprj: an EasyEDA Pro local project (SQLite) with the same synthetic divider as the .epro / .epro2 of
tests/end_to_end.rs (two resistors from +12V to GND on page 1, a third from MID to GND on page 2), in the tables an
EasyEDA Pro .eprj / .eprj2 keeps: components (symbols by docType: 2 part, 18 power port), devices, attributes, documents
(docType 1 pages), schematics, projects. Synthetic: no real project data. Run: python make_divider_eprj.py"""
import os, re, sqlite3

here = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(here, '..', '..', 'end_to_end.rs'), encoding='utf-8').read()
def raw(name):  # the r#"..."# text of a const or a let in end_to_end.rs
    m = re.search(r'(?:const ' + name + r': &str|let ' + name + r') = r#"(.*?)"#;', src, re.S)
    return m.group(1)
RES, GND, VCC, P1, P2 = raw('RES_SYM'), raw('GND_SYM'), raw('VCC_SYM'), raw('p1'), raw('p2')

out = os.path.join(here, 'divider.eprj')
if os.path.exists(out):
    os.remove(out)
db = sqlite3.connect(out)
db.executescript('''
create table components (uuid text, title text, display_title text, docType integer, dataStr text);
create table devices (uuid text, title text, description text);
create table attributes (key text, value text, device_uuid text);
create table documents (uuid text, title text, display_title text, docType integer, dataStr text, sheet_id integer, schematic_uuid text);
create table schematics (uuid text, name text, display_name text, sort text);
create table projects (uuid text, name text);
''')
db.executemany('insert into components values (?,?,?,?,?)', [('symR', 'RES', 'RES', 2, RES), ('symG', 'GND', 'GND', 18, GND), ('symV', '+12V', '+12V', 18, VCC)])
db.executemany('insert into devices values (?,?,?)', [('devR', '0603WAF1002T5E', ''), ('devG', 'GND', ''), ('devV', '+12V', '')])
db.executemany('insert into attributes values (?,?,?)', [('Symbol', 'symR', 'devR'), ('Value', '10k', 'devR'), ('Supplier Part', 'C25804', 'devR'), ('Designator', 'R?', 'devR'),
                                                          ('Symbol', 'symG', 'devG'), ('Global Net Name', 'GND', 'devG'), ('Symbol', 'symV', 'devV'), ('Global Net Name', '+12V', 'devV')])
db.executemany('insert into documents values (?,?,?,?,?,?,?)', [('u1', 'P1', 'P1', 1, P1, 1, 's1'), ('u2', 'P2', 'P2', 1, P2, 2, 's1')])
db.execute("insert into schematics values ('s1','Divider','Divider','1')")
db.execute("insert into projects values ('p1','Divider')")
db.commit(); db.close()
print(out, os.path.getsize(out), 'bytes')
