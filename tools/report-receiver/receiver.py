"""BetterSPICE bug report receiver: pulls the reports users sent with Help > Report a problem > Send from the report
Worker (web/report/worker.js), saves each one in its own folder and shows a Windows notification.

Every minute it asks GET /api/owner/reports with the owner token, and for each new report:
  <out>/<YYYY-MM-DD>-<id>/report.md        what the user wrote, version, system, contact (when given), what is attached
  <out>/<YYYY-MM-DD>-<id>/diagnostics.txt  the diagnostics text the user saw in the dialog
  <out>/<YYYY-MM-DD>-<id>/<circuit>.bsc    the circuit, when the user attached it
  <out>/<YYYY-MM-DD>-<id>/screenshot.png   the picture (or .jpg), when the user attached it
  <out>/<YYYY-MM-DD>-<id>/picture1.png     the pictures a user added to a suggestion (picture1 to picture3, .png or .jpg)
  <out>/<YYYY-MM-DD>-<id>/report.json      the report as the Worker gave it (without the files); "kind" is "bug" or "suggestion"
Only after every file is written does it delete the report on the Worker. Then it shows the notification
"New BetterSPICE bug report" or "New BetterSPICE feature suggestion": <first line>"; clicking it opens the folder.

Email (in addition to the folder, never instead of it): when the reporter typed an email address and the email settings
exist, the receiver also mails the whole report to the owner's own inbox, with Reply-To set to the reporter, so Reply
answers them. The mail holds the text, version, build, system, kind, received time, id and the diagnostics, with the
screenshot, the circuit and the pictures attached. From is our own address, never the reporter's. Settings, kept outside
git: %USERPROFILE%\\.bspicesim\\report-mail.json ({"to", "smtp_user", optional "from", "smtp_host"
(mailserver.purelymail.com), "smtp_port" (465), "security" ("ssl", "starttls", or "none" for a loopback test server)})
and the SMTP password in %USERPROFILE%\\.bspicesim\\report-mail-password (one line; BSR_MAIL_CONFIG and
BSR_MAIL_PASSWORD_FILE replace the paths). A mail that cannot go out waits in <out>/mail-state.json and is tried again
(1, 2, 4 ... 60 minutes apart, for about a day), so a password saved later still sends what came in before. A report
without an address sends no mail.

The token is read from %USERPROFILE%\\.bspicesim\\report-owner-token (one line, kept outside git; BSR_TOKEN_FILE replaces
the path). It is sent only to the report Worker and never printed or logged.

  pythonw receiver.py                 run for good (the scheduled task starts it; a second copy exits at once)
  python  receiver.py --once          one pull, then exit (prints what it did)
  python  receiver.py --mail FOLDER   mail one saved report folder now (also an old one), then exit
  python  receiver.py --mail FOLDER --eml FILE   write that mail to FILE instead of sending it (to look at it)
  options: --out DIR (default D:\\BetterSPICE Reports, or ~/BetterSPICE Reports without a D: drive), --url URL,
           --every SECONDS (60), --no-toast, --test-toast (show one notification and exit), --no-mail
  BSR_URL replaces the Worker address for tests, and only with a loopback http address (127.0.0.1, localhost, [::1]).
Install: docs/REPORTS.md.
"""
import argparse, base64, json, os, re, smtplib, socket, ssl, subprocess, sys, time, traceback, urllib.error, urllib.request
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formatdate, make_msgid, parseaddr
from pathlib import Path

DEFAULT_URL = 'https://report.bspicesim.com'
LOCK_PORT = int(os.environ.get('BSR_LOCK_PORT') or 8791)     # one receiver per PC: it holds this loopback port
HOME = Path(os.environ.get('USERPROFILE') or str(Path.home()))
TOKEN_FILE = Path(os.environ.get('BSR_TOKEN_FILE') or HOME / '.bspicesim' / 'report-owner-token')
UA = 'BetterSPICE-ReportReceiver/1'
# PowerShell's own AppUserModelID: a toast needs a registered app id, and this one exists on every Windows 10 / 11
TOAST_APP_ID = r'{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
ID_RE = re.compile(r'^[A-Za-z0-9]{10}$')
MAIL_CONFIG = Path(os.environ.get('BSR_MAIL_CONFIG') or HOME / '.bspicesim' / 'report-mail.json')
MAIL_PASSWORD_FILE = Path(os.environ.get('BSR_MAIL_PASSWORD_FILE') or HOME / '.bspicesim' / 'report-mail-password')
MAIL_STATE = 'mail-state.json'
MAIL_TRIES = 24          # 1, 2, 4 ... then every 60 minutes: about a day
_LABEL = r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?'
EMAIL_RE = re.compile(r"[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}@" + _LABEL + r'(?:\.' + _LABEL + r')+')


