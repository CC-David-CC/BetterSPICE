// Stop a process and every process it started, by PID only (beta hunt HO11: a live-suite item killed at its timeout left
// the bspice child of its worker running beside the serial timing lane). Windows: taskkill /PID <pid> /T /F walks the tree
// from that PID. Elsewhere: the descendants are listed from ps (parent PIDs) before anything is killed, then each gets
// SIGKILL, the children first.
import { execFileSync } from 'node:child_process';

/** the PIDs of every descendant of `pid` (POSIX ps), deepest last */
function descendants(pid) {
  let rows;
  try { rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }); } catch { return []; }
  const kids = new Map();
  for (const l of rows.split('\n')) {
    const [c, p] = l.trim().split(/\s+/).map(Number);
    if (!Number.isFinite(c) || !Number.isFinite(p)) continue;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(c);
  }
  const out = [], todo = [pid];
  while (todo.length) for (const c of kids.get(todo.shift()) ?? []) { out.push(c); todo.push(c); }
  return out;
}

/** Kill `pid` and its whole process tree. Returns once the kill has been sent. */
export function killTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 15000 }); return; } catch { /* already gone, or taskkill failed: kill the PID itself */ }
    try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    return;
  }
  const all = descendants(pid);
  for (const p of [...all.reverse(), pid]) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
}
