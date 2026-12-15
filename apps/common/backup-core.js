/*
 * バックアップの共通部品（まとめ画面と、単独で開いた各アプリの両方で使う）
 *
 * - 各アプリの保存データ（localStorage・IndexedDB）の読み出し・書き戻し
 * - パスワードでの暗号化（PBKDF2 + AES-GCM）
 * - 「いつバックアップしたか」の記録（localStorage の businessApp.backupLog = { アプリID: 日時 }）
 *
 * ファイルの形式は、まとめ画面の一括バックアップと同じ（format: 'business-app-backup'）。
 * 単独のアプリで作ったバックアップも、まとめ画面の「一括復元」で戻せる。
 */
(function (root) {
  'use strict';
  // 各アプリの保存先。同じ PC の別のツールのデータを消さないよう、名前で限定する
  var DATA_APPS = {
    'image-edit': { label: '画像編集', ls: ['mosaic-'], idb: ['image-edit'] },              // 吹き出しの登録・設定。IndexedDB はフォルダの記録
    'stock':      { label: '薬剤在庫管理', ls: ['abx-stock-control-'], idb: [] },
    'order':      { label: '在宅移行初期管理料 指示書', ls: ['homeTransitionOrder.'], idb: ['homeTransitionOrder'] },  // IndexedDB は郵便番号データ
    'visit-list': { label: '訪問リスト印刷', ls: ['visitPatientList.'], idb: [] },
    'vaccine':    { label: 'ワクチン接種管理', ls: ['vaccineKanri.'], idb: ['vaccineKanri.fs'] },  // IndexedDB は保存先フォルダの記録
    'jisan':      { label: '持参薬管理', ls: ['jisan-yaku-'], idb: ['jisan-yaku-db'] },
    'pd':         { label: '腹膜透析管理', ls: ['pdKanri.'], idb: [] },
    'renal':      { label: '腎機能管理', ls: ['renalKanri.'], idb: [] },
    'blood':      { label: '血液製剤管理', ls: ['bloodKanri.'], idb: [] },
    'shoho':      { label: '処方管理', ls: ['shohoKanri.'], idb: [] },
    'patient':    { label: '患者情報閲覧', ls: ['patientView.'], idb: [] }   // 薬局用印刷の設定
  };
  // バックアップに入れない IndexedDB（郵便番号データは公開データで読み込み直せる・フォルダの記録はファイルにできない）
  var IDB_NO_BACKUP = ['homeTransitionOrder', 'vaccineKanri.fs', 'image-edit'];
  var BACKUP_FORMAT = 'business-app-backup';
  // バックアップの知らせの対象（患者のデータを持つアプリ）と、知らせる日数
  var REMIND_APPS = ['stock', 'order', 'visit-list', 'vaccine', 'jisan', 'pd', 'renal', 'shoho', 'blood'];
  var REMIND_DAYS = 7;
  var LOG_KEY = 'businessApp.backupLog';

  function lsKeys(appId) {
    var pre = DATA_APPS[appId].ls, out = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (pre.some(function (p) { return k.indexOf(p) === 0; })) out.push(k);
    }
    return out;
  }
  // どの処理も一定時間で打ち切り、画面が止まったままにならないようにする
  var STEP_TIMEOUT = 15000;
  function withTimeout(p, what, ms) {
    var t;
    return Promise.race([p, new Promise(function (_, rej) {
      t = setTimeout(function () { rej(new Error(what + 'が ' + Math.round((ms || STEP_TIMEOUT) / 1000) + ' 秒たっても終わりませんでした。')); }, ms || STEP_TIMEOUT);
    })]).finally(function () { clearTimeout(t); });
  }
  function reqP(r, what) {
    return withTimeout(new Promise(function (res, rej) {
      r.onsuccess = function () { res(r.result); };
      r.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); rej(r.error || new Error(what + 'に失敗しました')); };
    }), what || 'データの読み書き');
  }
  // データベースがあるか調べる（無いときに空のものを作ってしまわないよう、作成は取り消す）
  async function idbExists(name) {
    if (indexedDB.databases) {
      try {
        var list = await withTimeout(indexedDB.databases(), 'データベース一覧の取得', 3000);
        return list.some(function (d) { return d.name === name; });
      } catch (e) { /* 一覧が取れないブラウザ・状況では、開いて確かめる */ }
    }
    return withTimeout(new Promise(function (res, rej) {
      var created = false, r = indexedDB.open(name);
      r.onupgradeneeded = function () { created = true; r.transaction.abort(); };
      r.onsuccess = function () { r.result.close(); res(true); };
      r.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); if (created) res(false); else rej(r.error); };
      r.onblocked = function () { rej(new Error('「' + name + '」がほかの画面で使用中です。')); };
    }), '「' + name + '」の確認');
  }
  function openIdb(name) {
    return withTimeout(new Promise(function (res, rej) {
      var r = indexedDB.open(name);
      r.onsuccess = function () { var db = r.result; db.onversionchange = function () { db.close(); }; res(db); };
      r.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); rej(r.error); };
      r.onblocked = function () { rej(new Error('「' + name + '」がほかの画面で使用中です。ほかのタブ・ウィンドウでアプリを開いていたら閉じてください。')); };
    }), '「' + name + '」を開く処理').catch(function (e) {
      throw new Error(e.message + '\n別の画面（または以前の操作）がこのデータを使ったまま残っています。ブラウザ（Edge / Chrome）のウィンドウを一度すべて閉じてから開き直し、もう一度お試しください。');
    });
  }
  async function dumpIdb(name) {
    if (!(await idbExists(name))) return null;
    var db = await openIdb(name);
    try {
      var out = { version: db.version, stores: {} };
      for (var i = 0; i < db.objectStoreNames.length; i++) {
        var sn = db.objectStoreNames[i], st = db.transaction(sn, 'readonly').objectStore(sn);
        var meta = {
          keyPath: st.keyPath, autoIncrement: st.autoIncrement,
          indexes: Array.prototype.map.call(st.indexNames, function (n) { var x = st.index(n); return { name: n, keyPath: x.keyPath, unique: x.unique, multiEntry: x.multiEntry }; })
        };
        var keysReq = st.getAllKeys(), valsReq = st.getAll();   // 同じ読み取りの中で、キーと中身をそろえて取る
        var keys = await reqP(keysReq, '「' + name + '」の読み込み');
        var vals = await reqP(valsReq, '「' + name + '」の読み込み');
        meta.records = keys.map(function (k, j) { return [k, vals[j]]; });
        out.stores[sn] = meta;
      }
      return out;
    } finally { db.close(); }
  }
  // データベースの中身を置き換える（dump が null なら空にする）。
  // データベース自体は消さずに中身だけを入れ替えるので、アプリが開いたままでも待たされない。
  async function replaceIdb(name, dump) {
    var exists = await idbExists(name);
    if (!exists && !dump) return;
    var db;
    if (exists) {
      db = await openIdb(name);
      var fits = !dump || (db.version === dump.version && Object.keys(dump.stores).every(function (sn) {
        if (!db.objectStoreNames.contains(sn)) return false;
        var st = db.transaction(sn, 'readonly').objectStore(sn);
        return JSON.stringify(st.keyPath) === JSON.stringify(dump.stores[sn].keyPath);
      }));
      if (!fits) {
        db.close();
        throw new Error('「' + name + '」の形式がバックアップと違うため復元できません（アプリの版が違う可能性があります）。');
      }
    } else {
      // まだ無いときは、バックアップと同じ形で作る
      var r = indexedDB.open(name, dump.version);
      r.onupgradeneeded = function () {
        Object.keys(dump.stores).forEach(function (sn) {
          var d = dump.stores[sn], o = { autoIncrement: !!d.autoIncrement };
          if (d.keyPath != null) o.keyPath = d.keyPath;
          var st = r.result.createObjectStore(sn, o);
          (d.indexes || []).forEach(function (x) { st.createIndex(x.name, x.keyPath, { unique: x.unique, multiEntry: x.multiEntry }); });
        });
      };
      db = await reqP(r, '「' + name + '」の作成');
    }
    try {
      var names = Array.prototype.slice.call(db.objectStoreNames);
      if (!names.length) return;
      // 全部の入れ物を1回の書き込みで処理する（途中で失敗したら全部元のまま）
      var tx = db.transaction(names, 'readwrite');
      names.forEach(function (sn) {
        var st = tx.objectStore(sn);
        st.clear();
        var d = dump && dump.stores[sn];
        if (d) d.records.forEach(function (rec) { if (d.keyPath != null) st.put(rec[1]); else st.put(rec[1], rec[0]); });
      });
      await withTimeout(new Promise(function (res, rej) { tx.oncomplete = res; tx.onerror = tx.onabort = function () { rej(tx.error || new Error('書き込みが取り消されました')); }; }), '「' + name + '」への書き込み');
    } finally { db.close(); }
  }

  // ---- 暗号化（パスワード → PBKDF2 → AES-GCM） ----
  var KDF_ITER = 310000;
  function b64(buf) { var b = new Uint8Array(buf), s = ''; for (var i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(s) { var t = atob(s), b = new Uint8Array(t.length); for (var i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; }
  async function aesKey(pw, salt, iter) {
    var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(text, pw) {
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, await aesKey(pw, salt, KDF_ITER), new TextEncoder().encode(text));
    return { format: BACKUP_FORMAT, version: 1, encrypted: 'AES-GCM', kdf: 'PBKDF2-SHA256', iterations: KDF_ITER, salt: b64(salt), iv: b64(iv), data: b64(ct) };
  }
  async function decrypt(env, pw) {
    var key = await aesKey(pw, unb64(env.salt), env.iterations);
    try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.data))); }
    catch (e) { throw new Error('パスワードが違うか、ファイルが壊れています。'); }
  }
  function stamp() { var d = new Date(), z = function (n) { return ('0' + n).slice(-2); }; return d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + '_' + z(d.getHours()) + z(d.getMinutes()); }
  function download(text, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }

  // ---- 1つ以上のアプリのデータを集める・書き戻す ----
  async function collect(appIds, onStatus) {
    var data = { format: BACKUP_FORMAT, version: 1, createdAt: new Date().toISOString(), apps: appIds, localStorage: {}, indexedDB: {} };
    for (var i = 0; i < appIds.length; i++) {
      var id = appIds[i];
      if (onStatus) onStatus(DATA_APPS[id].label + ' のデータを読み込み中');
      try {
        lsKeys(id).forEach(function (k) { data.localStorage[k] = localStorage.getItem(k); });
        var dbs = DATA_APPS[id].idb.filter(function (n) { return IDB_NO_BACKUP.indexOf(n) < 0; });
        for (var j = 0; j < dbs.length; j++) { var d = await dumpIdb(dbs[j]); if (d) data.indexedDB[dbs[j]] = d; }
      } catch (e) {
        throw new Error(DATA_APPS[id].label + ' のデータを読み込めませんでした。\n' + (e && e.message || e));
      }
    }
    return data;
  }
  async function toFileText(data, pw) {
    var text = JSON.stringify(data);
    if (!pw) return text;
    try { return JSON.stringify(await withTimeout(encrypt(text, pw), '暗号化', 60000)); }
    catch (e) { throw new Error('暗号化できませんでした。\n' + (e && e.message || e)); }
  }
  // ファイルの中身を読み取る（暗号化されていればパスワードで戻す）。needPw: パスワードが要るときに呼ぶ（無ければエラー）
  async function readFileText(text, pw) {
    var obj = JSON.parse(text);
    if (!obj || obj.format !== BACKUP_FORMAT) throw new Error('業務アプリのバックアップファイルではありません。');
    if (obj.encrypted) {
      if (!pw) { var e = new Error('暗号化されたファイルです。パスワードを入れてください。'); e.needPassword = true; throw e; }
      if (!(window.crypto && crypto.subtle)) throw new Error('このブラウザ・開き方では暗号化したファイルを開けません。Microsoft Edge / Google Chrome で開いてください。');
      obj = JSON.parse(await withTimeout(decrypt(obj, pw), '復号', 60000));
    }
    if (!obj.localStorage || !obj.indexedDB) throw new Error('バックアップファイルの中身が読み取れません。');
    return obj;
  }
  // 指定したアプリのデータを、バックアップの内容で置き換える
  async function restore(obj, appIds, onStatus) {
    // ① 先にデータベース（失敗する可能性がある方）を書き戻す。失敗したらほかのデータには触れない
    for (var i = 0; i < appIds.length; i++) {
      var dbs = DATA_APPS[appIds[i]].idb.filter(function (n) { return IDB_NO_BACKUP.indexOf(n) < 0; });
      for (var j = 0; j < dbs.length; j++) {
        if (onStatus) onStatus(DATA_APPS[appIds[i]].label);
        try { await replaceIdb(dbs[j], obj.indexedDB[dbs[j]] || null); }
        catch (err) { throw new Error(DATA_APPS[appIds[i]].label + ' のデータを復元できませんでした。ほかのアプリのデータは変更していません。\n' + (err && err.message || err)); }
      }
    }
    // ② localStorage を置き換える
    appIds.forEach(function (id) { lsKeys(id).forEach(function (k) { localStorage.removeItem(k); }); });
    Object.keys(obj.localStorage).forEach(function (k) {
      if (appIds.some(function (id) { return DATA_APPS[id].ls.some(function (p) { return k.indexOf(p) === 0; }); })) localStorage.setItem(k, obj.localStorage[k]);
    });
  }

  // ---- いつバックアップしたかの記録 ----
  function readLog() { try { var v = JSON.parse(localStorage.getItem(LOG_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } }
  function mark(appIds, when) {
    var log = readLog(), at = (when || new Date()).toISOString();
    [].concat(appIds).forEach(function (id) { log[id] = at; });
    try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch (e) { /* 記録できなくてもバックアップ自体は保存済み */ }
    try { window.dispatchEvent(new Event('businessapp-backup')); } catch (e) { /* 無視 */ }
  }
  // そのアプリに保存データがあるか（無いアプリはバックアップの知らせの対象外）
  async function hasData(appId) {
    if (lsKeys(appId).length) return true;
    var dbs = DATA_APPS[appId].idb.filter(function (n) { return IDB_NO_BACKUP.indexOf(n) < 0; });
    for (var i = 0; i < dbs.length; i++) { try { if (await idbExists(dbs[i])) return true; } catch (e) { /* 無視 */ } }
    return false;
  }
  function daysSince(iso, now) {
    if (!iso) return null;
    var a = new Date(iso), b = now || new Date();
    if (isNaN(a)) return null;
    var d0 = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()), d1 = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.max(0, Math.round((d1 - d0) / 86400000));
  }
  function fmtDay(iso) { var d = new Date(iso); return (d.getMonth() + 1) + '/' + d.getDate(); }
  // 知らせる内容: { days, overdue, text, detail }。apps はデータのあるアプリ
  function status(apps, now) {
    var log = readLog();
    var never = apps.filter(function (id) { return !log[id]; });
    var oldest = null;
    apps.forEach(function (id) { if (log[id] && (!oldest || log[id] < oldest)) oldest = log[id]; });
    var days = oldest ? daysSince(oldest, now) : null;
    var detail = apps.map(function (id) { return DATA_APPS[id].label + ': ' + (log[id] ? fmtDay(log[id]) + '（' + daysSince(log[id], now) + '日前）' : 'まだバックアップしていません'); }).join('\n');
    if (!apps.length) return { days: null, overdue: false, text: '', detail: '' };
    if (never.length) return { days: null, overdue: true, text: apps.length === 1 ? 'まだバックアップしていません' : 'まだバックアップしていないアプリがあります', detail: detail };
    return {
      days: days, overdue: days >= REMIND_DAYS, soon: days < REMIND_DAYS && days >= REMIND_DAYS - 2,
      text: '最後のバックアップ ' + fmtDay(oldest) + '（' + (days === 0 ? '今日' : days + '日前') + '）',
      detail: detail
    };
  }

  var api = {
    DATA_APPS: DATA_APPS, IDB_NO_BACKUP: IDB_NO_BACKUP, BACKUP_FORMAT: BACKUP_FORMAT, REMIND_APPS: REMIND_APPS, REMIND_DAYS: REMIND_DAYS, LOG_KEY: LOG_KEY,
    lsKeys: lsKeys, withTimeout: withTimeout, idbExists: idbExists, replaceIdb: replaceIdb, dumpIdb: dumpIdb, encrypt: encrypt, decrypt: decrypt,
    stamp: stamp, download: download, collect: collect, toFileText: toFileText, readFileText: readFileText, restore: restore,
    readLog: readLog, mark: mark, hasData: hasData, daysSince: daysSince, status: status
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BackupCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
