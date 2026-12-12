/* BetterSPICE website: the user manual. The contents drawer on narrow screens, the current section marked in the sidebar
 * while you read, and search across every chapter (search-index.js, loaded on first use; "/" focuses it).
 * Motion: the drawer moves over --motion-state with --ease-move (CSS); colour changes are linear. Nothing scales. */
(function () {
  'use strict';
  var doc = document, side = doc.getElementById('mside');
  if (!side) return;
  var scrim = doc.querySelector('.mscrim'), toggle = doc.querySelector('.mtoggle'), closeBtn = side.querySelector('.mside-close');
  var narrow = window.matchMedia('(max-width: 1080px)');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var lastFocus = null;

  /* ------------------------------------------------------------ the drawer */
  function isOpen() { return side.classList.contains('open'); }
  function openSide(focusSearch) {
    if (!narrow.matches) { if (focusSearch) q.focus(); return; }
    lastFocus = doc.activeElement;
    scrim.hidden = false;
    side.classList.add('open');
    requestAnimationFrame(function () { scrim.classList.add('on'); });
    toggle.setAttribute('aria-expanded', 'true');
    doc.documentElement.style.overflow = 'hidden';
    revealCurrent();
    setTimeout(function () { (focusSearch ? q : (side.querySelector('.mtoc a.on') || q)).focus({ preventScroll: true }); }, reduce ? 0 : 30);
  }
  function closeSide(restore) {
    if (!isOpen()) return;
    side.classList.remove('open');
    scrim.classList.remove('on');
    toggle.setAttribute('aria-expanded', 'false');
    doc.documentElement.style.overflow = '';
    setTimeout(function () { if (!isOpen()) scrim.hidden = true; }, 300); // --motion-state
    if (restore && lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }
  toggle.addEventListener('click', function () { if (isOpen()) closeSide(true); else openSide(false); });
  closeBtn.addEventListener('click', function () { closeSide(true); });
  scrim.addEventListener('click', function () { closeSide(true); });
  side.addEventListener('click', function (e) { var a = e.target.closest('a[href]'); if (a && narrow.matches) closeSide(false); });
  narrow.addEventListener('change', function () { if (!narrow.matches) closeSide(false); });

  /* ------------------------------------------------------------ the sidebar follows the reader */
  function keepVisible(el, centre) {
    if (!el) return;
    var sr = side.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (centre) { side.scrollTop += (r.top - sr.top) - sr.height / 3; return; }
    if (r.top < sr.top + 60) side.scrollTop -= (sr.top + 60 - r.top);
    else if (r.bottom > sr.bottom - 40) side.scrollTop += (r.bottom - (sr.bottom - 40));
  }
  function revealCurrent() { keepVisible(side.querySelector('.mt-subs a.on') || side.querySelector('.mtoc a.on'), true); }
  revealCurrent();

  var secLinks = [].slice.call(side.querySelectorAll('.mt-subs a[data-sec]'));
  var secs = secLinks.map(function (a) { return { a: a, el: doc.getElementById(a.getAttribute('data-sec')) }; }).filter(function (x) { return x.el; });
  var header = doc.querySelector('header.top');
  var curSec = null, ticking = false;
  function spy() {
    ticking = false;
    var line = (header ? header.getBoundingClientRect().bottom : 0) + 96, cur = null;
    for (var i = 0; i < secs.length; i++) { if (secs[i].el.getBoundingClientRect().top <= line) cur = secs[i]; else break; }
    // at the very bottom of the page the last section is current even if its heading is low
    if (secs.length && innerHeight + scrollY >= doc.documentElement.scrollHeight - 4) {
      var last = secs[secs.length - 1]; if (last.el.getBoundingClientRect().top < innerHeight) cur = last;
    }
    if (cur === curSec) return;
    if (curSec) { curSec.a.classList.remove('on'); curSec.a.removeAttribute('aria-current'); }
    curSec = cur;
    if (cur) { cur.a.classList.add('on'); cur.a.setAttribute('aria-current', 'location'); if (!narrow.matches) keepVisible(cur.a, false); }
  }
  if (secs.length) {
    addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(spy); } }, { passive: true });
    addEventListener('load', spy);
    spy();
  }

  /* ------------------------------------------------------------ search */
  var q = doc.getElementById('msq'), box = doc.getElementById('msr'), wrap = side.querySelector('.msearch');
  var data = null, loading = false, results = [], sel = -1, MAX = 40;
  function load(then) {
    if (data) { then(); return; }
    if (window.BSManualIndex) { prep(window.BSManualIndex); then(); return; }
    if (loading) return;
    loading = true;
    var s = doc.createElement('script');
    s.src = 'search-index.js';
    s.onload = function () { loading = false; if (window.BSManualIndex) { prep(window.BSManualIndex); then(); } };
    s.onerror = function () { loading = false; box.hidden = false; box.innerHTML = '<div class="msr-none">The search index did not load.</div>'; };
    doc.head.appendChild(s);
  }
  function fold(s) { return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function prep(ix) {
    data = ix.e.map(function (e) {
      return { e: e, t: fold(e.t), k: ' ' + fold((e.k || '') + ' ' + (e.s || '')) + ' ', c: fold(e.c || '') };
    });
  }
  function score(d, terms, whole) {
    var s = 0;
    if (d.t === whole) s += 60; else if (d.t.indexOf(whole) === 0) s += 30; else if (d.t.indexOf(whole) > 0) s += 18;
    for (var i = 0; i < terms.length; i++) {
      var w = terms[i], ti = d.t.indexOf(w);
      if (ti >= 0) { s += (ti === 0 || /[\s(\-\/.,:]/.test(d.t.charAt(ti - 1))) ? 12 : 6; continue; }
      if (d.k.indexOf(' ' + w) >= 0) { s += 3; continue; }
      if (w.length > 3 && d.k.indexOf(w) >= 0) { s += 1; continue; }
      if (d.c.indexOf(w) >= 0) { s += 1; continue; }
      return 0; // every word must be found
    }
    return s + (d.e.w || 1);
  }
  function escH(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function mark(s, terms) {
    var out = escH(s);
    terms.forEach(function (w) {
      if (w.length < 2) return;
      var re = new RegExp('(' + escH(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
      out = out.replace(/(^|>)([^<]+)/g, function (m, a, b) { return a + b.replace(re, '<mark>$1</mark>'); });
    });
    return out;
  }
  function run() {
    var raw = q.value.trim();
    wrap.classList.toggle('has', !!raw);
    if (!raw) { box.hidden = true; box.innerHTML = ''; side.classList.remove('searching'); q.setAttribute('aria-expanded', 'false'); results = []; return; }
    load(function () {
      var whole = fold(raw), terms = whole.split(/[\s,]+/).filter(Boolean);
      var hits = [];
      for (var i = 0; i < data.length; i++) { var s = score(data[i], terms, whole); if (s) hits.push([s, i]); }
      hits.sort(function (a, b) { return b[0] - a[0] || a[1] - b[1]; });
      var seen = {}; results = [];
      for (var j = 0; j < hits.length && results.length < MAX; j++) { var e = data[hits[j][1]].e; if (seen[e.u]) continue; seen[e.u] = 1; results.push(e); }
      sel = -1;
      side.classList.add('searching');
      box.hidden = false;
      q.setAttribute('aria-expanded', 'true');
      if (!results.length) { box.innerHTML = '<div class="msr-none">Nothing found for <b>' + escH(raw) + '</b>. Try another word, or the <a href="a-z.html">index</a>.</div>'; return; }
      box.innerHTML = results.map(function (e, i) {
        var meta = [e.n ? e.n : '', e.c || ''].filter(Boolean).join('  ·  ');
        return '<a class="msr-i" role="option" id="msr-' + i + '" href="' + escH(e.u) + '"><span class="rt">' + mark(e.t, terms) + '</span>' +
          (meta ? '<span class="rm">' + escH(meta) + '</span>' : '') + (e.s ? '<span class="rs">' + mark(e.s, terms) + '</span>' : '') + '</a>';
      }).join('') + (hits.length > results.length ? '<div class="msr-more">Showing the best ' + results.length + '. Add a word to narrow it.</div>' : '');
    });
  }
  function setSel(i) {
    var items = box.querySelectorAll('.msr-i');
    if (!items.length) return;
    if (sel >= 0 && items[sel]) items[sel].classList.remove('on');
    sel = (i + items.length) % items.length;
    items[sel].classList.add('on');
    q.setAttribute('aria-activedescendant', items[sel].id);
    keepVisible(items[sel], false);
  }
  var timer = 0;
  q.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, 60); });
  q.addEventListener('focus', function () { load(function () {}); });
  q.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(sel + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(sel - 1); }
    else if (e.key === 'Enter') {
      var items = box.querySelectorAll('.msr-i'), it = items[sel >= 0 ? sel : 0];
      if (it) { e.preventDefault(); it.click(); }
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (q.value) { q.value = ''; run(); } else { q.blur(); closeSide(true); }
    }
  });
  // a result on this page: site.js scrolls to it; mark it for the screen reader too
  box.addEventListener('click', function (e) { var a = e.target.closest('.msr-i'); if (a) { if (narrow.matches) closeSide(false); } });

  /* ------------------------------------------------------------ keys */
  doc.addEventListener('keydown', function (e) {
    var t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !doc.querySelector('.zv:not([hidden])')) {
      e.preventDefault();
      openSide(true);
      q.focus(); q.select();
    } else if (e.key === 'Escape' && isOpen()) { closeSide(true); }
  });
})();
