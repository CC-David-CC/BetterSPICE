#!/bin/bash
# Quick GitHub push of the newest local commit(s) onto the filtered mirror, in about a minute. For commits that touch no excluded path and no replace rule; otherwise run
# public_push.sh --push. Usage: bash qpush.sh [N]   (N = how many local commits from HEAD, default 1)
set -e
. "$(dirname "$0")/lib.sh"
need BS_MIRROR_RULES BS_MIRROR_WORK BS_WORK
N=${1:-1}
SRC="$BS_REPO"
P="$BS_MIRROR_RULES"           # the rule files, outside the repository
T="$BS_WORK/tmp"; mkdir -p "$T"
MW="$BS_WORK/mw"
REMOTE="https://github.com/$BS_GITHUB_REPO.git"
[ -d "$MW" ] || git -C "$BS_MIRROR_WORK" worktree add -q "$MW" main
cd "$MW" || exit 1
for C in $(git -C $SRC rev-list --reverse -n $N HEAD); do
  FILES=$(git -C $SRC show --format= --name-only $C)
  BAD=$(echo "$FILES" | python -I -c "
import sys
rules=[l.strip() for l in open(sys.argv[1],encoding='utf-8') if l.strip() and not l.startswith('#')]
for p in sys.stdin.read().split():
    if any(p==r or (r.endswith('/') and p.startswith(r)) for r in rules): print(p)" $P/public-exclude.txt)
  [ -n "$BAD" ] && { echo "excluded path in $C: $BAD (use public_push.sh)"; exit 2; }
  git -C $SRC format-patch -1 --stdout $C > $T/q.patch
  git apply --index $T/q.patch
  git -C $SRC log -1 --format=%B $C > $T/q.msg
  L() { git -C $SRC log -1 --format="$1" $C; }
  GIT_AUTHOR_NAME="$(L %an)" GIT_AUTHOR_EMAIL="$(L %ae)" GIT_AUTHOR_DATE="$(L %aD)" \
  GIT_COMMITTER_NAME="$(L %cn)" GIT_COMMITTER_EMAIL="$(L %ce)" GIT_COMMITTER_DATE="$(L %cD)" \
    git commit -q --cleanup=verbatim -F $T/q.msg
  case "$(git log -1 --format='%ae %ce')" in *users.noreply.github.com*users.noreply.github.com) ;; *) echo "author not no-reply"; exit 3;; esac
  H=$( (git diff HEAD~1 -U0 | grep '^+'; cat $T/q.msg) | python -I -c "
import re,sys
pats=[l.rstrip('\n') for l in open(sys.argv[1],encoding='utf-8') if l.strip() and not l.startswith('#')]
rx=re.compile('|'.join('(?:%s)'%p for p in pats),re.I)
print(sum(1 for l in sys.stdin if rx.search(l)))" $P/public-check.txt)
  [ "$H" = 0 ] || { echo "privacy scan: $H hits in $C, not pushed"; git reset -q --hard HEAD~1; exit 4; }
  echo "ok $(git log -1 --format='%h %s' | cut -c1-90)"
done
GIT_TERMINAL_PROMPT=0 timeout 120 git push $REMOTE main:main < /dev/null 2>&1 | tail -1
