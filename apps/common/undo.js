/*
 * 「元に戻す」（削除・消去のあと、しばらく画面の下にボタンを出す）
 *
 * アプリの「〜を削除しますか？」の確認で OK が押されたとき、その直前のデータ（このアプリの保存領域）を覚えておき、
 * 実際にデータが変わったら「削除しました　元に戻す」を15秒間表示する。押すと覚えておいたデータに戻して画面を読み込み直す。
 * アプリのコードには手を入れず、確認の文言（削除・消去など）で見分ける。
 *
 * <script src="../common/backup-core.js"></script> のあとに
 * <script src="../common/undo.js" data-app="stock"></script> のように読み込む。
 */
(function () {
  'use strict';
  var me = document.currentScript;
  var APP = me && me.dataset.app;
  var C = window.BackupCore;
  if (!C || !APP || !C.DATA_APPS[APP]) return;
  var SHOW_MS = 15000;
  var DELETE_WORDS = /削除|消去|空にします|外しますか|まとめて変更します/;

  // アプリごとの決まりごと
  /* global state */
  var J = function () { return window.JisanHooks; };
  var HOOKS = {
    // 持参薬管理: 患者の記録は IndexedDB にあるので、画面が持っている一覧（patients）を覚えておく
    jisan: {
      snap: function () { return J() ? new Map(J().patients) : null; },
      changed: function (s) {
        if (!s || !J()) return false;
        var cur = J().patients;
        if (s.size !== cur.size) return true;
        var diff = false;
        s.forEach(function (v, k) { if (cur.get(k) !== v) diff = true; });
        return diff;
      },
      restore: async function (s) {
        if (!s || !J()) return;
        var h = J(), cur = h.patients;
        // 入力途中の保存（消した状態）が、読み込み直す前に書き込まれないようにする
        h.cancelSave();
        var put = [], del = [];
        s.forEach(function (v, k) { if (cur.get(k) !== v) put.push(v); });
        cur.forEach(function (v, k) { if (!s.has(k)) del.push(k); });
        if (!put.length && !del.length) return;
        await h.dbRun('readwrite', function (st) { var rq; put.forEach(function (r) { rq = st.put(r); }); del.forEach(function (k) { rq = st.delete(k); }); return rq; });
      },
      beforeReload: function () { if (J()) J().cancelSave(); }
    },
    // ワクチン接種管理: 読み込み直すときの「未保存の変更」の確認を出さない
    vaccine: { beforeReload: function () { if (typeof state !== 'undefined') state.dirty = false; } }
  };
  var hook = HOOKS[APP] || {};

  function snapLs() {
    var o = {};
    C.lsKeys(APP).forEach(function (k) { o[k] = localStorage.getItem(k); });
    return o;
  }
  function sameLs(a, b) {
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every(function (k) { return a[k] === b[k]; });
  }

  var pending = null;   // { ls, extra, label, timer }
  var origConfirm = window.confirm;
  window.confirm = function (msg) {
    var text = String(msg == null ? '' : msg);
    var del = DELETE_WORDS.test(text);
    // 確認が続けて出るとき（例: 削除 → 累積からも引くか）は、最初の確認の前のデータを使う
    var snap = del && !pending ? { ls: snapLs(), extra: hook.snap ? hook.snap() : null } : null;
    var ok = origConfirm.call(window, msg);
    if (ok && snap) watch(snap, text);
    return ok;
  };

  // OK のあと、実際にデータが変わったかを少しの間見ている（保存が少し遅れるアプリがあるため）
  function watch(snap, text) {
    var tries = 0;
    pending = snap;
    (function check() {
      var changed = !sameLs(snap.ls, snapLs()) || (hook.changed && hook.changed(snap.extra));
      if (changed) { pending = null; offer(snap, text); return; }
      if (++tries > 12) { pending = null; return; }
      setTimeout(check, 250);
    })();
  }

  // ---- 「元に戻す」の表示 ----
  var css = document.createElement('style');
  css.textContent =
    '.undo-bar{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483001;display:flex;align-items:center;gap:12px;' +
    'background:#2b3440;color:#fff;border-radius:8px;padding:8px 10px 8px 16px;box-shadow:0 3px 12px rgba(0,0,0,.3);' +
    'font:14px/1.4 "BIZ UDPGothic","Meiryo",sans-serif;max-width:92vw}' +
    '.undo-bar .undo-msg{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.undo-bar button{font:inherit;font-weight:bold;border:0;border-radius:5px;padding:5px 14px;cursor:pointer;background:#ffd24d;color:#3a2a00}' +
    '.undo-bar button.undo-x{background:transparent;color:#cfd6de;font-weight:normal;padding:5px 8px}' +
    // 下からすっと出る（さわり心地。動きを減らす設定なら出さない）
    '@keyframes undo-in{from{opacity:0;transform:translate(-50%,12px)}to{opacity:1;transform:translateX(-50%)}}' +
    '@media screen and (prefers-reduced-motion:no-preference){.undo-bar{animation:undo-in .3s cubic-bezier(.32,.72,0,1)}}' +
    '.undo-bar button{transition:transform .15s,filter .15s}.undo-bar button:hover{filter:brightness(1.06)}.undo-bar button:active{transform:scale(.96)}' +
    '@media print{.undo-bar{display:none!important}}';
  document.head.appendChild(css);
  var bar = null, hideTimer = null;
  function close() { if (bar) { bar.remove(); bar = null; } clearTimeout(hideTimer); }
  function offer(snap, text) {
    close();
    bar = document.createElement('div');
    bar.className = 'undo-bar';
    bar.setAttribute('role', 'status');
    var m = document.createElement('span');
    m.className = 'undo-msg';
    m.textContent = /消去|空にします/.test(text) ? '消去しました' : /外しますか/.test(text) ? '外しました' : /まとめて変更します/.test(text) ? 'まとめて変更しました' : '削除しました';
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = '元に戻す';
    b.title = '削除する前の状態に戻して、画面を読み込み直します（そのあとに入力した内容も元に戻ります）';
    var x = document.createElement('button');
    x.type = 'button'; x.className = 'undo-x'; x.textContent = '✕'; x.title = '閉じる';
    bar.appendChild(m); bar.appendChild(b); bar.appendChild(x);
    document.body.appendChild(bar);
    x.addEventListener('click', close);
    b.addEventListener('click', async function () {
      b.disabled = true; m.textContent = '元に戻しています…';
      try {
        if (hook.restore) await hook.restore(snap.extra);
        C.lsKeys(APP).forEach(function (k) { if (!(k in snap.ls)) localStorage.removeItem(k); });
        Object.keys(snap.ls).forEach(function (k) { localStorage.setItem(k, snap.ls[k]); });
        if (hook.beforeReload) hook.beforeReload();
        location.reload();
      } catch (e) {
        m.textContent = '元に戻せませんでした: ' + (e && e.message || e);
        b.disabled = false;
      }
    });
    hideTimer = setTimeout(close, SHOW_MS);
  }
})();
