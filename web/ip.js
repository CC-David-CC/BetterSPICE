// The unit a per-address cap counts, shared by worker.js (share links) and claude.js (Connect Claude).
/** An IPv4 address as it is, an IPv6 address by its /64 (one home or one server gets a whole /64, so rotating inside it gains nothing). */
export function ipKeyOf(ip) {
  if (!ip.includes(':')) return ip;
  const [h, t = ''] = ip.split('::');
  let a = h.split(':').filter(Boolean);
  if (ip.includes('::')) { const b = t.split(':').filter(Boolean); a = [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b]; }
  return a.slice(0, 4).map(x => x.toLowerCase().padStart(4, '0')).join(':') + '/64';
}
