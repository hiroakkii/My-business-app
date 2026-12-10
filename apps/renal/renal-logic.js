/* 腎機能管理: 画面に依存しない計算（ブラウザでは window.RenalLogic、テストでは require で使う）
 *
 * 計算式は、これまで使っていた Excel（記録(男性)・記録(女性)・計算表）と同じもの。
 *   CCr（Cockcroft-Gault）  = (140 − 年齢) × 体重 ÷ (72 × Cr)            女性は × 0.85
 *   eGFRcre（日本人の推算式）= 194 × Cr^−1.094 × 年齢^−0.287               女性は × 0.739
 *   eGFRcys                  = 104 × Cys^−1.019 × 0.996^年齢 − 8          女性は 104 × … × 0.929 − 8
 *   体表面積（DuBois）       = 0.007184 × 体重^0.425 × 身長(cm)^0.725
 *   個別化 eGFR = 標準化 eGFR × 体表面積 ÷ 1.73（mL/min。個々の体格に合わせた値）
 *   ラウンドアップ法          = Cr が 0.6 未満のとき 0.6 として計算した CCr・eGFRcre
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

  // ---------- 計算式 ----------
  const pos = (v) => typeof v === 'number' && isFinite(v) && v > 0;
  function ccr(age, weight, cr, sex) {
    if (!(pos(weight) && pos(cr) && age != null && age < 140)) return null;
    return (140 - age) * weight / (72 * cr) * (sex === 'F' ? 0.85 : 1);
  }
  function egfrCre(age, cr, sex) {
    if (!(pos(cr) && pos(age))) return null;
    return 194 * Math.pow(cr, -1.094) * Math.pow(age, -0.287) * (sex === 'F' ? 0.739 : 1);
  }
  function egfrCys(age, cys, sex) {
    if (!(pos(cys) && age != null && age >= 0)) return null;
    return 104 * Math.pow(cys, -1.019) * Math.pow(0.996, age) * (sex === 'F' ? 0.929 : 1) - 8;
  }
  function bsa(weight, heightCm) {
    if (!(pos(weight) && pos(heightCm))) return null;
    return 0.007184 * Math.pow(weight, 0.425) * Math.pow(heightCm, 0.725);
  }
  function bmi(weight, heightCm) {
    if (!(pos(weight) && pos(heightCm))) return null;
    return weight / Math.pow(heightCm / 100, 2);
  }
  // 個別化 eGFR（体表面積を補正しない eGFR。mL/min）
  function individual(egfr, area) {
    return egfr == null || area == null ? null : egfr * area / 1.73;
  }

  // eGFRcre がこの値になる SCr（eGFRcre の式を SCr について解いたもの）
  //   eGFR = 194 × SCr^−1.094 × 年齢^−0.287（× 0.739）  →  SCr = (eGFR ÷ (194 × 年齢^−0.287（× 0.739）))^(−1/1.094)
  function creForEgfr(egfr, age, sex) {
    if (!(pos(egfr) && pos(age))) return null;
    const k = 194 * Math.pow(age, -0.287) * (sex === 'F' ? 0.739 : 1);
    return Math.pow(egfr / k, -1 / 1.094);
  }
  // eGFRcre と eGFRcys の差の絶対値がこれ以上なら赤く表示する
  const DIFF_ALERT = 15;

  // CKD の GFR 区分（日本腎臓学会）
  const GRADES = [
    { min: 90, g: 'G1', text: '正常または高値' },
    { min: 60, g: 'G2', text: '正常または軽度低下' },
    { min: 45, g: 'G3a', text: '軽度～中等度低下' },
    { min: 30, g: 'G3b', text: '中等度～高度低下' },
    { min: 15, g: 'G4', text: '高度低下' },
    { min: -Infinity, g: 'G5', text: '末期腎不全' },
  ];
  function grade(v) {
    if (v == null || !isFinite(v)) return null;
    return GRADES.find((x) => v >= x.min);
  }

  // ---------- 身長・体重の測定と血液検査の組み合わせ ----------
  // 採血日に使う身長・体重: 採血日以前で最も新しい測定。無ければ採血日より後で最も近い測定
  // 身長だけ・体重だけの測定もあるので、身長と体重は別々に探す。{ weight, weightDate, height, heightDate }
  function bodyAt(bodies, date) {
    const list = (bodies || []).filter((b) => parseISO(b.date) != null).slice().sort((a, b) => a.date.localeCompare(b.date));
    function pick(key) {
      const have = list.filter((b) => num(b[key]) != null);
      let best = null;
      have.forEach((b) => { if (b.date <= date) best = b; });
      if (!best) best = have.find((b) => b.date > date) || null;
      return best;
    }
    const w = pick('weight'), h = pick('height');
    return { weight: w ? num(w.weight) : null, weightDate: w ? w.date : '', height: h ? num(h.height) : null, heightDate: h ? h.date : '' };
  }

  // 日数の差（b − a）
  function daysBetween(a, b) {
    const x = parseISO(a), y = parseISO(b);
    return x == null || y == null ? null : Math.round((y - x) / DAY);
  }

  // 血液検査1件の計算結果
  // lab: { date, age, cr, cys }、patient: { sex, birth }、bodies: 身長・体重の測定
  function calc(lab, patient, bodies) {
    const sex = normSex(patient && patient.sex);
    const birthAge = patient && patient.birth ? ageAt(patient.birth, lab.date) : null;
    const age = num(lab.age) != null ? num(lab.age) : birthAge;
    const cr = num(lab.cr), cys = num(lab.cys);
    const body = bodyAt(bodies, lab.date);
    const area = bsa(body.weight, body.height);
    const r = {
      date: lab.date, age, sex, cr, cys,
      weight: body.weight, weightDate: body.weightDate, height: body.height, heightDate: body.heightDate,
      bsa: area, bmi: bmi(body.weight, body.height),
      ccr: ccr(age, body.weight, cr, sex),
      egfrCre: egfrCre(age, cr, sex),
      egfrCys: egfrCys(age, cys, sex),
    };
    r.indCre = individual(r.egfrCre, area);
    r.indCys = individual(r.egfrCys, area);
    // ラウンドアップ法（Cr が 0.6 未満のときだけ。0.6 として計算）
    r.roundUp = cr != null && cr < 0.6;
    r.ccrR = r.roundUp ? ccr(age, body.weight, 0.6, sex) : null;
    r.egfrCreR = r.roundUp ? egfrCre(age, 0.6, sex) : null;
    r.gradeCre = grade(r.egfrCre);
    r.gradeCys = grade(r.egfrCys);
    r.gradeDiffer = !!(r.gradeCre && r.gradeCys && r.gradeCre.g !== r.gradeCys.g);
    r.diff = r.egfrCre != null && r.egfrCys != null ? r.egfrCre - r.egfrCys : null;
    r.diffBig = r.diff != null && Math.abs(r.diff) >= DIFF_ALERT;
    // 区分が違うとき: eGFRcys と同じ eGFRcre になる SCr と、その SCr での eGFRcre・CCr
    r.eqCr = r.gradeDiffer ? creForEgfr(r.egfrCys, age, sex) : null;
    r.eqEgfrCre = r.eqCr != null ? egfrCre(age, r.eqCr, sex) : null;
    r.eqCcr = r.eqCr != null ? ccr(age, body.weight, r.eqCr, sex) : null;
    // 注意
    const warn = [];
    if (!sex) warn.push('性別が未入力のため男性の式で計算しています');
    if (age == null) warn.push('年齢が分からないため計算できません');
    else if (age < 18) warn.push('18歳未満です（成人用の式です）');
    if (cys != null && cys >= 5) warn.push('末期腎不全ではシスタチンCが5～6 mg/L で頭打ちになるので注意');
    r.warnings = warn;
    return r;
  }

  // ---------- コピー用の文章 ----------
  // 値の無い行は出さない。区分が違うときだけ、最後の2行（eGFRcys と同等の eGFRcre になる SCr・その場合の CCr）を付ける
  function copyText(r) {
    const f = (v, d) => (v == null || !isFinite(v) ? null : Number(v).toFixed(d));
    const lines = [];
    const add = (label, v, unit) => { if (v != null) lines.push(label + '：' + v + (unit || '')); };
    add('SCr', f(r.cr, 2));
    add('身長', f(r.height, 1), 'cm');
    add('体重', f(r.weight, 1), 'kg');
    add('年齢', r.age != null ? String(r.age) : null, '歳');
    add('CCr', f(r.ccr, 1), 'mL/min');
    // eGFR は区分も付ける（例: 15.4mL/min/1.73m2（G4：高度低下））
    const g = (x) => (x ? '（' + x.g + '：' + x.text + '）' : '');
    add('eGFRcre', f(r.egfrCre, 1), 'mL/min/1.73m2' + g(r.gradeCre));
    add('個別化eGFRcre', f(r.indCre, 1), 'mL/min'); // 身長・体重があるときだけ
    add('シスタチンC', f(r.cys, 2));
    add('eGFRcys', f(r.egfrCys, 1), 'mL/min/1.73m2' + g(r.gradeCys));
    add('個別化eGFRcys', f(r.indCys, 1), 'mL/min');
    if (r.gradeDiffer && r.eqCr != null) {
      lines.push('eGFRcysと同等のeGFRcreとなるSCrは' + f(r.eqCr, 2));
      if (r.eqCcr != null) lines.push('その場合のCCrは' + f(r.eqCcr, 1) + 'mL/min');
    }
    return lines.join('\n');
  }

  // ---------- 全患者の「差がある結果」 ----------
  // 差がある結果か。cond: 'either'（区分が違う または 差の大きさ15以上）| 'grade'（区分が違う）| 'big'（差の大きさ15以上）
  function hasDiff(r, cond) {
    if (r.egfrCre == null || r.egfrCys == null) return false;
    if (cond === 'grade') return r.gradeDiffer;
    if (cond === 'big') return r.diffBig;
    return r.gradeDiffer || r.diffBig;
  }
  // patients: 登録患者の一覧。opt: { cond, from, to（採血日の範囲 'YYYY-MM-DD'。空なら制限なし）,
  //   per: 'all'（すべて）| 'latest'（患者ごとに最新のみ）| 'oldest'（患者ごとに最も古いのみ）| 'date'（採血日が date の結果のみ）, date,
  //   sort: 'date' | 'name' | 'diff', dir: 1 | -1 }
  // 返す行: { patient, r（calc の結果）, count（その患者の該当件数。期間内）}
  function diffList(patients, opt) {
    const o = opt || {};
    const out = [];
    (patients || []).forEach((p) => {
      const hits = (p.labs || []).filter((lab) => parseISO(lab.date) != null)
        .filter((lab) => (!o.from || lab.date >= o.from) && (!o.to || lab.date <= o.to))
        .map((lab) => Object.assign(calc(lab, p, p.bodies), { id: lab.id, createdAt: lab.createdAt || '' }))
        .filter((r) => hasDiff(r, o.cond))
        .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
      let pick = hits;
      if (o.per === 'latest') pick = hits.slice(0, 1);
      else if (o.per === 'oldest') pick = hits.slice(-1);
      else if (o.per === 'date') pick = o.date ? hits.filter((r) => r.date === o.date) : [];
      pick.forEach((r) => out.push({ patient: p, r, count: hits.length }));
    });
    const d = o.dir === 1 ? 1 : -1;
    const byDate = (a, b) => a.r.date.localeCompare(b.r.date);
    const byName = (a, b) => String(a.patient.kana || a.patient.name).localeCompare(String(b.patient.kana || b.patient.name), 'ja');
    out.sort((a, b) => {
      if (o.sort === 'name') return d * byName(a, b) || -byDate(a, b);
      if (o.sort === 'diff') return d * (Math.abs(a.r.diff) - Math.abs(b.r.diff)) || -byDate(a, b);
      return d * byDate(a, b) || byName(a, b);
    });
    return out;
  }

  // ---------- グラフの目盛り（腹膜透析管理と同じ） ----------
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
      out.push({ id, name, kana: cell('kana'), birth, sex: normSex(cell('sex')) });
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

  const api = {
    DAY, parseISO, toISO, fmtDate, dateFromInput, parseBirth, ageAt, normSex, num,
    ccr, egfrCre, egfrCys, bsa, bmi, individual, grade, GRADES, bodyAt, daysBetween, calc, creForEgfr, DIFF_ALERT, copyText, hasDiff, diffList,
    niceTicks, timeTicks, rangeStart, isExcludedPatient, parseMasterRows, findInMaster, matches, searchNorm,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RenalLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
