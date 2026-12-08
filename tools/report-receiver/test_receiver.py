"""Tests of receiver.py. The end-to-end part runs against the report Worker served locally by wrangler dev (never the
live one); it is skipped when no local Worker answers.

  WRANGLER_SEND_METRICS=false npx wrangler@4 d1 execute bspice-reports --local --file=web/report/schema.sql --config web/report/wrangler.dev.jsonc
  WRANGLER_SEND_METRICS=false npx wrangler@4 dev --local --config web/report/wrangler.dev.jsonc --port 8797
  python -I tools/report-receiver/test_receiver.py            (BSR_TEST_URL=http://127.0.0.1:8797 is the default)
"""
import base64, email, json, os, socketserver, sys, tempfile, threading, unittest, urllib.request
from email import policy
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import receiver  # noqa: E402

URL = os.environ.get('BSR_TEST_URL', 'http://127.0.0.1:8797')
DEV_TOKEN = 'local-test-owner-token-0123456789abcdef'   # web/report/wrangler.dev.jsonc, test only
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')
CIRCUIT = json.dumps({'bsc': 1, 'name': 'rc', 'parts': [], 'wires': [], 'labels': [], 'probes': []})


def worker_up():
    try:
        urllib.request.urlopen(URL + '/api/owner/reports', timeout=3)
    except urllib.error.HTTPError:
        return True
    except OSError:
        return False
    return True


def post(report):
    req = urllib.request.Request(URL + '/api/report', data=json.dumps(report).encode(), method='POST',
                                 headers={'content-type': 'application/json', 'x-bspice': '1'})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())['id']


class MailSetup:
    """Email settings in a temp folder for one test (never the owner's real ones)."""
    def __init__(self, td, password='pw', **cfg):
        self.cfg_path, self.pw_path = Path(td) / 'report-mail.json', Path(td) / 'report-mail-password'
        base = {'to': 'owner@example.com', 'smtp_user': 'sender@example.com'}
        base.update(cfg)
        self.cfg_path.write_text(json.dumps(base), encoding='utf-8')
        if password is not None:
            self.pw_path.write_text(password + '\n', encoding='utf-8')
    def __enter__(self):
        self.old = receiver.MAIL_CONFIG, receiver.MAIL_PASSWORD_FILE
        receiver.MAIL_CONFIG, receiver.MAIL_PASSWORD_FILE = self.cfg_path, self.pw_path
        return self
    def __exit__(self, *a):
        receiver.MAIL_CONFIG, receiver.MAIL_PASSWORD_FILE = self.old


def saved_folder(root, rid='abcdefghij', contact='user@example.com', files=True, kind='bug'):
    f = Path(root) / f'2026-12-08-{rid}'
    f.mkdir(parents=True)
    rep = {'id': rid, 'created': 1796698594227, 'summary': 'Scope froze', 'description': 'Scope froze\nafter moving R1',
           'version': '1.1.0', 'build': 'web app', 'os': 'linux x86_64', 'diagnostics': '### BetterSPICE diagnostics\n- Version: 1.1.0',
           'contact': contact, 'circuit_name': 'rc.bsc' if files else None, 'shot_type': 'image/png' if files else None,
           'kind': kind, 'pictures': []}
    (f / 'report.json').write_text(json.dumps(rep), encoding='utf-8')
    (f / 'report.md').write_text('# Scope froze', encoding='utf-8')
    (f / 'diagnostics.txt').write_text(rep['diagnostics'], encoding='utf-8')
    if files:
        (f / 'rc.bsc').write_text(CIRCUIT, encoding='utf-8')
        (f / 'screenshot.png').write_bytes(PNG)
        (f / 'picture1.jpg').write_bytes(b'\xff\xd8\xff' + b'0' * 20)
    return f


class SmtpSink(socketserver.ThreadingTCPServer):
    """A loopback SMTP server that keeps what it is given (no TLS, no login): enough for smtplib."""
    allow_reuse_address = True
    daemon_threads = True
    def __init__(self):
        self.mails = []
        super().__init__(('127.0.0.1', 0), SmtpHandler)


