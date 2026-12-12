#!/usr/bin/env python
"""Release gate: every tracker item of a release is Done before its installers are built or it is published.

  python tools/release/tracker_check.py <version>

Reads projects/audit-tracker/data/tracker.json (read only). An item of the release passes when it is Done, or when it
waits on the go-live itself (`tracker.py wait ITEM --waits "ext:go-live" --note ...`: the web app deploy, the merge of a
contributor's pull request). Anything else is listed and the exit code is 1. Move an item out of the release with
`tracker.py release ITEM later`. No tracker file (a contributor's checkout): exit 0 with a note.
Called by scripts/release/lib.sh (every build script) and release.py publish.
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.environ.get('TRACKER_FILE') or os.path.join(ROOT, 'projects', 'audit-tracker', 'data', 'tracker.json')


def open_items(version, data):
    items = data['items'] if isinstance(data['items'], list) else list(data['items'].values())
    out = []
    for i in items:
        if str(i.get('release', '')) != version or i.get('status') == 'done':
            continue
        if i.get('status') == 'waiting' and any('go-live' in str(w) for w in i.get('waits') or []):
            continue
        out.append(i)
    return out


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    version = sys.argv[1]
    if not os.path.exists(DATA):
        print('tracker check: no tracker file, skipped')
        return 0
    data = json.load(open(DATA, encoding='utf-8'))
    left = open_items(version, data)
    total = sum(1 for i in (data['items'] if isinstance(data['items'], list) else data['items'].values())
                if str(i.get('release', '')) == version)
    if not left:
        print(f'tracker check: {total} of {total} items of {version} done')
        return 0
    print(f'tracker check: {len(left)} of {total} items of {version} not done:')
    for i in left:
        print(f"  {i['id']:5} {i.get('status'):8} {(i.get('title') or '')[:70]}")
    print(f'Finish them, mark one that waits on the go-live (tracker.py wait ITEM --waits "ext:go-live"), '
          f'or move it (tracker.py release ITEM later).')
    return 1


if __name__ == '__main__':
    sys.exit(main())
