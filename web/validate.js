// Does a share text look like BetterSPICE's own output? Refuses junk and zip bombs before anything is stored: it inflates
// at most MAX_UNPACKED bytes, never parses JSON, and wants a JSON object with "bsc":1 in its first HEAD bytes.
export const HEAD = 512;
export const MAX_UNPACKED = 4 * 1024 * 1024;
function b64uDecode(t) {
  const s = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - t.length % 4) % 4));
  const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o;
}
export async function looksLikeCircuit(p) {
  try {
    const plain = p[0] === '~';
    const t = plain ? p.slice(1) : p;
    if (t.length % 4 === 1) return false;
    const raw = b64uDecode(t);
    if (raw.length < 9) return false;
    let head;
    if (plain) head = raw.subarray(4, 4 + HEAD);
    else {
      const ds = new DecompressionStream('deflate-raw');
      const w = ds.writable.getWriter(); w.write(raw.subarray(4)).catch(() => {}); w.close().catch(() => {});
      const r = ds.readable.getReader();
      let total = 0, first = null, ended = false;
      for (;;) { const { done, value } = await r.read(); if (done) { ended = true; break; } if (!first) first = value.slice(0, HEAD); total += value.length; if (total > MAX_UNPACKED) break; }
      if (!ended) { r.cancel().catch(() => {}); return false; }
      head = first || new Uint8Array(0);
    }
    const s = new TextDecoder().decode(head);
    return /^\s*\{[\s\S]*"bsc"\s*:\s*1\s*[,}]/.test(s);
  } catch { return false; }
}
