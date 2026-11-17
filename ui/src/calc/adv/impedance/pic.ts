// Impedance Advanced view: the cross-section drawing (mockup zXs).
import { mm, n3 } from '../pcbphys';
import { isDiff, type ZResult } from './model';

export function zXs(r: ZResult): string {
  const p = r.p, k: string = p.type, W = 420, H = 210, x0 = 20, x1 = W - 20, d = isDiff(k), strip = k === 'strip' || k === 'dstrip';
  const span = (d ? 2 * p.w + p.s : k === 'cpwg' ? p.w + 2 * p.s : p.w) * 1.4, stack = strip ? 2 * p.h + p.t : p.h + p.t + (k === 'emb' ? p.h2 : 0);
  const sc = Math.min(120 / stack, 300 / span), tp = Math.max(4, p.t * sc), hp = p.h * sc, cx = W / 2, wp = p.w * sc, wt = Math.max(2, (p.w - p.etch) * sc), gp = p.s * sc;
  const cu = (xc: number, y: number) => `<path d="M${xc - wp / 2} ${y + tp}L${xc - wt / 2} ${y}H${xc + wt / 2}L${xc + wp / 2} ${y + tp}Z" fill="#D58A3A"/>`;
  let s = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">`;
  const top = 50; let yTr: number, yPl: number;
  if (strip) { const yA = top; yTr = yA + 5 + hp; yPl = yTr + tp + hp; s += `<rect x="${x0}" y="${yA + 5}" width="${x1 - x0}" height="${yPl - yA - 5}" fill="#1F2A1A"/><rect x="${x0}" y="${yA}" width="${x1 - x0}" height="5" fill="#B87333" opacity=".7"/>`; }
  else { yTr = top + (k === 'emb' ? p.h2 * sc : 0) + 10; yPl = yTr + tp + hp; s += `<rect x="${x0}" y="${k === 'emb' ? yTr - p.h2 * sc : yTr + tp}" width="${x1 - x0}" height="${yPl - (k === 'emb' ? yTr - p.h2 * sc : yTr + tp)}" fill="#1F2A1A"/>`; }
  s += `<rect x="${x0}" y="${yPl}" width="${x1 - x0}" height="5" fill="#B87333" opacity=".7"/>`;
  const xs = d ? [cx - (gp + wp) / 2, cx + (gp + wp) / 2] : [cx];
  for (const xc of xs) s += cu(xc, yTr);
  if (k === 'cpwg') for (const sg of [-1, 1]) { const xa = cx + sg * (wp / 2 + gp); s += `<rect x="${Math.min(xa, xa + sg * 200)}" y="${yTr}" width="200" height="${tp}" fill="#D58A3A" opacity=".8"/>`; }
  if ((k === 'micro' || k === 'cpwg' || k === 'dmicro') && p.mask > 0) { const mp = Math.max(2, p.mask * sc); s += `<rect x="${x0}" y="${yTr + tp - mp}" width="${x1 - x0}" height="${mp}" fill="#2E7D4F" opacity=".55"/>`; for (const xc of xs) s += `<rect x="${xc - wp / 2 - mp}" y="${yTr - mp}" width="${wp + 2 * mp}" height="${tp + mp}" fill="#2E7D4F" opacity=".45"/>`; s += `<text x="${x0 + 4}" y="${yTr - 6}" fill="#4ADE80" font-size="11">mask ${n3(p.mask * 1e6, 3)} µm</text>`; }
  s += `<path d="M${xs[0] - wp / 2} ${yTr - 16}h${wp}M${xs[0] - wp / 2} ${yTr - 21}v10M${xs[0] + wp / 2} ${yTr - 21}v10" stroke="#FF6B00" stroke-width="1.3"/><text x="${xs[0]}" y="${yTr - 24}" fill="#FF6B00" font-size="12" text-anchor="middle">w ${mm(p.w)}</text>`;
  if (d || k === 'cpwg') { const xa = d ? xs[0] + wp / 2 : cx + wp / 2, xb = xa + gp, yd = yTr + tp + 12; s += `<path d="M${xa} ${yd}H${xb}M${xa} ${yd - 5}v10M${xb} ${yd - 5}v10" stroke="#bbb" stroke-width="1.2"/><text x="${(xa + xb) / 2}" y="${yd + 16}" fill="#bbb" font-size="12" text-anchor="middle">s ${mm(p.s)}</text>`; }
  s += `<path d="M${x1 - 12} ${yTr + tp}V${yPl}" stroke="#fff" stroke-width="1"/><text x="${x1 - 16}" y="${(yTr + tp + yPl) / 2 + 4}" fill="#fff" font-size="12" text-anchor="end">h ${mm(p.h)}</text>`;
  s += `<text x="${x0 + 6}" y="${yPl - 6}" fill="#6E6E6E" font-size="12">εr ${p.er}</text>`;
  s += `<text x="${cx}" y="${H - 6}" fill="#FF6B00" font-size="14" font-weight="600" text-anchor="middle">${d ? 'Zdiff' : 'Z0'} ${n3(r.z0.z, 4)} Ω</text>`;
  return s + '</svg>';
}
