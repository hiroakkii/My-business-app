/* 相互作用チェック用コード: 貼り付けた処方の文から薬剤名だけを取り出し、薬価基準収載医薬品コードを探す
 * （ブラウザでは window.KeggLogic、テストでは require で使う。薬価データは window.DRUG_DATA / init(data) で渡す）
 * 薬剤名の取り出しは持参薬管理（apps/jisan）の取り込みと同じ考え方。
 */
(function (root) {
  'use strict';

  // ---------- 文字の正規化（ひらがな／カタカナ、全角／半角の違いを無視して比べる） ----------
  function norm(s) {
    s = String(s || '').normalize('NFKC').toLowerCase();
    let o = '';
    for (const ch of s) {
      const c = ch.charCodeAt(0);
      if (c >= 0x30a1 && c <= 0x30f6) o += String.fromCharCode(c - 0x60);
      else if (ch === ' ' || ch === '・' || ch === '-' || ch === '’' || ch === "'") continue;
      else o += ch;
    }
    return o;
  }

  // ---------- 薬価データ ----------
  let D = null, items = [], ingNorm = [], byCode = new Map();
  function init(data) {
    D = data;
    ingNorm = D.i.map(norm);
    items = D.r.map((r) => ({ kbn: r[0], code: r[1], ing: r[2], spec: r[3], name: r[4], maker: r[5], type: r[6], price: r[7],
      nb: norm(r[4]), ni: ingNorm[r[2]], nm: norm(r[5]) }));
    byCode = new Map(items.map((it) => [it.code, it]));
    return items.length;
  }
  function itemByCode(code) { return byCode.get(code) || null; }
  function tp(it) { return it.type === 1 ? 0 : it.type === 2 ? 1 : 2; }

  // 空白区切りの語をすべて含む商品（持参薬管理の検索と同じ並び: 前方一致 → 先発 → 名前の短い順）
  function search(q) {
    const tokens = String(q || '').normalize('NFKC').split(/\s+/).map(norm).filter(Boolean);
    if (!tokens.length) return [];
    const t0 = tokens[0];
    const hits = [];
    for (const it of items) {
      const all = it.nb + '|' + it.ni + '|' + it.nm;
      if (!tokens.every((t) => all.includes(t))) continue;
      const sc = it.nb.startsWith(t0) || it.ni.startsWith(t0) ? 0 : it.nb.includes(t0) ? 1 : it.ni.includes(t0) ? 2 : 3;
      hits.push({ it, sc });
    }
    hits.sort((a, b) => a.sc - b.sc || tp(a.it) - tp(b.it) || a.it.nb.length - b.it.nb.length || (a.it.code < b.it.code ? -1 : 1));
    return hits.map((h) => h.it);
  }

  // ---------- 1行から薬剤名だけを取り出す ----------
  const UNIT = '(?:錠|カプセル|包|滴|個|枚|本|袋|cap|CP|T|C)';
  const NUM = '\\d+(?:\\.\\d+)?(?:/\\d+)?';
  const TIM_U = '(?:毎食|[朝昼夕](?:[・,、]?[朝昼夕]){0,2}食?)(?:直前|直後|前|後|間)|就寝前|眠前|寝る前|起床時';
  const CUT = [
    new RegExp('残(?:薬|り)?(?:数)?[:：\\s]*' + NUM),                         // 残10
    new RegExp('(?:朝|昼|夕|就寝前|寝前)\\s*' + NUM + '\\s*' + UNIT),            // 朝1錠
    new RegExp('(?:' + TIM_U + ')'),                                            // 毎食後
    /1日\s*\d+\s*回|1回|頓服|頓用|疼痛時|不眠時|発熱時|便秘時|週\s*\d\s*回|分\s*\d/, // 1日3回・分3
    new RegExp('(?:^|\\s)' + NUM + '\\s*' + UNIT + '(?![a-z])', 'i'),          // 3T・2錠（前に空白）
    /\d+\s*[×xX＊*]\s*\d+/,                                                     // 3×1
    /\d+\s*(?:日分|日間|週間)/,                                                 // 14日分
  ];
  const DAYS_ONLY = /^[\s(【[]*(?:処方日数|投与日数|日数|合計|計)?[:：\s]*\d+\s*(?:日分|日間|日|週間分?|週分)[\s)】\]]*$/;
  const SKIP_LINE = /^(?:rp\.?\s*\d*|処方|薬剤名|薬品名|医薬品名|【?般】?)$/i;

  function extractName(line) {
    let s = String(line == null ? '' : line).normalize('NFKC').replace(/　/g, ' ').trim();
    // 先頭の番号・記号（(2)・2)・2.・①・Rp1 など）
    s = s.replace(/^(?:rp\.?\s*\d*\s*[:)．.]?\s*)?(?:\(\d+\)|\d+\s*[.)、]|[①-⑳]|[・•●■▪\-–])\s*/i, '').trim();
    if (!s || DAYS_ONLY.test(s) || SKIP_LINE.test(s)) return null;
    let name;
    if (s.includes('\t')) {
      const cells = s.split('\t').map((c) => c.trim()).filter((c) => c && !DAYS_ONLY.test(c));
      if (cells.length > 1 && /^\d+$/.test(cells[0])) cells.shift();
      name = cells[0] || '';
    } else {
      let idx = s.length;
      for (const re of CUT) { const m = s.match(re); if (m && m.index > 0 && m.index < idx) idx = m.index; }
      name = s.slice(0, idx);
    }
    name = name.replace(/^【[^】]*】/, '').replace(/[【】]/g, '').trim();
    if (!name || DAYS_ONLY.test(name) || /^[\d.\s]+$/.test(name)) return null;
    return name;
  }

  // ---------- 薬剤名 → 商品 ----------
  // 含量（例: 5mg、0.5%）
  function strengthOf(name) {
    const m = String(name).normalize('NFKC').match(/\d+(?:\.\d+)?\s*(?:mg|g|μg|µg|mL|%)/i);
    return m ? m[0].replace(/\s+/g, '') : '';
  }
  // 名前のうち、含量や剤形を除いた中心の部分（例: 2mgセルシン錠 → セルシン、アムロジピン錠5mg「サワイ」 → アムロジピン）
  function headOf(name) {
    const s = String(name).normalize('NFKC').replace(/[「『][^」』]*[」』]/g, '').replace(/\d+(?:\.\d+)?\s*(?:mg|g|μg|µg|mL|%)/ig, ' ');
    const m = s.match(/[ァ-ヿー]{2,}|[一-鿿ぁ-ゖ]{2,}/);
    if (!m) return '';
    return m[0].replace(/(?:OD|口腔内崩壊|徐放|腸溶)?(?:錠|カプセル|細粒|顆粒|散|シロップ|ドライシロップ|テープ|パップ|軟膏|クリーム|ゲル|液|注)$/, '');
  }
  // 試す書き方: そのまま → mg を外す → かっこを外す → 「メーカー」を外す → 含量を後ろへ（2mgセルシン錠 → セルシン錠2mg）
  function variants(name) {
    const n = String(name).normalize('NFKC').trim();
    const plain = n.replace(/[「『][^」』]*[」』]/g, '').trim();
    const vs = [n, n.replace(/(\d)\s*mg(?![a-zA-Z])/g, '$1'), n.replace(/[(（][^)）]*[)）]/g, '').trim(), plain];
    const lead = plain.match(/^(\d+(?:\.\d+)?\s*(?:mg|g|μg|µg|mL|%))\s*(.+)$/i);
    if (lead) vs.push(lead[2] + lead[1].replace(/\s+/g, ''));
    return vs.filter((v, i) => v && vs.indexOf(v) === i);
  }

  // 1つに決まる商品（決まらなければ null）
  function matchDrug(name) {
    for (const v of variants(name)) {
      const res = search(v);
      if (!res.length) continue;
      const exact = res.filter((p) => p.nb === norm(v));
      if (exact.length === 1) return exact[0];
      if (res.length === 1) return res[0];
    }
    // 名前の中心＋含量（例: セルシン 2mg）で1つに決まるとき
    const h = headOf(name), st = strengthOf(name);
    if (h.length >= 3 && st) {
      const strRe = new RegExp('(?<![\\d.])' + st.replace(/[.%]/g, '\\$&'), 'i');
      // 含量は商品名ではなく規格（例: 5mg1錠）にしか書かれていないことがあるので、名前の中心で探して規格で絞る
      const res = search(h).filter((p) => strRe.test((p.name + ' ' + p.spec).normalize('NFKC')));
      if (res.length === 1) return res[0];
    }
    return null;
  }

  // 候補（当たりそうな順: 含量が同じ → 剤形が同じ → 「メーカー」付きの後発品名なら一般名収載の品目）
  function candidates(name, max) {
    const seen = new Set(), out = [];
    const h = headOf(name), st = strengthOf(name);
    const vs = variants(name);
    if (h.length >= 3 && st) vs.push(h + ' ' + st);
    if (h.length >= 3) vs.push(h);
    vs.forEach((v) => search(v).forEach((p) => { if (out.length < 60 && !seen.has(p.code)) { seen.add(p.code); out.push(p); } }));
    const nn = String(name).normalize('NFKC');
    const strRe = st ? new RegExp('(?<![\\d.])' + st.replace(/[.%]/g, '\\$&'), 'i') : null;
    const od = /OD|口腔内崩壊/.test(nn), generic = /[「『]/.test(nn);
    const score = (p) => {
      const t = (p.name + ' ' + p.spec).normalize('NFKC');
      return (strRe && !strRe.test(t) ? 4 : 0) + ((/OD|口腔内崩壊/.test(t)) !== od ? 2 : 0) + (generic && p.maker ? 1 : 0);
    };
    return out.map((p, i) => ({ p, i, s: score(p) })).sort((a, b) => a.s - b.s || a.i - b.i).slice(0, max || 12).map((x) => x.p);
  }

  // 貼り付けた文全体 → [{ src, name, item（決まった商品 or null）, cands }]
  function analyze(text) {
    return String(text || '').split(/\r?\n/).map((line) => {
      const name = extractName(line);
      if (!name) return null;
      const item = matchDrug(name);
      return { src: line.trim(), name, item, cands: item ? [] : candidates(name) };
    }).filter(Boolean);
  }

  const api = { init, norm, search, extractName, strengthOf, headOf, variants, matchDrug, candidates, analyze, itemByCode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.KeggLogic = api;
    if (root.DRUG_DATA) init(root.DRUG_DATA);
  }
})(typeof window !== 'undefined' ? window : globalThis);