def default_out():
    return Path('D:/BetterSPICE Reports') if os.name == 'nt' and Path('D:/').exists() else HOME / 'BetterSPICE Reports'


def is_loopback_http(u):
    m = re.match(r'^http://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/?$', u)
    return bool(m)


def base_url(arg):
    env = os.environ.get('BSR_URL')
    if env:
        if not is_loopback_http(env):
            raise SystemExit('BSR_URL must be a loopback http address (http://127.0.0.1:<port>); use --url for anything else.')
        return env.rstrip('/')
    u = (arg or DEFAULT_URL).rstrip('/')
    if not (u.startswith('https://') or is_loopback_http(u)):
        raise SystemExit('The Worker address must be https:// (or a loopback http address for tests).')
    return u


def read_token():
    try:
        t = TOKEN_FILE.read_text(encoding='utf-8').strip()
    except OSError:
        return None
    return t or None


class Api:
    def __init__(self, url, token):
        self.url, self.token = url, token

    def call(self, method, path):
        req = urllib.request.Request(self.url + path, method=method,
                                     headers={'Authorization': 'Bearer ' + self.token, 'User-Agent': UA, 'Accept': 'application/json'})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode('utf-8'))


def safe_name(name, fallback):
    """A file name without folders or characters Windows refuses."""
    n = re.sub(r'[\\/:*?"<>|\x00-\x1f]', '_', Path(str(name or '')).name).strip(' .')
    return n[:120] or fallback


def folder_for(out, rep):
    day = datetime.fromtimestamp(rep['created'] / 1000).strftime('%Y-%m-%d')
    return out / f"{day}-{rep['id']}"


def report_md(rep, files):
    when = datetime.fromtimestamp(rep['created'] / 1000).strftime('%Y-%m-%d %H:%M:%S')
    kind = 'suggestion' if rep.get('kind') == 'suggestion' else 'bug'
    lines = [f"# {rep.get('summary') or 'Bug report'}", '',
             f"- Report: {rep['id']}", f'- Kind: {kind}', f'- Received: {when}', f"- Version: {rep.get('version', '')}",
             f"- Build: {rep.get('build', '')}", f"- System: {rep.get('os', '')}",
             f"- Contact: {rep['contact']}" if rep.get('contact') else '- Contact: none given']
    lines += [f'- Attached: {", ".join(files)}' if files else '- Attached: nothing', '', ('## What was suggested' if kind == 'suggestion' else '## What happened'), '', rep.get('description', ''), '',
              '## Diagnostics', '', 'See diagnostics.txt.', '']
    return '\n'.join(lines)


def save_report(api, out, entry):
    """Write one report's folder. Returns (folder, summary). Raises on any failure (then nothing is deleted)."""
    rid = entry['id']
    if not ID_RE.match(rid):
        raise ValueError(f'unexpected report id {rid!r}')
    rep = api.call('GET', f'/api/owner/reports/{rid}')
    folder = folder_for(out, rep)
    folder.mkdir(parents=True, exist_ok=True)
    files = []
    if rep.get('circuit_name'):
        c = api.call('GET', f'/api/owner/reports/{rid}/circuit')
        name = safe_name(c.get('name'), 'circuit.bsc')
        if not name.lower().endswith('.bsc'):
            name += '.bsc'
        (folder / name).write_text(c['text'], encoding='utf-8', newline='')
        files.append(name)
    if rep.get('shot_type'):
        s = api.call('GET', f'/api/owner/reports/{rid}/screenshot')
        name = 'screenshot.png' if s.get('type') == 'image/png' else 'screenshot.jpg'
        (folder / name).write_bytes(base64.b64decode(s['data'], validate=True))
        files.append(name)
    for pic in rep.get('pictures') or []:
        n = str(pic.get('name', ''))
        if not re.fullmatch(r'picture[1-3]', n):
            continue
        p = api.call('GET', f'/api/owner/reports/{rid}/{n}')
        name = n + ('.png' if p.get('type') == 'image/png' else '.jpg')
        (folder / name).write_bytes(base64.b64decode(p['data'], validate=True))
        files.append(name)
    (folder / 'diagnostics.txt').write_text(rep.get('diagnostics') or '', encoding='utf-8')
    (folder / 'report.json').write_text(json.dumps(rep, indent=2), encoding='utf-8')
    # report.md last: a folder with report.md is a finished one
    (folder / 'report.md').write_text(report_md(rep, files), encoding='utf-8')
    return folder, rep.get('summary') or 'Bug report', rep.get('kind') or 'bug'