class SmtpHandler(socketserver.StreamRequestHandler):
    def handle(self):
        w = lambda line: (self.wfile.write(line.encode() + b'\r\n'), self.wfile.flush())
        w('220 sink')
        env = {'rcpt': []}
        while True:
            line = self.rfile.readline().decode('utf-8', 'replace').rstrip('\r\n')
            u = line.upper()
            if not line and self.rfile.closed:
                return
            if u.startswith('EHLO') or u.startswith('HELO'):
                w('250 sink')
            elif u.startswith('MAIL FROM:'):
                env['from'] = line[10:].strip(); w('250 ok')
            elif u.startswith('RCPT TO:'):
                env['rcpt'].append(line[8:].strip()); w('250 ok')
            elif u == 'DATA':
                w('354 go')
                data = []
                while True:
                    l = self.rfile.readline()
                    if l in (b'.\r\n', b''):
                        break
                    data.append(l[1:] if l.startswith(b'..') else l)
                env['data'] = b''.join(data)
                self.server.mails.append(dict(env))
                env = {'rcpt': []}
                w('250 kept')
            elif u == 'QUIT':
                w('221 bye'); return
            else:
                w('250 ok')


class Unit(unittest.TestCase):
    def test_safe_name_keeps_no_folders_or_bad_characters(self):
        self.assertEqual(receiver.safe_name('..\\..\\Windows\\evil.bsc', 'x'), 'evil.bsc')
        self.assertEqual(receiver.safe_name('../a/b:c?.bsc', 'x'), 'b_c_.bsc')
        self.assertEqual(receiver.safe_name('', 'circuit.bsc'), 'circuit.bsc')
        self.assertEqual(receiver.safe_name('...', 'circuit.bsc'), 'circuit.bsc')

    def test_toast_xml_escapes_the_text_and_opens_the_folder(self):
        x = receiver.toast_xml('New BetterSPICE bug report', 'R1 <b> & "C2"', Path(tempfile.gettempdir()))
        self.assertIn('R1 &lt;b&gt; &amp; &quot;C2&quot;', x)
        self.assertIn('activationType="protocol" launch="file:///', x)
        self.assertIn('<audio silent="true"/>', x)

    def test_only_loopback_http_or_https(self):
        for ok in ['http://127.0.0.1:8797', 'http://localhost:1', 'http://[::1]:80']:
            self.assertTrue(receiver.is_loopback_http(ok), ok)
        for bad in ['http://127.0.0.1.evil.com', 'http://localhost@evil.com', 'http://example.com', 'http://127.0.0.1:80/x']:
            self.assertFalse(receiver.is_loopback_http(bad), bad)
        os.environ.pop('BSR_URL', None)
        self.assertEqual(receiver.base_url(None), receiver.DEFAULT_URL)
        with self.assertRaises(SystemExit):
            receiver.base_url('http://example.com')
        os.environ['BSR_URL'] = 'http://example.com'
        try:
            with self.assertRaises(SystemExit):
                receiver.base_url(None)
        finally:
            os.environ.pop('BSR_URL', None)

    def test_report_md_names_what_is_attached(self):
        md = receiver.report_md({'id': 'abcdefghij', 'created': 1795800000000, 'summary': 'It froze', 'description': 'It froze\nwhen I clicked',
                                 'version': '1.0.0', 'build': 'web app', 'os': 'linux', 'contact': None}, ['rc.bsc'])
        self.assertTrue(md.startswith('# It froze\n'))
        self.assertIn('- Contact: none given', md)
        self.assertIn('- Attached: rc.bsc', md)
        self.assertIn('- Kind: bug', md)
        self.assertIn('when I clicked', md)


    def test_a_suggestion_is_saved_with_its_kind_and_pictures(self):
        jpg = base64.b64encode(b'JPEGX' + b'0' * 20).decode()
        png = base64.b64encode(PNG).decode()
        rep = {'id': 'abcdefghij', 'created': 1795800000000, 'summary': 'A Smith chart', 'description': 'A Smith chart'+chr(10)*2+'why', 'version': '1.1.0',
               'build': 'desktop app', 'os': 'linux', 'diagnostics': '', 'contact': None, 'kind': 'suggestion',
               'pictures': [{'name': 'picture1', 'type': 'image/png', 'bytes': 1}, {'name': 'picture2', 'type': 'image/jpeg', 'bytes': 1}, {'name': '../evil', 'type': 'image/png', 'bytes': 1}]}
        class Fake:
            def call(self, method, path):
                if path.endswith('/picture1'): return {'type': 'image/png', 'data': png}
                if path.endswith('/picture2'): return {'type': 'image/jpeg', 'data': jpg}
                if path.endswith('/abcdefghij'): return rep
                raise AssertionError(path)
        with tempfile.TemporaryDirectory() as td:
            folder, summary, kind = receiver.save_report(Fake(), Path(td), {'id': 'abcdefghij'})
            self.assertEqual(kind, 'suggestion')
            self.assertEqual(sorted(p.name for p in folder.iterdir()), ['diagnostics.txt', 'picture1.png', 'picture2.jpg', 'report.json', 'report.md'])
            self.assertEqual((folder / 'picture1.png').read_bytes(), PNG)
            self.assertEqual(json.loads((folder / 'report.json').read_text(encoding='utf-8'))['kind'], 'suggestion')
            md = (folder / 'report.md').read_text(encoding='utf-8')
            self.assertIn('- Kind: suggestion', md)
            self.assertIn('Attached: picture1.png, picture2.jpg', md)


