#!/usr/bin/env bash
# Builds the PUBLIC mirror of BetterSPICE and, only with --push, puts it on GitHub.
#
# The local repository keeps everything (every file, full history). GitHub gets a filtered copy:
#   - every path in public-exclude.txt is removed from every commit (git filter-repo --invert-paths),
#   - every rule in public-replace.txt is applied to every text file of every commit (--replace-text),
#   - every rule in public-replace-message.txt is applied to every commit message (--replace-message).
# Then the mirror is checked: no excluded path in any commit, no pattern of public-check.txt in any file or message,
# only GitHub no-reply addresses as authors and committers, the release tags present and on main.
# Filtering is deterministic: the same input and the same lists give the same commit hashes, so a later run on a newer
# main is a fast-forward of the earlier one (as long as the lists did not change).
#
# The rule files (public-exclude.txt, public-replace.txt, public-replace-message.txt, public-check.txt, scan_blobs.py) live in
# BS_MIRROR_RULES, OUTSIDE this repository: public-check.txt names the private patterns it protects. See docs/RELEASING.md.
#
# Usage (Git Bash):
#   bash scripts/release/public_push.sh                 build and check the mirror, push nothing
#   bash scripts/release/public_push.sh --push          ... then push main and every tag to GitHub
#   options: --src DIR (default BS_REPO)  --work DIR (default BS_MIRROR_WORK)
#            --delete-stale   with --push: also delete GitHub branches / tags the mirror does not have (old history
#                             stays reachable through them otherwise); without it, --push refuses while any exist
#            --no-scan        skip the slow content scan (never with --push)
# The push uses --force-with-lease with the values GitHub has right now (read with ls-remote just before), so it never
# overwrites something that changed in between. It pushes from the mirror, whose hooks are empty; the working repo's
# pre-push hook refuses any push of the unfiltered history to GitHub.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need BS_MIRROR_RULES BS_MIRROR_WORK
HERE="$BS_MIRROR_RULES"
SRC="$BS_REPO"
WORK="$BS_MIRROR_WORK"
REMOTE="https://github.com/$BS_GITHUB_REPO.git"
PUSH=0; STALE=0; SCAN=1
while [ $# -gt 0 ]; do
  case "$1" in
    --push) PUSH=1 ;;
    --delete-stale) STALE=1 ;;
    --no-scan) SCAN=0 ;;
    --src) SRC="$2"; shift ;;
    --work) WORK="$2"; shift ;;
    -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
    *) echo "unknown option $1"; exit 2 ;;
  esac
  shift
done
[ "$PUSH" = 1 ] && [ "$SCAN" = 0 ] && { echo "--push needs the content scan"; exit 2; }
case "$(cd "$(dirname "$WORK")" 2>/dev/null && pwd)/" in "$(cd "$SRC" && pwd)/"*) echo "refusing: --work must be outside the repository"; exit 2 ;; esac
for f in public-exclude.txt public-replace.txt public-replace-message.txt public-check.txt scan_blobs.py; do
  [ -f "$HERE/$f" ] || { echo "missing $HERE/$f"; exit 2; }
done
FR=(python -m git_filter_repo)
"${FR[@]}" --version > /dev/null 2>&1 || { echo "git-filter-repo missing: pip install --user git-filter-repo"; exit 2; }

echo "== 1. fresh clone of $SRC main (and the tags on it) into $WORK"
rm -rf "$WORK"
git clone -q --bare --no-local --single-branch -b main "$SRC" "$WORK"
SRC_HEAD=$(git -C "$WORK" rev-parse main)
echo "   source main $SRC_HEAD, $(git -C "$WORK" rev-list --count main) commits, $(git -C "$WORK" tag | wc -l) tags"

echo "== 2. filter"
(cd "$WORK" && "${FR[@]}" --quiet \
  --paths-from-file "$HERE/public-exclude.txt" --invert-paths \
  --replace-text "$HERE/public-replace.txt" \
  --replace-message "$HERE/public-replace-message.txt")
git -C "$WORK" remote remove origin 2>/dev/null || true   # filter-repo drops it too; the mirror must never push back to the source
# filter-repo leaves refs/replace/<old> -> <new>; they are never pushed, drop them so nothing refers to old commits
git -C "$WORK" for-each-ref --format='%(refname)' refs/replace | while read -r r; do git -C "$WORK" update-ref -d "$r"; done
git -C "$WORK" reflog expire --expire=now --all
git -C "$WORK" gc -q --prune=now

