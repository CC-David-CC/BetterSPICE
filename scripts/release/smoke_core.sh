#!/bin/bash
# The smoke checks of a built BetterSPICE on Linux and macOS, sourced by scripts/release/test_linux_smoke.sh (an AppImage in a
# throwaway WSL distro) and tools/qa/mac-smoke.sh (the .app on the Codemagic Mac build). The caller sets BS (bspice), APP
# (betterspice), VERSION, T (an empty work folder), REPO (optional: a checkout for three verification circuits) and
# start_app (a function that starts "$APP" with the given BSPICE_PORT in the background, its PID in AP; NO_APP=1 skips the app part).
# Prints PASS / FAIL / SKIP lines and "FAILED: n"; returns 0 when nothing failed.
F=0
ok() { if [ "$2" = 0 ]; then echo "PASS $1${3:+: $3}"; else echo "FAIL $1${3:+: $3}"; F=$((F+1)); fi; }
skip() { echo "SKIP $1: skipped"; }
# macOS has no timeout(1): perl's alarm does the same
to() { local s=$1; shift; if command -v timeout > /dev/null; then timeout "$s" "$@"; else perl -e 'alarm shift; exec @ARGV' "$s" "$@"; fi; }
export BSPICE_PORT=1
[ -x "$BS" ] && [ -x "$APP" ]; ok 'bspice and betterspice are there' $? "$BS $APP"
V=$(to 20 "$BS" --version 2>&1 < /dev/null | head -1); echo "$V" | grep -q "^bspice $VERSION"; ok "bspice --version is $VERSION" $? "$V"
# a divider: 5 V over 1 k / 1 k
cat > $T/div.bsc <<'J'
{"bsc":1,"name":"smoke divider","parts":[{"id":"V1","type":"vdc","pins":[[10,10],[10,14]],"p":{"v":5}},{"id":"R1","type":"res","pins":[[10,10],[16,10]],"p":{"r":1000}},{"id":"R2","type":"res","pins":[[16,10],[16,14]],"p":{"r":1000}},{"id":"G1","type":"gnd","pins":[[10,14]]}],"wires":[[16,14,10,14]],"labels":[{"at":[16,10],"name":"OUT"}],"probes":[]}
J
to 60 "$BS" validate $T/div.bsc > $T/val.txt 2>&1 < /dev/null; ok 'bspice validate passes the divider' $? "$(tail -1 $T/val.txt | cut -c1-120)"
to 60 "$BS" op $T/div.bsc > $T/op.json 2>$T/op.err < /dev/null; rc=$?
OUT=$(python3 -c "import json; d=json.load(open('$T/op.json')); print(dict(zip(d['net_names'], d['node_v']))['OUT'])" 2>/dev/null)
[ $rc = 0 ] && python3 -c "import sys; sys.exit(0 if abs(float('$OUT') - 2.5) < 1e-9 else 1)" 2>/dev/null; ok 'bspice op: V(OUT) = 2.5 V' $? "$OUT V"
# an RC: 1 k, 1 uF, step 0 -> 1 V: v(RC) = 1 - 1/e = 0.632
cat > $T/rc.bsc <<'J'
{"bsc":1,"name":"smoke rc","parts":[{"id":"V1","type":"vpulse","pins":[[10,10],[10,14]],"p":{"v1":0,"v2":1,"delay":0,"rise":1e-9,"fall":1e-9,"width":1,"period":2}},{"id":"R1","type":"res","pins":[[10,10],[16,10]],"p":{"r":1000}},{"id":"C1","type":"cap","pins":[[16,10],[16,14]],"p":{"c":1e-6}},{"id":"G1","type":"gnd","pins":[[10,14]]}],"wires":[[16,14,10,14]],"labels":[{"at":[16,10],"name":"OUT"}],"probes":[{"kind":"v","at":[16,10],"label":"OUT"}]}
J
to 120 "$BS" tran $T/rc.bsc --stop 1m --max-step 1u --out $T/rc.csv > /dev/null 2>$T/rc.err < /dev/null; rc=$?
VRC=$(python3 - "$T/rc.csv" <<'P' 2>/dev/null
import csv, sys
rows = list(csv.reader(open(sys.argv[1])))
h = rows[0]; t = h.index('time')
o = next(i for i, c in enumerate(h) if 'OUT' in c)
best = min(rows[1:], key=lambda r: abs(float(r[t]) - 1e-3))
print(best[o])
P
)
[ $rc = 0 ] && python3 -c "import sys,math; sys.exit(0 if abs(float('$VRC') - (1 - math.exp(-1))) < 1e-4 else 1)" 2>/dev/null; ok 'bspice tran: an RC reaches 1 - 1/e (0.632 V) at t = RC' $? "$VRC V, $(tail -1 $T/rc.err | cut -c1-100)"
# three verification circuits against the AppImage's ngspice
if [ -n "$REPO" ] && [ -d "$REPO/verification/circuits" ]; then
  mkdir -p $T/ver
  for c in $(ls "$REPO/verification/circuits" | grep -E '\.bsc$' | head -3); do cp "$REPO/verification/circuits/$c" $T/ver/; b=${c%.bsc}; cp "$REPO/verification/circuits/$b".verify.json $T/ver/ 2>/dev/null; done
  to 300 "$BS" verify $T/ver > $T/verify.txt 2>&1 < /dev/null; rc=$?
  ok 'bspice verify: three verification circuits against ngspice' $rc "$(grep -iE 'pass|fail' $T/verify.txt | tail -1 | cut -c1-120)"
