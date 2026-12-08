/* 腹膜透析管理: 画面に依存しない計算（ブラウザでは window.PdLogic、テストでは require で使う） */
(function (root) {
  'use strict';

  const DAY = 864e5;

  // 'YYYY-MM-DD' → その日の 0時（ローカル時刻）の時刻値。読めなければ null
  function parseISO(s) {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const d = new Date(+m[1], m[2] - 1, +m[3]);
    return d.getMonth() === m[2] - 1 ? d.getTime() : null;
  }

  function toISO(t) {
    const d = new Date(t);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function fmtDate(s) {
    const t = typeof s === 'number' ? s : parseISO(s);
    if (t == null) return '';
    const d = new Date(t);
    return d.getFullYear() + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getDate()).padStart(2, '0');
  }

  // 日付の入力欄の文字 → 'YYYY-MM-DD'。読めなければ null
  // 2026/12/1・2026-12-01・2026.12.1・20261201・2026年12月1日・12/1（今年）に対応
  function dateFromInput(s, nowT) {
    const t = String(s == null ? '' : s).normalize('NFKC').trim().replace(/\s+/g, '');
    if (!t) return null;
    let y, m, d, mm;
    if ((mm = t.match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/))) [, y, m, d] = mm;
    else if ((mm = t.match(/^(\d{4})(\d{2})(\d{2})$/))) [, y, m, d] = mm;
    else if ((mm = t.match(/^(\d{1,2})[\/\-.月](\d{1,2})日?$/))) { y = new Date(nowT == null ? Date.now() : nowT).getFullYear(); [, m, d] = mm; }
    else return null;
    const iso = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    return parseISO(iso) == null ? null : iso;
  }

  // 入力欄の数値（全角・カンマ可）。空欄や読めないときは null
  function num(v) {
    const s = String(v == null ? '' : v).normalize('NFKC').replace(/,/g, '').trim();
    if (s === '') return null;
    const n = Number(s);
    return isFinite(n) ? n : null;
  }

  // ---- 初期体重 ----
  // history: [{ date:'YYYY-MM-DD', kg }]（何回変更してもよい）。日付順に並べて返す
  function sortedWeights(history) {
    return (history || []).filter((h) => parseISO(h.date) != null && num(h.kg) != null)
      .slice().sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  }

  // その日に使う初期体重（その日以前で最も新しいもの）。最初の登録日より前なら null
  function initialWeightAt(history, date) {
    let cur = null;
    sortedWeights(history).forEach((h) => { if (h.date <= date) cur = h; });
    return cur;
  }

  // グラフに引く初期体重の線: [{ t0, t1, kg }]（変更があれば段になる）。期間 [from, to] の中だけ
  function weightSegments(history, from, to) {
    const list = sortedWeights(history);
    const segs = [];
    list.forEach((h, i) => {
      const s = parseISO(h.date);
      const e = i + 1 < list.length ? parseISO(list[i + 1].date) : Infinity;
      const t0 = Math.max(s, from), t1 = Math.min(e, to);
      if (t1 >= t0) segs.push({ t0, t1, kg: num(h.kg), date: h.date });
    });
    return segs;
  }

  // ---- 記録の抜け ----
  // 最初の記録日から最新の記録日までで、記録が1件もない日（'YYYY-MM-DD' の古い順）。透析休みの記録がある日は抜けではない
  function missingDates(records) {
    const have = new Set((records || []).map((r) => r.date).filter((d) => parseISO(d) != null));
    if (have.size < 2) return [];
    const ts = Array.from(have).map(parseISO).sort((a, b) => a - b);
    const out = [];
    for (let t = ts[0]; t <= ts[ts.length - 1]; t = new Date(new Date(t).getFullYear(), new Date(t).getMonth(), new Date(t).getDate() + 1).getTime()) {
      const iso = toISO(t);
      if (!have.has(iso)) out.push(iso);
    }
    return out;
  }

  // ---- 記録の絞り込み・並べ替え ----
  // 数値で比べる項目。diff は「その日の初期体重との差」
  const FILTER_KEYS = ['drain', 'uf', 'weight', 'diff', 'sbp', 'dbp'];
  function weekdayOf(iso) { const t = parseISO(iso); return t == null ? null : new Date(t).getDay(); }
  function fieldValue(r, key, history) {
    if (key === 'diff') {
      const iw = r.weight != null ? initialWeightAt(history, r.date) : null;
      return iw ? Math.round((r.weight - num(iw.kg)) * 100) / 100 : null;
    }
    return r[key] == null ? null : r[key];
  }
  // filter: { wd: [0-6 の曜日]（空ならすべて）, off: '' | 'only' | 'exclude', ranges: { drain: { min, max }, ... } }
  // 範囲を指定した項目に値が無い記録（透析休みの日の排液など）は表示しない
  function filterRecords(records, filter, history) {
    const f = filter || {};
    const wd = f.wd && f.wd.length ? new Set(f.wd) : null;
    const ranges = f.ranges || {};
    return (records || []).filter((r) => {
      if (wd && !wd.has(weekdayOf(r.date))) return false;
      if (f.off === 'only' && !r.off) return false;
      if (f.off === 'exclude' && r.off) return false;
      return FILTER_KEYS.every((k) => {
        const rg = ranges[k] || {};
        const lo = num(rg.min), hi = num(rg.max);
        if (lo == null && hi == null) return true;
        const v = fieldValue(r, k, history);
        if (v == null) return false;
        return (lo == null || v >= lo) && (hi == null || v <= hi);
      });
    });
  }
  function filterActive(filter) {
    const f = filter || {};
    if (f.wd && f.wd.length) return true;
    if (f.off) return true;
    return FILTER_KEYS.some((k) => { const rg = (f.ranges || {})[k] || {}; return num(rg.min) != null || num(rg.max) != null; });
  }
  // 並べ替え。key が空なら報告日の新しい順。値の無いものは、どちらの向きでも最後
  function sortRecords(records, key, dir, history) {
    const list = (records || []).slice();
    const byDateDesc = (a, b) => b.date.localeCompare(a.date) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    if (!key) return list.sort(byDateDesc);
    const d = dir === -1 ? -1 : 1;
    return list.sort((a, b) => {
      if (key === 'date') return d * a.date.localeCompare(b.date) || byDateDesc(a, b);
      const x = fieldValue(a, key, history), y = fieldValue(b, key, history);
      if (x == null || y == null) return x == null && y == null ? byDateDesc(a, b) : x == null ? 1 : -1;
      return d * (x - y) || byDateDesc(a, b);
    });
  }

  // ---- グラフの目盛り ----
  // きりのよい目盛り（おおよそ count 本）
  // 目盛り。minStep を渡すと、目盛りの間隔をそれより細かくしない（例: 小数第2位までの値なら 0.01）
  function niceTicks(min, max, count, minStep) {
    if (!(isFinite(min) && isFinite(max))) return { min: 0, max: 1, step: 1, ticks: [0, 1] };
    if (min === max) { const pad = Math.abs(min) * 0.05 || 1; min -= pad; max += pad; }
    const raw = (max - min) / Math.max(1, count || 5);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / mag;
    // 2.5 刻みは 1 未満の桁では使わない（0.025 のように桁が増えるため）
    let step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 && mag >= 1 ? 2.5 : f <= 5 ? 5 : 10) * mag;
    if (minStep > 0 && step < minStep) step = minStep;
    const lo = Math.floor(min / step + 1e-9) * step;
    const hi = Math.ceil(max / step - 1e-9) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step);
    return { min: lo, max: hi, step, ticks };
  }

  // 日付の目盛り（1日・2日・…・1か月・3か月 などの区切りで、おおよそ count 本）
  function timeTicks(t0, t1, count) {
    const span = (t1 - t0) / DAY;
    const want = Math.max(1, count || 6);
    const dayOpts = [1, 2, 3, 7, 14];
    for (const d of dayOpts) {
      if (span / d <= want) {
        const out = [];
        let t = new Date(t0); t.setHours(0, 0, 0, 0);
        let x = t.getTime();
        if (x < t0) x += DAY;
        for (; x <= t1; x += d * DAY) out.push(x);
        return out;
      }
    }
    const monOpts = [1, 2, 3, 6, 12, 24];
    for (const mo of monOpts) {
      if (span / (30.4 * mo) <= want || mo === 24) {
        const out = [];
        const s = new Date(t0);
        let d = new Date(s.getFullYear(), s.getMonth(), 1);
        if (d.getTime() < t0) d = new Date(s.getFullYear(), s.getMonth() + 1, 1);
        while (d.getMonth() % mo !== 0) d = new Date(d.getFullYear(), d.getMonth() + 1, 1);
        for (; d.getTime() <= t1; d = new Date(d.getFullYear(), d.getMonth() + mo, 1)) out.push(d.getTime());
        return out;
      }
    }
    return [t0, t1];
  }

  // 期間の絞り込み: 'all' | '1m' | '3m' | '6m' | '1y'。基準は最新の記録日（記録がなければ今日）
  function rangeStart(range, latest) {
    const days = { '7d': 7, '14d': 14 }[range];
    if (days) return latest - (days - 1) * DAY;   // 最新の日を含めて7日・14日
    const months = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 }[range];
    if (!months) return -Infinity;
    const d = new Date(latest);
    return new Date(d.getFullYear(), d.getMonth() - months, d.getDate()).getTime();
  }

  // ---- 透析液 ----
  // PMDA の医療用医薬品の添付文書等の一覧（YJコード）。薬価基準コードと YJコードが同じ品目はこのリンクで開ける
  function pmdaUrl(code) {
    const c = String(code || '').trim();
    return /^[0-9A-Z]{12}$/i.test(c) ? 'https://www.pmda.go.jp/PmdaSearch/rdSearch/02/' + c.toUpperCase() + '?user=1' : '';
  }

  // 規格（例: 2L1袋、1.5L1袋(排液用バッグ付)、5L1袋）から1袋の液量（L）。読めなければ null
  function bagLiters(spec) {
    const m = String(spec || '').normalize('NFKC').match(/^(\d+(?:\.\d+)?)\s*(L|mL)\s*1\s*袋/i);
    if (!m) return null;
    return /^ml$/i.test(m[2]) ? Number(m[1]) / 1000 : Number(m[1]);
  }

  // 1日の使用量の表示（例: 「1日 4袋（8L）」）。未入力なら ''
  function dailyText(d) {
    const q = num(d.dailyQty);
    if (q == null) return '';
    const unit = d.dailyUnit || '袋';
    const L = unit === '袋' ? bagLiters(d.spec) : null;
    const total = L != null ? Math.round(q * L * 100) / 100 : null;
    return '1日 ' + q + unit + (total != null ? '（' + total + 'L）' : '');
  }

  // ---- 透析液のメニューの履歴 ----
  // 前の日（'YYYY-MM-DD'）
  function dayBefore(iso) {
    const t = parseISO(iso);
    if (t == null) return '';
    const d = new Date(t);
    return toISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime());
  }
  // 期間の日数（両端を含む）。どちらか不明なら null
  function spanDays(from, to) {
    const a = parseISO(from), b = parseISO(to);
    return a == null || b == null ? null : Math.round((b - a) / DAY) + 1;
  }
  // 記録用にメニューの中身だけを写す
  function menuItems(dialysates) {
    return (dialysates || []).map((d) => ({ code: d.code || '', name: d.name || '', spec: d.spec || '', dailyQty: d.dailyQty || '', dailyUnit: d.dailyUnit || '袋', memo: d.memo || '' }));
  }
  // 2つのメニューが同じか（並び順は問わない。リンクは比べない）
  function sameMenu(a, b) {
    const key = (list) => menuItems(list).map((x) => [x.code, x.name, x.spec, x.dailyQty, x.dailyUnit, x.memo].join('|')).sort().join('#');
    return key(a) === key(b);
  }

  // 貼り付けたリンクが PMDA のものか（http/https 以外は使わない）
  function safeLink(url) {
    const s = String(url || '').trim();
    return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
  }

  function searchNorm(s) {
    let o = '';
    for (const ch of String(s || '').normalize('NFKC').toLowerCase()) {
      const c = ch.charCodeAt(0);
      if (c >= 0x30a1 && c <= 0x30f6) o += String.fromCharCode(c - 0x60); // カタカナ → ひらがな
      else if (!/[\s・\-ー]/.test(ch)) o += ch;
    }
    return o;
  }

  // 透析液の検索（空白区切りの語をすべて含むもの）。ひらがな／カタカナ、全角／半角の違いは無視
  function searchDialysates(list, q) {
    const terms = String(q || '').normalize('NFKC').split(/\s+/).map(searchNorm).filter(Boolean);
    if (!terms.length) return list.slice();
    return list.filter((d) => {
      const hay = searchNorm([d.name, d.spec, d.maker, d.ing].join(' '));
      return terms.every((t) => hay.includes(t));
    });
  }

  // ---- 患者マスタ（Excel） ----
  // 見出しの言い方の違いを吸収する（他のアプリと同じ）
  const MASTER_ALIASES = {
    id: ['id', '患者id', '患者番号', 'カルテ番号', '患者コード', '診察券番号'],
    name: ['名前', '患者名', '氏名', '患者氏名'],
    kana: ['ふりがな', 'フリガナ', 'カナ', '患者カナ', '氏名カナ', 'カナ氏名', '患者名カナ', 'よみがな'],
  };
  function normHeader(h) {
    return String(h == null ? '' : h).normalize('NFKC').replace(/[\s()（）]/g, '').toLowerCase();
  }
  // 患者マスタから除外する患者（業務アプリまとめ版の運用ルール）: ID に「WA」、名前に「[亘]」【亘】(亘) など
  function isExcludedPatient(id, name) {
    const n = (s) => String(s == null ? '' : s).normalize('NFKC').toUpperCase();
    return n(id).includes('WA') || /[\[【(]\s*亘\s*[\]】)]/.test(n(name));
  }
  // rows: シートの行（配列の配列）。見出しの行は先頭10行から探す。{ list:[{id,name,kana}], excluded, headerRow } か { error }
  function parseMasterRows(rows) {
    let hr = -1, col = null;
    for (let r = 0; r < Math.min(10, rows.length); r++) {
      const c = {};
      (rows[r] || []).forEach((h, i) => {
        const n = normHeader(h);
        Object.keys(MASTER_ALIASES).forEach((k) => {
          if (c[k] == null && MASTER_ALIASES[k].some((a) => normHeader(a) === n)) c[k] = i;
        });
      });
      if (c.name != null) { hr = r; col = c; break; }
    }
    if (hr < 0) return { error: '「名前」（患者名・氏名）の見出しが見つかりません。' };
    const out = [], seen = new Set();
    let excluded = 0;
    for (let r = hr + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const cell = (k) => (col[k] == null ? '' : String(row[col[k]] == null ? '' : row[col[k]]).trim());
      const name = cell('name');
      if (!name) continue;
      const id = cell('id');
      if (isExcludedPatient(id, name)) { excluded++; continue; }
      const key = id + '|' + name;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id, name, kana: cell('kana') });
    }
    return { list: out, excluded, headerRow: hr };
  }
  // 登録した患者が患者マスタにいるか（ID があれば ID で、無ければ氏名で照合）
  function inMaster(patient, master) {
    const k = (v) => String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, '');
    const id = k(patient.pid), name = k(patient.name);
    return master.some((m) => (id && k(m.id) === id) || (!id && k(m.name) === name));
  }

  const api = { DAY, parseISO, toISO, fmtDate, dateFromInput, num, sortedWeights, initialWeightAt, weightSegments, niceTicks, timeTicks, rangeStart, dayBefore, spanDays, menuItems, sameMenu, missingDates, filterRecords, filterActive, sortRecords, weekdayOf, bagLiters, dailyText, pmdaUrl, safeLink, searchDialysates, isExcludedPatient, parseMasterRows, inMaster };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PdLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