class Mail(unittest.TestCase):
    def test_reply_address_takes_one_plain_address_only(self):
        self.assertEqual(receiver.reply_address('reporter@example.org'), 'reporter@example.org')
        self.assertEqual(receiver.reply_address('  Ann <ann@example.org> '), 'ann@example.org')
        self.assertEqual(receiver.reply_address('mail me at bob.k+bs@mail.example.co.uk please'), 'bob.k+bs@mail.example.co.uk')
        for bad in [None, '', '@ann on Discord', 'ann at example dot com', 'a@b.c\nBcc: x@y.z', 'a@x.com or b@y.com', 'x@localhost']:
            self.assertIsNone(receiver.reply_address(bad), bad)

    def test_the_mail_holds_every_field_reply_to_and_the_files(self):
        with tempfile.TemporaryDirectory() as td, MailSetup(td) as m:
            cfg = receiver.mail_config()
            self.assertEqual(cfg['from'], 'BetterSPICE reports <sender@example.com>')
            msg = receiver.build_mail(saved_folder(td), cfg)
            raw = bytes(msg)
            back = email.message_from_bytes(raw, policy=policy.default)
            self.assertEqual(back['Reply-To'], 'user@example.com')
            self.assertEqual(back['From'], 'BetterSPICE reports <sender@example.com>')
            self.assertEqual(back['To'], 'owner@example.com')
            self.assertEqual(back['Subject'], 'BetterSPICE bug report: Scope froze [abcdefghij]')
            self.assertEqual(back['X-BetterSPICE-Report'], 'abcdefghij')
            body = back.get_body(('plain',)).get_content()
            for want in ['Scope froze\nafter moving R1', 'Report:    abcdefghij', 'Kind:      bug', 'Received:  2026-12-',
                         'Version:   1.1.0', 'Build:     web app', 'System:    linux x86_64', 'Contact:   user@example.com',
                         'Attached:  rc.bsc, picture1.jpg, screenshot.png', '### BetterSPICE diagnostics\n- Version: 1.1.0']:
                self.assertIn(want, body)
            att = {a.get_filename(): (a.get_content_type(), a.get_content()) for a in back.iter_attachments()}
            self.assertEqual(sorted(att), ['picture1.jpg', 'rc.bsc', 'screenshot.png'])
            self.assertEqual(att['screenshot.png'], ('image/png', PNG))
            self.assertEqual(att['rc.bsc'][1], CIRCUIT.encode())
            self.assertEqual(att['picture1.jpg'][0], 'image/jpeg')

    def test_a_suggestion_says_so_in_the_subject(self):
        with tempfile.TemporaryDirectory() as td, MailSetup(td):
            msg = receiver.build_mail(saved_folder(td, kind='suggestion', files=False), receiver.mail_config())
            self.assertTrue(msg['Subject'].startswith('BetterSPICE suggestion: '))
            self.assertIn('Attached:  nothing', msg.get_body(('plain',)).get_content())

    def test_no_address_no_mail_and_nothing_queued(self):
        with tempfile.TemporaryDirectory() as td, MailSetup(td):
            out = Path(td) / 'out'
            f = saved_folder(out, contact=None)
            self.assertIsNone(receiver.build_mail(f, receiver.mail_config()))
            self.assertFalse(receiver.queue_mail(out, f, lambda m: None))
            sent = []
            self.assertEqual(receiver.send_pending(out, lambda m: None, send=lambda c, m: sent.append(m)), [])
            self.assertEqual(sent, [])

    def test_without_settings_nothing_is_queued(self):
        with tempfile.TemporaryDirectory() as td, MailSetup(td):
            receiver.MAIL_CONFIG = Path(td) / 'missing.json'
            out = Path(td) / 'out'
            self.assertFalse(receiver.queue_mail(out, saved_folder(out), lambda m: None))
            self.assertFalse((out / receiver.MAIL_STATE).exists())

    def test_queued_mail_waits_for_the_password_then_goes_once(self):
        with tempfile.TemporaryDirectory() as td, MailSetup(td, password=None) as m:
            out = Path(td) / 'out'
            f = saved_folder(out)
            lines, sent = [], []
            log = lines.append
            self.assertTrue(receiver.queue_mail(out, f, log))
            self.assertTrue(any('waits' in l for l in lines), lines)
            self.assertEqual(receiver.send_pending(out, log, send=lambda c, msg: sent.append(msg)), [])
            m.pw_path.write_text('pw', encoding='utf-8')
            self.assertEqual(receiver.send_pending(out, log, send=lambda c, msg: sent.append(msg)), ['abcdefghij'])
            self.assertEqual(len(sent), 1)
            self.assertFalse(receiver.queue_mail(out, f, log), 'a report saved again is not mailed twice')
            self.assertEqual(receiver.send_pending(out, log, send=lambda c, msg: sent.append(msg)), [])
            self.assertFalse(any('pw' == l or 'pw' in l.split() for l in lines), 'the password is never logged')

    def test_a_failed_send_is_tried_again_later(self):
        with tempfile.TemporaryDirectory() as td, MailSetup(td):
            out = Path(td) / 'out'
            receiver.queue_mail(out, saved_folder(out), lambda m: None)
            def down(c, msg): raise OSError('connection refused')
            lines = []
            self.assertEqual(receiver.send_pending(out, lines.append, send=down, now=1000), [])
            p = receiver.load_mail_state(out)['pending']['abcdefghij']
            self.assertEqual((p['tries'], p['next']), (1, 1060))
            self.assertEqual(receiver.send_pending(out, lines.append, send=lambda c, m: None, now=1030), [], 'not due yet')
            self.assertEqual(receiver.send_pending(out, lines.append, send=lambda c, m: None, now=1060), ['abcdefghij'])
            self.assertIn('abcdefghij', receiver.load_mail_state(out)['sent'])

    def test_smtp_send_over_a_loopback_server(self):
        sink = SmtpSink()
        threading.Thread(target=sink.serve_forever, daemon=True).start()
        try:
            with tempfile.TemporaryDirectory() as td, MailSetup(td, password=None, smtp_host='127.0.0.1', smtp_port=sink.server_address[1], security='none'):
                out = Path(td) / 'out'
                receiver.queue_mail(out, saved_folder(out), lambda m: None)
                self.assertEqual(receiver.send_pending(out, lambda m: None), ['abcdefghij'])
            self.assertEqual(len(sink.mails), 1)
            got = sink.mails[0]
            self.assertIn('sender@example.com', got['from'])
            self.assertEqual([r.strip('<>') for r in got['rcpt']], ['owner@example.com'], 'only the owner, never the reporter')
            back = email.message_from_bytes(got['data'], policy=policy.default)
            self.assertEqual(back['Reply-To'], 'user@example.com')
            self.assertEqual(sorted(a.get_filename() for a in back.iter_attachments()), ['picture1.jpg', 'rc.bsc', 'screenshot.png'])
        finally:
            sink.shutdown(); sink.server_close()

    def test_bad_settings_are_refused(self):
        with tempfile.TemporaryDirectory() as td:
            for cfg in [{'to': 'owner@example.com'}, {'to': 'nobody', 'smtp_user': 'a@example.com'},
                        {'to': 'o@example.com', 'smtp_user': 'a@example.com', 'security': 'none', 'smtp_host': 'smtp.example.com'}]:
                with MailSetup(td) as m:
                    m.cfg_path.write_text(json.dumps(cfg), encoding='utf-8')
                    with self.assertRaises(ValueError):
                        receiver.mail_config()


