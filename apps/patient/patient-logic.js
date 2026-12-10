/* 患者情報閲覧: 画面に依存しない処理（ブラウザでは window.PatientLogic、テストでは require で使う）
 *
 * 各アプリの患者を「患者ID」で結び付ける。ID が無い記録は氏名（空白・全角半角の違いを無視）で結び付ける。
 */
(function (root) {
  'use strict';

  const str = (v) => (v == null ? '' : String(v));
  // ID: 全角半角・空白・大文字小文字の違いを無視
  function normId(v) { return str(v).normalize('NFKC').replace(/\s+/g, '').toUpperCase(); }
  // 氏名: 全角半角・空白の違いを無視
  function normName(v) { return str(v).normalize('NFKC').replace(/\s+/g, ''); }
  // 検索用: カタカナはひらがなにそろえる
  function searchNorm(v) {
    return str(v).normalize('NFKC').toLowerCase().replace(/\s+/g, '')
      .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  }

  // 患者マスタ取込のときに除外している患者（ID に WA、名前に [亘]）。各アプリと同じ判定
  function isExcludedPatient(id, name) {
    const i = str(id).normalize('NFKC').toUpperCase();
    const n = str(name).normalize('NFKC');
    return i.includes('WA') || /[\[【(（]\s*亘\s*[\]】)）]/.test(n);
  }

  // 患者の一覧を作る。people: [{ id, name, kana, birth, sex, addr, gh, from }]（from はどのアプリから来たか）
  // 同じ ID（無ければ同じ氏名）の人はまとめ、空の項目を他のアプリの値で補う
  function buildPeople(people) {
    const byId = new Map(), noId = new Map();
    const merge = (t, p) => {
      ['name', 'kana', 'birth', 'sex', 'addr', 'gh'].forEach((k) => { if (!t[k] && p[k]) t[k] = str(p[k]).trim(); });
      [].concat(p.from || []).forEach((f) => { if (!t.from.includes(f)) t.from.push(f); });
    };
    const blank = (p) => ({ id: str(p.id).trim(), name: '', kana: '', birth: '', sex: '', addr: '', gh: '', from: [] });
    people.forEach((p) => {
      if (!p || (!p.id && !p.name)) return;
      if (isExcludedPatient(p.id, p.name)) return;
      const id = normId(p.id);
      if (id) {
        if (!byId.has(id)) byId.set(id, blank(p));
        merge(byId.get(id), p);
      } else {
        const n = normName(p.name);
        if (!n) return;
        if (!noId.has(n)) noId.set(n, blank(p));
        merge(noId.get(n), p);
      }
    });
    // ID の無い人は、同じ氏名で ID のある人がいればそちらにまとめる
    const names = new Map();
    byId.forEach((p) => { const n = normName(p.name); if (n) names.set(n, (names.get(n) || 0) + 1); });
    const out = Array.from(byId.values());
    noId.forEach((p, n) => {
      if (names.has(n)) {
        const t = out.find((x) => normName(x.name) === n);
        if (names.get(n) === 1) { merge(t, p); return; }
      }
      out.push(p);
    });
    out.forEach((p) => { p.key = p.id ? 'id:' + normId(p.id) : 'name:' + normName(p.name); });
    return out.sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, 'ja'));
  }

  // 記録（pid・name）がこの患者のものか。'id'（ID で一致）/ 'name'（ID が無いので氏名で一致）/ ''（違う）
  // 記録に ID があるときは ID だけで判定する（同姓同名の別人を混ぜないため）
  function matchKind(person, pid, name) {
    const a = normId(pid);
    if (a) return person.id && normId(person.id) === a ? 'id' : '';
    const n = normName(name);
    return n && normName(person.name) === n ? 'name' : '';
  }

  // 検索（氏名・ふりがな・ID。空白区切りで全部を含むもの）
  function searchPeople(list, q) {
    const terms = str(q).normalize('NFKC').split(/\s+/).map(searchNorm).filter(Boolean);
    if (!terms.length) return list;
    return list.filter((p) => {
      const hay = searchNorm([p.name, p.kana, p.id].join(' '));
      return terms.every((t) => hay.includes(t));
    });
  }

  // 'YYYY-MM-DD'（または Date）での満年齢
  function ageAt(birth, base) {
    const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(birth));
    if (!b) return null;
    const d = base instanceof Date ? base : new Date();
    let age = d.getFullYear() - +b[1];
    if (d.getMonth() + 1 < +b[2] || (d.getMonth() + 1 === +b[2] && d.getDate() < +b[3])) age--;
    return age >= 0 && age < 150 ? age : null;
  }

  function fmtDate(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(v));
    return m ? m[1] + '/' + m[2] + '/' + m[3] : str(v);
  }

  const SEX = { M: '男性', F: '女性', male: '男性', female: '女性', '男': '男性', '女': '女性', '男性': '男性', '女性': '女性' };
  function sexText(v) { return SEX[str(v).trim()] || str(v).trim(); }

  // ワクチン1件の状態
  function vaccineState(e, todayISO) {
    if (e.cancel) return { key: 'cancel', text: 'キャンセル' };
    if (e.done) return { key: 'done', text: '接種済 ' + fmtDate(e.done) };
    if (e.plan) return e.plan < todayISO
      ? { key: 'over', text: '予定日を過ぎて未接種（予定 ' + fmtDate(e.plan) + '）' }
      : { key: 'plan', text: '接種予定 ' + fmtDate(e.plan) };
    return { key: 'none', text: '未接種（予定日未定）' };
  }

  const api = { normId, normName, searchNorm, isExcludedPatient, buildPeople, matchKind, searchPeople, ageAt, fmtDate, sexText, vaccineState };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PatientLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
