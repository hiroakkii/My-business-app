/* 処方内容の薬剤名の入力補助（持参薬管理と同じように、文字を入れると薬価データから候補を出す）
 * 薬価データ（../kegg/drug-data.js）は大きいので、薬剤名の欄を初めて使うときに1回だけ読み込む。
 * 検索は相互作用チェックの KeggLogic.search（ひらがな／カタカナ・全角／半角の違いを無視、空白区切りで絞り込み）。
 * 選んだ名前を文字として入れるだけ（コードなどは保存しない）。候補に無い薬はそのまま自由入力。
 */
(function () {
  'use strict';
  const MAX = 60;
  const K = () => window.KeggLogic;
  let state = 'none';          // none → loading → ready / error
  const waiting = [];
  function load(cb) {
    if (state === 'ready') { if (cb) cb(); return; }
    if (cb) waiting.push(cb);
    if (state === 'loading' || state === 'error' || !K()) return;
    state = 'loading';
    const s = document.createElement('script');
    s.src = '../kegg/drug-data.js';
    s.onload = () => {
      try { K().init(window.DRUG_DATA); state = 'ready'; } catch (e) { state = 'error'; }
      waiting.splice(0).forEach((f) => { if (state === 'ready') f(); });
    };
    s.onerror = () => { state = 'error'; waiting.length = 0; };
    document.head.appendChild(s);
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 入れた語に当たる文字に印を付ける
  function hl(text, tokens) {
    const chars = [...String(text)];
    let nstr = '';
    const map = [];
    chars.forEach((ch, i) => { const n = K().norm(ch); for (let k = 0; k < n.length; k++) { nstr += n[k]; map.push(i); } });
    const mark = new Array(chars.length).fill(false);
    tokens.forEach((t) => { const p = nstr.indexOf(t); if (p >= 0) for (let k = 0; k < t.length; k++) mark[map[p + k]] = true; });
    let o = '', on = false;
    chars.forEach((ch, i) => {
      if (mark[i] && !on) { o += '<mark>'; on = true; }
      if (!mark[i] && on) { o += '</mark>'; on = false; }
      o += esc(ch);
    });
    return o + (on ? '</mark>' : '');
  }

  const ac = { box: null, el: null, list: [], sel: -1, tokens: [], total: 0 };
  function boxFor(input) {
    // モーダルのダイアログの中に置く（外に置くとダイアログの下に隠れる）
    const host = input.closest('dialog') || document.body;
    let box = host.querySelector(':scope > .drug-ac');
    if (!box) {
      box = document.createElement('div');
      box.className = 'drug-ac';
      box.hidden = true;
      box.addEventListener('mousedown', (e) => {
        e.preventDefault();          // 欄からフォーカスを外さない
        const it = e.target.closest('.it');
        if (it) pick(+it.dataset.i);
      });
      host.appendChild(box);
    }
    return box;
  }
  function close() { if (ac.box) ac.box.hidden = true; ac.el = null; ac.list = []; ac.sel = -1; }
  function position() {
    if (!ac.el || !ac.box) return;
    const r = ac.el.getBoundingClientRect();
    const w = Math.min(Math.max(520, r.width), window.innerWidth - 16);
    ac.box.style.width = w + 'px';
    ac.box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    const below = window.innerHeight - r.bottom, h = Math.min(ac.box.scrollHeight, window.innerHeight * 0.5);
    ac.box.style.top = (below < h + 10 && r.top > below ? Math.max(4, r.top - h - 2) : r.bottom + 2) + 'px';
  }
  function draw() {
    if (!ac.list.length) { ac.box.innerHTML = '<div class="more">該当なし（このまま自由に入力できます）</div>'; return; }
    let h = '<div class="sec">薬価データの候補（' + ac.total + '件' + (ac.total > MAX ? '、上位' + MAX + '件。空白で語を足すと絞り込めます 例: あむろ od' : '') + '）　↑↓で選んで Enter</div>';
    ac.list.forEach((p, i) => {
      const tag = p.type === 1 ? '<span class="tag sen">先発</span>' : p.type === 2 ? '<span class="tag kou">後発</span>' : '';
      h += '<div class="it' + (i === ac.sel ? ' sel' : '') + '" data-i="' + i + '"><div class="l1">' + hl(p.name, ac.tokens) + tag + '</div>' +
        '<div class="l2">' + hl(window.DRUG_DATA.i[p.ing] || '', ac.tokens) + ' / ' + esc(p.spec) + (p.maker ? ' / ' + esc(p.maker) : '') + ' / ' + esc(p.kbn) + '</div></div>';
    });
    ac.box.innerHTML = h;
    const s = ac.box.querySelector('.sel');
    if (s) s.scrollIntoView({ block: 'nearest' });
  }
  function open(input) {
    const q = input.value.trim();
    if (!q || state !== 'ready') { close(); return; }
    const res = K().search(q);
    ac.el = input;
    ac.box = boxFor(input);
    ac.tokens = q.normalize('NFKC').split(/\s+/).map(K().norm).filter(Boolean);
    ac.total = res.length;
    ac.list = res.slice(0, MAX);
    ac.sel = ac.list.length ? 0 : -1;
    // 入れた名前がそのまま候補の1件と同じなら出さない（選んだ後・読み取った後）
    if (ac.list.length && K().norm(ac.list[0].name) === K().norm(q) && res.length === 1) { close(); return; }
    ac.box.hidden = false;
    draw();
    position();
    ac.box.scrollTop = 0;
  }
  function pick(i) {
    const p = ac.list[i], input = ac.el;
    if (!p || !input) return;
    input.value = p.name;
    close();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dataset.spec = p.spec || '';   // 量の単位を決めるため（処方管理の app.js が使う。名前を書き換えると消える）
    const next = input.closest('tr') && input.closest('tr').querySelector('input[data-k="qty"]');
    (next || input).focus();
  }

  // 薬剤名の欄（data-k="name" の入力）に付ける。あとから足した行にも効くよう document で受ける
  const isName = (t) => t && t.matches && t.matches('input[data-drug-ac]');
  document.addEventListener('focusin', (e) => { if (isName(e.target)) load(); });
  document.addEventListener('input', (e) => {
    if (!isName(e.target) || e.isComposing) return;
    const t = e.target;
    if (state === 'ready') open(t); else load(() => { if (document.activeElement === t) open(t); });
  });
  document.addEventListener('compositionend', (e) => { if (isName(e.target) && state === 'ready') open(e.target); });
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (!ac.el || e.target !== ac.el || !ac.box || ac.box.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); ac.sel = Math.min(ac.list.length - 1, ac.sel + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); ac.sel = Math.max(0, ac.sel - 1); draw(); }
    else if (e.key === 'Enter') { if (ac.sel >= 0) { e.preventDefault(); pick(ac.sel); } }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }   // ダイアログは閉じない
    else if (e.key === 'Tab') close();
  }, true);
  document.addEventListener('focusout', (e) => { if (e.target === ac.el) setTimeout(() => { if (document.activeElement !== ac.el) close(); }, 0); });
  window.addEventListener('scroll', (e) => { if (ac.el && e.target !== ac.box) position(); }, true);
  window.addEventListener('resize', position);
  document.addEventListener('close', close, true);   // ダイアログを閉じたら消す
  window.ShohoDrugAc = { load, close, get ready() { return state === 'ready'; } };
})();
