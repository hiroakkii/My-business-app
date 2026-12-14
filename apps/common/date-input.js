/* まとめ版の「日付の入れ方の統一」
   アプリの日付欄（input type=date）を、腹膜透析管理と同じ形（文字で入れる欄＋カレンダーのボタン）にする。
   文字の欄には「2026/12/1」「20261201」「12/1」（今年）、和暦「R8.12.1」「令和8年12月1日」「S31.3.3」が使える。
   元の日付欄はカレンダーのボタンの上に透明にして残し、値はそこに入れる（アプリの処理はそのまま動く）。
   あとから作られる日付欄（ダイアログなど）も自動で直す。日時（datetime-local）は対象外。 */
(function () {
  'use strict';
  if (window.__dateInputUnified) return;
  window.__dateInputUnified = true;

  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const ERA = { M: 1867, T: 1911, S: 1925, H: 1988, R: 2018, '明治': 1867, '大正': 1911, '昭和': 1925, '平成': 1988, '令和': 2018 };

  function validIso(y, m, d) {
    y = +y; m = +m; d = +d;
    if (!(y >= 1000 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    const t = new Date(y, m - 1, d);
    if (t.getFullYear() !== y || t.getMonth() !== m - 1 || t.getDate() !== d) return null;
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  // 入力された文字を YYYY-MM-DD にする（読めなければ null）
  function parse(s) {
    const t = String(s == null ? '' : s).normalize('NFKC').trim().replace(/\s+/g, '').toUpperCase();
    if (!t) return null;
    let mm;
    if ((mm = t.match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/))) return validIso(mm[1], mm[2], mm[3]);
    if ((mm = t.match(/^(\d{4})(\d{2})(\d{2})$/))) return validIso(mm[1], mm[2], mm[3]);
    if ((mm = t.match(/^(\d{1,2})[\/\-.月](\d{1,2})日?$/))) return validIso(new Date().getFullYear(), mm[1], mm[2]);
    if ((mm = t.match(/^(明治|大正|昭和|平成|令和|[MTSHR])(元|\d{1,2})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/))) {
      const y = ERA[mm[1]] + (mm[2] === '元' ? 1 : +mm[2]);
      return validIso(y, mm[3], mm[4]);
    }
    return null;
  }
  function show(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? m[1] + '/' + m[2] + '/' + m[3] : '';
  }

  const CSS = `
.di-box{display:inline-flex;align-items:stretch;gap:4px;vertical-align:middle;max-width:100%}
.di-box .di-text{width:8.6em;min-width:0;font-variant-numeric:tabular-nums}
.di-box .di-text.di-bad{border-color:#c0392b !important;background:#fdf0ee !important}
.di-cal{position:relative;flex:none;width:32px;min-height:28px;display:inline-flex;align-items:center;justify-content:center;
  border:1px solid #c9cfd6;border-radius:6px;background:#fff;color:#555;cursor:pointer;box-sizing:border-box}
.di-cal:hover{background:#eef4fb;border-color:#5b8fc7}
.di-cal svg{pointer-events:none}
.di-cal input.di-native{position:absolute !important;top:0;left:0;width:100% !important;height:100% !important;min-width:0 !important;
  opacity:0;padding:0 !important;margin:0 !important;border:0 !important;cursor:pointer;box-sizing:border-box}
.di-cal input.di-native::-webkit-calendar-picker-indicator{position:absolute;top:0;left:0;right:0;bottom:0;width:auto;height:auto;margin:0;padding:0;cursor:pointer}
@media print{.di-cal{display:none}.di-box .di-text{border:none;padding:0;background:none}}`;
  const ICON = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="12" rx="2" fill="none" stroke="currentColor"/><path d="M1.5 6h13M5 1v3M11 1v3" stroke="currentColor"/></svg>';

  function addStyle() {
    if (document.getElementById('di-style')) return;
    const st = document.createElement('style');
    st.id = 'di-style';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function fire(el, type) { el.dispatchEvent(new Event(type, { bubbles: true })); }

  function upgrade(el) {
    if (el.__di || el._jd || el.type !== 'date') return;
    if (el.classList.contains('cal-native') || el.classList.contains('jdnative') || el.closest('.date-in')) return;
    if (!el.parentNode) return;
    el.__di = true;

    const box = document.createElement('span');
    box.className = 'di-box';
    const tx = document.createElement('input');
    tx.type = 'text';
    tx.className = 'di-text';
    tx.autocomplete = 'off';
    tx.setAttribute('inputmode', 'numeric');
    tx.placeholder = '例: 2026/12/01';
    tx.title = el.title || '例: 2026/12/1　20261201　12/1（今年）　R8.12.1　S31.3.3';
    const cal = document.createElement('span');
    cal.className = 'di-cal';
    cal.title = 'カレンダーから選ぶ';
    cal.innerHTML = ICON;
    el.parentNode.insertBefore(box, el);
    box.append(tx, cal);
    cal.appendChild(el);
    el.classList.add('di-native');
    el.tabIndex = -1;
    el.setAttribute('aria-label', 'カレンダーから選ぶ');

    const mirror = () => {
      tx.disabled = el.disabled;
      tx.readOnly = el.readOnly;
      tx.required = el.required;
      tx.classList.toggle('di-bad', el.classList.contains('bad') || el.classList.contains('err') || !!tx.__badText);
      cal.style.display = (el.disabled || el.readOnly) ? 'none' : '';
    };
    const syncText = () => {
      if (document.activeElement === tx && tx.__editing) return;
      tx.__badText = false;
      tx.value = show(desc.get.call(el));
      el.setCustomValidity('');
      mirror();
    };
    // アプリが el.value = ... と書いたときも文字の欄に出す
    Object.defineProperty(el, 'value', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) { desc.set.call(this, v); tx.__editing = false; syncText(); }
    });

    const commit = () => {
      tx.__editing = false;
      const raw = tx.value.trim();
      const before = desc.get.call(el);
      if (!raw) {
        tx.__badText = false;
        el.setCustomValidity('');
        if (before !== '') { desc.set.call(el, ''); fire(el, 'input'); fire(el, 'change'); }
        mirror();
        return;
      }
      const iso = parse(raw);
      const tooEarly = iso && el.min && iso < el.min, tooLate = iso && el.max && iso > el.max;
      if (!iso || tooEarly || tooLate) {
        tx.__badText = true;
        const msg = !iso ? '日付が読めません。例: 2026/12/1' : tooEarly ? show(el.min) + ' 以降の日付を入れてください' : show(el.max) + ' 以前の日付を入れてください';
        tx.setCustomValidity(msg);
        tx.title = msg;
        mirror();
        return;
      }
      tx.__badText = false;
      tx.setCustomValidity('');
      tx.title = el.title || '例: 2026/12/1　20261201　12/1（今年）　R8.12.1　S31.3.3';
      tx.value = show(iso);
      if (before !== iso) { desc.set.call(el, iso); fire(el, 'input'); fire(el, 'change'); }
      mirror();
    };

    tx.addEventListener('input', (e) => {
      e.stopPropagation(); // 文字を打っている途中はアプリに知らせない（確定したら元の日付欄から知らせる）
      tx.__editing = true;
      if (tx.__badText) { tx.__badText = false; tx.setCustomValidity(''); mirror(); }
    });
    tx.addEventListener('change', (e) => { e.stopPropagation(); commit(); });
    tx.addEventListener('blur', () => { if (tx.__editing) commit(); });
    tx.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { commit(); }
    });
    // カレンダーで選んだとき
    const fromNative = () => { tx.__editing = false; syncText(); };
    el.addEventListener('input', fromNative);
    el.addEventListener('change', fromNative);
    // カレンダーを開く前に、打ちかけの日付を確定しておく
    let lastDown = 0;
    cal.addEventListener('pointerdown', () => { lastDown = Date.now(); if (tx.__editing) commit(); });
    // ラベルを押したときなどは文字の欄へ
    el.addEventListener('focus', () => { if (Date.now() - lastDown > 600) tx.focus(); });
    new MutationObserver(mirror).observe(el, { attributes: true, attributeFilter: ['class', 'disabled', 'readonly', 'required'] });
    if (el.form) el.form.addEventListener('reset', () => setTimeout(() => { tx.__editing = false; syncText(); }, 0));
    syncText();
  }

  function scan(root) {
    if (!root || !root.querySelectorAll) return;
    if (root.matches && root.matches('input[type=date]')) upgrade(root);
    root.querySelectorAll('input[type=date]').forEach(upgrade);
  }

  function start() {
    addStyle();
    scan(document.body);
    new MutationObserver((list) => {
      for (const r of list) r.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n); });
    }).observe(document.body, { childList: true, subtree: true });
  }
  window.DateInput = { parse, show };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
