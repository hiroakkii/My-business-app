/*
 * 業務アプリまとめ版（上部タブ）の中で動かすときだけ働く補助スクリプト。
 *
 * パソコン内のファイルとして開いた場合、Chrome / Edge はタブの中（iframe）からの
 * ファイル・フォルダの選択（showOpenFilePicker・showDirectoryPicker）を禁止しています。
 * そのため「開く」「最初に開くフォルダ」「保存先のフォルダ」の操作を、外側のまとめ画面
 * （../../index.html）に代わりに行ってもらいます。app.js は window.ImageEditPortalFs を使います。
 *
 * 単独で開いたとき（タブの中でないとき）は何もしません。
 * フォルダの記録は単独で開いたときと同じ場所（IndexedDB 'image-edit'）に、まとめ画面が保存するので、
 * どちらで指定しても同じフォルダが使われます。
 */
(function () {
  'use strict';
  if (window.parent === window) return;                       // 単独で開いている
  try { void window.parent.document; return; } catch (e) {}   // 同じオリジンなら通常どおり選べる
  if (typeof window.showDirectoryPicker !== 'function') return; // フォルダ機能の無いブラウザ

  var seq = 0, waits = {};
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window.parent || !d || d.portalImgFs !== 1 || !waits[d.id]) return;
    var w = waits[d.id]; delete waits[d.id];
    if (d.ok) w.res(d.v);
    else { var err = new Error(d.v && d.v.message || ''); err.name = d.v && d.v.name || 'Error'; w.rej(err); }
  });

  function call(op, args, timeout) {
    return new Promise(function (res, rej) {
      var id = ++seq;
      waits[id] = { res: res, rej: rej };
      window.parent.postMessage({ portalImgFs: 1, id: id, op: op, args: args || {} }, '*');
      if (timeout) setTimeout(function () {
        if (waits[id]) { delete waits[id]; var e = new Error('timeout'); e.name = 'TimeoutError'; rej(e); }
      }, timeout);
    });
  }

  // 保存するファイル（書き込む内容をためて、閉じるときにまとめ画面へ渡す）
  function fileHandle(which, sub, name) {
    return {
      kind: 'file', name: name,
      createWritable: function () {
        var parts = [];
        return Promise.resolve({
          write: function (data) { parts.push(data); return Promise.resolve(); },
          close: function () { return call('write', { which: which, sub: sub, name: name, data: new Blob(parts) }); }
        });
      }
    };
  }

  // app.js から見ると普通のフォルダと同じように使える代理（which: 'openDir' 最初に開くフォルダ／'saveDir' 保存先）
  function dirProxy(which, name, sub) {
    return {
      kind: 'directory', name: name,
      queryPermission: function () { return call('perm', { which: which, request: false }); },
      requestPermission: function () { return call('perm', { which: which, request: true }); },
      getDirectoryHandle: function (n) {
        return call('mkdir', { which: which, name: n }).then(function () { return dirProxy(which, n, true); });
      },
      getFileHandle: function (n, o) {
        if (o && o.create) return Promise.resolve(fileHandle(which, !!sub, n));
        return call('exists', { which: which, sub: !!sub, name: n }).then(function (ok) {
          if (!ok) { var e = new Error('ファイルがありません'); e.name = 'NotFoundError'; throw e; }
          return fileHandle(which, !!sub, n);
        });
      }
    };
  }

  window.ImageEditPortalFs = {
    ready: call('hello', null, 3000).then(function () { return true; }, function () { return false; }),
    kvGet: function (k) {
      return call('status').then(function (s) { return s && s[k] ? dirProxy(k, s[k], false) : null; });
    },
    kvSet: function () { return Promise.resolve(); }, // 選んだときにまとめ画面が保存している
    kvDel: function (k) { return call('clear', { which: k }); },
    showOpenFilePicker: function (o) {
      return call('open', { useDir: !!(o && o.startIn) }).then(function (files) {
        return files.map(function (f) { return { kind: 'file', name: f.name, getFile: function () { return Promise.resolve(f); } }; });
      });
    },
    showDirectoryPicker: function (o) {
      var which = o && o.id === 'image-edit-save' ? 'saveDir' : 'openDir';
      return call('pick', { which: which }).then(function (r) { return dirProxy(which, r.name, false); });
    }
  };
})();
