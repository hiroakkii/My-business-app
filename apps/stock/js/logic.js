/*
 * 在庫薬の期限判定・日付計算ロジック
 * ブラウザ (window.StockLogic) と Node.js (require) の両方から使えるようにしている。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.StockLogic = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // "2026-10-29" / "2026/10/29" / Date → ローカル日付 (時刻 00:00)
  function parseDate(value) {
    if (value instanceof Date) {
      return new Date(value.getFullYear(), value.getMonth(), value.getDate());
    }
    if (typeof value !== 'string') return null;
    const m = value.trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getMonth() !== Number(m[2]) - 1) return null; // 2026/02/30 などを弾く
    return d;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  // 入力欄用 (YYYY-MM-DD)
  function toISO(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  // 表示用 (YYYY/MM/DD)
  function formatDate(date) {
    if (!date) return '';
    return date.getFullYear() + '/' + pad2(date.getMonth() + 1) + '/' + pad2(date.getDate());
  }

  // 月加算。加算先に同じ日が無い場合は月末に丸める (例: 2028/02/29 + 12ヶ月 → 2029/02/28)
  function addMonths(date, months) {
    const y = date.getFullYear();
    const m = date.getMonth() + months;
    const lastDay = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, Math.min(date.getDate(), lastDay));
  }

  function addDays(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  }

  function diffDays(from, to) {
    const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    return Math.round((b - a) / 86400000);
  }

  /*
   * 処方日と有効期間(月)から、黄色・赤色に切り替わる日を求める。
   *   赤色: 処方日 + 有効期間
   *   黄色: 処方日 + 有効期間の半分
   * 有効期間が偶数月なら月単位でちょうど半分 (24ヶ月 → 12ヶ月後)。
   * 奇数月なら処方日〜赤色日の日数の半分 (切り上げ) を加算する。
   */
  function thresholds(prescribedDate, expiryMonths) {
    const red = addMonths(prescribedDate, expiryMonths);
    const yellow = expiryMonths % 2 === 0
      ? addMonths(prescribedDate, expiryMonths / 2)
      : addDays(prescribedDate, Math.ceil(diffDays(prescribedDate, red) / 2));
    return { yellow: yellow, red: red };
  }

  // 'green' | 'yellow' | 'red'
  function statusOf(prescribedDate, expiryMonths, today) {
    const t = thresholds(prescribedDate, expiryMonths);
    if (diffDays(t.red, today) >= 0) return 'red';
    if (diffDays(t.yellow, today) >= 0) return 'yellow';
    return 'green';
  }

  // "2027-10" → { y: 2027, m: 10 }。不正なら null
  function parseYearMonth(value) {
    const m = typeof value === 'string' && value.trim().match(/^(\d{4})[-/](\d{1,2})$/);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
    return { y: Number(m[1]), m: Number(m[2]) };
  }

  /*
   * 実際の使用期限（「2027年10月まで」のように月までの表記）からの判定日。
   *   期限日 : その月の末日まで有効
   *   黄色   : 期限日まで1年未満になる日 = 期限月の11ヶ月前の1日
   *   赤色   : 期限を超えた日 = 期限月の翌月1日
   */
  function actualThresholds(ym) {
    return {
      end: new Date(ym.y, ym.m, 0),
      yellow: new Date(ym.y, ym.m - 1 - 11, 1),
      red: new Date(ym.y, ym.m, 1),
    };
  }

  function statusByThresholds(t, today) {
    if (diffDays(t.red, today) >= 0) return 'red';
    if (diffDays(t.yellow, today) >= 0) return 'yellow';
    return 'green';
  }

  // 経過期間を「1年2ヶ月3日」の形で返す
  function elapsedText(from, to) {
    if (diffDays(from, to) < 0) return '処方日前';
    let months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
    if (addMonths(from, months) > to) months--;
    const days = diffDays(addMonths(from, months), to);
    const y = Math.floor(months / 12);
    const mo = months % 12;
    let s = '';
    if (y) s += y + '年';
    if (mo) s += mo + 'ヶ月';
    if (days || !s) s += days + '日';
    return s;
  }

  // 有効期間表示 (24 → "2年", 18 → "1年6ヶ月")
  function monthsText(months) {
    const y = Math.floor(months / 12);
    const m = months % 12;
    return (y ? y + '年' : '') + (m ? m + 'ヶ月' : '') || '0ヶ月';
  }

  // ---- 検索 ----
  // ひらがな／カタカナ、全角／半角、大文字／小文字、空白の違いを無視して比べるための形
  function searchNorm(s) {
    return String(s == null ? '' : s).normalize('NFKC')
      .replace(/[ぁ-ゖ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 0x60); })
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  // 検索語（空白区切りで複数可・すべてを含むものが一致）が、いずれかの項目に含まれるか
  function matchesQuery(fields, query) {
    const terms = String(query || '').normalize('NFKC').split(/\s+/).map(searchNorm).filter(Boolean);
    if (!terms.length) return true;
    const hay = fields.map(searchNorm);
    return terms.every(function (t) { return hay.some(function (h) { return h.includes(t); }); });
  }

  // ---- 処方メモの状態 ----
  // 'unissued' : 処方メモ未発行
  // 'waiting'  : 発行済だが、医師の指示記載をまだ確認していない（処方メモに指示が書かれていない）
  // 'written'  : 医師の指示が記載されたことを確認済み
  // 'removed'  : 死亡・退院などで患者マスタから外れ、お守り薬のデータを削除した記録（処方メモの対象外）
  function memoState(u) {
    if (u.kind === 'removed') return 'removed';
    if (!u.memoIssued) return 'unissued';
    return u.instructed ? 'written' : 'waiting';
  }

  // 医師名の表記ゆれ（空白・全角半角）を同じ医師として扱うためのキー
  function doctorKey(name) {
    return String(name == null ? '' : name).normalize('NFKC').replace(/\s+/g, '');
  }

  // メモ発行日から今日までの経過日数（発行日が分からなければ null）
  function waitingDays(u, today) {
    const d = parseDate(String(u.memoIssuedAt || '').slice(0, 10));
    return d ? Math.max(0, diffDays(d, today)) : null;
  }

  // ---- 数量の単位（薬剤マスタの単位・規格・薬剤名から） ----
  // 錠 → T、カプセル → C と略す。それ以外（g・mL・枚・包・個 など）はそのまま
  const UNIT_ABBR = { '錠': 'T', 'カプセル': 'C', 'カプセル剤': 'C', 'cap': 'C', 'CP': 'C', 'Cap': 'C' };
  function abbrUnit(u) {
    const s = String(u == null ? '' : u).normalize('NFKC').trim();
    return UNIT_ABBR[s] || s;
  }

  // 規格（例: 500mg1錠、250mg1カプセル、10%1g、5mL1瓶）の末尾の単位。かっこ書き（…として）は除く
  function unitFromSpec(spec) {
    const s = String(spec == null ? '' : spec).normalize('NFKC').replace(/[（(][^（()）]*[)）]\s*$/, '').trim();
    const m = s.match(/\d\s*([^\d.%\s]+)$/);
    if (!m) return '';
    const u = m[1].replace(/^(mg|μg|µg)\d*/, '');
    return u ? abbrUnit(u) : '';
  }

  // 薬剤名から（例: レボフロキサシン錠500mg → T、アモキシシリンカプセル250mg → C）
  function unitFromName(name) {
    const s = String(name == null ? '' : name).normalize('NFKC');
    if (/カプセル/.test(s)) return 'C';
    if (/錠/.test(s)) return 'T';
    return '';
  }

  // 薬剤マスタの1件から数量の単位を決める（単位の列 → 規格 → 薬剤名 の順）
  function unitOfDrug(d) {
    if (!d) return '';
    return abbrUnit(d.unit) || unitFromSpec(d.spec) || unitFromName(d.name);
  }

  // ---- 処方の書き方（処方管理の定期・臨時処方と同じ: 量・用法・服用時点・使い方・日数・回分） ----
  // 量「3C」「1.5g」「1本」→ {n, unit}。数字で始まらなければ null
  function parseQty(v) {
    var m = String(v == null ? '' : v).normalize('NFKC').trim().match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
    return m ? { n: Number(m[1]), unit: m[2].trim() } : null;
  }
  function posInt(v) {
    var m = String(v == null ? '' : v).normalize('NFKC').trim().match(/^(\d+)/);
    return m && Number(m[1]) > 0 ? Number(m[1]) : 0;
  }
  // 在庫の数量: 日数があれば 量（1日量）×日数、回分があれば 量（1回量）×回分。計算できなければ null
  function calcQuantity(it) {
    var q = parseQty(it && it.qty);
    if (!q) return null;
    var k = posInt(it.days) || posInt(it.times);
    if (!k) return null;
    return { n: Math.round(q.n * k * 1000) / 1000, unit: q.unit };
  }
  // 入っている数量が計算と合うか: 'ok' / 'diff'（合わない）/ ''（計算できない・数量なし）
  function quantityCheck(it) {
    var c = calcQuantity(it);
    if (!c || it.quantity === '' || it.quantity == null || isNaN(Number(it.quantity))) return '';
    var unit = abbrUnit(it.unit) || String(it.unit || '');
    var cu = abbrUnit(c.unit) || c.unit;
    return Number(it.quantity) === c.n && (!cu || !unit || cu === unit) ? 'ok' : 'diff';
  }
  // 処方の書き方が入っているか（量・用法・服用時点・日数・回分のどれか）
  function hasRx(s) {
    return !!(s && ['qty', 'timing', 'days', 'times'].some(function (k) { return String(s[k] == null ? '' : s[k]).trim(); }));
  }
  // 1行の処方「アモキシシリンカプセル<TAB>3C<TAB>3×1<TAB>毎食前<TAB>5日間」を読む（タブか2つ以上の空白、無ければ空白で区切る。薬剤名は省略可）
  //   → { name, qty, usage, timing, days, times }
  function parseRxLine(text) {
    // 先頭の番号「(1)」「1)」や印「・」「-」「●」などは除く
    var t = String(text == null ? '' : text).normalize('NFKC').replace(/^\s*(?:\(\d+\)|\d+[).．:、]|[①-⑳]|[・●○◆◇■□▪*＊※-](?!\d))\s*/, '');
    var wide = /\t| {2,}/.test(t.trim());
    var sep = wide ? /\t| {2,}/ : /\s+/;   // タブや広い空白が無ければ1つの空白で区切る
    var parts = t.split(sep).map(function (x) { return x.trim(); }).filter(Boolean);
    // 1つの空白で区切ったときは、薬剤名を量（1錠など）の手前までにまとめる（「アムロジピン錠 5mg 1錠 …」の 5mg は名前の一部）
    if (!wide && parts.length > 2) {
      var isQty = function (x) { return /^\d+(?:\.\d+)?\s*[A-Za-zμµ%ぁ-んァ-ヶ一-龥]{0,4}$/.test(x) && !/^\d+\s*(?:日間|日分|日|回分)$/.test(x); };
      var isPart = function (x) { return /^\d+\s*[×xX*]\s*\d+$/.test(x) || /^\d+\s*(?:日間|日分|日|回分)$/.test(x); };
      if (!isQty(parts[0]) && !isPart(parts[0])) {
        var b = -1;
        for (var i = 1; i < parts.length && b < 0; i++) {
          if ((isQty(parts[i]) && !(i + 1 < parts.length && isQty(parts[i + 1]))) || isPart(parts[i])) b = i;
        }
        if (b > 1) parts = [parts.slice(0, b).join(' ')].concat(parts.slice(b));
      }
    }
    var o = { name: '', qty: '', usage: '', timing: '', days: '', times: '' };
    var rest = [];
    parts.forEach(function (x, i) {
      var m;
      if ((m = x.match(/^(\d+)\s*(?:日間|日分|日)$/))) o.days = m[1];
      else if ((m = x.match(/^(\d+)\s*回分$/))) o.times = m[1];
      else if (/^\d+(?:\.\d+)?\s*[A-Za-zμµ%ぁ-んァ-ヶ一-龥]{0,4}$/.test(x) && !o.qty && (i > 0 || parts.length < 5)) o.qty = x;
      else if (/^(?:\d+\s*[×xX*]\s*\d+|分\s*\d+|1日\s*\d+\s*回|1回)$/.test(x) && !o.usage) o.usage = x;
      else rest.push({ x: x, i: i });
    });
    if (rest.length && rest[0].i === 0) o.name = rest.shift().x;
    o.timing = rest.map(function (r) { return r.x; }).join(' ');
    return o;
  }
  // 1行で見せる処方（例: 3C　3×1　毎食前　5日間）
  function rxText(s) {
    if (!s) return '';
    return [s.qty, s.usage, s.timing, posInt(s.days) ? posInt(s.days) + '日間' : '', posInt(s.times) ? posInt(s.times) + '回分' : '']
      .map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean).join('　');
  }

  // ---- お気に入りセット ----
  // セットの中身の表示（例: 「アモキシシリンカプセル250mg 12C」）
  function favSetDetail(s) {
    if (!s) return '';
    const q = String(s.quantity == null ? '' : s.quantity).trim();
    const rx = hasRx(s) ? rxText(s) : '';
    return String(s.drugName || '').trim() + (rx ? ' ' + rx : q ? ' ' + q + String(s.unit || '').trim() : '');
  }

  // ボタンに出す名前（名前が無ければ中身）
  function favSetLabel(s) {
    const n = s ? String(s.name || '').trim() : '';
    return n || favSetDetail(s);
  }

  // ---- 患者マスタにない患者 ----
  function patientKeyNorm(v) {
    return String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, '');
  }

  // お守り薬のうち、患者が患者マスタに見つからないもの。
  // 患者IDがあれば ID で照合し、ID が無い（または、マスタ側の同名の患者に ID が無い）ときは氏名で照合する
  function stocksMissingFromMaster(stocks, patients) {
    if (!patients || !patients.length) return [];
    const ids = new Set();
    const names = new Map(); // 氏名 → マスタ側に ID の無い人がいるか
    patients.forEach(function (p) {
      const id = patientKeyNorm(p.id);
      if (id) ids.add(id);
      const n = patientKeyNorm(p.name);
      if (n) names.set(n, names.get(n) || !id);
    });
    return stocks.filter(function (s) {
      const id = patientKeyNorm(s.patientId);
      const n = patientKeyNorm(s.patientName);
      if (id && ids.has(id)) return false;
      if (names.has(n) && (!id || names.get(n))) return false;
      return true;
    });
  }

  // 医師ごとにまとめる。戻り値: [{ key, name, items: [使用記録...] }] を医師名のかな順
  // items は発行が古い（待たせている）順
  function groupByDoctor(usages) {
    const map = new Map();
    usages.forEach(function (u) {
      const k = doctorKey(u.doctorName);
      if (!map.has(k)) map.set(k, { key: k, name: String(u.doctorName || '').trim() || '（医師名なし）', items: [] });
      map.get(k).items.push(u);
    });
    const groups = Array.from(map.values());
    groups.forEach(function (g) {
      g.items.sort(function (a, b) {
        return String(a.memoIssuedAt || '').localeCompare(String(b.memoIssuedAt || '')) || a.no - b.no;
      });
    });
    groups.sort(function (a, b) { return a.name.localeCompare(b.name, 'ja'); });
    return groups;
  }

  return {
    searchNorm: searchNorm,
    matchesQuery: matchesQuery,
    memoState: memoState,
    stocksMissingFromMaster: stocksMissingFromMaster,
    abbrUnit: abbrUnit,
    unitFromSpec: unitFromSpec,
    unitOfDrug: unitOfDrug,
    favSetDetail: favSetDetail,
    parseQty: parseQty,
    calcQuantity: calcQuantity,
    quantityCheck: quantityCheck,
    hasRx: hasRx,
    parseRxLine: parseRxLine,
    rxText: rxText,
    favSetLabel: favSetLabel,
    doctorKey: doctorKey,
    waitingDays: waitingDays,
    groupByDoctor: groupByDoctor,
    parseDate: parseDate,
    toISO: toISO,
    formatDate: formatDate,
    addMonths: addMonths,
    addDays: addDays,
    diffDays: diffDays,
    thresholds: thresholds,
    statusOf: statusOf,
    parseYearMonth: parseYearMonth,
    actualThresholds: actualThresholds,
    statusByThresholds: statusByThresholds,
    elapsedText: elapsedText,
    monthsText: monthsText,
  };
});
