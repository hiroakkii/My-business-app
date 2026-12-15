/* 血液製剤管理: 画面に依存しない計算（ブラウザでは window.BloodLogic、テストでは require で使う）
 *
 * 患者ごとに 血液製剤の投与（日付・製剤・本数・単位数・量）と 採血（Hb・Plt・フェリチン）を記録する。
 * 赤血球製剤は単位数を累積し、累積が 40 単位（FERRITIN_STEP）を超えたらフェリチンの確認を促す。
 * 超えた日以降にフェリチンの値（または「確認した」の記録）があれば警告を消す。80・120… 単位を超えたら、また促す。
 * 日付・患者マスタ・グラフの目盛りの部品は腎機能管理（renal-logic.js）と同じもの。
 */
(function (root) {
  'use strict';
  const DAY = 864e5;

  // ---------- 日付 ----------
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
  function validYMD(y, m, d) {
    const iso = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    return y > 1850 && y < 2200 && parseISO(iso) != null ? iso : null;
  }
  // 日付の入力欄の文字 → 'YYYY-MM-DD'（2026/12/1・20261201・2026年12月1日・12/1（今年）など）。読めなければ null
  function dateFromInput(s, nowT) {
    const t = String(s == null ? '' : s).normalize('NFKC').trim().replace(/\s+/g, '');
    if (!t) return null;
    let mm;
    if ((mm = t.match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/))) return validYMD(+mm[1], +mm[2], +mm[3]);
    if ((mm = t.match(/^(\d{4})(\d{2})(\d{2})$/))) return validYMD(+mm[1], +mm[2], +mm[3]);
    if ((mm = t.match(/^(\d{1,2})[\/\-.月](\d{1,2})日?$/))) return validYMD(new Date(nowT == null ? Date.now() : nowT).getFullYear(), +mm[1], +mm[2]);
    return parseBirth(t);   // 和暦（S15.1.2 など）も読む
  }

  // 生年月日（患者マスタ・入力欄）: Excel の日付の数値、西暦、和暦（昭和15年1月2日・S15.1.2・S150102）
  const ERA = { '明治': 1867, '大正': 1911, '昭和': 1925, '平成': 1988, '令和': 2018 };
  const ERA_KEY = { M: '明治', T: '大正', S: '昭和', H: '平成', R: '令和' };
  const ERA_START = { '明治': 18680125, '大正': 19120730, '昭和': 19261225, '平成': 19890108, '令和': 20190501 };
  const ERA_ORDER = ['明治', '大正', '昭和', '平成', '令和'];
  function eraDate(k, y, m, d) {
    const name = ERA_KEY[String(k).toUpperCase()] || k;
    const iso = validYMD(ERA[name] + y, m, d);
    if (!iso) return null;
    const n = +iso.replace(/-/g, '');
    const next = ERA_ORDER[ERA_ORDER.indexOf(name) + 1];
    return n >= ERA_START[name] && (!next || n < ERA_START[next]) ? iso : null;
  }
  function parseBirth(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v) ? null : toISO(v.getTime() + 12 * 3600e3);
    if (typeof v === 'number') {
      if (!(v > 60 && v < 80000)) return null;
      const d = new Date(Math.round((Math.floor(v) - 25569) * DAY));   // Excel の日付の数値
      return validYMD(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    const s = String(v).normalize('NFKC').trim().replace(/\s+/g, '');
    let m;
    if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return validYMD(+m[1], +m[2], +m[3]);
    if (/^\d+(\.\d+)?$/.test(s)) return parseBirth(Number(s));
    if ((m = s.match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?/))) return validYMD(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(明治|大正|昭和|平成|令和|[MTSHR])(\d{1,2}|元)[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?/i))) return eraDate(m[1], m[2] === '元' ? 1 : +m[2], +m[3], +m[4]);
    if ((m = s.match(/^([MTSHR])(\d{2})(\d{2})(\d{2})$/i))) return eraDate(m[1], +m[2], +m[3], +m[4]);
    return null;
  }

  // その日の満年齢
  function ageAt(birth, date) {
    const b = parseISO(birth), d = parseISO(date);
    if (b == null || d == null || d < b) return null;
    const B = new Date(b), D = new Date(d);
    let a = D.getFullYear() - B.getFullYear();
    if (D.getMonth() < B.getMonth() || (D.getMonth() === B.getMonth() && D.getDate() < B.getDate())) a--;
    return a;
  }

  // 性別: '男'/'女'/'M'/'F'/'男性'/'女性' など → 'M' | 'F' | ''
  function normSex(v) {
    const s = String(v == null ? '' : v).normalize('NFKC').trim().toUpperCase();
    if (/^(男|男性|M|MALE|1)$/.test(s)) return 'M';
    if (/^(女|女性|F|FEMALE|2)$/.test(s)) return 'F';
    return '';
  }

  // 入力欄の数値（全角・カンマ可）。空欄や読めないときは null
  function num(v) {
    const s = String(v == null ? '' : v).normalize('NFKC').replace(/,/g, '').trim();
    if (s === '') return null;
    const n = Number(s);
    return isFinite(n) ? n : null;
  }


  // ---------- 血液製剤 ----------
  // 量（mL）は目安（日本赤十字社の製剤の容量の目安）。実際の量は入力欄で直せる
  const CATS = {
    rbc: { label: '赤血球製剤', short: '赤血球' },
    pc: { label: '血小板製剤', short: '血小板' },
    ffp: { label: '血漿製剤', short: '血漿' },
    other: { label: 'その他', short: 'その他' },
  };
  const PRODUCTS = [
    { code: 'Ir-RBC-LR-1', cat: 'rbc', name: '照射赤血球液-LR 1単位', units: 1, ml: 140 },
    { code: 'Ir-RBC-LR-2', cat: 'rbc', name: '照射赤血球液-LR 2単位', units: 2, ml: 280 },
    { code: 'RBC-LR-1', cat: 'rbc', name: '赤血球液-LR 1単位', units: 1, ml: 140 },
    { code: 'RBC-LR-2', cat: 'rbc', name: '赤血球液-LR 2単位', units: 2, ml: 280 },
    { code: 'Ir-WRC-LR-1', cat: 'rbc', name: '照射洗浄赤血球液-LR 1単位', units: 1, ml: 140 },
    { code: 'Ir-WRC-LR-2', cat: 'rbc', name: '照射洗浄赤血球液-LR 2単位', units: 2, ml: 280 },
    { code: 'Ir-PC-LR-5', cat: 'pc', name: '照射濃厚血小板-LR 5単位', units: 5, ml: 100 },
    { code: 'Ir-PC-LR-10', cat: 'pc', name: '照射濃厚血小板-LR 10単位', units: 10, ml: 200 },
    { code: 'Ir-PC-LR-15', cat: 'pc', name: '照射濃厚血小板-LR 15単位', units: 15, ml: 250 },
    { code: 'Ir-PC-LR-20', cat: 'pc', name: '照射濃厚血小板-LR 20単位', units: 20, ml: 250 },
    { code: 'Ir-PC-HLA-LR-10', cat: 'pc', name: '照射濃厚血小板HLA-LR 10単位', units: 10, ml: 200 },
    { code: 'Ir-PC-HLA-LR-15', cat: 'pc', name: '照射濃厚血小板HLA-LR 15単位', units: 15, ml: 250 },
    { code: 'Ir-PC-HLA-LR-20', cat: 'pc', name: '照射濃厚血小板HLA-LR 20単位', units: 20, ml: 250 },
    { code: 'FFP-LR120', cat: 'ffp', name: '新鮮凍結血漿-LR 120', units: 1, ml: 120 },
    { code: 'FFP-LR240', cat: 'ffp', name: '新鮮凍結血漿-LR 240', units: 2, ml: 240 },
    { code: 'FFP-LR480', cat: 'ffp', name: '新鮮凍結血漿-LR 480', units: 4, ml: 480 },
    { code: 'other-rbc', cat: 'rbc', name: 'その他の赤血球製剤', units: null, ml: null },
    { code: 'other-pc', cat: 'pc', name: 'その他の血小板製剤', units: null, ml: null },
    { code: 'other-ffp', cat: 'ffp', name: 'その他の血漿製剤', units: null, ml: null },
    { code: 'other', cat: 'other', name: 'その他（アルブミンなど）', units: null, ml: null },
  ];
  function product(code) { return PRODUCTS.find((p) => p.code === code) || null; }
  function catOf(tx) { const p = product(tx.product); return (p && p.cat) || tx.cat || 'other'; }
  // 製剤の表示名（「その他」は入力した名前）
  function productName(tx) {
    const p = product(tx.product);
    if (tx.name && (!p || p.units == null)) return tx.name;
    return p ? p.name : (tx.name || '');
  }
  // 本数から単位数・量の目安（製剤の1本あたり × 本数）
  function defaults(code, bags) {
    const p = product(code), n = num(bags);
    if (!p || n == null || !(n > 0)) return { units: null, ml: null };
    return { units: p.units == null ? null : p.units * n, ml: p.ml == null ? null : p.ml * n };
  }
  function byDate(a, b) { return a.date.localeCompare(b.date) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')); }

  // 赤血球製剤の累積単位数。since（'YYYY-MM-DD'。空なら全部）以降の投与を数える
  // [{ tx, units, cum }]（日付の古い順）
  function rbcCumulative(txs, since) {
    let cum = 0;
    return (txs || []).filter((t) => catOf(t) === 'rbc' && parseISO(t.date) != null && (!since || t.date >= since))
      .slice().sort(byDate)
      .map((t) => { const u = num(t.units) || 0; cum += u; return { tx: t, date: t.date, units: u, cum }; });
  }

  const FERRITIN_STEP = 40;   // この単位数を超えるたびにフェリチンの確認を促す（利用者の指定は 40 単位）
  const SOON_UNITS = 4;       // あと何単位で超えるときに「もうすぐ」と知らせるか

  // フェリチンの確認の状態
  //  total: 累積単位数 / level: 超えた段（40 を超えたら 1、80 を超えたら 2 …）/ crossDate: その段を超えた投与日
  //  confirmed: 超えた日以降にフェリチンの値か「確認した」の記録がある / confirmDate / warn: 確認が必要
  //  next: 次に超える単位数 / toNext: あと何単位 / soon: もうすぐ超える
  function ferritinStatus(patient, step) {
    step = step || FERRITIN_STEP;
    const cum = rbcCumulative(patient.txs, patient.cumSince);
    const total = cum.length ? cum[cum.length - 1].cum : 0;
    const level = total > 0 ? Math.ceil(total / step) - 1 : 0;   // 40 ちょうどはまだ超えていない
    let crossDate = '';
    if (level > 0) {
      const lim = level * step;
      const hit = cum.find((c) => c.cum > lim);
      crossDate = hit ? hit.date : '';
    }
    const checks = ferritinChecks(patient).filter((c) => crossDate && c.date >= crossDate);
    const confirmed = level > 0 && checks.length > 0;
    const next = (level + 1) * step;
    const toNext = next - total;
    return {
      total, step, level, crossDate, limit: level * step,
      confirmed, confirmDate: confirmed ? checks[0].date : '', confirmBy: confirmed ? checks[0] : null,
      warn: level > 0 && !confirmed,
      next, toNext, soon: toNext <= SOON_UNITS && total > 0,
      count: cum.length,
    };
  }
  // フェリチンを確認した記録（採血のフェリチンの値・「確認した」の記録）。日付の古い順
  function ferritinChecks(patient) {
    const out = [];
    (patient.labs || []).forEach((l) => { if (num(l.ferritin) != null && parseISO(l.date) != null) out.push({ date: l.date, kind: 'lab', value: num(l.ferritin), id: l.id }); });
    (patient.acks || []).forEach((a) => { if (parseISO(a.date) != null) out.push({ date: a.date, kind: 'ack', memo: a.memo || '', id: a.id }); });
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  // 投与日の前の採血（その日を含めて days 日前まで。同じ日なら投与の前の採血とみなす）
  function labBefore(labs, date, days) {
    const t = parseISO(date);
    if (t == null) return null;
    const lim = t - (days == null ? 7 : days) * DAY;
    return (labs || []).filter((l) => { const x = parseISO(l.date); return x != null && x <= t && x >= lim; })
      .slice().sort(byDate).pop() || null;
  }
  function latestLab(labs, key) {
    return (labs || []).filter((l) => parseISO(l.date) != null && (!key || num(l[key]) != null)).slice().sort(byDate).pop() || null;
  }
  // 期間の合計（製剤の種類ごとの本数・単位数・回数）
  function summary(txs, from, to) {
    const out = {};
    Object.keys(CATS).forEach((c) => { out[c] = { count: 0, bags: 0, units: 0, ml: 0 }; });
    (txs || []).forEach((t) => {
      if (parseISO(t.date) == null || (from && t.date < from) || (to && t.date > to)) return;
      const s = out[catOf(t)];
      s.count++; s.bags += num(t.bags) || 0; s.units += num(t.units) || 0; s.ml += num(t.ml) || 0;
    });
    return out;
  }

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
  function timeTicks(t0, t1, count) {
    const span = (t1 - t0) / DAY;
    const want = Math.max(1, count || 6);
    for (const d of [1, 2, 3, 7, 14]) {
      if (span / d <= want) {
        const out = [];
        const t = new Date(t0); t.setHours(0, 0, 0, 0);
        let x = t.getTime();
        if (x < t0) x += DAY;
        for (; x <= t1; x += d * DAY) out.push(x);
        return out;
      }
    }
    for (const mo of [1, 2, 3, 6, 12, 24, 60]) {
      if (span / (30.4 * mo) <= want || mo === 60) {
        const out = [];
        const s = new Date(t0);
        let d = new Date(s.getFullYear(), s.getMonth(), 1);
        if (d.getTime() < t0) d = new Date(s.getFullYear(), s.getMonth() + 1, 1);
        while (d.getMonth() % Math.min(mo, 12) !== 0) d = new Date(d.getFullYear(), d.getMonth() + 1, 1);
        for (; d.getTime() <= t1; d = new Date(d.getFullYear(), d.getMonth() + mo, 1)) out.push(d.getTime());
        return out;
      }
    }
    return [t0, t1];
  }
  // 期間: 'all' | '3m' | '6m' | '1y' | '3y' | '5y'。基準は最新の採血日
  function rangeStart(range, latest) {
    const months = { '3m': 3, '6m': 6, '1y': 12, '3y': 36, '5y': 60 }[range];
    if (!months) return -Infinity;
    const d = new Date(latest);
    return new Date(d.getFullYear(), d.getMonth() - months, d.getDate()).getTime();
  }

  // ---------- 患者マスタ（Excel） ----------
  const MASTER_ALIASES = {
    id: ['id', '患者id', '患者番号', 'カルテ番号', '患者コード', '診察券番号'],
    name: ['名前', '患者名', '氏名', '患者氏名'],
    kana: ['ふりがな', 'フリガナ', 'カナ', '患者カナ', '氏名カナ', 'カナ氏名', '患者名カナ', 'よみがな'],
    birth: ['生年月日', '誕生日'],
    sex: ['性別'],
    address: ['住所', '現住所', '患者住所'],
  };
  function normHeader(h) {
    return String(h == null ? '' : h).normalize('NFKC').replace(/[\s()（）]/g, '').toLowerCase();
  }
  // 患者マスタから除外する患者（業務アプリまとめ版の運用ルール）: ID に「WA」、名前に「[亘]」【亘】(亘) など
  function isExcludedPatient(id, name) {
    const n = (s) => String(s == null ? '' : s).normalize('NFKC').toUpperCase();
    return n(id).includes('WA') || /[\[【(]\s*亘\s*[\]】)]/.test(n(name));
  }
  // rows: シートの行（配列の配列。生年月日は Excel の日付の数値のままでよい）
  // { list:[{id,name,kana,birth,sex}], excluded, noBirth } か { error }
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
    let excluded = 0, noBirth = 0;
    for (let r = hr + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const raw = (k) => (col[k] == null ? '' : row[col[k]]);
      const cell = (k) => String(raw(k) == null ? '' : raw(k)).trim();
      const name = cell('name');
      if (!name) continue;
      const id = cell('id');
      if (isExcludedPatient(id, name)) { excluded++; continue; }
      const key = id + '|' + name;
      if (seen.has(key)) continue;
      seen.add(key);
      const birth = parseBirth(raw('birth')) || '';
      if (!birth) noBirth++;
      out.push({ id, name, kana: cell('kana'), birth, sex: normSex(cell('sex')), address: cell('address').replace(/\s+/g, ' ') });
    }
    return { list: out, excluded, noBirth, headerRow: hr };
  }
  function keyOf(v) { return String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, ''); }
  // 登録した患者に当たるマスタの患者（ID があれば ID で、無ければ氏名で照合）
  function findInMaster(patient, master) {
    const id = keyOf(patient.pid), name = keyOf(patient.name);
    return (master || []).find((m) => (id && keyOf(m.id) === id) || (!id && keyOf(m.name) === name)) || null;
  }

  // 検索用（ひらがな／カタカナ・全角／半角・空白の違いを無視）
  function searchNorm(s) {
    return String(s || '').normalize('NFKC').toLowerCase()
      .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/\s+/g, '');
  }
  function matches(p, q) {
    const terms = String(q || '').normalize('NFKC').split(/\s+/).map(searchNorm).filter(Boolean);
    const hay = searchNorm([p.name, p.pid != null ? p.pid : p.id, p.kana].join(' '));
    return terms.every((t) => hay.includes(t));
  }

  // 期間の始まり（基準は最新の記録の日）。'all' | '1m' | '3m' | '6m' | '1y' | '3y'
  function rangeFrom(range, latest) {
    if (range === '1m') { const d = new Date(latest); return new Date(d.getFullYear(), d.getMonth() - 1, d.getDate()).getTime(); }
    return rangeStart(range, latest);
  }

  // ---------- 管理簿（厚生労働省の考え方: 投与日・患者の氏名・住所・製品名・ロット番号を記録して保存） ----------
  // ロット番号は1本ごとに違うことがあるので、「、」「,」・改行・空白で区切って複数入れられる
  function splitLots(s) {
    return String(s == null ? '' : s).normalize('NFKC').split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean);
  }
  function txAddress(tx, patient) { return String((tx && tx.addr) || (patient && patient.address) || '').trim(); }
  // 管理簿に必要な項目のうち、入っていないもの
  function ledgerMissing(tx, patient) {
    const m = [];
    if (!String((patient && patient.name) || '').trim()) m.push('氏名');
    if (!txAddress(tx, patient)) m.push('住所');
    if (!productName(tx)) m.push('製品名');
    if (!splitLots(tx.lot).length) m.push('ロット番号');
    return m;
  }
  // 管理簿の行（投与日の古い順。同じ日は ふりがな・氏名の順）。opt: { from, to, patientId, onlyMissing }
  function ledgerRows(patients, opt) {
    const o = opt || {};
    const rows = [];
    (patients || []).forEach((p) => {
      if (o.patientId && p.id !== o.patientId) return;
      (p.txs || []).forEach((t) => {
        if (parseISO(t.date) == null) return;
        if (o.from && t.date < o.from) return;
        if (o.to && t.date > o.to) return;
        const missing = ledgerMissing(t, p);
        if (o.onlyMissing && !missing.length) return;
        rows.push({ tx: t, patient: p, date: t.date, pid: p.pid || '', name: p.name || '', kana: p.kana || '', address: txAddress(t, p),
          product: productName(t), lots: splitLots(t.lot), bags: t.bags, units: t.units, ml: t.ml, memo: t.memo || '', missing });
      });
    });
    return rows.sort((a, b) => a.date.localeCompare(b.date) || (a.kana || a.name).localeCompare(b.kana || b.name, 'ja') ||
      String(a.tx.createdAt || '').localeCompare(String(b.tx.createdAt || '')));
  }

  // ---------- 以前の帳簿（Excel「特定生物由来製品使用記録簿」様式第2の2）の取込 ----------
  // 使用年月日: Excel の日付、2021/5/8、R3 5/8・R3　5/8・R3.5.8・R3/5/8・令和3年5月8日・R元 5/8、
  // 年の無い 5/8（前の行の年を使い、前の行より前になるときは翌年）、〃・同上（前の行と同じ）
  // 戻り値: { date: 'YYYY-MM-DD' | null, note: '' | '年は前の行から' | '前の行と同じ' }
  const DITTO = /^(〃|″|”|"|''|同上|同|〃〃)$/;
  function ledgerDate(v, prev) {
    if (v == null || v === '') return { date: null, note: '' };
    if (v instanceof Date || typeof v === 'number') return { date: parseBirth(v), note: '' };
    const s = String(v).normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (DITTO.test(s)) return { date: prev || null, note: '前の行と同じ' };
    const t = s.replace(/\s*([\/.\-年月])\s*/g, '$1').replace(/日$/, '');
    let m;
    // 和暦: R3 5/8・R3.5.8・R3/5/8・R3年5月8日・令和3年5月8日・R元 5/8
    if ((m = t.match(/^(明治|大正|昭和|平成|令和|[MTSHR])\s*(\d{1,2}|元)\s*[\/.\-年 ]\s*(\d{1,2})\s*[\/.\-月]\s*(\d{1,2})$/i))) {
      return { date: eraDate(m[1].toUpperCase(), m[2] === '元' ? 1 : +m[2], +m[3], +m[4]), note: '' };
    }
    if ((m = t.match(/^(\d{1,2})[\/.\-月](\d{1,2})$/))) {   // 年なし
      if (!prev) return { date: null, note: '年が分かりません' };
      const py = +prev.slice(0, 4);
      let d = validYMD(py, +m[1], +m[2]);
      if (d && d < prev) d = validYMD(py + 1, +m[1], +m[2]);
      return { date: d, note: d ? '年は前の行から' : '' };
    }
    return { date: dateFromInput(t.replace(/ /g, ''), Date.now()), note: '' };
  }

  // 帳簿の製品名称 → この画面の製剤（分からなければ「その他」＋名前）
  function guessProduct(text) {
    const raw = String(text == null ? '' : text).trim();
    const s = raw.normalize('NFKC').toUpperCase().replace(/\s+/g, '');
    if (!s) return { code: '', name: '', units: null, ml: null, sure: false };
    const exact = PRODUCTS.find((p) => p.units != null && (s === p.code.toUpperCase() || s === p.name.normalize('NFKC').toUpperCase().replace(/\s+/g, '')));
    if (exact) return { code: exact.code, name: '', units: exact.units, ml: exact.ml, sure: true };
    const cat = /赤血球|RBC|RCC|MAP|WRC/.test(s) ? 'rbc' : /血小板|PC(?![A-Z])|PC-/.test(s) ? 'pc' : /血漿|FFP/.test(s) && !/分画/.test(s) ? 'ffp' : 'other';
    const ir = /照射|IR-?/.test(s), washed = /洗浄|WRC/.test(s), hla = /HLA/.test(s);
    let u = null, mm;
    if ((mm = s.match(/(\d+)単位/))) u = +mm[1];
    if (cat === 'ffp' && (mm = s.match(/(120|240|480)/))) u = { 120: 1, 240: 2, 480: 4 }[mm[1]];
    if (u == null && (mm = s.match(/-(\d{1,2})(?:$|[^\d])/))) u = +mm[1];
    if (cat !== 'other' && u != null) {
      const hit = PRODUCTS.find((p) => p.cat === cat && p.units === u &&
        (cat === 'ffp' || (/^Ir-/.test(p.code) === ir && /WRC/.test(p.code) === washed && /HLA/.test(p.code) === hla)));
      if (hit) return { code: hit.code, name: '', units: hit.units, ml: hit.ml, sure: true };
    }
    return { code: cat === 'other' ? 'other' : 'other-' + cat, name: raw, units: u, ml: null, sure: false };
  }

  // 1枚のシート（rows = 2次元配列）を読む。患者氏名・患者住所・その他項目（連絡先等）と、使用年月日の見出しの下の行
  // 1枚に複数の患者がいる（「患者氏名」が何回も出る）ときは、それぞれに分ける
  function parseLedgerSheet(rows, sheetName) {
    const norm = (v) => String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, '');
    const right = (r, c) => { const row = rows[r] || []; for (let i = c + 1; i < row.length; i++) if (norm(row[i])) return String(row[i]).trim(); return ''; };
    const blocks = [];
    let cur = null;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] || [];
      for (let c = 0; c < row.length; c++) {
        const k = norm(row[c]);
        if (!k) continue;
        if (/^(患者)?氏名$/.test(k)) { cur = { name: right(r, c).replace(/\s+/g, ' '), address: '', other: '', head: null, rows: [] }; blocks.push(cur); break; }
        if (cur && /^(患者)?住所$/.test(k)) { cur.address = right(r, c).replace(/\s+/g, ' '); break; }
        if (cur && /^その他項目/.test(k)) { cur.other = right(r, c).replace(/\s+/g, ' '); break; }
        if (/使用年月日|使用日|投与日/.test(k)) {
          if (!cur) { cur = { name: '', address: '', other: '', head: null, rows: [] }; blocks.push(cur); }
          const h = { date: c };
          row.forEach((x, i) => {
            const n = norm(x);
            if (/名称|製品名|製剤名/.test(n)) h.product = i;
            else if (/製造番号|製造記号|ロット|LOT/i.test(n)) h.lot = i;
            else if (/備考|メモ/.test(n)) h.memo = i;
          });
          cur.head = h;
          break;
        }
      }
      if (cur && cur.head && !(rows[r] || []).some((x) => /使用年月日|使用日|投与日|氏名|住所|その他項目/.test(norm(x)))) {
        const h = cur.head, cell = (i) => (i == null ? '' : (rows[r] || [])[i]);
        const d = cell(h.date), pr = cell(h.product), lot = cell(h.lot), memo = cell(h.memo);
        if (![d, pr, lot, memo].some((x) => norm(x))) continue;
        cur.rows.push({ row: r + 1, date: d, product: pr, lot, memo });
      }
    }
    return blocks.filter((b) => b.rows.length).map((b) => {
      if (!b.name && sheetName && !/原本|様式|ひな形|雛形|テンプレ/.test(sheetName)) b.name = String(sheetName).trim();
      let prevDate = null, prevProd = '';
      b.rows = b.rows.map((x) => {
        const dd = ledgerDate(x.date, prevDate);
        const ptext = DITTO.test(String(x.product == null ? '' : x.product).normalize('NFKC').trim()) ? prevProd : String(x.product == null ? '' : x.product).trim();
        const g = guessProduct(ptext);
        const errs = [];
        if (!dd.date) errs.push(dd.note || '使用年月日を読めません');
        if (!ptext) errs.push('製品名がありません');
        if (dd.date) prevDate = dd.date;
        if (ptext) prevProd = ptext;
        const bags = Math.max(1, splitLots(x.lot).length);   // ロット番号の数＝本数（1本ごとにロットがある）
        if (g.sure) { g.units = g.units * bags; g.ml = g.ml == null ? null : g.ml * bags; }
        return { row: x.row, bags, rawDate: x.date instanceof Date || typeof x.date === 'number' ? (dd.date ? fmtDate(dd.date) : String(x.date)) : String(x.date == null ? '' : x.date).trim(),
          date: dd.date, dateNote: dd.date ? dd.note : '', rawProduct: ptext, product: g.code, name: g.name, units: g.units, ml: g.ml, sure: g.sure,
          lot: splitLots(x.lot).join('、'), memo: String(x.memo == null ? '' : x.memo).trim(), errs };
      });
      return { sheet: sheetName || '', name: b.name, address: b.address, other: b.other, rows: b.rows };
    });
  }

  // 検査値の「未満」（Plt は 1万/μL 未満だと「1.0未満」としか出ない）: '1.0未満'・'<1.0'・'＜1' → { v: 1, lt: true }
  function parseLt(text) {
    const t = String(text == null ? '' : text).normalize('NFKC').replace(/\s+/g, '').replace(/,/g, '');
    if (!t) return { v: null, lt: false };
    const m = t.match(/^(<|≦|以下)?(\d+(?:\.\d+)?)(未満|以下)?$/);
    if (!m) return { v: NaN, lt: false };
    return { v: Number(m[2]), lt: !!(m[1] || m[3]) };
  }
  // Plt の表示（未満なら「1.0未満」）
  function pltText(l) {
    if (!l || l.plt == null) return '';
    return l.pltLt ? Number(l.plt).toFixed(1) + '未満' : String(Math.round(Number(l.plt) * 100) / 100);
  }

  const api = {
    DAY, parseISO, toISO, fmtDate, dateFromInput, parseBirth, ageAt, normSex, num,
    CATS, PRODUCTS, product, catOf, productName, defaults, rbcCumulative, FERRITIN_STEP, SOON_UNITS, ferritinStatus, ferritinChecks,
    labBefore, latestLab, summary,
    niceTicks, timeTicks, rangeStart, rangeFrom, isExcludedPatient, parseMasterRows, findInMaster, matches, searchNorm,
    splitLots, txAddress, ledgerMissing, ledgerRows, ledgerDate, guessProduct, parseLedgerSheet, parseLt, pltText,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BloodLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