def xml_escape(s):
    return (str(s).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;').replace("'", '&apos;'))


def toast_xml(title, body, folder):
    uri = Path(folder).resolve().as_uri()
    return (f'<toast activationType="protocol" launch="{xml_escape(uri)}">'
            f'<visual><binding template="ToastGeneric"><text>{xml_escape(title)}</text><text>{xml_escape(body)}</text></binding></visual>'
            '<audio silent="true"/></toast>')


TOAST_PS = r'''
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$x = New-Object Windows.Data.Xml.Dom.XmlDocument
$x.LoadXml($env:BSR_TOAST_XML)
$t = [Windows.UI.Notifications.ToastNotification]::new($x)
$t.Tag = $env:BSR_TOAST_TAG
$t.Group = 'bspice-reports'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:BSR_TOAST_APP).Show($t)
'shown'
'''


def show_toast(summary, folder, tag, kind='bug'):
    """A silent Windows notification; clicking it opens `folder`. True when Windows took it."""
    if os.name != 'nt':
        return False
    text = summary if len(summary) <= 120 else summary[:117] + '...'
    env = dict(os.environ, BSR_TOAST_XML=toast_xml('New BetterSPICE feature suggestion' if kind == 'suggestion' else 'New BetterSPICE bug report', text, folder), BSR_TOAST_TAG=str(tag)[:16], BSR_TOAST_APP=TOAST_APP_ID)
    cmd = ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
           base64.b64encode(TOAST_PS.encode('utf-16-le')).decode()]
    try:
        r = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=30, stdin=subprocess.DEVNULL,
                           creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        return r.returncode == 0 and 'shown' in r.stdout
    except (OSError, subprocess.SubprocessError):
        return False


def reply_address(contact):
    """The reporter's email address when the contact field holds exactly one, else None ("@name on Discord" is None)."""
    c = str(contact or '').strip()
    if not c or len(c) > 200 or re.search(r'[\r\n]', c):
        return None
    _, addr = parseaddr(c)
    if addr and EMAIL_RE.fullmatch(addr):
        return addr
    found = {m.group(0).strip('.') for m in EMAIL_RE.finditer(c)}
    return found.pop() if len(found) == 1 else None