else
  skip 'bspice verify (no repo checkout given)'
fi
# the app: started by the caller's start_app (Xvfb on Linux, the build machine's own session on a Mac), a port of its own
if [ -z "$NO_APP" ]; then
  P=47993
  start_app $P
  up=1
  for i in $(seq 1 60); do
    sleep 1
    # bspice app status answers either way: "reachable": true is the app's control API answering
    BSPICE_PORT=$P to 10 "$BS" app status > $T/status.txt 2>&1 < /dev/null
    if grep -q '"reachable": *true' $T/status.txt; then up=0; break; fi
    kill -0 $AP 2>/dev/null || break
  done
  ok 'the app starts and answers on its control API (bspice app status)' $up "$(head -c 160 $T/status.txt | tr -s '[:space:]' ' ')"
  LOG=$(find "$HOME/.config" "$HOME/.local/share" "$HOME/Library/Application Support" "$HOME/Library/Logs" -name betterspice.log 2>/dev/null | head -1)
  grep -q "BetterSPICE startup: window built" "$LOG" 2>/dev/null; ok 'it logs its start-up' $? "$LOG"
  # what the app said, when it did not answer
  [ $up = 0 ] || { echo "  app log:"; tail -15 "$LOG" 2>/dev/null | sed 's/^/  | /'; echo "  app output:"; tail -15 $T/app.out 2>/dev/null | sed 's/^/  | /'; }
  # the app itself, not only the process start_app made (on Linux a timeout wrapper): the PIDs running that program
  mine() { pgrep -f "$APP"; }
  for p in $(mine) $AP; do kill -TERM $p 2>/dev/null; done
  for i in 1 2 3 4 5 6 7 8 9 10; do [ -z "$(mine)" ] && break; sleep 1; done
  LEFT=$(for p in $(mine); do ps -o pid=,args= -p $p; done | head -3 | tr -s '[:space:]' ' ')
  for p in $(mine); do kill -KILL $p 2>/dev/null; done; wait $AP 2>/dev/null
  [ -z "$LEFT" ]; ok 'the app stops when asked (SIGTERM), nothing of it left running' $? "$LEFT"
fi
echo "FAILED: $F"
[ "$F" = 0 ]
