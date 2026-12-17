/* 処方内容の入力表の「用法」「服用時点・使い方」の候補（持参薬管理と同じように、回数から服用時点を選べるように）
 * 用法の欄: 1×1・2×1・3×1… の候補。選ぶと服用時点の欄へ移る。
 * 服用時点の欄: 用法の1日の回数に合う候補（1×1 → 朝食後・就寝前…、3×1 → 毎食後…）。選ぶと日数の欄へ移る。
 * どちらも候補を出すだけで、自由に入力できる（候補に無い書き方はそのまま）。
 */
(function () {
  'use strict';
  const L = window.ShohoLogic;
  if (!L) return;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s == null ? '' : s).normalize('NFKC').replace(/\s/g, '').replace(/[xX*]/g, '×');
  const isField = (t) => t && t.matches && t.matches('#rx-rows input[data-k="usage"], #rx-rows input[data-k="timing"]');
  const pk = { box: null, el: null, list: [], sel: -1 };

  function boxFor(input) {
    const host = input.closest('dialog') || document.body;
    let box = host.querySelector(':scope > .rx-pick');
    if (!box) {
      box = document.createElement('div');
      box.className = 'drug-ac rx-pick';
      box.hidden = true;
      box.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const it = e.target.closest('.it');
        if (it) pick(+it.dataset.i);
      });
      host.appendChild(box);
    }
    return box;
  }
  function close() { if (pk.box) pk.box.hidden = true; pk.el = null; pk.list = []; pk.sel = -1; }
  function options(input) {
    if (input.dataset.k === 'usage') return L.USAGES.slice();
    const u = input.closest('tr').querySelector('input[data-k="usage"]');
    return L.timingsFor(u ? u.value : '');
  }
  function position() {
    if (!pk.el || !pk.box) return;
    const r = pk.el.getBoundingClientRect();
    const w = Math.max(r.width, 200);
    pk.box.style.width = w + 'px';
    pk.box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    const below = window.innerHeight - r.bottom, h = Math.min(pk.box.scrollHeight, window.innerHeight * 0.5);
    pk.box.style.top = (below < h + 10 && r.top > below ? Math.max(4, r.top - h - 2) : r.bottom + 2) + 'px';
  }
  function draw() {
    const n = pk.el.dataset.k === 'usage' ? 0 : L.usageTimes(pk.el.closest('tr').querySelector('input[data-k="usage"]').value);
    const head = pk.el.dataset.k === 'usage' ? '用法（1日の回数×量）' : n ? '1日' + n + '回の服用時点' : '服用時点';
    pk.box.innerHTML = '<div class="sec">' + head + '（自由に入力も可）</div>' +
      pk.list.map((o, i) => '<div class="it' + (i === pk.sel ? ' sel' : '') + '" data-i="' + i + '"><div class="l1">' + esc(o) + '</div></div>').join('');
    const s = pk.box.querySelector('.sel');
    if (s) s.scrollIntoView({ block: 'nearest' });
  }
  function open(input) {
    const all = options(input), v = norm(input.value);
    // 空・候補と同じ値のときは全部、それ以外は入れた文字を含むものだけ
    const list = !v || all.some((o) => norm(o) === v) ? all : all.filter((o) => norm(o).includes(v));
    if (!list.length) { close(); return; }
    pk.el = input;
    pk.box = boxFor(input);
    pk.list = list;
    const cur = list.findIndex((o) => norm(o) === v);
    pk.sel = cur >= 0 ? cur : (v ? 0 : -1);
    pk.box.hidden = false;
    draw();
    position();
  }
  function pick(i) {
    const o = pk.list[i], input = pk.el;
    if (o == null || !input) return;
    input.value = o;
    close();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const tr = input.closest('tr');
    const next = tr && tr.querySelector(input.dataset.k === 'usage' ? 'input[data-k="timing"]' : 'input[data-k="days"]');
    if (next) { next.focus(); if (next.select) next.select(); }
  }

  document.addEventListener('focusin', (e) => { if (isField(e.target)) open(e.target); });
  document.addEventListener('click', (e) => { if (isField(e.target) && (!pk.box || pk.box.hidden || pk.el !== e.target)) open(e.target); });
  document.addEventListener('input', (e) => { if (isField(e.target) && !e.isComposing && document.activeElement === e.target) open(e.target); });
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (!isField(e.target)) return;
    if (!pk.box || pk.box.hidden || pk.el !== e.target) {
      if (e.key === 'ArrowDown') { e.preventDefault(); open(e.target); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); pk.sel = Math.min(pk.list.length - 1, pk.sel + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); pk.sel = Math.max(0, pk.sel - 1); draw(); }
    else if (e.key === 'Enter') { if (pk.sel >= 0) { e.preventDefault(); pick(pk.sel); } }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }   // ダイアログは閉じない
    else if (e.key === 'Tab') close();
  }, true);
  document.addEventListener('focusout', (e) => { if (e.target === pk.el) setTimeout(() => { if (document.activeElement !== pk.el) close(); }, 0); });
  window.addEventListener('scroll', (e) => { if (pk.el && e.target !== pk.box) position(); }, true);
  window.addEventListener('resize', position);
  document.addEventListener('close', close, true);
})();
