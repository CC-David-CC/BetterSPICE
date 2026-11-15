// Runs inside the page. Returns a list of problems: clipped text, overlapping text, text cut by the viewport.
// Exposed as window.__uiAudit() by audit.mjs (injected with page.evaluate).
window.__uiAudit = function () {
  const problems = [];
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  const ctx = document.createElement('canvas').getContext('2d');

  const path = el => {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && parts.length < 5; e = e.parentElement) {
      let s = e.tagName.toLowerCase();
      if (e.id) { s += '#' + e.id; parts.unshift(s); break; }
      const cls = [...e.classList].slice(0, 2).join('.');
      if (cls) s += '.' + cls;
      parts.unshift(s);
    }
    return parts.join(' > ');
  };
  // text for screen readers only (the .sr-only pattern: a 1 px box that clips its text, or a clip of nothing) is never
  // drawn, so it cannot be cut or overlap: a live region like #pane-live ("Schematic pane" after Ctrl+F6) is no problem
  const srOnly = (e, cs) => {
    if (/^inset\(\s*50%/.test(cs.clipPath) || /^rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)$/.test(cs.clip)) return true;
    if (cs.position !== 'absolute' && cs.position !== 'fixed') return false;
    const r = e.getBoundingClientRect();
    return r.width <= 1 && r.height <= 1 && (cs.overflow === 'hidden' || cs.overflow === 'clip');
  };
  const visible = el => {
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) === 0) return false;
      if (srOnly(e, cs)) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const textRect = el => {
    let box = null;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) {
        if (r.width < 0.5 || r.height < 0.5) continue;
        box = box ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) } : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }
    }
    return box;
  };
  const ownText = el => [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
  const layerOf = el => el.closest('.drop, .backdrop, .ex-back, .pal, .presence, #toast, .legend-float, .wave-read, [role=dialog]') || document.body;

  const leaves = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('svg') || el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'OPTION') continue;
    const isInput = el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'file', 'hidden'].includes(el.type);
    const isSelect = el.tagName === 'SELECT';
    const txt = isInput ? (el.value || el.placeholder) : isSelect ? (el.selectedOptions[0]?.textContent ?? '') : ownText(el);
    if (!txt || !txt.trim()) continue;
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    if (isInput || isSelect) {
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const w = ctx.measureText(txt).width;
      const avail = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - (isSelect ? 18 : 0);
      if (w > avail + 1) problems.push({ kind: 'clipped', where: path(el), text: txt.slice(0, 80), detail: `text ${w.toFixed(0)}px > field ${avail.toFixed(0)}px` });
      continue;
    }
    const tr0 = textRect(el);
    if (!tr0) continue;
    // clip rect from every ancestor that clips (hidden / clip / auto / scroll)
    let clip = { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9 };
    const hides = v => v === 'hidden' || v === 'clip';
    // an element that clips its own text (an ellipsis): what lies past its own box is never drawn, so only the part inside
    // can be cut by an ancestor or the window (the own clipping is check 1 below)
    { const er = el.getBoundingClientRect();
      if (hides(cs.overflowX)) { clip.left = er.left; clip.right = er.right; }
      if (hides(cs.overflowY)) { clip.top = er.top; clip.bottom = er.bottom; } }
    let cutBy = null;
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const acs = getComputedStyle(a);
      const hx = hides(acs.overflowX), hy = hides(acs.overflowY);
      const sx = /auto|scroll/.test(acs.overflowX), sy = /auto|scroll/.test(acs.overflowY);
      if (!hx && !hy && !sx && !sy) continue;
      const ar = a.getBoundingClientRect();
      const c = { left: Math.max(tr0.left, clip.left), top: Math.max(tr0.top, clip.top), right: Math.min(tr0.right, clip.right), bottom: Math.min(tr0.bottom, clip.bottom) };
      const inter = !(c.right <= ar.left || c.left >= ar.right || c.bottom <= ar.top || c.top >= ar.bottom);
      if (inter && !cutBy) {
        if ((hx && (c.right > ar.right + 1 || c.left < ar.left - 1)) || (hy && (c.bottom > ar.bottom + 1 || c.top < ar.top - 1))) cutBy = `by ${path(a)}`;
        else if (sy && !sx && (c.right > ar.right + 1 || c.left < ar.left - 1)) cutBy = `x-cut by scroller ${path(a)}`;
      }
      if (hx || sx) { clip.left = Math.max(clip.left, ar.left); clip.right = Math.min(clip.right, ar.right); }
      if (hy || sy) { clip.top = Math.max(clip.top, ar.top); clip.bottom = Math.min(clip.bottom, ar.bottom); }
    }
    const tr = { left: Math.max(tr0.left, clip.left), top: Math.max(tr0.top, clip.top), right: Math.min(tr0.right, clip.right), bottom: Math.min(tr0.bottom, clip.bottom) };
    if (tr.right - tr.left < 1 || tr.bottom - tr.top < 1) continue; // scrolled away or virtualised: not visible
    leaves.push({ el, tr, txt, layer: layerOf(el) });
    // 1. clipped inside itself
    const ox = cs.overflowX, oy = cs.overflowY;
    if (cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) { if (!(el.title && el.title.replace(/\s+/g, ' ').includes(txt.replace(/\s+/g, ' ').trim()))) problems.push({ kind: 'ellipsis', where: path(el), text: txt.slice(0, 80) }); } // an ellipsis is fine when the element carries the whole text as its tooltip (D55)
    else if ((hides(ox) && el.scrollWidth > el.clientWidth + 1) || (hides(oy) && el.scrollHeight > el.clientHeight + 1)) {
      const r = el.getBoundingClientRect();
      if (tr0.right > r.right + 1 || tr0.bottom > r.bottom + 1 || tr0.left < r.left - 1 || tr0.top < r.top - 1)
        problems.push({ kind: 'clipped', where: path(el), text: txt.slice(0, 80), detail: `scroll ${el.scrollWidth}x${el.scrollHeight} > client ${el.clientWidth}x${el.clientHeight}` });
    }
    // 2. cut by a clipping ancestor
    if (cutBy) problems.push({ kind: 'cut-by-ancestor', where: path(el), text: txt.slice(0, 80), detail: cutBy });
    // 3. cut by the viewport
    if (tr.left < -1 || tr.top < -1 || tr.right > vw + 1 || tr.bottom > vh + 1) problems.push({ kind: 'viewport', where: path(el), text: txt.slice(0, 80), detail: `rect ${tr.left.toFixed(0)},${tr.top.toFixed(0)}..${tr.right.toFixed(0)},${tr.bottom.toFixed(0)}` });
  }
  // 4. overlapping text in the same layer (shrink 1px to ignore touching boxes)
  leaves.sort((a, b) => a.tr.left - b.tr.left);
  for (let i = 0; i < leaves.length; i++) {
    const A = leaves[i];
    for (let j = i + 1; j < leaves.length; j++) {
      const B = leaves[j];
      if (B.tr.left >= A.tr.right - 1) break;
      if (A.layer !== B.layer) continue;
      if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
      const ix = Math.min(A.tr.right, B.tr.right) - Math.max(A.tr.left, B.tr.left);
      const iy = Math.min(A.tr.bottom, B.tr.bottom) - Math.max(A.tr.top, B.tr.top);
      if (ix > 1 && iy > 2) {
        // ignore text hidden under an opaque sibling (e.g. a menu covering content): check the topmost element at the overlap
        const cx = Math.max(A.tr.left, B.tr.left) + ix / 2, cy = Math.max(A.tr.top, B.tr.top) + iy / 2;
        const top = document.elementFromPoint(cx, cy);
        if (top && !(A.el.contains(top) || B.el.contains(top) || top.contains(A.el) || top.contains(B.el))) continue;
        problems.push({ kind: 'overlap', where: path(A.el), text: `"${A.txt.slice(0, 40)}" overlaps "${B.txt.slice(0, 40)}"`, detail: path(B.el) });
      }
    }
  }
  return problems;
};

// Allow list (tools/ui-audit/allow.json): known false positives, each with the reason. An entry matches a problem when its kind
// is equal and its `where` and `text` patterns (regular expressions, both optional) match. audit.mjs and the real-app suite
// (tools/qa/ui-suite/f15-layout.mjs) set window.__uiAuditAllow before they call the audit; a problem that matches is dropped.
window.__uiAuditRaw = window.__uiAudit;
window.__uiAudit = function (allow) {
  const list = allow || window.__uiAuditAllow || [];
  const problems = window.__uiAuditRaw();
  if (!list.length) return problems;
  return problems.filter(p => !list.some(a => a.kind === p.kind && (!a.where || new RegExp(a.where).test(p.where)) && (!a.text || new RegExp(a.text).test(p.text))));
};
