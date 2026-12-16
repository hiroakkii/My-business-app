/*
 * キーボードで操作できるようにする（Apple Design のレビューで指摘）
 *
 * マウスで押して開く患者リストの項目・一覧の行と、押して並べ替える表の見出しに、
 * Tab キーで止まれるようにし、Enter・スペースで押したときと同じ動きにする。止まっている所には青い枠を出す。
 * 押したあとに一覧が描き直されても、同じ項目に戻る（続けて ↓ や Tab で進める）。
 * <script src="../common/keyboard.js"></script> を、アプリの最後で読み込む。
 */
(function () {
  'use strict';
  var SEL = [
    '.patient-list li[data-id]', '.patient-list li[data-key]', '.patient-list li.master',  // 腹膜透析・腎機能・血液製剤・患者情報閲覧の患者リスト
    '#list-body tr[data-id]',                                   // 処方管理の患者一覧
    'th[data-sort]', 'th[data-dsort]', 'th.sortable'            // 押して並べ替える見出し
  ].join(',');
  var KEYS = ['data-id', 'data-key', 'data-m', 'data-sort', 'data-dsort'];

  var css = document.createElement('style');
  css.textContent = '.kb-item:focus{outline:none}.kb-item:focus-visible{outline:2px solid #1f6fb5;outline-offset:-2px;border-radius:3px}' +
    'th.kb-item:focus-visible{outline-offset:-3px}';
  document.head.appendChild(css);

  function mark() {
    var list = document.querySelectorAll(SEL);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.classList.contains('kb-item')) continue;
      el.classList.add('kb-item');
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      if (el.tagName === 'LI' && !el.getAttribute('role')) el.setAttribute('role', 'button');
    }
  }
  var timer = 0;
  new MutationObserver(function () {
    if (timer) return;
    timer = setTimeout(function () { timer = 0; mark(); }, 0);
  }).observe(document.body, { childList: true, subtree: true });
  mark();

  // 押したあとに描き直された一覧で、同じ項目を探す（押す前に、入れ物の id と項目の目印を覚えておく）
  function locator(el) {
    var box = el.parentElement && el.parentElement.closest('[id]');
    for (var i = 0; i < KEYS.length; i++) {
      var v = el.getAttribute(KEYS[i]);
      if (v != null && box) return '#' + box.id + ' [' + KEYS[i] + '="' + v.replace(/["\\]/g, '\\$&') + '"]';
    }
    return '';
  }

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var el = e.target;
    if (!el || !el.matches || !el.matches(SEL) || e.isComposing) return;
    e.preventDefault();
    var sel = locator(el);
    el.click();
    setTimeout(function () {
      if (document.activeElement && document.activeElement !== document.body && document.activeElement !== el) return;  // 開いた画面に移ったときはそのまま
      var again = el.isConnected ? el : null;
      if (!again && sel) { try { again = document.querySelector(sel); } catch (err) { again = null; } }
      if (again) again.focus();
    }, 50);
  });
})();