def mail_config():
    """The email settings, or None when email is not set up here (no settings file). Raises ValueError on a bad file.
    'password' is None while the password file is missing: mails then wait in mail-state.json."""
    try:
        cfg = json.loads(MAIL_CONFIG.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as e:
        raise ValueError(f'{MAIL_CONFIG.name} cannot be read ({e})')
    if not isinstance(cfg, dict) or not str(cfg.get('to') or '').strip() or not str(cfg.get('smtp_user') or '').strip():
        raise ValueError(f'{MAIL_CONFIG.name} needs "to" (the owner\'s inbox) and "smtp_user" (the sending account)')
    out = {'to': cfg['to'].strip(), 'smtp_user': cfg['smtp_user'].strip(),
           'smtp_host': str(cfg.get('smtp_host') or 'mailserver.purelymail.com').strip(),
           'smtp_port': int(cfg.get('smtp_port') or 465), 'security': str(cfg.get('security') or 'ssl').lower()}
    out['from'] = str(cfg.get('from') or f"BetterSPICE reports <{out['smtp_user']}>").strip()
    if out['security'] not in ('ssl', 'starttls', 'none'):
        raise ValueError(f'{MAIL_CONFIG.name}: "security" is ssl, starttls or none')
    if out['security'] == 'none' and out['smtp_host'] not in ('127.0.0.1', 'localhost', '::1'):
        raise ValueError(f'{MAIL_CONFIG.name}: "security": "none" only for a loopback test server')
    for k in ('to', 'from'):
        if not EMAIL_RE.fullmatch(parseaddr(out[k])[1] or ''):
            raise ValueError(f'{MAIL_CONFIG.name}: "{k}" is not an email address')
    try:
        out['password'] = MAIL_PASSWORD_FILE.read_text(encoding='utf-8').strip() or None
    except OSError:
        out['password'] = None
    if out['security'] == 'none':
        out['password'] = out['password'] or ''
    return out


def attachments_of(folder, rep):
    """The files of a saved report to attach: the circuit, the screenshot, the pictures (in that order)."""
    names = []
    if rep.get('circuit_name'):
        names += sorted(p.name for p in Path(folder).glob('*.bsc'))
    names += sorted(p.name for p in Path(folder).iterdir() if re.fullmatch(r'(screenshot|picture[1-3])\.(png|jpg)', p.name))
    return names


def build_mail(folder, cfg):
    """The email for one saved report folder (report.json and its files), or None when the reporter left no address."""
    folder = Path(folder)
    rep = json.loads((folder / 'report.json').read_text(encoding='utf-8'))
    reply = reply_address(rep.get('contact'))
    if not reply:
        return None
    rid = rep['id']
    kind = 'suggestion' if rep.get('kind') == 'suggestion' else 'bug'
    summary = re.sub(r'\s+', ' ', str(rep.get('summary') or '')).strip() or ('Feature suggestion' if kind == 'suggestion' else 'Bug report')
    when = datetime.fromtimestamp(rep['created'] / 1000, timezone.utc).astimezone()
    files = attachments_of(folder, rep)
    msg = EmailMessage()
    msg['From'] = cfg['from']
    msg['To'] = cfg['to']
    msg['Reply-To'] = reply
    msg['Subject'] = f"BetterSPICE {'suggestion' if kind == 'suggestion' else 'bug report'}: {summary} [{rid}]"
    msg['Date'] = formatdate(localtime=True)
    msg['Message-ID'] = make_msgid('report-' + rid, domain=parseaddr(cfg['from'])[1].split('@')[-1])
    msg['X-BetterSPICE-Report'] = rid
    rule = '-' * 60
    fields = [('Report', rid), ('Kind', kind), ('Received', when.strftime('%Y-%m-%d %H:%M:%S %z')),
              ('Version', rep.get('version', '')), ('Build', rep.get('build', '')), ('System', rep.get('os', '')),
              ('Contact', f'{reply} (Reply goes here)'), ('Attached', ', '.join(files) if files else 'nothing')]
    body = [str(rep.get('description') or '').rstrip(), '', rule]
    body += [f'{k + ":":<10} {v}' for k, v in fields]
    body += [rule, '', 'Diagnostics', '', (rep.get('diagnostics') or '(none)').rstrip(), '']
    msg.set_content('\n'.join(body), subtype='plain', charset='utf-8')
    for name in files:
        data = (folder / name).read_bytes()
        if name.endswith('.png'):
            msg.add_attachment(data, maintype='image', subtype='png', filename=name)
        elif name.endswith('.jpg'):
            msg.add_attachment(data, maintype='image', subtype='jpeg', filename=name)
        else:
            msg.add_attachment(data, maintype='application', subtype='octet-stream', filename=name)
    return msg


def smtp_send(cfg, msg):
    """Send one mail through the configured account. Raises on any failure."""
    host, port, sec = cfg['smtp_host'], cfg['smtp_port'], cfg['security']
    ctx = ssl.create_default_context()
    s = smtplib.SMTP_SSL(host, port, timeout=60, context=ctx) if sec == 'ssl' else smtplib.SMTP(host, port, timeout=60)
    with s:
        if sec == 'starttls':
            s.starttls(context=ctx)
        if sec != 'none':
            s.login(cfg['smtp_user'], cfg['password'])
        s.send_message(msg, from_addr=parseaddr(cfg['from'])[1], to_addrs=[parseaddr(cfg['to'])[1]])


def load_mail_state(out):
    try:
        st = json.loads((Path(out) / MAIL_STATE).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        st = {}
    return {'sent': dict(st.get('sent') or {}), 'pending': dict(st.get('pending') or {})}


def save_mail_state(out, st):
    p = Path(out) / MAIL_STATE
    tmp = p.with_suffix('.tmp')
    tmp.write_text(json.dumps(st, indent=2), encoding='utf-8')
    os.replace(tmp, p)


def queue_mail(out, folder, log):
    """Put a just-saved report on the mail list when it has a reporter address and email is set up here."""
    try:
        cfg = mail_config()
    except ValueError as e:
        cfg = {'password': None}
        log(f'email settings: {e}')
    if cfg is None:
        return False
    rep = json.loads((Path(folder) / 'report.json').read_text(encoding='utf-8'))
    if not reply_address(rep.get('contact')):
        return False
    st = load_mail_state(out)
    if rep['id'] in st['sent'] or rep['id'] in st['pending']:
        return False
    st['pending'][rep['id']] = {'folder': str(folder), 'tries': 0, 'next': 0}
    save_mail_state(out, st)
    if not cfg.get('password') and cfg.get('security') != 'none':
        log(f"report {rep['id']}: email waits: no password in {MAIL_PASSWORD_FILE}")
    return True


def send_pending(out, log, send=smtp_send, now=None):
    """Send the waiting mails that are due. Returns the ids sent. Errors are logged, never raised."""
    now = time.time() if now is None else now
    st = load_mail_state(out)
    due = [rid for rid, p in st['pending'].items() if p.get('next', 0) <= now]
    if not due:
        return []
    try:
        cfg = mail_config()
    except ValueError as e:
        log(f'email settings: {e}')
        return []
    if cfg is None or cfg['password'] is None:
        return []
    sent = []
    for rid in due:
        p = st['pending'][rid]
        try:
            msg = build_mail(p['folder'], cfg)
            if msg is not None:
                send(cfg, msg)
        except Exception as e:  # keep it waiting; the next pull tries again later
            p['tries'] = p.get('tries', 0) + 1
            if p['tries'] >= MAIL_TRIES:
                del st['pending'][rid]
                log(f'report {rid}: email given up after {MAIL_TRIES} tries ({type(e).__name__}: {e}); the folder has everything')
            else:
                p['next'] = now + min(3600, 60 * 2 ** (p['tries'] - 1))
                log(f"report {rid}: email not sent ({type(e).__name__}: {e}); next try in {int(p['next'] - now)} s")
            continue
        del st['pending'][rid]
        if msg is not None:
            st['sent'][rid] = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
            sent.append(rid)
            log(f'report {rid}: emailed to the owner (Reply-To is the reporter)')
    save_mail_state(out, st)
    return sent


class Log:
    def __init__(self, out, echo):
        self.path, self.echo = out / 'receiver.log', echo

    def __call__(self, msg):
        line = f"{datetime.now().strftime('%Y-%m-%d %H:%M:%S')} {msg}"
        if self.echo:
            print(line, flush=True)
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            # keep the log short: the last ~200 kB
            if self.path.exists() and self.path.stat().st_size > 400_000:
                self.path.write_text(self.path.read_text(encoding='utf-8', errors='replace')[-200_000:], encoding='utf-8')
            with self.path.open('a', encoding='utf-8') as f:
                f.write(line + '\n')
        except OSError:
            pass


def pull_once(api, out, log, toast=True, mail=False, send=smtp_send):
    """One pull. Returns the folders saved. Errors are logged, never raised (the loop goes on). With mail, a saved report
    that has a reporter address is also emailed to the owner (the folder is written first, exactly as without mail)."""
    saved = []
    try:
        listing = api.call('GET', '/api/owner/reports')
    except urllib.error.HTTPError as e:
        log(f'list refused: HTTP {e.code}' + (' (the token in the token file is wrong or not set on the Worker)' if e.code in (401, 503) else ''))
        listing = {}
    except (urllib.error.URLError, OSError, ValueError) as e:
        log(f'list failed: {e}')
        listing = {}
    for entry in listing.get('reports', []):
        try:
            folder, summary, kind = save_report(api, out, entry)
        except Exception as e:  # keep it on the Worker; the next pull tries again
            log(f"report {entry.get('id')}: not saved ({e}); left on the server")
            continue
        try:
            api.call('DELETE', f"/api/owner/reports/{entry['id']}")
        except Exception as e:
            log(f"report {entry['id']}: saved in {folder} but not deleted on the server ({e}); the next pull saves it again over the same folder")
        log(f"report {entry['id']}: saved in {folder}")
        saved.append(folder)
        if toast and not show_toast(summary, folder, entry['id'], kind):
            log(f"report {entry['id']}: the notification could not be shown")
        if mail:
            try:
                queue_mail(out, folder, log)
            except Exception as e:
                log(f"report {entry['id']}: email not queued ({e})")
    if mail:
        send_pending(out, log, send=send)
    return saved


def hold_lock():
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(('127.0.0.1', LOCK_PORT))
        s.listen(1)
        return s
    except OSError:
        s.close()
        return None


def mail_one(folder, eml, out, log):
    """--mail FOLDER: mail one saved report now (or write it to the --eml file). 0 sent or written, 1 not."""
    try:
        cfg = mail_config()
    except ValueError as e:
        log(f'email settings: {e}')
        return 1
    if cfg is None:
        log(f'email is not set up: no {MAIL_CONFIG}')
        return 1
    folder = folder.resolve()
    msg = build_mail(folder, cfg)
    if msg is None:
        log(f'{folder.name}: the reporter left no email address, so there is nothing to mail')
        return 1
    if eml is not None:
        eml.write_bytes(bytes(msg))
        log(f'{folder.name}: mail written to {eml} ({len(bytes(msg))} bytes), nothing sent')
        return 0
    if cfg['password'] is None:
        log(f'no password in {MAIL_PASSWORD_FILE}: nothing sent')
        return 1
    rid = json.loads((folder / 'report.json').read_text(encoding='utf-8'))['id']
    try:
        smtp_send(cfg, msg)
    except Exception as e:
        log(f'report {rid}: email not sent ({type(e).__name__}: {e})')
        return 1
    st = load_mail_state(out)
    st['pending'].pop(rid, None)
    st['sent'][rid] = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    save_mail_state(out, st)
    log(f'report {rid}: emailed to the owner (Reply-To is the reporter)')
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description='Pull BetterSPICE bug reports to this PC.')
    ap.add_argument('--out', type=Path, default=None)
    ap.add_argument('--url', default=None)
    ap.add_argument('--every', type=int, default=60)
    ap.add_argument('--once', action='store_true')
    ap.add_argument('--no-toast', action='store_true')
    ap.add_argument('--test-toast', action='store_true')
    ap.add_argument('--no-mail', action='store_true')
    ap.add_argument('--mail', type=Path, default=None, metavar='FOLDER')
    ap.add_argument('--eml', type=Path, default=None, metavar='FILE')
    a = ap.parse_args(argv)
    out = (a.out or default_out()).resolve()
    log = Log(out, echo=a.once or a.test_toast or a.mail is not None or (sys.stdout is not None and sys.stdout.isatty()))
    if a.mail is not None:
        return mail_one(a.mail, a.eml, out, log)
    if a.test_toast:
        ok = show_toast('This is a test notification. Clicking it opens the reports folder.', out, 'test')
        log('test notification ' + ('shown' if ok else 'could not be shown'))
        return 0 if ok else 1
    url = base_url(a.url)
    token = read_token()
    if not token:
        log(f'no token: put the owner token in {TOKEN_FILE} (one line)')
        return 2
    api = Api(url, token)
    if a.once:
        saved = pull_once(api, out, log, toast=not a.no_toast, mail=not a.no_mail)
        log(f'{len(saved)} report(s) saved')
        return 0
    lock = hold_lock()
    if lock is None:
        return 0  # another receiver runs already
    log(f'receiver started: {url}, every {a.every} s, saving to {out}')
    while True:
        try:
            pull_once(api, out, log, toast=not a.no_toast, mail=not a.no_mail)
        except Exception:
            log('unexpected error: ' + traceback.format_exc(limit=3).replace('\n', ' | '))
        time.sleep(max(15, a.every))


if __name__ == '__main__':
    sys.exit(main())
