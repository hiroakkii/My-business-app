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
      needBasic: act && (!posInt(p.days) || (!isISO(p.last) && !isISO(man[0]))),  // 前回往診日（最初の処方の前なら次回の処方日）・処方日数が未入力
      beforeFirst: act && !isISO(p.last) && isISO(man[0]),                         // 最初の処方の前（初診で処方しなかった・これから初めて処方する）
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
  // ---------- 累積処方日数 ----------
  //   cumSince: 数え始めた日、cumDays: 累積の日数、cumEdited: 手入力した日。処方のたびに（処方履歴に記録するとき）その回の日数を足す
  function cumStarted(p) { return isISO(p.cumSince); }
  // 前回処方時点残薬が初めて入ったら数え始める（前回往診日の処方＝前回処方日数（実績）を含める）
  function startCum(p, today) {
    if (cumStarted(p) || !isISO(p.zanEnd)) return p;
    return Object.assign({}, p, { cumSince: today, cumDays: isISO(p.last) && posInt(p.days) ? prevActualDays(p) : 0, cumEdited: '' });
  }
  // この機能を入れる前からいる患者・Excel から取り込んだ患者: 今日から 0日で数え始める
  function startCumZero(p, today) {
    if (cumStarted(p) || !isISO(p.zanEnd)) return p;
    return Object.assign({}, p, { cumSince: today, cumDays: 0, cumEdited: '' });
  }
  function addCum(p, log, eff) {
    if (!cumStarted(p)) return;
    if (isISO(p.cumAfter) && log && isISO(log.presc) && log.presc <= p.cumAfter) return;   // 残薬調整した処方（とその前）は数えない
    p.cumDays = (Number(p.cumDays) || 0) + eff;
    log.cum = eff;
  }
  // 手入力（0 以上の整数）
  function setCum(p, n, today) {
    return Object.assign({}, p, { cumDays: n, cumSince: cumStarted(p) ? p.cumSince : today, cumEdited: today });
  }
  // 残薬調整で数え直す（利用者の指定）: date の処方で残薬を zan（その日まで）に調整した → その次の処方から 0日で数え直す。
  //   それまでの累積は cumResets に残す（取り消しにも使う）。date より後の処方がもう処方履歴（logs）にあれば、その日数を足しておく
  //   o = { date: 調整した処方日, zan: 調整後の残薬（その日まで。空可）, memo }
  function resetCum(p, o, today, logs) {
    if (!isISO(o && o.date)) return { error: '残薬を調整した処方日を入れてください。' };
    if (o.zan && !isISO(o.zan)) return { error: '調整後の残薬は 年/月/日 の形で入れてください。' };
    const id = String(p.id || '').trim();
    const after = (logs || []).filter((l) => String(l.id || '').trim() === id && isISO(l.presc) && l.presc > o.date);
    const days = after.reduce((a, l) => a + (posInt(l.days) || 0), 0);
    const rec = {
      at: today, date: o.date, zan: o.zan || '', memo: String(o.memo || '').trim(),
      prevDays: cumStarted(p) ? Number(p.cumDays) || 0 : '', prevSince: p.cumSince || '', prevAfter: p.cumAfter || '', prevEdited: p.cumEdited || '',
    };
    const resets = (Array.isArray(p.cumResets) ? p.cumResets : []).concat([rec]);
    return { patient: Object.assign({}, p, { cumSince: o.date, cumAfter: o.date, cumDays: days, cumEdited: '', cumResets: resets }), logs: after, days };
  }
  // いちばん新しい数え直しを取り消す（数え直す前の累積に戻す。そのあとに足した日数も戻る）
  function undoCumReset(p) {
    const list = Array.isArray(p.cumResets) ? p.cumResets.slice() : [];
    const r = list.pop();
    if (!r) return p;
    const q = Object.assign({}, p, { cumDays: r.prevDays, cumSince: r.prevSince, cumAfter: r.prevAfter, cumEdited: r.prevEdited, cumResets: list });
    if (!r.prevAfter) delete q.cumAfter;
    if (!list.length) delete q.cumResets;
    return q;
  }
  // 処方日 date の処方で残薬が続く日（前回処方日なら現時点残薬、これからの処方なら予定の残薬）。わからなければ ''
  function zanAfterPresc(p, date) {
    if (!isISO(date)) return '';
    if (date === p.last) return calc(p).zanNow || '';
    const r = plan(p).find((x) => x.date === date);
    return r ? r.zanAfter || '' : '';
  }

  // 処方履歴を削除したときに累積から引く
  // この処方履歴の日数が今の累積に入っているか（残薬調整で数え直した処方とその前の処方は入っていない）
  function cumCounts(p, log) {
    if (!posInt(log && log.cum) || !cumStarted(p)) return false;
    return !(isISO(p.cumAfter) && isISO(log.presc) && log.presc <= p.cumAfter);
  }
  function removeCum(p, log) {
    const n = posInt(log && log.cum);
    if (!cumCounts(p, log)) return p;
    return Object.assign({}, p, { cumDays: Math.max(0, (Number(p.cumDays) || 0) - n) });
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
    const started = !cumStarted(p0) && isISO(p0.zanEnd);
    const p = cloneP(startCum(p0, today));
    const days = posInt(p.days);
    // 初診：前回往診日が空欄で、次回往診日(手動)に初診日が入っている。初診日を過ぎたら前回往診日にする
    //   （前回処方時点残薬は初診時点の残薬なので、そのまま残す）
    if (!isISO(p.last) && isISO(p.manual[0]) && days && p.manual[0] < today) {
      const eff = effDays(p);
      const d = p.manual[0];
      logs.push(logEntry(p, d, eff, isISO(p.zanEnd) ? p.zanEnd : '', '初診', nowStr));
      addCum(p, logs[logs.length - 1], eff);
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
        addCum(p, logs[logs.length - 1], eff);
        advance(p, dNext, eff, zanEnd);
      }
    }
    return logs.length || started ? { patient: p, logs } : { patient: p0, logs };
  }

  // 初診として入力（初診の日には処方せず、手元の薬を確認して、あとで最初の処方をする場合も）
  //   o = { visit: 初診日, stock: 'none'|'until'|'days', until: 手元の薬がある最後の日, stockDays: 手元の薬の日数（初診日の翌日から数える）,
  //         rxDate: 最初の処方日, days: 処方日数 }
  //   → { firstVisit, zanEnd, rxDate, days, stockEnd, short（最初の処方日より前に薬が切れる）, zanAfter } か { error }
  //   前回処方日は空けたまま、次回の処方日（手動）に最初の処方日を入れる。前回処方時点 残薬は「最初の処方の前日まであるか」の日:
  //   手元の薬が最初の処方日より前に切れるとき（薬が無い日がある）・手元に薬が無いときは最初の処方日の前日
  function firstSetup(o) {
    const visit = isISO(o.visit) ? o.visit : '', rxDate = isISO(o.rxDate) ? o.rxDate : '', days = posInt(o.days);
    if (!visit) return { error: '初診日を入れてください。' };
    if (!rxDate) return { error: '最初の処方日を入れてください。' };
    if (rxDate < visit) return { error: '最初の処方日は初診日と同じか、後の日付にしてください。' };
    if (!days) return { error: '処方日数を入れてください。' };
    let stockEnd = '';
    if (o.stock === 'until') {
      if (!isISO(o.until)) return { error: '手元の薬が何日まであるかを入れてください。' };
      stockEnd = o.until;
    } else if (o.stock === 'days') {
      const n = Number(String(o.stockDays == null ? '' : o.stockDays).normalize('NFKC').trim());
      if (!(isFinite(n) && n >= 0 && Math.round(n) === n) || String(o.stockDays).trim() === '') return { error: '手元の薬の日数を入れてください。' };
      stockEnd = n ? addDays(visit, n) : visit;
    }
    const dayBefore = addDays(rxDate, -1);
    const zanEnd = stockEnd && stockEnd >= dayBefore ? stockEnd : dayBefore;
    return { firstVisit: visit, zanEnd, rxDate, days, stockEnd, short: !stockEnd || stockEnd < dayBefore, zanAfter: addDays(zanEnd, days) };
  }

  // 往診した日を記録（本日処方を記録・まとめて入力）。date に往診・処方したことにする
  //   { patient, log, next（次回往診日の目安）} か { error }
  function recordVisit(p0, date, nowStr, kind) {
    const days = posInt(p0.days);
    if (!days) return { error: '処方日数（基本）が入力されていません。' };
    const p = cloneP(startCum(p0, isISO(String(nowStr || '').slice(0, 10)) ? String(nowStr).slice(0, 10) : date));
    const eff = effDays(p);
    const first = !isISO(p.last);
    if (!first && date <= p.last) return { error: '前回処方日（' + fmtDate(p.last) + '）より後の日付にしてください。' };
    let zanEnd = '';
    if (isISO(p.zanEnd)) zanEnd = first ? p.zanEnd : addDays(p.zanEnd, prevActualDays(p));
    const log = logEntry(p, date, eff, zanEnd, first ? '初診' : (kind || '手動記録'), nowStr);
    addCum(p, log, eff);
    advance(p, date, eff, first ? '' : zanEnd);
    return { patient: p, log, next: isISO(p.manual[0]) ? p.manual[0] : addDays(date, visitInterval(p)) };
  }
  function recordToday(p0, today, nowStr) { return recordVisit(p0, today, nowStr, '手動記録'); }

  // まとめて入力: v の入れた項目だけを変える。visit（往診した日）があれば、項目を入れた後にその日を記録し、
  //   次回の往診日（手動）・次回の処方日数は記録した後の「次回」に入れる
  //   { patient, log } か { error }
  //   v.cr = { date, zan, memo }: 残薬調整で数え直す（項目を入れた後。date が空なら患者ごとの次回処方予定日、zan が空なら患者ごとにその処方で残薬が続く日）。logs は処方履歴
  //   → { patient, log, crLogs（数え直した日より後の処方履歴＝累積に足したもの）}
  function applyBulk(p0, v, nowStr, logs) {
    let p = cloneP(p0);
    ['last', 'zanEnd'].forEach((k) => { if (v[k]) p[k] = v[k]; });
    ['days', 'interval'].forEach((k) => { if (v[k]) p[k] = v[k]; });
    if (v.status) p.status = v.status;
    p = startCum(p, isISO(String(nowStr || '').slice(0, 10)) ? String(nowStr).slice(0, 10) : localToday());
    let log = null;
    if (v.visit) {
      const r = recordVisit(p, v.visit, nowStr, 'まとめて記録');
      if (r.error) return { error: r.error };
      p = r.patient; log = r.log;
    }
    if (v.m1) p.manual[0] = v.m1;
    if (v.d1) p.mdays[0] = v.d1;
    let crLogs = [];
    if (v.cr) {
      // 処方日が空なら、その患者の次回処方予定日（ほかの項目を入れた後）
      const d = isISO(v.cr.date) ? v.cr.date : calc(p).next;
      if (!isISO(d)) return { error: '次回処方予定日が無いので、残薬を調整した処方日がわかりません。' };
      const today = isISO(String(nowStr || '').slice(0, 10)) ? String(nowStr).slice(0, 10) : localToday();
      const rr = resetCum(p, { date: d, zan: v.cr.zan || zanAfterPresc(p, d), memo: v.cr.memo }, today, (logs || []).concat(log ? [log] : []));
      if (rr.error) return { error: rr.error };
      p = rr.patient;
      crLogs = rr.logs;
    }
    return { patient: p, log, crLogs };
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
      status: '在籍', memo: '', actDays: '', note: '', cumDays: '', cumSince: '', cumEdited: '',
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

  // ---------- 処方内容（定期処方・臨時処方） ----------
  // カルテからコピーした処方を読む。例:
  //   (1) アレジオン錠２０　２０ｍｇ<TAB>1T<TAB>1×1<TAB>夕食後
  //       <TAB><TAB><TAB>30日間          ← 直前のまとまり（日数の行より後の薬）の日数
  //   (10) ヘパリン類似物質外用泡状スプレー０．３％「ＰＰ」 (200g）<TAB>8本<TAB><TAB>週2回…   ← 日数なし（外用など）
  //   { items:[{ name, qty, usage, timing, days, times }], skipped:[読めなかった行] }
  const RX_DAYS = /^(\d+)\s*(日分|日間|日|週間分?|週分)$/;
  const RX_TIMES = /^(\d+)\s*回分$/;
  const RX_NUM = /^(?:\(\s*\d+\s*\)|\d+\s*[).、]|[①-⑳]|rp\.?\s*\d+\s*[:)．.]?|[・●○◆◇■□▪*＊※-](?!\d))\s*/i;
  // 空白1つで区切った処方（例「・レボセチリジン塩酸塩錠5mg「武田テバ」 1錠 1×1 就寝前 91日分」）用
  const RX_QTY = /^\d+(?:\.\d+)?(?:錠|T|C|カプセル|cap|tab|包|g|mg|μg|mL|ml|L|本|枚|個|袋|滴|瓶|キット|筒|管|噴霧|吸入|U|単位|シート|P|個分)$/i;
  const RX_USAGE = /^\d+\s*[×xX*]\s*\d+$/;
  // 1つの欄しか無い行を空白で分ける。薬剤名は「量」（1錠など）の手前まで（名前の中の「5mg」は量と見なさないよう、量が続くときは最後の量を使う）
  function splitBySpace(line) {
    const t = line.trim();
    const m = RX_NUM.exec(t);
    const pre = m ? m[0] : '';
    const tok = t.slice(pre.length).split(/\s+/).filter(Boolean);
    if (tok.length < 2) return null;
    const isPart = (c) => RX_USAGE.test(c) || rxCellDays(c) || RX_TIMES.test(c);
    let b = -1;
    for (let i = 1; i < tok.length; i++) {
      if (RX_QTY.test(tok[i]) && !(i + 1 < tok.length && RX_QTY.test(tok[i + 1]))) { b = i; break; }
      if (isPart(tok[i])) { b = i; break; }
    }
    if (b < 0) return null;
    return [pre + tok.slice(0, b).join(' ')].concat(tok.slice(b));
  }
  function rxCellDays(c) {
    const m = RX_DAYS.exec(c);
    if (!m) return 0;
    return /週/.test(m[2]) ? +m[1] * 7 : +m[1];
  }
  function parseRx(text) {
    const items = [], skipped = [];
    let group = [];
    String(text == null ? '' : text).split(/\r?\n/).forEach((raw) => {
      const line = raw.normalize('NFKC').replace(/　/g, ' ');
      if (!line.trim()) return;
      let cells = (line.includes('\t') ? line.split('\t') : line.trim().split(/\s{2,}/)).map((c) => c.trim()).filter(Boolean);
      if (!line.includes('\t') && cells.length === 1) cells = splitBySpace(cells[0]) || cells;
      // 日数・回数だけの行（まとまりの薬に当てる）
      if (cells.length === 1 && (rxCellDays(cells[0]) || RX_TIMES.test(cells[0]))) {
        const d = rxCellDays(cells[0]), t = RX_TIMES.exec(cells[0]);
        group.forEach((it) => { if (d && !it.days) it.days = d; if (t && !it.times) it.times = +t[1]; });
        group = [];
        return;
      }
      const first = cells[0] || '';
      const numbered = RX_NUM.test(first);
      const name = first.replace(RX_NUM, '').trim();
      if (!name || (!numbered && cells.length < 2)) { skipped.push(raw.trim()); return; }
      const it = { name, qty: '', usage: '', timing: '', days: '', times: '' };
      const rest = [];
      cells.slice(1).forEach((c) => {
        const d = rxCellDays(c), t = RX_TIMES.exec(c);
        if (d) it.days = d; else if (t) it.times = +t[1]; else rest.push(c);
      });
      // 量（1T・8本・500g など）→ 用法（1×1・3×1）→ 残りは服用時点・使い方
      if (rest.length && /^\d/.test(rest[0])) it.qty = rest.shift();
      if (rest.length && RX_USAGE.test(rest[0])) it.usage = rest.shift();
      it.timing = rest.join(' ');
      items.push(it);
      group.push(it);
    });
    return { items, skipped };
  }
  // ---- 入力表の補助（量の単位・用法の候補・服用時点の候補） ----
  // 量に数字だけを入れたときに付ける単位。薬価データの規格（例「5mg1錠」「1g」）→ 薬剤名（錠・カプセル）の順。わからなければ ''
  const UNIT_ABBR = { 錠: 'T', カプセル: 'C' };
  function qtyUnit(name, spec) {
    const sp = String(spec == null ? '' : spec).normalize('NFKC').trim();
    const m = sp.match(/(錠|カプセル|包|g|mL|個|枚|本|袋|管|瓶|キット|シート|滴|噴霧|吸入|筒)$/);
    if (m) return UNIT_ABBR[m[1]] || m[1];
    const nm = String(name == null ? '' : name).normalize('NFKC');
    if (/カプセル/.test(nm)) return 'C';
    if (/錠/.test(nm)) return 'T';
    return '';
  }
  // 量が数字だけなら単位を付ける（「1」→「1T」）。単位が入っていればそのまま
  function withUnit(qty, name, spec) {
    const q = String(qty == null ? '' : qty).normalize('NFKC').trim();
    if (!/^\d+(?:\.\d+)?$/.test(q)) return String(qty == null ? '' : qty);
    return q + qtyUnit(name, spec);
  }
  // 用法の候補（1日の回数×1回の量）。リストから選ぶほか、自由に入力もできる
  const USAGES = ['1×1', '2×1', '3×1', '4×1'];
  // 1日の回数ごとの服用時点の候補（持参薬管理と同じ並び）
  const TIMINGS = {
    1: ['朝食後', '昼食後', '夕食後', '就寝前', '朝食前', '昼食前', '夕食前', '起床時', '食間'],
    2: ['朝夕食後', '朝昼食後', '昼夕食後', '朝食後・就寝前', '夕食後・就寝前', '朝夕食前', '朝夕食間'],
    3: ['毎食後', '毎食前', '毎食間', '朝夕食後・就寝前', '朝昼食後・就寝前'],
    4: ['毎食後・就寝前', '毎食前・就寝前'],
  };
  // 用法（1×1 など）から1日の回数。わからなければ 0
  function usageTimes(usage) {
    const s = String(usage == null ? '' : usage).normalize('NFKC').replace(/\s/g, '');
    let m = s.match(/^(\d+)[×xX*]\d+/) || s.match(/^分(\d+)$/) || s.match(/^1日(\d+)回/);
    return m ? Number(m[1]) : 0;
  }
  // 服用時点の1日の中での早さ（並べ替え用）。わからなければ 99
  function timingOrder(timing) {
    const s = String(timing == null ? '' : timing).normalize('NFKC').replace(/\s/g, '');
    if (!s) return 99;
    const keys = [['起床', 0], ['毎食前', 1], ['毎食直前', 1], ['毎食後', 2], ['毎食直後', 2], ['毎食間', 2.5], ['朝食前', 1], ['朝', 2],
      ['昼食前', 3], ['昼', 4], ['夕食前', 5], ['夕', 6], ['就寝', 7], ['寝る前', 7], ['食間', 8]];
    let best = 99;
    keys.forEach(([k, v]) => { if (s.startsWith(k) && v < best) best = v; });
    if (best === 99) keys.forEach(([k, v]) => { if (s.includes(k) && v < best) best = v; });
    return best;
  }
  // 外用薬らしいか（薬剤名・用法・使い方から）
  const EXTERNAL_RE = /軟膏|クリーム|ローション|ゲル|ゼリー|テープ|パップ|貼付|湿布|プラスター|パッチ|点眼|眼軟膏|点鼻|点耳|吸入|エアゾール|スプレー|坐剤|坐薬|膣錠|外用|塗布|塗る|貼る|うがい|含嗽|トローチ|口腔用|浣腸|挿入|噴霧/;
  function isExternalItem(it) {
    return EXTERNAL_RE.test([it.name, it.usage, it.timing].map((x) => String(x == null ? '' : x).normalize('NFKC')).join(' '));
  }
  // 頓用らしいか（回分がある、または用法・使い方に「頓用」「○○時」）
  function isPrnItem(it) {
    if (posInt(it.times)) return true;
    const s = [it.usage, it.timing].map((x) => String(x == null ? '' : x).normalize('NFKC').replace(/\s/g, '')).join(' ');
    // 「就寝時」「起床時」「食事時」などの服用時点や「10時、13時」のような時刻は頓用にしない
    return /頓用|頓服|必要時|とき/.test(s) || /(?<!\d|就寝|起床|食事|食|寝る)時(に|$|\s)/.test(s);
  }
  // 並べる順の大きなまとまり: 内服（1日の回数 1〜）→ 頓用（100）→ 用法の分からない薬（150）→ 外用（200）
  function rxGroupOrder(it) {
    if (isExternalItem(it)) return 200;
    const n = usageTimes(it.usage);
    if (n && !isPrnItem(it)) return n;
    return isPrnItem(it) ? 100 : 150;
  }
  // 処方の薬を用法の順（1×1 → 2×1 → 3×1 → 4×1 → 頓用 → 外用）に並べる。
  // 同じ用法の中は服用時点の早い順（朝 → 昼 → 夕 → 就寝前）、それも同じなら元の順のまま。
  // desc が true なら内服だけ逆の順（4×1 → 3×1 → 2×1 → 1×1 → 頓用 → 外用。利用者の指定。同じ用法の中は朝 → 就寝前のまま）
  function sortRxItems(items, desc) {
    const n = (it) => { const g = rxGroupOrder(it); return desc && g < 100 ? 100 - g : g; };
    return (items || []).map((it, i) => ({ it, i })).sort((a, b) =>
      n(a.it) - n(b.it) || timingOrder(a.it.timing) - timingOrder(b.it.timing) || a.i - b.i).map((x) => x.it);
  }
  function timingsFor(usage) {
    const n = usageTimes(usage);
    return TIMINGS[n] ? TIMINGS[n].slice() : [].concat(TIMINGS[1], TIMINGS[2], TIMINGS[3], TIMINGS[4]);
  }

  // 1行の表示（1T 1×1 夕食後 30日間）
  function rxLine(it) {
    return [it.qty, it.usage, it.timing, it.days ? it.days + '日間' : '', it.times ? it.times + '回分' : ''].filter(Boolean).join(' ');
  }
  // 臨時処方の薬がいつまであるか（開始日を1日目として数える。日数の無い薬は ''）
  // 薬ごとの使用開始日（it.start。無ければ処方の開始日）。お守り（it.omamori）は使うときだけなので「いつまで」を出さない
  function itemStart(start, it) { return it && isISO(it.start) ? it.start : start; }
  function rxEnd(start, it) {
    if (!it || it.omamori) return '';
    const s0 = itemStart(start, it);
    return isISO(s0) && posInt(it.days) ? addDays(s0, posInt(it.days) - 1) : '';
  }
  // 臨時処方1回分の状態: { end（いちばん遅い日）, state: 'active'|'soon'|'ended'|'open'（日数の無い薬だけ）, left（あと何日） }
  //   done（終了にした）なら ended。soon は残り3日以内
  //   お守りの薬を含む処方は、ほかの薬が終わっても終わった処方にしない（state 'omamori'。「終了にする」を押せば ended）
  function tempState(t, today) {
    const items = t.items || [];
    const omamori = items.some((it) => it && it.omamori);
    const ends = items.map((it) => rxEnd(t.start, it)).filter(Boolean).sort();
    const end = ends.length ? ends[ends.length - 1] : '';
    if (t.done) return { end, state: 'ended', left: 0, omamori };
    const left = end ? diffDays(end, today) + 1 : '';
    if (omamori && (!end || left <= 0)) return { end, state: 'omamori', left: end ? 0 : '', omamori };
    if (!end) return { end, state: 'open', left: '', omamori };
    return { end, state: left <= 0 ? 'ended' : left <= 3 ? 'soon' : 'active', left: Math.max(0, left), omamori };
  }
  // 定期処方の日数が処方管理の「処方日数（基本）」と違うか（日数の無い薬は比べない）。違う日数の一覧
  function regularDaysDiff(items, days) {
    const base = posInt(days);
    const ds = Array.from(new Set((items || []).filter((it) => !it.omamori).map((it) => posInt(it.days)).filter(Boolean)));
    return base ? ds.filter((d) => d !== base) : [];
  }
  // ---------- 薬剤在庫管理のお守り薬（abx-stock-control-v1 を読むだけ。記録は薬剤在庫管理にだけある） ----------
  const keyNorm = (v) => String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, '');
  const drugKey = (v) => keyNorm(v).toLowerCase();
  function isoOf(v) {
    const m = String(v == null ? '' : v).normalize('NFKC').match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    return m ? m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]) : '';
  }
  // 患者の在庫中のお守り薬: [{ s（在庫の記録）, byName（ID が無く氏名で照合）, used（使用開始日の一覧。新しい順） }]
  //   ID のある記録は ID だけで照合、ID の無い記録は氏名で照合。使用済・廃棄・削除したものは出さない
  function stockOmamori(stockDb, p) {
    if (!stockDb || !Array.isArray(stockDb.stocks) || !p) return [];
    const pid = keyNorm(p.id), pname = keyNorm(p.name);
    const usages = Array.isArray(stockDb.usages) ? stockDb.usages : [];
    return stockDb.stocks.filter((s) => s && s.state === '在庫' && (s.patientId ? keyNorm(s.patientId) === pid : pname && keyNorm(s.patientName) === pname))
      .map((s) => ({
        s, byName: !s.patientId,
        used: usages.filter((u) => u && u.stockId === s.id && u.kind !== 'removed' && u.startDate).map((u) => isoOf(u.startDate)).filter(Boolean).sort().reverse(),
      }))
      .sort((a, b) => String(isoOf(b.s.prescribedDate)).localeCompare(String(isoOf(a.s.prescribedDate))));
  }
  // 処方内容に入れようとしている薬のうち、薬剤在庫管理に同じ日・同じ薬剤名のお守り薬があるもの [{ name, date, stock }]
  //   date は処方の日（臨時処方の開始日・定期処方を登録する日）。薬ごとの使用開始日ではなく処方の日で比べる
  function stockDupes(list, items, date) {
    const d = isoOf(date);
    if (!d) return [];
    const out = [];
    (items || []).forEach((it) => {
      const k = drugKey(it && it.name);
      if (!k) return;
      const hit = (list || []).find((o) => isoOf(o.s.prescribedDate) === d && drugKey(o.s.drugName) === k);
      if (hit) out.push({ name: it.name, date: d, stock: hit.s });
    });
    return out;
  }
  // URL として開いてよいか（http/https のみ。前後の空白・全角は直す。空は ''、使えないものは null）
  function safeUrl(u) {
    const t = String(u == null ? '' : u).normalize('NFKC').trim();
    if (!t) return '';
    return /^https?:\/\/[^\s"'<>]+$/i.test(t) ? t : null;
  }
  const OTC_KINDS = { otc: 'OTC医薬品', food: '健康食品・サプリ', other: 'その他' };
  function rxOf(p) {
    const r = p && p.rx && typeof p.rx === 'object' ? p.rx : {};
    return {
      regular: r.regular && Array.isArray(r.regular.items) ? r.regular : null,     // { items, since（登録した日） }
      regHistory: Array.isArray(r.regHistory) ? r.regHistory : [],                  // [{ items, since, until }]（新しい順）
      temp: Array.isArray(r.temp) ? r.temp : [],                                    // [{ id, start, items, done, memo, created }]
      other: Array.isArray(r.other) ? r.other.filter((x) => x && Array.isArray(x.items)) : [],  // 他院処方 [{ id, clinic, memo, items, created, updated }]（処方日なし）
      otc: Array.isArray(r.otc) ? r.otc.filter((x) => x && x.name) : [],             // OTC・健康食品 [{ id, kind:'otc'|'food'|'other', name, url, memo, created }]
    };
  }
  // 続いている臨時処方（終わっていないもの）のうち、いちばん遅い「いつまで」
  //   { end, temp（お守り以外で続いている臨時処方がある）, omamori（お守りがある） }
  function activeTempEnd(p, today) {
    let end = '', any = false, temp = false, omamori = false;
    rxOf(p).temp.forEach((t) => {
      const s = tempState(t, today);
      if (s.state === 'ended') return;
      any = true;
      if (s.omamori) omamori = true;
      if (s.state !== 'omamori' && (t.items || []).some((it) => it && !it.omamori)) {
        temp = true;
        if (s.end > end) end = s.end;
      }
    });
    return any ? { end, temp, omamori } : null;
  }

  // ---------- 印刷用 ----------
  // 1人の往診予定（to まで）。在籍で処方日数があり、前回往診日か次回の手動の日付がある患者だけ。
  //   最初の3回は plan（手動の日付・その回だけの日数）、それより先は往診間隔ごと・基本の日数。
  //   [{ date, days, prev, zanBefore, special, cyc }]（zanBefore＝その往診の前の残薬最終日）
  function projectVisits(p, to) {
    const days = posInt(p.days);
    if (!isActive(p) || !days || !(isISO(p.last) || isISO(manualOf(p)[0]))) return [];
    const itv = visitInterval(p) || days;
    const r = plan(p);
    const out = [];
    let prev = isISO(p.last) ? p.last : '', zan = '', date = r[0].date;
    for (let k = 0; k < 1000 && isISO(date) && date <= to; k++) {
      const row = k < 3 ? r[k] : null;
      const d = row ? row.days : days;
      const zb = row ? row.zanBefore : zan;
      out.push({ date, days: d, prev, zanBefore: zb, special: !!(row && row.special), cyc: k });
      zan = zb && d ? addDays(zb, d) : '';
      prev = date;
      const nx = k + 1 < 3 ? r[k + 1].date : addDays(date, itv);
      date = isISO(nx) && nx > date ? nx : addDays(date, itv);
    }
    return out;
  }
  // 施設の並び順と略称（設定の順。無い施設は 999 番・グループホーム名）
  function facilityIndex(facilities) {
    const m = new Map();
    (facilities || []).forEach((f, i) => {
      const k = facilityKey(f.gh);
      if (k && !m.has(k)) m.set(k, { order: i, label: String(f.abbr || '').trim() || String(f.gh).trim() });
    });
    return m;
  }
  function facInfo(gh, idx) {
    const k = facilityKey(gh);
    if (!k) return null;
    return idx.get(k) || { order: 999, label: String(gh).trim() };
  }
  // 並べ替えの鍵: 個人宅（ふりがな順）→ 施設（設定の順 → ふりがな順）
  function sortKey(p, idx) {
    const f = facInfo(p.gh, idx);
    const nm = String(p.name || p.id || '');
    return f ? '1\t' + String(f.order).padStart(3, '0') + facilityKey(p.gh) + '\t' + kanaKey(p) + '\t' + nm
      : '0\t' + kanaKey(p) + '\t' + nm;
  }
  // from〜to の日ごとの往診予定（週間一覧・詳細一覧）
  //   { 'YYYY-MM-DD': { count, groups:[{ gh, label, items:[{ p, name, days, prev, zanBefore, special, memo, note }] }] } }
  //   gh が '' のグループは個人宅（先頭）
  function visitsByDay(patients, facilities, from, to) {
    const idx = facilityIndex(facilities);
    const out = {};
    for (let d = from; d <= to; d = addDays(d, 1)) out[d] = { count: 0, groups: [], _e: [] };
    (patients || []).forEach((p) => {
      projectVisits(p, to).forEach((v) => {
        if (v.date < from || !out[v.date]) return;
        out[v.date]._e.push({ key: sortKey(p, idx), p, name: String(p.name || p.id || ''), days: v.days, prev: v.prev,
          zanBefore: v.zanBefore, special: v.special, memo: String(p.memo || '').trim(), note: String(p.note || '').trim() });
      });
    });
    Object.keys(out).forEach((d) => {
      const day = out[d];
      day._e.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      day._e.forEach((e) => {
        const f = facInfo(e.p.gh, idx);
        const gk = f ? facilityKey(e.p.gh) : '';
        let g = day.groups[day.groups.length - 1];
        if (!g || g.key !== gk) { g = { key: gk, gh: f ? String(e.p.gh).trim() : '', label: f ? f.label : '', items: [] }; day.groups.push(g); }
        delete e.key;
        g.items.push(e);
      });
      day.count = day._e.length;
      delete day._e;
    });
    return out;
  }
  // 週間一覧の名前の付記（備考が （ か ( で始まるときはそのまま）
  function withNote(name, note) {
    const n = String(note || '').trim();
    if (!n) return name;
    return name + (/^[（(]/.test(n) ? n : '（' + n + '）');
  }

  // 月間カレンダー（担当薬局ごと）
  const NO_PHARM = '（薬局未設定）';
  function monthStart(iso) { return iso.slice(0, 7) + '-01'; }
  function monthEnd(iso) { const d = new Date(parseISO(monthStart(iso))); return toISO(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)); }
  //   ym: 'YYYY-MM'。{ start, end, weeks:[[7日]], pharmacies:{ 名前: { count, days:{ iso:[{ text, fac }] } } }, list:[登録のある薬局] }
  //   ① 処方履歴の往診日（前回往診日を実際の日に直したときに残る1件古い予定日は除く）
  //   ② 前回往診日 ③ この先の予定（在籍のみ）。同じ患者・同じ日は1回。施設の患者は＜略称＞1行にまとめる。
  function calendarData(patients, log, facilities, ym) {
    const start = ym + '-01', end = monthEnd(start);
    const idx = facilityIndex(facilities);
    const byId = new Map();
    (patients || []).forEach((p) => { const id = normId(p.id); if (id && !byId.has(id)) byId.set(id, p); });
    // 1件古いまま残った履歴（処方日数が14日以上・前回往診日と1〜6日ずれ・いちばん近い1件。同じ日の履歴があれば除かない）
    const best = new Map(), stale = new Map(), exact = new Set();
    (log || []).forEach((l, i) => {
      const id = normId(l.id), p = byId.get(id);
      if (!p || !isISO(l.presc) || !isISO(p.last) || !posInt(p.days) || visitInterval(p) < 14) return;
      const dd = Math.abs(diffDays(l.presc, p.last));
      if (dd === 0) exact.add(id);
      else if (dd <= 6 && (!best.has(id) || dd < best.get(id))) { best.set(id, dd); stale.set(id, i); }
    });
    const seen = new Set(), facSeen = new Set(), ph = {};
    const add = (p, d) => {
      if (!isISO(d) || d < start || d > end) return;
      const id = normId(p.id);
      if (!id || seen.has(id + '|' + d)) return;
      seen.add(id + '|' + d);
      const name = String(p.pharmacy || '').trim() || NO_PHARM;
      const P = ph[name] || (ph[name] = { count: 0, days: {} });
      P.count++;
      const list = P.days[d] || (P.days[d] = []);
      const f = facInfo(p.gh, idx);
      if (f) {
        const fk = name + '|' + d + '|' + facilityKey(p.gh);
        if (facSeen.has(fk)) return;
        facSeen.add(fk);
        list.push({ key: '1\t' + String(f.order).padStart(3, '0') + facilityKey(p.gh), text: '＜' + f.label + '＞', fac: true });
      } else {
        const nm = String(p.name || p.id);
        list.push({ key: '0\t' + kanaKey(p) + '\t' + nm, text: nm, fac: false });
      }
    };
    (log || []).forEach((l, i) => {
      const id = normId(l.id), p = byId.get(id);
      if (!p || !isISO(l.presc)) return;
      if (stale.get(id) === i && !exact.has(id)) return;
      add(p, l.presc);
    });
    (patients || []).forEach((p) => {
      if (isISO(p.last)) add(p, p.last);
      projectVisits(p, end).forEach((v) => add(p, v.date));
    });
    Object.keys(ph).forEach((n) => Object.keys(ph[n].days).forEach((d) => {
      ph[n].days[d].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      ph[n].days[d].forEach((x) => delete x.key);
    }));
    const wd = new Date(parseISO(start)).getUTCDay();
    const gs = addDays(start, -((wd + 6) % 7));
    const weeks = [];
    for (let w = gs; w <= end; w = addDays(w, 7)) weeks.push([0, 1, 2, 3, 4, 5, 6].map((i) => addDays(w, i)));
    return { start, end, weeks, pharmacies: ph };
  }
  // その日のマスに要る行数（患者名は2人で1行、＜施設＞は1つで1行）
  function dayRows(lines) {
    const np = (lines || []).filter((x) => !x.fac).length, nf = (lines || []).length - np;
    return Math.ceil(np / 2) + nf;
  }

  // FAX用紙・施設残薬一覧・往診日程
  function facName(f) { return String(f.name || '').trim() || String(f.gh || '').trim(); }
  //   FAX用紙: FAX にチェックがあり、全体往診日（締切・FAX日）が決まる施設。
  //   「から」= 作成日の翌々月1日、「まで」= 次回処方時の残薬（「から」の月の末日まで）
  function faxSheets(facilities, patients, today, holidays) {
    const from = addDays(monthEnd(addDays(monthEnd(today), 1)), 1);
    const fromEnd = monthEnd(from);
    const sheets = [], skipped = [];
    (facilities || []).forEach((f) => {
      if (!f.fax || !facName(f)) return;
      const c = facilityCalc(f, patients, today, holidays);
      if (!c.faxDay || !c.shime) { skipped.push(facName(f)); return; }
      sheets.push({ atena: String(f.atena || '').trim() || facName(f), faxDay: c.faxDay, shime: c.shime, from,
        to: c.zanNext ? (c.zanNext > fromEnd ? fromEnd : c.zanNext) : '' });
    });
    return { sheets, skipped };
  }
  //   施設残薬一覧: 残薬日がある施設（名前はグループホーム名）
  function facilityZanList(facilities, patients, today, holidays) {
    const rows = [];
    let skipped = 0;
    (facilities || []).forEach((f) => {
      if (!facName(f)) return;
      const c = facilityCalc(f, patients, today, holidays);
      if (c.zan) rows.push({ name: String(f.gh || '').trim() || facName(f), zan: c.zan });
      else skipped++;
    });
    return { rows, skipped };
  }
  //   往診日程: FAX にチェックがある施設
  function visitSchedule(facilities, patients, today, holidays) {
    return (facilities || []).filter((f) => f.fax && facName(f)).map((f) => {
      const c = facilityCalc(f, patients, today, holidays);
      return { name: String(f.atena || '').trim() || facName(f), tel: String(f.tel || '').trim(), faxNo: String(f.faxNo || '').trim(),
        visit: c.visit, shime: c.shime, faxDay: c.faxDay, nextReg: c.nextReg };
    });
  }

  const api = {
    DAY, STATUSES, DAYS_CHOICES, YEAR_BUMP_DAYS,
    toISO, parseISO, isISO, addDays, diffDays, localToday, dateFromInput, weekday, fmtDate, fmtShort, excelDate, excelDateTime, posInt,
    autoInterval, visitInterval, isActive, manualOf, mdaysOf, effDays, prevActualDays, plan, calc, flags, shiftManual, firstSetup, rollForward, recordVisit, recordToday, applyBulk, bumpYear,
    majorityDate, cumStarted, startCum, startCumZero, setCum, removeCum, cumCounts, resetCum, undoCumReset, zanAfterPresc,
    majorityDate, prevWorkday, facilityKey, facilityCalc,
    normId, normName, isExcludedPatient, ghFromAddress, resolveGh, parseMasterRows, syncWithMaster, newPatient, masterCheck,
    searchNorm, matches, kanaKey, parseWorkbook, newFacility,
    parseRx, qtyUnit, withUnit, USAGES, TIMINGS, usageTimes, timingsFor, timingOrder, sortRxItems, isExternalItem, isPrnItem, rxLine, rxEnd, tempState, regularDaysDiff, rxOf, activeTempEnd, itemStart, stockOmamori, stockDupes, safeUrl, OTC_KINDS,
    projectVisits, facilityIndex, visitsByDay, withNote, NO_PHARM, monthStart, monthEnd, calendarData, dayRows, faxSheets, facilityZanList, visitSchedule,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ShohoLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
