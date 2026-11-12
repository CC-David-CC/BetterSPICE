"""Start the Mac build on Codemagic (codemagic.yaml, workflow macos-build), wait for it, and fetch its packages.

    python scripts/release/codemagic_build.py start [--branch main] [--tests] [--update-test]
    python scripts/release/codemagic_build.py status <build id>
    python scripts/release/codemagic_build.py wait <build id> [--out DIR]     (polls every 60 s, then downloads)

The Codemagic API token is read from %USERPROFILE%/.bspice/codemagic-token (one line; Codemagic: Teams > Personal
account > Integrations > Codemagic API > Show) or the CODEMAGIC_TOKEN variable. It is never printed and never stored
in the repo. The app id is read from the same folder (codemagic-app, one line) or CODEMAGIC_APP_ID.
"""
import json, os, sys, time, urllib.request
from pathlib import Path

API = 'https://api.codemagic.io'
HOME = Path(os.environ.get('USERPROFILE') or Path.home()) / '.bspice'


def secret(name: str, env: str) -> str:
    v = os.environ.get(env, '').strip()
    if not v and (HOME / name).is_file():
        v = (HOME / name).read_text(encoding='utf-8').strip()
    if not v:
        sys.exit(f'missing {env}: put it in {HOME / name} (one line) or set {env}')
    return v


def call(method: str, path: str, body=None):
    req = urllib.request.Request(API + path, method=method, headers={'x-auth-token': secret('codemagic-token', 'CODEMAGIC_TOKEN'), 'Content-Type': 'application/json'},
                                 data=json.dumps(body).encode() if body is not None else None)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b'{}')


def status(bid: str) -> dict:
    b = call('GET', f'/builds/{bid}').get('build', {})
    print(f"build {bid}: {b.get('status')}  {b.get('branch')} {str(b.get('commit', {}).get('hash', ''))[:9]}  started {b.get('startedAt')}  finished {b.get('finishedAt')}")
    return b


def main(a: list[str]):
    if not a:
        sys.exit(__doc__)
    if a[0] == 'start':
        branch = a[a.index('--branch') + 1] if '--branch' in a else 'main'
        env = {'RUN_TESTS': 'true' if '--tests' in a else 'false', 'UPDATE_TEST': 'true' if '--update-test' in a else 'false'}
        r = call('POST', '/builds', {'appId': secret('codemagic-app', 'CODEMAGIC_APP_ID'), 'workflowId': 'macos-build', 'branch': branch, 'environment': {'variables': env}})
        print('started build', r.get('buildId'), 'on', branch)
    elif a[0] == 'status':
        status(a[1])
    elif a[0] == 'wait':
        out = Path(a[a.index('--out') + 1]) if '--out' in a else Path('dist-mac')
        while True:
            b = status(a[1])
            if b.get('status') in ('finished', 'failed', 'canceled', 'timeout', 'skipped'):
                break
            time.sleep(60)
        if b.get('status') != 'finished':
            sys.exit(f"build ended {b.get('status')}: see https://codemagic.io/app/{b.get('appId')}/build/{a[1]}")
        out.mkdir(parents=True, exist_ok=True)
        for art in b.get('artefacts', []):
            dst = out / art['name']
            req = urllib.request.Request(art['url'], headers={'x-auth-token': secret('codemagic-token', 'CODEMAGIC_TOKEN')})
            with urllib.request.urlopen(req, timeout=600) as r, open(dst, 'wb') as f:
                f.write(r.read())
            print('downloaded', dst, dst.stat().st_size, 'bytes')
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main(sys.argv[1:])
