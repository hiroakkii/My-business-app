/* 処方管理の計算（画面に依存しない部分。テストは tests/shoho-logic.test.js）
 *
 * 以前 Excel（処方管理台帳）で行っていた計算をそのまま移したもの。
 *   処方管理シートの式: 往診間隔(G)・次回往診予定日(M)・現時点残薬(N)・次回処方時の残薬(O)・照合(R)・色分け
 *   マクロ: 処方日を更新（RollForward）・本日処方を記録・手動の往診日の繰り上げ（ShiftManualDates）・入力日を翌年へ補正
 *   施設残薬・FAX シートの式: 残薬日・次回残薬目安・全体往診日（人数がいちばん多い日）・締切日・FAX日・次回定期予定
 * 日付はすべて 'YYYY-MM-DD' の文字で扱う。
 */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const MAX_ROLL = 2000;        // 1人あたりの繰り上げの上限（Excel と同じ）
  const YEAR_BUMP_DAYS = 90;    // 手入力した日付が今日より何日以上前なら翌年とみなすか（Excel と同じ）
  const STATUSES = ['在籍', '休止', '終了'];
  const DAYS_CHOICES = [14, 28, 30];

  // ---------- 日付 ----------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function toISO(t) { const d = new Date(t); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function parseISO(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
  }
  function isISO(s) { return !isNaN(parseISO(s)); }
  function addDays(iso, n) { return toISO(parseISO(iso) + n * DAY); }
  function diffDays(a, b) { return Math.round((parseISO(a) - parseISO(b)) / DAY); }   // a - b
  function localToday(now) {
    const d = now == null ? new Date() : new Date(now);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function validYMD(y, m, d) {
    if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    const t = Date.UTC(y, m - 1, d);
    const iso = toISO(t);
    return iso === y + '-' + pad(m) + '-' + pad(d) ? iso : null;
  }
  // 入力欄の日付: 2026/12/10・2026-12-10・2026年12月10日・20261210・12/10（今年）
  function dateFromInput(s, today) {
    const t = String(s == null ? '' : s).normalize('NFKC').trim().replace(/\s+/g, '').replace(/\([^)]*\)$/, '');
    if (!t) return null;
    let mm;
    if ((mm = t.match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/))) return validYMD(+mm[1], +mm[2], +mm[3]);
    if ((mm = t.match(/^(\d{4})(\d{2})(\d{2})$/))) return validYMD(+mm[1], +mm[2], +mm[3]);
    if ((mm = t.match(/^(\d{1,2})[\/\-.月](\d{1,2})日?$/))) return validYMD(+String(today || localToday()).slice(0, 4), +mm[1], +mm[2]);
    return null;
  }
  const WD = ['日', '月', '火', '水', '木', '金', '土'];
  function weekday(iso) { return WD[new Date(parseISO(iso)).getUTCDay()]; }
  // 2026/12/10(木)
  function fmtDate(iso, withWd) {
    if (!isISO(iso)) return '';
    const [y, m, d] = iso.split('-');
    return y + '/' + (+m) + '/' + (+d) + (withWd === false ? '' : '(' + weekday(iso) + ')');
  }
  function fmtShort(iso) {
    if (!isISO(iso)) return '';
    const [, m, d] = iso.split('-');
    return (+m) + '/' + (+d) + '(' + weekday(iso) + ')';
  }
  // Excel の日付（シリアル値・Date・文字）→ 'YYYY-MM-DD'
  function excelDate(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date) return isNaN(v) ? '' : toISO(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()));
    if (typeof v === 'number') return v > 0 && v < 2958466 ? toISO(Date.UTC(1899, 11, 30) + Math.floor(v) * DAY) : '';
    return dateFromInput(v) || '';
  }
  // Excel の日時（記録日時）→ 'YYYY-MM-DDTHH:MM'
  function excelDateTime(v) {
    if (typeof v === 'number' && v > 0) {
      const t = Date.UTC(1899, 11, 30) + Math.round(v * 1440) * 60000;
      return new Date(t).toISOString().slice(0, 16);
    }
    if (v instanceof Date && !isNaN(v)) return excelDate(v) + 'T' + pad(v.getHours()) + ':' + pad(v.getMinutes());
    const s = String(v == null ? '' : v).normalize('NFKC').trim();
    const m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
    if (!m) return '';
    const d = validYMD(+m[1], +m[2], +m[3]);
    return d ? d + 'T' + pad(+(m[4] || 0)) + ':' + (m[5] || '00') : '';
  }

  // ---------- 数 ----------
  function posInt(v) {
    if (v == null || v === '') return null;
    const n = Number(String(v).normalize('NFKC').trim());
    return isFinite(n) && n > 0 ? Math.round(n) : null;
  }

  // ---------- 1人分の計算（処方管理シートの式） ----------
  // 往診間隔（自動）: 14→14 / 28・30→28 / それ以外はその日数
  function autoInterval(days) {
    const d = posInt(days);
    if (!d) return null;
    return d === 14 ? 14 : (d === 28 || d === 30) ? 28 : d;
  }
  // 往診間隔: 手入力（p.interval）があればそれ、無ければ処方日数から自動。数字を渡したときは自動の値
  function visitInterval(p) {
    if (p == null || typeof p !== 'object') return autoInterval(p);
    return posInt(p.interval) || autoInterval(p.days);
  }
  function isActive(p) { const s = String(p.status || '').trim(); return s === '' || s === '在籍'; }
  function manualOf(p) { const m = Array.isArray(p.manual) ? p.manual : []; return [m[0] || '', m[1] || '', m[2] || '']; }
  // その回だけの処方日数（次回・次々回・3回先）。以前の「次回処方日数（残薬調整）」spDays は次回の分
  function mdaysOf(p) {
    const m = Array.isArray(p.mdays) ? p.mdays : [];
    return [posInt(m[0]) || posInt(p.spDays) || '', posInt(m[1]) || '', posInt(m[2]) || ''];
  }
  function effDays(p) { return mdaysOf(p)[0] || posInt(p.days); }             // 次回の処方日数（その回だけの日数があればそれ）
  function prevActualDays(p) { return posInt(p.actDays) || posInt(p.days); }  // 前回処方日数（実績）があればそれ

  // これからの3回の往診（往診日・処方日数・処方前の残薬・その回の処方で残薬が続く日）
  //   往診日は 手動の日付 か 前の往診日＋往診間隔（その回だけの日数では往診日をずらさない）
  //   short: その回の往診日が、それまでの残薬が続く日より後（残薬が足りない）
  function plan(p) {
    const days = posInt(p.days), itv = visitInterval(p), man = manualOf(p), md = mdaysOf(p);
    const last = isISO(p.last) ? p.last : '';
    let zan = '';
    if (isISO(p.zanEnd)) {
      if (!last) zan = p.zanEnd;
      else if (days) zan = addDays(p.zanEnd, prevActualDays(p));
    }
    const rows = [];
    let prev = last;
    for (let k = 0; k < 3; k++) {
      const date = isISO(man[k]) ? man[k] : (prev && itv ? addDays(prev, itv) : '');
      const d = md[k] || days || '';
      const before = zan;
      const after = before && d ? addDays(before, d) : '';
      rows.push({ date, manual: isISO(man[k]), days: d, special: !!md[k], zanBefore: before, zanAfter: after, short: !!(date && before && date > before) });
      prev = date; zan = after;
    }
    return rows;
  }

  // { interval, intervalManual, next(M), zanNow(N), zanNext(O) }
  function calc(p) {
    const r = plan(p);
    return { interval: visitInterval(p), intervalManual: !!posInt(p.interval), next: r[0].date, zanNow: r[0].zanBefore, zanNext: r[0].zanAfter };
  }

  // 色分け・注意（処方管理シートの条件付き書式）
  function flags(p, today, inMaster) {
    const r = plan(p), c = calc(p);
    const act = isActive(p);
    const man = manualOf(p);
    const ended = String(p.status || '').trim() === '終了';
    return {
      ended,
      overdue: act && !!c.next && c.next < today,                                 // 往診日が過ぎている（繰り上げ待ち）
      zanPast: !!c.zanNow && c.zanNow < today,                                    // 現時点残薬が今日より前（赤）
      zanSoon: !!c.zanNow && c.zanNow >= today && c.zanNow <= addDays(today, 3),  // 3日以内
      needBasic: act && (!isISO(p.last) || !posInt(p.days)),                       // 前回往診日・処方日数が未入力
      manualOrder: (isISO(man[1]) && !!c.next && man[1] <= c.next) || (isISO(man[2]) && !!r[1].date && man[2] <= r[1].date),
      manualAfterZan: act && r[0].short,                                          // 次回往診日が残薬より後
      short: act ? r.map((x) => x.short) : [false, false, false],                 // 回ごとの残薬不足
      adjusted: !!mdaysOf(p)[0],                                                  // 次回だけの日数あり
      special: mdaysOf(p).some(Boolean),
      master: inMaster == null ? '' : inMaster,                                   // '' / 'missing' / 'dup'
    };
  }

  // 繰り上げ時：次々回 → 次回、3回先 → 次々回（往診日・その回だけの日数とも）
  function shiftManual(man) {
    const m = [man[0] || '', man[1] || '', man[2] || ''];
    return [m[1], m[2], ''];
  }

  function logEntry(p, presc, dys, zanEnd, kind, nowStr) {
    return { at: nowStr, id: p.id, name: p.name || '', presc, days: dys, zanEnd: zanEnd || '', next: addDays(presc, dys), kind };
  }
  function cloneP(p0) {
    const p = Object.assign({}, p0, { manual: manualOf(p0), mdays: mdaysOf(p0) });
    delete p.spDays;
    return p;
  }
  // 1回分を進める（往診日 d に処方した）
  function advance(p, d, eff, zanEnd) {
    p.last = d;
    if (zanEnd) p.zanEnd = zanEnd;
    p.actDays = eff;      // 今回の往診で出した日数（その回だけの日数があればその日数）を実績として残す
    p.manual = shiftManual(p.manual);
    p.mdays = shiftManual(p.mdays);
  }

  // 処方日を更新（ブックを開いたときに自動で行っていた処理）。p は書き換えずに新しい値を返す
  //   { patient, logs:[...] }（繰り上げが無ければ logs は空）
  function rollForward(p0, today, nowStr) {
    const logs = [];
    if (!String(p0.id || '').trim() || !isActive(p0)) return { patient: p0, logs };
    const p = cloneP(p0);
    const days = posInt(p.days);
    // 初診：前回往診日が空欄で、次回往診日(手動)に初診日が入っている。初診日を過ぎたら前回往診日にする
    //   （前回処方時点残薬は初診時点の残薬なので、そのまま残す）
    if (!isISO(p.last) && isISO(p.manual[0]) && days && p.manual[0] < today) {
      const eff = effDays(p);
      const d = p.manual[0];
      logs.push(logEntry(p, d, eff, isISO(p.zanEnd) ? p.zanEnd : '', '初診', nowStr));
      advance(p, d, eff, '');
    }
    if (isISO(p.last) && days) {
      const itv = visitInterval(p);
      for (let guard = 0; guard < MAX_ROLL; guard++) {
        const eff = effDays(p);
        const dNext = isISO(p.manual[0]) ? p.manual[0] : addDays(p.last, itv);
        if (today <= dNext) break;
        // 前回処方の残薬最終日が、繰り上げ後は前々回の残薬最終日になる
        const zanEnd = isISO(p.zanEnd) ? addDays(p.zanEnd, prevActualDays(p)) : '';
        logs.push(logEntry(p, dNext, eff, zanEnd, '自動繰り上げ', nowStr));
        advance(p, dNext, eff, zanEnd);
      }
    }
    return logs.length ? { patient: p, logs } : { patient: p0, logs };
  }

  // 往診した日を記録（本日処方を記録・まとめて入力）。date に往診・処方したことにする
  //   { patient, log, next（次回往診日の目安）} か { error }
  function recordVisit(p0, date, nowStr, kind) {
    const days = posInt(p0.days);
    if (!days) return { error: '処方日数（基本）が入力されていません。' };
    const p = cloneP(p0);
    const eff = effDays(p);
    const first = !isISO(p.last);
    if (!first && date <= p.last) return { error: '前回往診日（' + fmtDate(p.last) + '）より後の日付にしてください。' };
    let zanEnd = '';
    if (isISO(p.zanEnd)) zanEnd = first ? p.zanEnd : addDays(p.zanEnd, prevActualDays(p));
    const log = logEntry(p, date, eff, zanEnd, first ? '初診' : (kind || '手動記録'), nowStr);
    advance(p, date, eff, first ? '' : zanEnd);
    return { patient: p, log, next: isISO(p.manual[0]) ? p.manual[0] : addDays(date, visitInterval(p)) };
  }
  function recordToday(p0, today, nowStr) { return recordVisit(p0, today, nowStr, '手動記録'); }

  // まとめて入力: v の入れた項目だけを変える。visit（往診した日）があれば、項目を入れた後にその日を記録し、
  //   次回の往診日（手動）・次回の処方日数は記録した後の「次回」に入れる
  //   { patient, log } か { error }
  function applyBulk(p0, v, nowStr) {
    let p = cloneP(p0);
    ['last', 'zanEnd'].forEach((k) => { if (v[k]) p[k] = v[k]; });
    ['days', 'interval'].forEach((k) => { if (v[k]) p[k] = v[k]; });
    if (v.status) p.status = v.status;
    let log = null;
    if (v.visit) {
      const r = recordVisit(p, v.visit, nowStr, 'まとめて記録');
      if (r.error) return { error: r.error };
      p = r.patient; log = r.log;
    }
    if (v.m1) p.manual[0] = v.m1;
    if (v.d1) p.mdays[0] = v.d1;
    return { patient: p, log };
  }

  // 入力日を翌年へ補正: 今年の日付で、今日より90日以上前なら翌年にする（12月に「1/5」と入れたとき用）
  function bumpYear(iso, today) {
    if (!isISO(iso) || iso.slice(0, 4) !== today.slice(0, 4)) return iso;
    if (diffDays(iso, today) < -YEAR_BUMP_DAYS) {
      const y = +iso.slice(0, 4) + 1, m = +iso.slice(5, 7), d = +iso.slice(8, 10);
      return validYMD(y, m, d) || validYMD(y, m, 28);   // 2/29 → 翌年 2/28
    }
    return iso;
  }

  // ---------- 施設（施設残薬・FAX シートの式） ----------
  // いちばん多くの患者がそろっている日（同数なら遠い日）
  function majorityDate(dates) {
    const cnt = new Map();
    dates.forEach((d) => { if (isISO(d)) cnt.set(d, (cnt.get(d) || 0) + 1); });
    let best = '', bn = 0;
    cnt.forEach((n, d) => { if (n > bn || (n === bn && d > best)) { best = d; bn = n; } });
    return best;
  }
  function isHoliday(iso, holidays) {
    const wd = new Date(parseISO(iso)).getUTCDay();
    return wd === 0 || wd === 6 || holidays.has(iso);
  }
  // Excel の WORKDAY(d, -1, 休日): d より前の、土日・休日でない日
  function prevWorkday(iso, holidays) {
    const h = holidays instanceof Set ? holidays : new Set(holidays || []);
    let d = addDays(iso, -1);
    for (let i = 0; i < 400 && isHoliday(d, h); i++) d = addDays(d, -1);
    return d;
  }
  function facilityKey(s) {
    return String(s == null ? '' : s).normalize('NFKC').replace(/[\s・･]/g, '')
      .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  }
  // patients: 患者（gh はグループホーム名）。fac: { gh, visitManual }。holidays: ['YYYY-MM-DD', ...]
  //   { zan, zanNext, visit, visitAuto, shime, faxDay, nextReg, count }
  function facilityCalc(fac, patients, today, holidays) {
    const key = facilityKey(fac.gh);
    const mine = key ? patients.filter((p) => facilityKey(p.gh) === key && String(p.status || '').trim() !== '休止' && String(p.status || '').trim() !== '終了') : [];
    const cs = mine.map(calc);
    const zan = majorityDate(cs.map((c) => c.zanNow));
    const zanNext = majorityDate(cs.map((c) => c.zanNext));
    const visitAuto = majorityDate(cs.map((c) => c.next).filter((d) => d && d >= today));
    const visit = isISO(fac.visitManual) ? fac.visitManual : visitAuto;
    const shime = visit ? prevWorkday(visit, holidays) : '';
    const faxDay = shime ? prevWorkday(addDays(shime, -1), holidays) : '';
    return { zan, zanNext, visit, visitAuto, shime, faxDay, nextReg: visit ? addDays(visit, 28) : '', count: mine.length };
  }

  // ---------- 患者マスタ ----------
  function normId(v) { return String(v == null ? '' : v).normalize('NFKC').trim().toUpperCase(); }
  function normName(v) { return String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, ''); }
  // WA・[亘] の患者（まとめ版の共通の決まり）と、設定の「除外するID」（部分一致）
  function isExcludedPatient(id, name, extraIds) {
    const n = (s) => String(s == null ? '' : s).normalize('NFKC').toUpperCase();
    if (n(id).includes('WA') || /[\[【(]\s*亘\s*[\]】)]/.test(n(name))) return true;
    const sid = normId(id);
    return !!sid && (extraIds || []).some((x) => { const k = normId(x); return k && sid.includes(k); });
  }
  const MASTER_ALIASES = {
    id: ['ID', '患者ID', '患者番号', '患者コード', 'カルテ番号', 'カルテNo'],
    name: ['名前', '氏名', '患者名', '患者氏名'],
    kana: ['ふりがな', 'フリガナ', 'カナ', 'よみがな', 'ヨミガナ', 'カナ氏名'],
    birth: ['生年月日'],
    addr: ['住所', '現住所'],
    gh: ['グループホーム', 'GH', '施設', '施設名', 'グループホーム名'],
    pharmacy: ['担当薬局', '薬局', '担当薬局名'],
  };
  function normHeader(h) { return String(h == null ? '' : h).normalize('NFKC').replace(/\s+/g, '').toUpperCase(); }
  const GH_MARKS = ['○', '◯', '〇', '●', '◎', '1', '有', 'あり', 'はい', '該当', '入居', 'GH', 'グループホーム', '✓', '✔', 'レ', 'Y', 'YES'];
  // 住所の対応表（[{text, gh}]）でグループホーム名を補う（グループホーム欄が空や「○」のとき）
  function ghFromAddress(addr, rules) {
    const a = facilityKey(addr);
    if (!a) return '';
    const r = (rules || []).find((x) => x && x.text && x.gh && a.includes(facilityKey(x.text)));
    return r ? String(r.gh).trim() : '';
  }
  function resolveGh(gh, addr, rules) {
    const g = String(gh == null ? '' : gh).trim();
    if (g && !GH_MARKS.includes(normHeader(g))) return g;
    return ghFromAddress(addr, rules) || (GH_MARKS.includes(normHeader(g)) ? '' : g);
  }
  // rows: シートの行（配列の配列）。opts: { extraIds, addrRules }
  //   { list:[{id,name,kana,birth,addr,gh,pharmacy}], excluded, hasPharmacy } か { error }
  function parseMasterRows(rows, opts) {
    const o = opts || {};
    let hr = -1, col = null;
    for (let r = 0; r < Math.min(10, rows.length); r++) {
      const c = {};
      (rows[r] || []).forEach((h, i) => {
        const n = normHeader(h);
        Object.keys(MASTER_ALIASES).forEach((k) => {
          if (c[k] == null && MASTER_ALIASES[k].some((a) => normHeader(a) === n)) c[k] = i;
        });
      });
      if (c.name != null && c.id != null) { hr = r; col = c; break; }
    }
    if (hr < 0) return { error: '「ID」と「名前」の見出しが見つかりません。' };
    const out = [], seen = new Set();
    let excluded = 0;
    for (let r = hr + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const raw = (k) => (col[k] == null ? '' : row[col[k]]);
      const cell = (k) => String(raw(k) == null ? '' : raw(k)).trim();
      const id = cell('id'), name = cell('name');
      if (!id || !name) continue;
      if (isExcludedPatient(id, name, o.extraIds)) { excluded++; continue; }
      if (seen.has(normId(id))) continue;
      seen.add(normId(id));
      const addr = cell('addr');
      out.push({
        id, name, kana: cell('kana'), birth: excelDate(raw('birth')), addr,
        gh: resolveGh(cell('gh'), addr, o.addrRules), pharmacy: cell('pharmacy'),
      });
    }
    return { list: out, excluded, hasPharmacy: col.pharmacy != null, headerRow: hr };
  }

  // 患者マスタを処方管理に反映する（Excel の「患者を同期」）
  //   ・マスタにいて処方管理にいない患者を「在籍」で追加
  //   ・氏名・ふりがな・グループホーム・担当薬局はマスタの値にそろえる（担当薬局の列が無いマスタなら担当薬局はそのまま）
  //   ・マスタにいない患者は消さない（照合欄に「マスタに無し」と出る）
  function syncWithMaster(patients, master, hasPharmacy) {
    const byId = new Map(master.map((m) => [normId(m.id), m]));
    const have = new Set();
    const list = patients.map((p) => {
      const k = normId(p.id);
      have.add(k);
      const m = byId.get(k);
      if (!m) return p;
      const q = Object.assign({}, p, { name: m.name, kana: m.kana, gh: m.gh });
      if (hasPharmacy) q.pharmacy = m.pharmacy;
      return q;
    });
    let added = 0;
    master.forEach((m) => {
      const k = normId(m.id);
      if (have.has(k)) return;
      have.add(k);
      list.push(newPatient({ id: m.id, name: m.name, kana: m.kana, gh: m.gh, pharmacy: m.pharmacy }));
      added++;
    });
    const missing = list.filter((p) => !byId.has(normId(p.id))).length;
    return { patients: list, added, missing };
  }
  function newPatient(o) {
    return Object.assign({
      id: '', name: '', kana: '', gh: '', pharmacy: '',
      last: '', days: '', interval: '', zanEnd: '', manual: ['', '', ''], mdays: ['', '', ''],
      status: '在籍', memo: '', actDays: '', note: '',
    }, o || {});
  }
  // 照合（R列）: '' / 'missing'（マスタに無し）/ 'dup'（ID が重複）
  function masterCheck(p, masterCount, idCount) {
    if (!masterCount) return '';
    const k = normId(p.id);
    if ((idCount.get(k) || 0) > 1) return 'dup';
    return masterCount.has(k) ? '' : 'missing';
  }

  // ---------- 検索・並べ替え ----------
  function searchNorm(s) {
    return String(s || '').normalize('NFKC').toLowerCase()
      .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/\s+/g, '');
  }
  function matches(p, q) {
    const terms = String(q || '').normalize('NFKC').split(/\s+/).map(searchNorm).filter(Boolean);
    const hay = searchNorm([p.name, p.id, p.kana, p.gh, p.pharmacy].join(' '));
    return terms.every((t) => hay.includes(t));
  }
  function kanaKey(p) { return searchNorm(p.kana || p.name || ''); }

  // ---------- Excel（処方管理台帳 .xlsm）からの取込 ----------
  // sheets: { シート名: 行の配列（配列の配列。日付は Excel の数値のまま） }
  function findHeaderRow(rows, must) {
    for (let r = 0; r < Math.min(12, rows.length); r++) {
      const hs = (rows[r] || []).map(normHeader);
      if (must.every((m) => hs.some((h) => h === normHeader(m)))) return r;
    }
    return -1;
  }
  function colIndex(header, names) {
    const hs = header.map(normHeader);
    for (const n of names) { const i = hs.indexOf(normHeader(n)); if (i >= 0) return i; }
    for (const n of names) { const i = hs.findIndex((h) => h.startsWith(normHeader(n))); if (i >= 0) return i; }
    return -1;
  }
  const MGR_COLS = {
    id: ['患者ID'], name: ['名前'], kana: ['ふりがな'], gh: ['グループホーム'],
    last: ['前回往診日'], days: ['前回処方日数(基本)'], interval: ['往診間隔'], spDays: ['次回処方日数(残薬調整)', '今回処方日数(残薬調整)'],
    zanEnd: ['前回処方時点残薬', '前々回処方残薬最終日'],
    m1: ['次回往診日(手動)'], m2: ['次々回往診日(手動)'], m3: ['3回先往診日(手動)'],
    next: ['次回往診予定日'], zanNow: ['現時点残薬', '前回処方残薬最終日'], zanNext: ['次回処方時の残薬', '次回処方残薬予定'],
    status: ['状態'], memo: ['備考'], actDays: ['前回処方日数(実績)'], note: ['週間予定の付記'],
  };
  function parseWorkbook(sheets, today) {
    const res = { patients: [], log: [], facilities: [], holidays: [], addrRules: [], extraIds: [], pharmacies: [], sender: null, master: null, warnings: [], mismatch: [] };
    // 処方管理
    const mg = sheets['処方管理'];
    if (!mg) return { error: '「処方管理」シートが見つかりません。処方管理台帳の Excel ファイルを選んでください。' };
    const hr = findHeaderRow(mg, ['患者ID', '前回往診日']);
    if (hr < 0) return { error: '「処方管理」シートの見出し（患者ID・前回往診日）が見つかりません。' };
    const c = {};
    Object.keys(MGR_COLS).forEach((k) => { c[k] = colIndex(mg[hr], MGR_COLS[k]); });
    ['last', 'days', 'zanEnd', 'm1', 'status'].forEach((k) => { if (c[k] < 0) res.warnings.push('処方管理シートに「' + MGR_COLS[k][0] + '」の列が見つかりません。'); });
    const seen = new Set();
    for (let r = hr + 1; r < mg.length; r++) {
      const row = mg[r] || [];
      const g = (k) => (c[k] < 0 ? '' : row[c[k]]);
      const s = (k) => String(g(k) == null ? '' : g(k)).trim();
      const id = s('id');
      if (!id) continue;
      if (seen.has(normId(id))) { res.warnings.push('ID「' + id + '」が2回以上あります。最初の行だけ取り込みます。'); continue; }
      seen.add(normId(id));
      const st = s('status');
      const p = newPatient({
        id, name: s('name'), kana: s('kana'), gh: s('gh'),
        last: excelDate(g('last')), days: posInt(g('days')) || '', mdays: [posInt(g('spDays')) || '', '', ''],
        zanEnd: excelDate(g('zanEnd')),
        manual: [excelDate(g('m1')), excelDate(g('m2')), excelDate(g('m3'))],
        status: STATUSES.includes(st) ? st : (st ? st : '在籍'), memo: s('memo'),
        actDays: posInt(g('actDays')) || '', note: s('note'),
      });
      // 往診間隔を手で入れていた（自動の値と違う）ときは手入力として残す
      const itv = posInt(g('interval'));
      if (itv && itv !== autoInterval(p.days)) p.interval = itv;
      res.patients.push(p);
      // Excel で計算されていた値と、このアプリの計算が同じか確かめる
      const cc = calc(p);
      [['next', '次回往診予定日'], ['zanNow', '現時点残薬'], ['zanNext', '次回処方時の残薬']].forEach(([k, label]) => {
        if (c[k] < 0) return;
        const xv = excelDate(g(k));
        if ((xv || '') !== (cc[k] || '')) res.mismatch.push({ id, name: p.name, label, excel: xv, app: cc[k] });
      });
    }
    // 患者マスタ（担当薬局を含む）
    // 設定
    const st = sheets['設定'];
    if (st) {
      const h = findHeaderRow(st, ['No']);
      const hdr = h >= 0 ? st[h] : [];
      const cG = colIndex(hdr, ['グループホーム名(この順で印刷)', 'グループホーム名']);
      const cA = colIndex(hdr, ['略称(印刷用・省略可)', '略称']);
      const cX = colIndex(hdr, ['除外するID(部分一致)', '除外するID']);
      const cT = colIndex(hdr, ['住所に含まれる文字']);
      const cV = colIndex(hdr, ['グループホーム欄に入れる名前']);
      const seenG = new Set();
      for (let r = (h >= 0 ? h : 2) + 1; r < st.length; r++) {
        const row = st[r] || [];
        const v = (i) => (i < 0 ? '' : String(row[i] == null ? '' : row[i]).trim());
        const gh = v(cG);
        if (gh && !seenG.has(facilityKey(gh))) { seenG.add(facilityKey(gh)); res.facilities.push(newFacility({ gh, abbr: v(cA) })); }
        if (v(cX)) res.extraIds.push(v(cX));
        if (v(cT) && v(cV)) res.addrRules.push({ text: v(cT), gh: v(cV) });
      }
    }
    const ms = sheets['患者マスタ'];
    if (ms) {
      const pm = parseMasterRows(ms, { extraIds: res.extraIds, addrRules: res.addrRules });
      if (!pm.error) res.master = pm;
    }
    // 施設残薬・FAX
    const fx = sheets['施設残薬・FAX'];
    if (fx) {
      const h = findHeaderRow(fx, ['施設名']);
      if (h >= 0) {
        const hdr = fx[h];
        const ci = (n) => colIndex(hdr, n);
        const cName = ci(['施設名']), cGh = ci(['グループホーム名(設定)', 'グループホーム名']), cFax = ci(['FAX']),
          cAt = ci(['FAX宛名']), cTel = ci(['TEL']), cNo = ci(['FAX番号']), cMemo = ci(['備考']), cMan = ci(['全体往診日(手動)']),
          cHol = ci(['休日']), cHolL = ci(['内容(祝日名・管理者休みなど)', '内容']), cSend = ci(['FAX用紙の差出人']);
        for (let r = h + 1; r < fx.length; r++) {
          const row = fx[r] || [];
          const v = (i) => (i < 0 ? '' : String(row[i] == null ? '' : row[i]).trim());
          const gh = v(cGh) || v(cName);
          if (gh) {
            const info = { name: v(cName), fax: /[○◯〇]/.test(v(cFax)), atena: v(cAt), tel: v(cTel), faxNo: v(cNo), memo: v(cMemo), visitManual: cMan < 0 ? '' : excelDate(row[cMan]) };
            const f = res.facilities.find((x) => facilityKey(x.gh) === facilityKey(gh));
            if (f) Object.assign(f, info, { name: info.name || f.abbr || f.gh });
            else res.facilities.push(newFacility(Object.assign({ gh }, info)));
          }
          const hd = cHol < 0 ? '' : excelDate(row[cHol]);
          if (hd) res.holidays.push({ date: hd, label: v(cHolL) });
        }
        if (cSend >= 0) {
          const sv = (r) => String(((fx[r] || [])[cSend + 1]) == null ? '' : fx[r][cSend + 1]).trim();
          res.sender = { name: sv(h + 1), tel: sv(h + 2), fax: sv(h + 3) };
        }
      }
    }
    // 月間カレンダー（まとめて作成する薬局）
    const cal = sheets['月間カレンダー'];
    if (cal) {
      let top = -1, ci = -1;
      for (let r = 0; r < Math.min(20, cal.length) && top < 0; r++) {
        (cal[r] || []).forEach((v, i) => { if (top < 0 && normHeader(v) === normHeader('まとめて作成する薬局')) { top = r; ci = i; } });
      }
      if (top >= 0) {
        for (let r = top + 1; r < Math.min(top + 40, cal.length); r++) {
          // 番号の列の右に薬局名
          const row = cal[r] || [];
          const v = [row[ci + 3], row[ci + 2], row[ci + 1]].map((x) => String(x == null ? '' : x).trim()).find((x) => x && !/^\d+$/.test(x));
          if (v && !res.pharmacies.includes(v)) res.pharmacies.push(v);
        }
      }
    }
    // 処方履歴
    const lg = sheets['処方履歴'];
    if (lg) {
      const h = findHeaderRow(lg, ['患者ID', '処方日']);
      if (h >= 0) {
        const hdr = lg[h];
        const ci = (n) => colIndex(hdr, [n]);
        const cAt = ci('記録日時'), cId = ci('患者ID'), cNm = ci('名前'), cPr = ci('処方日'), cDy = ci('処方日数'), cZ = ci('残薬最終日'), cNx = ci('次回処方日'), cK = ci('種別');
        for (let r = h + 1; r < lg.length; r++) {
          const row = lg[r] || [];
          const id = String(row[cId] == null ? '' : row[cId]).trim();
          const presc = excelDate(row[cPr]);
          if (!id || !presc) continue;
          res.log.push({
            at: excelDateTime(row[cAt]), id, name: String(row[cNm] == null ? '' : row[cNm]).trim(), presc,
            days: posInt(row[cDy]) || '', zanEnd: excelDate(row[cZ]), next: excelDate(row[cNx]), kind: String(row[cK] == null ? '' : row[cK]).trim(),
          });
        }
      }
    }
    return res;
  }
  function newFacility(o) {
    return Object.assign({ gh: '', abbr: '', name: '', fax: false, atena: '', tel: '', faxNo: '', memo: '', visitManual: '' }, o || {});
  }

  const api = {
    DAY, STATUSES, DAYS_CHOICES, YEAR_BUMP_DAYS,
    toISO, parseISO, isISO, addDays, diffDays, localToday, dateFromInput, weekday, fmtDate, fmtShort, excelDate, excelDateTime, posInt,
    autoInterval, visitInterval, isActive, manualOf, mdaysOf, effDays, prevActualDays, plan, calc, flags, shiftManual, rollForward, recordVisit, recordToday, applyBulk, bumpYear,
    majorityDate, prevWorkday, facilityKey, facilityCalc,
    normId, normName, isExcludedPatient, ghFromAddress, resolveGh, parseMasterRows, syncWithMaster, newPatient, masterCheck,
    searchNorm, matches, kanaKey, parseWorkbook, newFacility,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ShohoLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