echo "== 3. checks"
bad=0
git -C "$WORK" log --all --format= --name-only --no-renames | sort -u > "$WORK.names.txt"
LEFT=$(python -I -c "
import sys
rules = [l.strip() for l in open(sys.argv[1], encoding='utf-8') if l.strip() and not l.startswith('#')]
for p in open(sys.argv[2], encoding='utf-8', errors='replace').read().split('\n'):
    if p and any(p == r or (r.endswith('/') and p.startswith(r)) for r in rules):
        print(p)
" "$HERE/public-exclude.txt" "$WORK.names.txt")
if [ -n "$LEFT" ]; then echo "   FAIL excluded paths still in history:"; echo "$LEFT" | head -20; bad=1; else echo "   ok   no excluded path in any commit"; fi
if [ "$SCAN" = 1 ]; then
  if python -I "$HERE/scan_blobs.py" "$WORK" "$HERE/public-check.txt" --paths --max 5 > "$WORK.scan.txt"; then
    echo "   ok   no checked pattern in any file of any commit ($(head -1 "$WORK.scan.txt"))"
  else
    echo "   FAIL checked patterns left in files:"; grep -vE '^ +0  ' "$WORK.scan.txt" | head -40; bad=1
  fi
fi
MSG=$(git -C "$WORK" log --all --format=%B | python -I -c "
import re, sys
pats = [l.rstrip('\n') for l in open(sys.argv[1], encoding='utf-8') if l.strip() and not l.startswith('#')]
rx = re.compile('|'.join('(?:%s)' % p for p in pats), re.I)
for l in sys.stdin:
    if rx.search(l): print(l.rstrip()[:160])
" "$HERE/public-check.txt")
if [ -n "$MSG" ]; then echo "   FAIL checked patterns in commit messages:"; echo "$MSG" | head -20; bad=1; else echo "   ok   no checked pattern in any commit message"; fi
ADDR=$(git -C "$WORK" log --all --format='%h %ae %ce' | awk '$2 !~ /@users\.noreply\.github\.com$/ || $3 !~ /@users\.noreply\.github\.com$/')
if [ -n "$ADDR" ]; then echo "   FAIL author / committer addresses that are not GitHub no-reply:"; echo "$ADDR" | head; bad=1; else echo "   ok   every author and committer is a GitHub no-reply address"; fi
for t in $(git -C "$WORK" tag); do
  git -C "$WORK" merge-base --is-ancestor "$t" main || { echo "   FAIL tag $t is not on main"; bad=1; }
done
HEAD_NEW=$(git -C "$WORK" rev-parse main)
echo "   mirror main $HEAD_NEW, $(git -C "$WORK" rev-list --count main) commits, $(git -C "$WORK" tag | wc -l) tags, $(du -sh "$WORK" | cut -f1)"
git -C "$WORK" for-each-ref --format='   %(refname:short) %(objectname:short)' refs/tags > "$WORK.tags.txt"
[ "$bad" = 0 ] || { echo "== checks failed: nothing pushed"; exit 1; }
echo "== checks pass"
[ "$PUSH" = 1 ] || { echo "== not pushed (run with --push to update GitHub)"; exit 0; }

echo "== 4. push to $REMOTE"
REMOTE_REFS=$(GIT_TERMINAL_PROMPT=0 git ls-remote "$REMOTE" 'refs/heads/*' 'refs/tags/*' | grep -v '\^{}$')
ARGS=()
lease() { # ref -> --force-with-lease=ref:<sha GitHub has now, or empty when it has none>
  local cur; cur=$(awk -v r="$1" '$2==r {print $1}' <<<"$REMOTE_REFS")
  ARGS+=("--force-with-lease=$1:$cur")
}
lease refs/heads/main; SPECS=("refs/heads/main:refs/heads/main")   # no "+": the explicit lease is what allows the non-fast-forward
for t in $(git -C "$WORK" tag); do lease "refs/tags/$t"; SPECS+=("refs/tags/$t:refs/tags/$t"); done
STALE_REFS=$(awk '{print $2}' <<<"$REMOTE_REFS" | while read -r r; do
  case "$r" in refs/heads/main) ;; refs/tags/*) git -C "$WORK" show-ref -q --verify "$r" || echo "$r" ;; *) echo "$r" ;; esac
done)
if [ -n "$STALE_REFS" ]; then
  if [ "$STALE" = 1 ]; then
    for r in $STALE_REFS; do lease "$r"; SPECS+=(":$r"); done
    echo "   deleting on GitHub: $STALE_REFS"
  else
    echo "   GitHub has refs the mirror does not (the old history stays reachable through them):"; echo "$STALE_REFS" | sed 's/^/     /'
    echo "   rerun with --push --delete-stale to delete them, or delete them by hand first. Nothing pushed."; exit 1
  fi
fi
git -C "$WORK" push "${ARGS[@]}" "$REMOTE" "${SPECS[@]}"
echo "== pushed main $HEAD_NEW and $(git -C "$WORK" tag | wc -l) tags"
