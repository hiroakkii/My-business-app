/*
 * バックアップの知らせ（アプリを単独で開いたときだけ）
 *
 * 画面の右下に「最後のバックアップ ○/○（○日前）」を小さく表示する。7日以上たっている・一度もしていないときはオレンジ。
 * 押すと、このアプリのデータだけをバックアップ・復元できる（まとめ画面の一括バックアップと同じ形式のファイル）。
 * まとめ画面のタブの中で開いているときは何もしない（まとめ画面の上部に表示する）。
 *
 * <script src="../common/backup-core.js"></script>
 * <script src="../common/backup-reminder.js" data-app="stock"></script> のように、アプリの最後で読み込む。
 */
(function () {
  'use strict';
  if (window.parent !== window) return;
  var me = document.currentScript;
  var APP = me && me.dataset.app;
  var C = window.BackupCore;
  if (!C || !APP || !C.DATA_APPS[APP]) return;
  var LABEL = C.DATA_APPS[APP].label;

  // アプリごとの決まりごと
  //  beforeSave: バックアップ・復元の前に、入力途中のデータを保存してもらう
  //  onBackedUp: バックアップしたことをアプリにも記録する（ワクチン接種管理の「未保存の変更あり」を消す）
  /* global state, persist, renderHeader */
  var HOOKS = {
    jisan: { beforeSave: function () { return window.JisanHooks ? window.JisanHooks.flush() : null; }, beforeReload: function () { if (window.JisanHooks) window.JisanHooks.cancelSave(); } },
    vaccine: {
      onBackedUp: function (label) {
        if (typeof state === 'undefined') return;
        state.lastBackup = label; state.dirty = false; persist(false); renderHeader();
      },
      beforeReload: function () { if (typeof state !== 'undefined') state.dirty = false; }
    }
  };
  var hook = HOOKS[APP] || {};

  var css = document.createElement('style');
  css.textContent =
    '.bk-badge{position:fixed;right:10px;bottom:10px;z-index:2147483000;font:12px/1.4 "BIZ UDPGothic","Meiryo",sans-serif;' +
    'background:#eef4ee;color:#2d5a2d;border:1px solid #b9d3b9;border-radius:14px;padding:4px 10px;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.15)}' +
    '.bk-badge:hover{filter:brightness(.96)}' +
    '.bk-badge.late{background:#c0392b;color:#fff;border-color:#c0392b;font-weight:bold}' +
    '.bk-badge.soon{background:#fff3c4;color:#6b4e00;border-color:#e0b400}' +
    '.bk-dlg{border:1px solid #999;border-radius:8px;padding:16px 18px;max-width:440px;font:14px/1.6 "BIZ UDPGothic","Meiryo",sans-serif;color:#222}' +
    '.bk-dlg h2{font-size:16px;margin:0 0 8px}' +
    '.bk-dlg .bk-now{margin:0 0 10px;padding:6px 8px;background:#f5f5f5;border-radius:4px;white-space:pre-line}' +
    '.bk-dlg .bk-now.late{background:#fde4e1;color:#a32616}' +
    '.bk-dlg fieldset{border:1px solid #ccc;border-radius:6px;margin:0 0 10px;padding:8px 10px}' +
    '.bk-dlg legend{font-weight:bold;padding:0 4px}' +
    '.bk-dlg label{display:block;font-size:13px;margin:4px 0}' +
    '.bk-dlg input[type=password]{width:100%;box-sizing:border-box;padding:4px 6px;font-size:14px}' +
    '.bk-dlg button{font:inherit;font-size:14px;padding:5px 12px;cursor:pointer;background:#fff;color:#222;border:1px solid #c5ccd3;border-radius:6px}' +
    '.bk-dlg button.bk-save{background:#1f6fb5;border-color:#1f6fb5;color:#fff}' +
    '.bk-dlg button:disabled{opacity:.5;cursor:default}' +
    '.bk-dlg .bk-note{font-size:12px;color:#555;margin:4px 0 0}' +
    '.bk-dlg .bk-msg{white-space:pre-line;margin:6px 0 0;font-size:13px}' +
    '.bk-dlg .bk-msg.ok{color:#1f6b1f}.bk-dlg .bk-msg.ng{color:#b00020}' +
    '.bk-dlg .bk-foot{text-align:right;margin-top:6px}' +
    // 右下の知らせが画面の一番下の内容（表のボタンなど）に重ならないよう、下に余白をとる
    '@media screen{html.bk-space body{padding-bottom:48px!important}}' +
    '@media print{.bk-badge,.bk-dlg{display:none!important}}';
  document.head.appendChild(css);

  var badge = document.createElement('button');
  badge.type = 'button';
  badge.className = 'bk-badge';
  badge.hidden = true;
  document.body.appendChild(badge);
  document.documentElement.classList.add('bk-space');

  async function refresh() {
    var has = false;
    try { has = await C.hasData(APP); } catch (e) { has = false; }
    if (!has) { badge.hidden = true; return null; }
    var s = C.status([APP]);
    badge.hidden = false;
    badge.textContent = (s.overdue ? '⚠ ' : '') + s.text;
    badge.classList.toggle('late', s.overdue);
    badge.classList.toggle('soon', !!s.soon);
    badge.title = s.overdue
      ? (s.days == null ? 'このアプリのデータは、まだバックアップしていません。' : C.REMIND_DAYS + '日以上バックアップしていません。') + '押すとバックアップできます。'
      : '押すと、このアプリのデータをバックアップ・復元できます。';
    return s;
  }

  // ---- バックアップ・復元の画面 ----
  var dlg = document.createElement('dialog');
  dlg.className = 'bk-dlg';
  dlg.innerHTML =
    '<h2></h2>' +
    '<p class="bk-now"></p>' +
    '<fieldset><legend>バックアップを保存</legend>' +
    '<label>パスワード（任意。入れると暗号化します）<input type="password" class="bk-pw" autocomplete="new-password"></label>' +
    '<label>パスワード（確認）<input type="password" class="bk-pw2" autocomplete="new-password"></label>' +
    '<button type="button" class="bk-save">バックアップを保存</button>' +
    '<p class="bk-note">ブラウザのダウンロード先に保存されます。USBメモリなど、パソコンの外にも保管してください。</p></fieldset>' +
    '<fieldset><legend>バックアップから復元</legend>' +
    '<label>パスワード（暗号化したファイルのとき）<input type="password" class="bk-rpw" autocomplete="off"></label>' +
    '<button type="button" class="bk-restore">ファイルを選んで復元</button>' +
    '<input type="file" accept=".json,application/json" class="bk-file" hidden>' +
    '<p class="bk-note">まとめ画面の「一括バックアップ」のファイルからも、このアプリの分だけ復元できます。</p></fieldset>' +
    '<p class="bk-msg"></p>' +
    '<div class="bk-foot"><button type="button" class="bk-close">閉じる</button></div>';
  document.body.appendChild(dlg);
  function q(s) { return dlg.querySelector(s); }
  q('h2').textContent = LABEL + ' のバックアップ';
  var msg = q('.bk-msg');
  function setMsg(cls, t) { msg.className = 'bk-msg' + (cls ? ' ' + cls : ''); msg.textContent = t; }
  function busy(on) { dlg.querySelectorAll('button,input').forEach(function (x) { if (!x.classList.contains('bk-close')) x.disabled = on; }); }

  async function openDlg() {
    var s = await refresh();
    var now = q('.bk-now');
    now.textContent = s ? s.text + (s.overdue ? '\n' + (s.days == null ? 'まだ一度もバックアップしていません。' : C.REMIND_DAYS + '日以上たっています。') + 'バックアップをおすすめします。' : '') : 'このアプリには、まだ保存されたデータがありません。';
    now.classList.toggle('late', !!(s && s.overdue));
    q('.bk-pw').value = q('.bk-pw2').value = q('.bk-rpw').value = '';
    setMsg('', '');
    if (!dlg.open) dlg.showModal();
  }
  badge.addEventListener('click', openDlg);
  q('.bk-close').addEventListener('click', function () { dlg.close(); });

  function fmtLabel(d) {
    return d.toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  q('.bk-save').addEventListener('click', async function () {
    var pw = q('.bk-pw').value, pw2 = q('.bk-pw2').value;
    if (pw !== pw2) { setMsg('ng', '✕ パスワードと確認用のパスワードが一致しません。'); return; }
    if (pw && !(window.crypto && crypto.subtle)) { setMsg('ng', '✕ このブラウザ・開き方では暗号化が使えません。パスワードを空にするか、Microsoft Edge / Google Chrome で開いてください。'); return; }
    busy(true); setMsg('', 'バックアップを作成しています…');
    try {
      if (hook.beforeSave) await hook.beforeSave();
      var now = new Date();
      // 先にアプリにも記録しておく（バックアップの中のデータも「バックアップ済み」になる）
      if (hook.onBackedUp) { try { hook.onBackedUp(fmtLabel(now)); } catch (e) { /* 記録できなくても続ける */ } }
      var data = await C.collect([APP]);
      var text = await C.toFileText(data, pw);
      var name = LABEL + '_バックアップ_' + C.stamp() + (pw ? '_暗号化' : '') + '.json';
      C.download(text, name);
      C.mark([APP], now);
      setMsg('ok', '✓ バックアップを保存しました: ' + name + (pw ? '（暗号化）' : '（暗号化なし）') + '\nブラウザのダウンロード先に保存されます。');
      var s = await refresh();
      if (s) { q('.bk-now').textContent = s.text; q('.bk-now').classList.remove('late'); }
    } catch (e) { setMsg('ng', '✕ ' + (e && e.message || e)); }
    finally { busy(false); }
  });

  var fileIn = q('.bk-file');
  q('.bk-restore').addEventListener('click', function () { fileIn.click(); });
  fileIn.addEventListener('change', async function () {
    var file = fileIn.files[0];
    fileIn.value = '';
    if (!file) return;
    busy(true); setMsg('', '読み込んでいます…');
    try {
      var obj;
      try { obj = await C.readFileText(await file.text(), q('.bk-rpw').value); }
      catch (e) {
        if (e instanceof SyntaxError) throw new Error('バックアップファイルとして読み取れません。');
        if (/業務アプリのバックアップファイルではありません/.test(e.message)) throw new Error('このファイルは、ここでは復元できません。\nアプリの画面にある、もともとの「バックアップ」で作ったファイルは、そのアプリの「復元」（読み込み）から戻してください。');
        throw e;
      }
      if ((obj.apps || []).indexOf(APP) < 0) throw new Error('このファイルには ' + LABEL + ' のデータが入っていません。');
      if (!confirm(new Date(obj.createdAt).toLocaleString('ja-JP') + ' のバックアップで、' + LABEL + ' のデータをすべて置き換えます。\n今のデータは消えます。よろしいですか？')) { setMsg('', ''); busy(false); return; }
      if (hook.beforeSave) await hook.beforeSave();
      await C.restore(obj, [APP], function (l) { setMsg('', '復元しています…（' + l + '）'); });
      if (hook.beforeReload) hook.beforeReload();
      alert('復元しました。画面を読み込み直します。');
      location.reload();
    } catch (e) { setMsg('ng', '✕ ' + (e && e.message || e)); busy(false); }
  });

  // アプリ自身の「バックアップ」ボタンで保存したとき・ほかの画面で保存したときも表示を直す
  window.addEventListener('businessapp-backup', refresh);
  window.addEventListener('storage', function (e) { if (!e.key || e.key === C.LOG_KEY) refresh(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  setInterval(refresh, 10 * 60 * 1000);   // 日付が変わったときのため
  setTimeout(refresh, 300);   // アプリの最初の保存が終わってから
})();