@unittest.skipUnless(worker_up(), f'no local report Worker at {URL}')
class EndToEnd(unittest.TestCase):
    def test_pull_saves_every_file_then_deletes_on_the_worker(self):
        api = receiver.Api(URL, DEV_TOKEN)
        for e in api.call('GET', '/api/owner/reports')['reports']:   # leftovers of an earlier run
            api.call('DELETE', f"/api/owner/reports/{e['id']}")
        a = post({'v': 1, 'description': 'Scope froze after moving R1\nSteps: open rc, drag R1.', 'version': '1.0.0', 'build': 'desktop app',
                  'os': 'windows x86_64', 'diagnostics': '### BetterSPICE diagnostics\n- Version: 1.0.0', 'contact': 'user@example.com',
                  'circuit': {'name': '..\\rc filter.bsc', 'text': CIRCUIT}, 'screenshot': {'type': 'image/png', 'data': base64.b64encode(PNG).decode()}})
        b = post({'v': 1, 'description': 'Only words', 'version': '1.0.0', 'build': 'web app', 'os': 'linux', 'diagnostics': 'd'})
        with tempfile.TemporaryDirectory() as td:
            out = Path(td)
            mails = []
            with MailSetup(td):
                saved = receiver.pull_once(api, out, receiver.Log(out, echo=False), toast=False, mail=True, send=lambda c, m: mails.append(m))
            self.assertEqual(len(saved), 2)
            self.assertEqual(len(mails), 1, 'one mail: only the report with an address')
            self.assertEqual(mails[0]['Reply-To'], 'user@example.com')
            self.assertEqual(mails[0]['X-BetterSPICE-Report'], a)
            fa = next(f for f in saved if f.name.endswith(a))
            fb = next(f for f in saved if f.name.endswith(b))
            self.assertRegex(fa.name, r'^\d{4}-\d{2}-\d{2}-' + a + '$')
            self.assertEqual(sorted(p.name for p in fa.iterdir()), ['diagnostics.txt', 'rc filter.bsc', 'report.json', 'report.md', 'screenshot.png'])
            self.assertEqual((fa / 'rc filter.bsc').read_text(encoding='utf-8'), CIRCUIT)
            self.assertEqual((fa / 'screenshot.png').read_bytes(), PNG)
            md = (fa / 'report.md').read_text(encoding='utf-8')
            self.assertIn('# Scope froze after moving R1', md)
            self.assertIn('- Contact: user@example.com', md)
            self.assertIn('Steps: open rc, drag R1.', md)
            self.assertEqual((fa / 'diagnostics.txt').read_text(encoding='utf-8'), '### BetterSPICE diagnostics\n- Version: 1.0.0')
            self.assertEqual(sorted(p.name for p in fb.iterdir()), ['diagnostics.txt', 'report.json', 'report.md'])
            self.assertEqual(api.call('GET', '/api/owner/reports')['reports'], [], 'deleted on the Worker after saving')
            self.assertEqual(receiver.pull_once(api, out, receiver.Log(out, echo=False), toast=False), [], 'nothing twice')

    def test_a_wrong_token_saves_nothing_and_says_why(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td)
            lines = []
            log = lambda m: lines.append(m)
            self.assertEqual(receiver.pull_once(receiver.Api(URL, 'wrong-token-wrong-token-wrong-token'), out, log, toast=False), [])
            self.assertTrue(any('HTTP 401' in l for l in lines), lines)
            self.assertFalse(any(DEV_TOKEN in l for l in lines), 'the token is never logged')


if __name__ == '__main__':
    unittest.main(verbosity=2)
