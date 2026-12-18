/*
 * 患者情報閲覧: 各アプリに入力した内容を、患者ごとに1画面で見る（見るだけ。入力・修正は各アプリで行う）
 *
 * パソコン内のファイルとして開くと、各アプリと同じブラウザ内の保存場所を使うので、そのデータを読みに行く。
 * このアプリからは何も書き込まない（各アプリのデータを壊さないため）。
 */
(function () {
  'use strict';
  const P = window.PatientLogic, R = window.RenalLogic, PD = window.PdLogic, S = window.StockLogic;
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => (v == null || !isFinite(v) ? '－' : Number(v).toFixed(d));
  const pad = (n) => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const inPortal = window.parent !== window;

  function readJSON(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }

  // 持参薬管理の保存データ（IndexedDB）。無いときに空のデータベースを作らないよう、作成が始まったら取り消す
  function readJisan() {
    return new Promise((res) => {
      let req;
      try { req = indexedDB.open('jisan-yaku-db'); } catch (e) { res({ records: [], master: [] }); return; }
      req.onupgradeneeded = (e) => { try { e.target.transaction.abort(); } catch (err) { /* 無視 */ } };
      req.onerror = () => res({ records: [], master: [] });
      req.onblocked = () => res({ records: [], master: [] });
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();   // 持参薬管理が新しい形に作り直すときは譲る
        const names = Array.from(db.objectStoreNames);
        const all = (store) => new Promise((ok) => {
          if (!names.includes(store)) { ok([]); return; }
          try {
            const r = db.transaction(store, 'readonly').objectStore(store).getAll();
            r.onsuccess = () => ok(r.result || []);
            r.onerror = () => ok([]);
          } catch (e) { ok([]); }
        });
        Promise.all([all('patients'), all('master')]).then(([records, master]) => { db.close(); res({ records, master }); });
      };
    });
  }

  // ---------- 各アプリのデータを読む ----------
  let data = null, people = [], selKey = '';
  async function loadAll() {
    const d = {
      stock: readJSON('abx-stock-control-v1') || {},
      renal: readJSON('renalKanri.v1') || {},
      renalMaster: (readJSON('renalKanri.master') || {}).list || [],
      blood: readJSON('bloodKanri.v1') || {},
      bloodMaster: (readJSON('bloodKanri.master') || {}).list || [],
      pd: readJSON('pdKanri.v1') || {},
      pdMaster: (readJSON('pdKanri.master') || {}).list || [],
      vaccine: readJSON('vaccineKanri.v1') || {},
      orderMaster: (readJSON('homeTransitionOrder.master.v1') || {}).patients || [],
      orderHistory: readJSON('homeTransitionOrder.history.v1') || [],
      jisan: await readJisan(),
      shoho: readJSON('shohoKanri.v1') || {},
      shohoMaster: (readJSON('shohoKanri.master') || {}).list || [],
    };
    if (!Array.isArray(d.shoho.patients)) d.shoho.patients = [];
    if (!Array.isArray(d.shoho.log)) d.shoho.log = [];
    ['patients', 'stocks', 'usages'].forEach((k) => { if (!Array.isArray(d.stock[k])) d.stock[k] = []; });
    if (!Array.isArray(d.renal.patients)) d.renal.patients = [];
    if (!Array.isArray(d.blood.patients)) d.blood.patients = [];
    if (!Array.isArray(d.pd.patients)) d.pd.patients = [];
    if (!Array.isArray(d.orderHistory)) d.orderHistory = [];
    const vm = d.vaccine.master && Array.isArray(d.vaccine.master.list) ? d.vaccine.master.list : [];
    d.vaccineMaster = vm;
    d.vaccineEntries = d.vaccine.entries && typeof d.vaccine.entries === 'object' ? d.vaccine.entries : {};

    // 患者の候補: 各アプリの患者マスタ＋各アプリに登録されている患者
    const list = [];
    const add = (from, id, name, extra) => list.push(Object.assign({ from, id, name }, extra || {}));
    vm.forEach((p) => add('vaccine', p.id, p.name, { kana: p.kana, birth: p.birth, addr: p.addr, gh: p.gh }));
    d.orderMaster.forEach((p) => add('order', p.id, p.name, { kana: p.kana, birth: p.birth, sex: p.sex, addr: p.address }));
    d.renalMaster.forEach((p) => add('renal', p.id, p.name, { kana: p.kana, birth: p.birth, sex: p.sex }));
    d.pdMaster.forEach((p) => add('pd', p.id, p.name, { kana: p.kana }));
    d.bloodMaster.forEach((p) => add('blood', p.id, p.name, { kana: p.kana, birth: p.birth, sex: p.sex }));
    d.shohoMaster.forEach((p) => add('shoho', p.id, p.name, { kana: p.kana, birth: p.birth, addr: p.addr, gh: p.gh }));
    d.shoho.patients.forEach((p) => add('shoho', p.id, p.name, { kana: p.kana, gh: p.gh }));
    d.stock.patients.forEach((p) => add('stock', p.id, p.name, { kana: p.kana }));
    d.jisan.master.forEach((p) => add('jisan', p.pid, p.name, { kana: p.kana }));
    d.renal.patients.forEach((p) => add('renal', p.pid, p.name, { kana: p.kana, birth: p.birth, sex: p.sex }));
    d.pd.patients.forEach((p) => add('pd', p.pid, p.name, { kana: p.kana }));
    d.blood.patients.forEach((p) => add('blood', p.pid, p.name, { kana: p.kana, birth: p.birth, sex: p.sex }));
    d.stock.stocks.forEach((s) => add('stock', s.patientId, s.patientName));
    d.jisan.records.forEach((r) => add('jisan', r.pid, r.name));
    d.orderHistory.forEach((h) => h && h.doc && add('order', h.doc.pt_id, h.doc.pt_name, { kana: h.doc.pt_kana }));
    data = d;
    people = P.buildPeople(list);
    people.forEach((p) => { p.has = summaryOf(p); });
  }

  // ---------- 患者ごとに集める ----------
  const mk = (p, pid, name) => P.matchKind(p, pid, name);
  function gather(p) {
    const d = data;
    const by = (arr, get) => arr.map((x) => ({ x, how: mk(p, ...get(x)) })).filter((o) => o.how);
    return {
      renal: by(d.renal.patients, (x) => [x.pid, x.name]),
      stocks: by(d.stock.stocks, (x) => [x.patientId, x.patientName]),
      usages: by(d.stock.usages, (x) => [x.patientId, x.patientName]),
      jisan: by(d.jisan.records, (x) => [x.pid, x.name]),
      pd: by(d.pd.patients, (x) => [x.pid, x.name]),
      blood: by(d.blood.patients, (x) => [x.pid, x.name]),
      vaccine: VACCINES.map((v) => ({ v, list: p.id ? (d.vaccineEntries[v.id] || []).filter((e) => P.normId(e.pid) === P.normId(p.id)) : [] })),
      order: by(d.orderHistory.filter((h) => h && h.doc), (h) => [h.doc.pt_id, h.doc.pt_name]),
      shoho: by(d.shoho.patients, (x) => [x.id, x.name]),
      shohoLog: by(d.shoho.log, (x) => [x.id, x.name]),
    };
  }
  // 患者リストに出す「どのアプリに記録があるか」
  function summaryOf(p) {
    const g = gather(p), out = [];
    if (g.shoho.some((o) => o.x.status !== '終了')) out.push('処方');
    if (g.renal.some((o) => (o.x.labs || []).length)) out.push('腎');
    if (g.stocks.some((o) => o.x.state === '在庫')) out.push('お守り');
    if (g.jisan.length) out.push('持参');
    if (g.pd.length) out.push('PD');
    if (g.blood.some((o) => (o.x.txs || []).length || (o.x.labs || []).length)) out.push('血液');
    if (g.vaccine.some((v) => v.list.length)) out.push('ワクチン');
    if (g.order.length) out.push('指示書');
    return out;
  }

  const VACCINES = [
    { id: 'flu', label: 'インフルエンザ' }, { id: 'covid', label: 'コロナ' },
    { id: 'zoster', label: '帯状疱疹' }, { id: 'pneumo', label: '肺炎球菌' },
  ];
  const APP_LABEL = { shoho: '処方管理', renal: '腎機能管理', stock: '薬剤在庫管理', jisan: '持参薬管理', pd: '腹膜透析管理', blood: '血液製剤管理', vaccine: 'ワクチン接種管理', order: '指示書' };

  // ---------- 患者リスト ----------
  function renderList() {
    const q = $('#search').value;
    const shown = P.searchPeople(people, q).filter((p) => q.trim() || !$('#only-rec').checked || p.has.length);
    $('#count').textContent = people.length + '名';
    $('#list').innerHTML = shown.slice(0, 300).map((p) =>
      '<li data-key="' + esc(p.key) + '" class="' + (p.key === selKey ? 'sel' : '') + '"><b>' + esc(p.name || '（氏名なし）') + '</b>' +
      '<small>' + esc(p.id ? 'ID ' + p.id : 'ID なし') + (p.kana ? '　' + esc(p.kana) : '') + '</small>' +
      (p.has.length ? '<span class="tags">' + p.has.map((t) => '<i>' + esc(t) + '</i>').join('') + '</span>' : '') + '</li>'
    ).join('') || '<li class="empty">' + (people.length ? '該当する患者がいません' : '患者がいません。各アプリで患者マスタを取り込むか、患者を登録してください。') + '</li>';
    $('#list-hint').textContent = shown.length > 300 ? '先頭の300名だけ表示しています。検索して絞り込んでください。' : '';
  }

  // ---------- 1人分の表示 ----------
  // data-pk の付いた所が「薬局用印刷」で外せる項目（表の見出しに付けたときは、その列）
  const pk = (k) => ' data-pk="' + k + '"';
  const sp = (k, html) => '<span class="pki"' + pk(k) + '>' + html + '</span>';
  const th = (k, t) => '<th' + pk(k) + '>' + t + '</th>';
  function section(app, title, body, opts) {
    const o = opts || {};
    const open = o.noOpen ? '' : '<button type="button" class="small no-print" data-open="' + app + '">' + esc(APP_LABEL[app]) + 'で開く</button>';
    return '<section class="panel card' + (o.empty ? ' empty' : '') + '"' + (o.empty ? '' : pk(app)) + '><div class="card-head pk-host"><h2>' + esc(title) + '</h2>' +
      (o.byName ? '<span class="byname" title="この欄には、ID が入っていない記録を氏名が同じなので表示しています。同姓同名の別の患者の記録が混ざっていないか確認してください（元のアプリで ID を入れると、ID で照合します）">⚠ 氏名で照合（IDなし・同姓同名に注意）</span>' : '') +
      '<span class="spacer"></span>' + open + '</div>' + body + '</section>';
  }
  const none = (t) => '<p class="none">' + esc(t || '記録なし') + '</p>';
  const byName = (arr) => arr.some((o) => o.how === 'name');

  function renderBasic(p) {
    const age = P.ageAt(p.birth);
    const row = (k, label, v) => '<tr' + pk('basic.' + k) + '><th>' + label + '</th><td>' + (v ? esc(v) : '<span class="muted">－</span>') + '</td></tr>';
    return '<section class="panel card basic"><div class="card-head"><h2>' + esc(p.name || '（氏名なし）') + ' <small>' + esc(p.kana) + '</small></h2></div>' +
      '<table class="kv">' + row('id', 'ID', p.id) + row('birth', '生年月日', p.birth ? P.fmtDate(p.birth) + (age != null ? '（' + age + '歳）' : '') : '') +
      row('sex', '性別', P.sexText(p.sex)) + row('addr', '住所', p.addr) + row('gh', 'グループホーム', p.gh) + '</table></section>';
  }

  // 腎機能: 表示する採血は患者ごとに選ぶ（画面を開いている間だけ覚える。選んでいなければ最新だけ）
  const renalPick = {};
  function renderRenal(p, g) {
    const pts = g.renal.map((o) => o.x).filter((x) => (x.labs || []).length);
    if (!pts.length) return section('renal', '腎機能', none(), { empty: true });
    const rp = pts[0];
    const labs = (rp.labs || []).filter((x) => R.parseISO(x.date) != null).slice().sort((a, b) => b.date.localeCompare(a.date));
    const all = labs.map((l, i) => ({ id: l.date + '#' + i, l, r: R.calc(l, rp, rp.bodies || []) }));
    const saved = renalPick[p.key];
    const sel = saved ? all.filter((o) => saved.includes(o.id)) : all.slice(0, 1);
    const showRu = pset.roundUp !== false;
    const anyRu = all.some((o) => o.r.roundUp);
    const val = (v, d) => (v == null || !isFinite(v) ? '<span class="muted">－</span>' : fmt(v, d == null ? 1 : d));
    const grade = (x) => x ? '<br><span class="g g-' + x.g + '">' + x.g + ' ' + esc(x.text) + '</span>' : '';
    const unit = (t, u) => t + '<br><small>' + u + '</small>';
    const pick = '<div class="renal-pick no-print"><b>表示する採血</b>' +
      all.map((o) => '<label><input type="checkbox" data-renal-pick="' + esc(o.id) + '"' + (sel.includes(o) ? ' checked' : '') + '> ' + esc(P.fmtDate(o.l.date)) +
        (o.r.roundUp ? '<small class="ru-mark" title="Cr が 0.6 未満（ラウンドアップ法の対象）">RU</small>' : '') + '</label>').join('') +
      '<button type="button" class="small" data-renal-all="latest">最新だけ</button><button type="button" class="small" data-renal-all="all">すべて</button>' +
      (anyRu ? '<label class="ru-opt"><input type="checkbox" id="renal-ru"' + (showRu ? ' checked' : '') + '> ラウンドアップ法の結果も表示（Cr が 0.6 未満の採血）</label>' : '') + '</div>';
    const rows = sel.map(({ r }) => {
      let h = '<tr><td>' + esc(P.fmtDate(r.date)) + '</td><td>' + (r.age != null ? r.age + '歳' : '－') + '</td><td>' + val(r.cr, 2) + '</td><td>' + val(r.cys, 2) + '</td>' +
        '<td>' + val(r.egfrCre) + grade(r.gradeCre) + '</td><td>' + val(r.egfrCys) + grade(r.gradeCys) + '</td>' +
        '<td>' + val(r.indCre) + '</td><td>' + val(r.indCys) + '</td><td>' + val(r.ccr) + '</td></tr>';
      if (showRu && r.roundUp) {
        const g2 = R.grade(r.egfrCreR);
        h += '<tr class="ru"><td>└ ラウンドアップ法</td><td></td><td>0.60 <small>として</small></td><td></td>' +
          '<td>' + val(r.egfrCreR) + grade(g2) + '</td><td></td><td>' + val(R.individual(r.egfrCreR, r.bsa)) + '</td><td></td><td>' + val(r.ccrR) + '</td></tr>';
      }
      return h;
    }).join('');
    const latest = all[0].r;
    const differ = all.filter((o) => o.r.gradeDiffer);
    const bodies = (rp.bodies || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const h = bodies.find((b) => b.height != null && b.height !== ''), w = bodies.find((b) => b.weight != null && b.weight !== '');
    const body = pick +
      (sel.length ? '<table class="list renal-t"><thead><tr>' + th('renal.date', '採血日') + th('renal.age', '年齢') + th('renal.cr', unit('Cr', 'mg/dL')) + th('renal.cys', unit('シスタチンC', 'mg/L')) +
        th('renal.egfrCre', unit('標準化eGFRcre', 'mL/min/1.73m²')) + th('renal.egfrCys', unit('標準化eGFRcys', 'mL/min/1.73m²')) +
        th('renal.indCre', unit('個別化eGFRcre', 'mL/min')) + th('renal.indCys', unit('個別化eGFRcys', 'mL/min')) + th('renal.ccr', unit('CCr', 'mL/min')) +
        '</tr></thead><tbody>' + rows + '</tbody></table>' : none('表示する採血が選ばれていません（上で選んでください）')) +
      '<p class="sub fit">' +
      (latest.gradeDiffer ? sp('renal.differ', '<span class="alert">最新の採血で eGFRcre と eGFRcys の区分が違います</span>')
        : differ.length ? sp('renal.differ', '<span class="caution">過去に区分が違った採血が ' + differ.length + '回（そのうち最新は ' + esc(P.fmtDate(differ[0].r.date)) + '）</span>') : '') +
      sp('renal.height', '最新の身長 ' + (h ? esc(h.height) + ' cm（' + esc(P.fmtDate(h.date)) + '）' : '－')) +
      sp('renal.weight', '最新の体重 ' + (w ? esc(w.weight) + ' kg（' + esc(P.fmtDate(w.date)) + '）' : '－')) +
      sp('renal.count', '採血の記録 ' + labs.length + '件') + '</p>';
    return section('renal', '腎機能', body, { byName: byName(g.renal) });
  }

  function stockStatus(s) {
    const pd = S.parseDate(s.prescribedDate || '');
    const ym = S.parseYearMonth(s.actualExpiry || '');
    let t = null;
    if (ym) t = S.actualThresholds(ym);
    else if (pd && s.expiryMonths) t = S.thresholds(pd, Number(s.expiryMonths));
    return t ? S.statusByThresholds(t, new Date()) : '';
  }
  function renderStock(p, g) {
    const active = g.stocks.map((o) => o.x).filter((s) => s.state === '在庫');
    const usages = g.usages.map((o) => o.x).filter((u) => u.kind !== 'removed')
      .sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
    if (!active.length && !usages.length) return section('stock', 'お守り薬（薬剤在庫管理）', none('お守り薬なし'), { empty: true });
    const COLOR = { green: ['', '期限内'], yellow: ['yellow', '期限まで1年未満／半分を経過'], red: ['red', '期限切れ'] };
    const MEMO = { unissued: '処方メモ未発行', waiting: '指示未記載', written: '指示記載済' };
    let body = active.length
      ? '<table class="list"><thead><tr>' + th('stock.drug', '薬剤名') + th('stock.qty', '数量') + th('stock.date', '処方日') + th('stock.doctor', '処方医') + th('stock.expiry', '期限') + '</tr></thead><tbody>' +
        active.map((s) => {
          const st = stockStatus(s), c = COLOR[st] || ['', ''];
          return '<tr class="' + c[0] + '"><td>' + esc(s.drugName) + (S.hasRx && S.hasRx(s) ? '<span class="rx-om">（' + esc(S.rxText(s)) + '）</span>' : s.usage ? '<span class="rx-om">（' + esc(s.usage) + '）</span>' : '') + '</td><td>' + esc((s.quantity || '') + (s.unit || '')) + '</td><td>' + esc(P.fmtDate(s.prescribedDate)) +
            '</td><td>' + esc(s.prescriber || '') + '</td><td>' + (c[1] ? '<span class="chip ' + c[0] + '">' + c[1] + '</span>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>'
      : none('在庫中のお守り薬なし');
    if (usages.length) {
      body += '<div' + pk('stock.usage') + '><h3 class="pk-host">使用記録</h3><table class="list"><thead><tr>' + th('stock.uDate', '使用開始日') + th('stock.uDrug', '薬剤名') +
        th('stock.uDoctor', '開始指示医師') + th('stock.uMemo', '処方メモ') + '</tr></thead><tbody>' +
        usages.slice(0, 10).map((u) => {
          const m = S.memoState(u);
          return '<tr class="' + (m === 'waiting' ? 'red' : m === 'unissued' ? 'yellow' : '') + '"><td>' + esc(P.fmtDate(u.startDate)) + '</td><td>' + esc(u.drugName) +
            '</td><td>' + esc(u.doctorName || '') + '</td><td>' + esc(MEMO[m] || '') + '</td></tr>';
        }).join('') + '</tbody></table>' + (usages.length > 10 ? '<p class="sub">ほか ' + (usages.length - 10) + '件（薬剤在庫管理の使用記録で確認できます）</p>' : '') + '</div>';
    }
    return section('stock', 'お守り薬（薬剤在庫管理）', body, { byName: byName(g.stocks) || byName(g.usages) });
  }

  function renderJisan(p, g) {
    if (!g.jisan.length) return section('jisan', '持参薬', none(), { empty: true });
    const recs = g.jisan.map((o) => o.x).sort((a, b) => String(b.dt || '').localeCompare(String(a.dt || '')) || (b.updated || 0) - (a.updated || 0));
    const r = recs[0], st = r.state || {}, pt = st.patient || {};
    const rows = (st.rows || []).filter((x) => x && x.name);
    const SLOT = { 朝: '朝', 昼: '昼', 夕: '夕', 寝前: '就寝前' };
    const packDays = st.packDays ? Object.keys(SLOT).filter((k) => String(st.packDays[k] || '').trim()).map((k) => SLOT[k] + ' ' + st.packDays[k] + '日分') : [];
    const info = [['dt', '確認日', String(pt.dt || r.dt || '').replace('T', ' ')], ['allergy', 'アレルギー・副作用歴', pt.allergy], ['pack', '一包化', pt.pack], ['crush', '粉砕', pt.crush], ['route', '投与経路', pt.route]]
      .filter((x) => x[2]).map((x) => sp('jisan.' + x[0], '<b>' + esc(x[1]) + '</b> ' + esc(x[2]))).join('');
    const body = '<p class="sub kvline">' + info + '</p>' +
      (packDays.length ? '<p class="sub fit"' + pk('jisan.packDays') + '>一包化の残り: ' + esc(packDays.join('・')) + '</p>' : '') +
      (rows.length ? '<table class="list"><thead><tr>' + th('jisan.name', '薬剤名') + th('jisan.use', '用法') + th('jisan.dose', '用量（1日量）') + th('jisan.rem', '残り') + th('jisan.pack', '一包化') + '</tr></thead><tbody>' +
        rows.map((x) => '<tr><td>' + esc(x.name) + '</td><td>' + esc(x.use || x.freq || '') + '</td><td>' + esc(x.dose || '') + '</td><td>' +
          esc(x.remDays ? x.remDays + '日分' : x.rem ? x.rem : '') + '</td><td>' + (x.pack ? '✓' : '') + '</td></tr>').join('') + '</tbody></table>'
        : none('薬の登録なし')) +
      '<p class="sub"' + pk('jisan.count') + '>薬 ' + rows.length + '種類' + (recs.length > 1 ? '　（持参薬の記録 ' + recs.length + '件のうち最新）' : '') + '</p>';
    return section('jisan', '持参薬', body, { byName: byName(g.jisan) });
  }

  // 血液製剤: 赤血球製剤の累積とフェリチンの確認、最新の採血、最近の投与
  function renderBlood(p, g) {
    const pts = g.blood.map((o) => o.x).filter((x) => (x.txs || []).length || (x.labs || []).length);
    if (!pts.length || !window.BloodLogic) return section('blood', '血液製剤', none(), { empty: true });
    const B = window.BloodLogic, x = pts[0];
    const st = B.ferritinStatus(x);
    const one = (k, d) => { const l = B.latestLab(x.labs, k); return l ? '<b>' + esc(k === 'plt' && l.pltLt ? B.pltText(l) : Number(l[k]).toFixed(d)) + '</b>（' + esc(P.fmtDate(l.date)) + '）' : '－'; };
    const txs = (x.txs || []).filter((t) => t && t.date).slice().sort((a, b) => b.date.localeCompare(a.date));
    const fer = st.level === 0 ? '' : st.warn
      ? '<span class="alert">赤血球製剤の累積が ' + st.limit + ' 単位を超えました（' + esc(P.fmtDate(st.crossDate)) + '）。フェリチン未確認</span>'
      : '<span class="pki">' + st.limit + ' 単位超え：フェリチン確認済み（' + esc(P.fmtDate(st.confirmDate)) + '）</span>';
    const body =
      '<p class="sub fit">' + sp('blood.cum', '赤血球製剤の累積 <b>' + esc(st.total) + ' 単位</b>' + (x.cumSince ? '（' + esc(P.fmtDate(x.cumSince)) + 'から）' : '')) +
      (st.soon && !st.warn && st.total ? sp('blood.soon', '<span class="caution">あと ' + esc(st.toNext) + ' 単位で ' + esc(st.next) + ' 単位</span>') : '') + '</p>' +
      (fer ? '<p class="sub"' + pk('blood.fer') + '>' + fer + '</p>' : '') +
      '<p class="sub fit"' + pk('blood.lab') + '>最新の採血　Hb ' + one('hb', 1) + ' g/dL　Plt ' + one('plt', 1) + ' ×10⁴/μL　フェリチン ' + one('ferritin', 0) + ' ng/mL</p>' +
      (txs.length ? '<table class="list"><thead><tr>' + th('blood.date', '投与日') + th('blood.product', '血液製剤') + th('blood.lot', 'ロット番号') + th('blood.units', '単位数') + th('blood.ml', '投与量') + '</tr></thead><tbody>' +
        txs.slice(0, 5).map((t) => '<tr><td>' + esc(P.fmtDate(t.date)) + '</td><td>' + esc(B.productName(t)) + '</td><td>' + esc(B.splitLots(t.lot).join('、')) + '</td><td>' + (t.units != null ? esc(t.units) + ' 単位' : '－') + '</td><td>' + (t.ml != null ? esc(t.ml) + ' mL' : '－') + '</td></tr>').join('') +
        '</tbody></table>' + (txs.length > 5 ? '<p class="hint"' + pk('blood.more') + '>ほか ' + (txs.length - 5) + '件（最近の5件を表示）</p>' : '') : none('投与の記録なし'));
    return section('blood', '血液製剤', body, { byName: byName(g.blood) });
  }

  function renderPd(p, g) {
    if (!g.pd.length) return section('pd', '腹膜透析', none(), { empty: true });
    const x = g.pd[0].x, today = todayISO();
    const iw = PD.initialWeightAt(x.initialWeights || [], today) || PD.sortedWeights(x.initialWeights || []).slice(-1)[0];
    const recs = (x.records || []).filter((r) => r && r.date).slice().sort((a, b) => b.date.localeCompare(a.date));
    const last = recs[0];
    const miss = recs.length ? PD.missingDates(x.records || []) : [];
    const dx = (x.dialysates || []).map((d) => esc(d.name + (d.spec ? ' ' + d.spec : '')) + (d.dailyQty ? '　<small>1日 ' + esc(d.dailyQty + (d.dailyUnit || '袋')) + '</small>' : ''));
    const v = (n, u) => (n == null || n === '' ? '－' : esc(n) + ' ' + u);
    const body =
      '<p class="sub fit">' + sp('pd.iw', '初期体重 ' + (iw ? '<b>' + esc(iw.kg) + ' kg</b>（' + esc(P.fmtDate(iw.date)) + 'から）' : '－')) +
      (x.menuSince ? sp('pd.menuSince', '今のメニューの開始日 ' + esc(P.fmtDate(x.menuSince))) : '') + '</p>' +
      (dx.length ? '<div' + pk('pd.dx') + '><ul class="dx">' + dx.map((s) => '<li class="fit">' + s + '</li>').join('') + '</ul></div>' : none('透析液の登録なし')) +
      (last ? '<p class="sub fit"' + pk('pd.last') + '>最新の報告 <b>' + esc(P.fmtDate(last.date)) + '</b>　' +
        (last.off ? '透析休み　' : '初期排液 ' + v(last.drain, 'mL') + '　APD総除水量 ' + v(last.uf, 'mL') + '　') +
        '体重 ' + v(last.weight, 'kg') + '　血圧 ' + (last.sbp != null || last.dbp != null ? esc((last.sbp != null ? last.sbp : '－') + '/' + (last.dbp != null ? last.dbp : '－')) + ' mmHg' : '－') + '</p>'
        : none('報告の記録なし')) +
      (miss.length ? '<p class="sub"' + pk('pd.miss') + '><span class="caution">記録の抜けが ' + miss.length + '日あります</span></p>' : '');
    return section('pd', '腹膜透析', body, { byName: byName(g.pd) });
  }

  // 処方内容（定期処方・続いている臨時処方）
  function rxHtml(S, x) {
    if (!S.rxOf) return '';
    const rx = S.rxOf(x), t = S.localToday();
    // 定期・臨時のどの表も列の幅をそろえる（rx-t。印刷で文字を小さくするときも同じ大きさにする data-fitgroup）
    const thc = (k, t, c) => th(k, t).replace('<th', '<th class="' + c + '"');
    const head = '<thead><tr>' + thc('shoho.rxName', '薬剤名', 'c-name') + thc('shoho.rxQty', '用量', 'c-qty') +
      thc('shoho.rxUsage', '用法', 'c-usage') + thc('shoho.rxDays', '日数', 'c-days') + '</tr></thead>';
    const line = (it, start) => '<tr><td>' + esc(it.name) + (it.omamori ? '<span class="rx-om">（お守り）</span>' : '') +
      (it.start && it.start !== start ? '<span class="rx-om">（' + esc(S.fmtDate(it.start, false)) + 'から使用）</span>' : '') + '</td><td>' + esc(it.qty || '') + '</td><td>' + esc([it.usage, it.timing].filter(Boolean).join(' ')) + '</td><td>' +
      (it.days ? esc(it.days) + '日間' : it.times ? esc(it.times) + '回分' : '') + '</td></tr>';
    let h = '';
    if (rx.regular) {
      h += '<div' + pk('shoho.regular') + '><p class="sub pk-host"><b>定期処方</b>（' + esc(S.fmtDate(rx.regular.since)) + ' に登録）</p><table class="list rx-t" data-fitgroup="rx">' + head + '<tbody>' +
        rx.regular.items.map((it) => line(it, '')).join('') + '</tbody></table></div>';
    }
    const temps = rx.temp.map((y) => ({ y, s: S.tempState(y, t) })).filter((o) => o.s.state !== 'ended')
      .sort((a, b) => String(b.y.start).localeCompare(String(a.y.start)));
    temps.forEach(({ y, s }) => {
      h += '<div' + pk('shoho.temp.' + y.id) + '><p class="sub pk-host"><b>臨時処方</b> ' + esc(S.fmtDate(y.start)) + ' から' +
        (s.state === 'omamori' ? '（お守り）' : s.end ? ' ' + esc(S.fmtDate(s.end)) + ' まで（あと' + s.left + '日）' : '') +
        (y.memo ? '　' + esc(y.memo) : '') + '</p><table class="list rx-t" data-fitgroup="rx">' + head + '<tbody>' + y.items.map((it) => line(it, y.start)).join('') + '</tbody></table></div>';
    });
    // 他院処方
    (rx.other || []).forEach((y) => {
      h += '<div' + pk('shoho.other.' + y.id) + '><p class="sub pk-host"><b>他院処方</b> ' + esc(y.clinic || '医療機関 未入力') + (y.memo ? '　' + esc(y.memo) : '') +
        '</p><table class="list rx-t" data-fitgroup="rx">' + head + '<tbody>' + y.items.map((it) => line(it, '')).join('') + '</tbody></table></div>';
    });
    // OTC・健康食品（リンクは画面だけ。印刷には品名・メモ）
    if (rx.otc && rx.otc.length) {
      const kinds = S.OTC_KINDS || {};
      h += '<div' + pk('shoho.otc') + '><p class="sub pk-host"><b>OTC・健康食品</b></p><ul class="otc-l">' + rx.otc.map((y) => {
        const u = S.safeUrl ? S.safeUrl(y.url) : null;
        return '<li>' + esc(kinds[y.kind] || 'その他') + '：' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(y.name) + '</a>' : esc(y.name)) +
          (y.memo ? '　' + esc(y.memo) : '') + '</li>';
      }).join('') + '</ul></div>';
    }
    return h;
  }
  // 処方管理（次回処方予定日・残薬の日付は処方管理と同じ計算）
  function renderShoho(p, g) {
    if (!g.shoho.length) return section('shoho', '処方予定（処方管理）', none(), { empty: true });
    const S = window.ShohoLogic, x = g.shoho[0].x, c = S.calc(x), f = S.flags(x, S.localToday());
    const d = (iso, bad) => (iso ? '<b' + (bad ? ' class="warn"' : '') + '>' + esc(S.fmtDate(iso)) + '</b>' : '－');
    const man = S.manualOf(x).map((v, i) => (v ? ['次回', '次々回', '3回先'][i] + ' ' + esc(S.fmtDate(v)) : '')).filter(Boolean);
    const kvi = (k, label, v) => '<div class="kvi fit"' + pk('shoho.' + k) + '><span class="k">' + label + '</span><span class="v">' + v + '</span></div>';
    const body =
      '<p class="sub fit">' + sp('shoho.status', '状態 <b>' + esc(x.status || '在籍') + '</b>') + sp('shoho.gh', esc(x.gh || '個人宅')) +
      (x.pharmacy ? sp('shoho.pharmacy', '担当薬局 ' + esc(x.pharmacy)) : '') + '</p>' +
      '<div class="kvgrid">' +
      kvi('last', '前回処方日', d(x.last)) +
      kvi('days', '処方日数（処方間隔）', (x.days ? esc(x.days) + '日' + (c.interval ? '（' + c.interval + '日ごと' + (c.intervalManual ? '・手入力' : '') + '）' : '') : '－') +
        S.mdaysOf(x).map((v, i) => (v ? '　<small>' + ['次回', '次々回', '3回先'][i] + 'は ' + esc(v) + '日分</small>' : '')).join('')) +
      kvi('next', '次回処方予定日', d(c.next, f.overdue) + (man.length ? '　<small>手動: ' + man.join('、') + '</small>' : '')) +
      kvi('zanNow', '現時点の残薬', d(c.zanNow, f.zanPast) + (f.zanSoon ? ' <span class="caution">3日以内</span>' : '')) +
      kvi('zanNext', '次回処方時の残薬', c.zanNext ? esc(S.fmtDate(c.zanNext)) : '－') +
      (S.cumStarted && S.cumStarted(x) ? kvi('cum', '累積処方日数', '<b>' + esc(x.cumDays) + '日分</b>　<small>' +
        (x.cumEdited ? esc(S.fmtDate(x.cumEdited)) + ' に手入力した値から' : x.cumAfter ? esc(S.fmtDate(x.cumAfter)) + ' の処方で残薬調整、その次から' : esc(S.fmtDate(x.cumSince)) + ' から') + '</small>') : '') +
      '</div>' +
      (x.memo || x.note ? '<p class="sub"' + pk('shoho.memo') + '>' + esc([x.memo, x.note ? '付記: ' + x.note : ''].filter(Boolean).join('　')) + '</p>' : '') +
      rxHtml(S, x);
    return section('shoho', '処方予定（処方管理）', body);
  }

  function renderVaccine(p, g) {
    const today = todayISO();
    const any = g.vaccine.some((v) => v.list.length);
    if (!p.id) return section('vaccine', 'ワクチン', none('ID が無いため照合できません'), { empty: true });
    if (!any) return section('vaccine', 'ワクチン', none(), { empty: true });
    const body = '<table class="list"><thead><tr>' + th('vaccine.kind', 'ワクチン') + th('vaccine.state', '状態') + th('vaccine.recv', '受付日') + '</tr></thead><tbody>' +
      g.vaccine.map(({ v, list }) => {
        if (!list.length) return '<tr' + pk('vaccine.' + v.id) + '><td>' + esc(v.label) + '</td><td class="muted">記録なし</td><td></td></tr>';
        return list.slice().sort((a, b) => String(b.recv || '').localeCompare(String(a.recv || ''))).map((e, i) => {
          const s = P.vaccineState(e, today);
          return '<tr class="vs-' + s.key + '"' + pk('vaccine.' + v.id) + (i ? ' data-pk-nobtn="1"' : '') + '><td>' + (i ? '' : esc(v.label)) + '</td><td>' + esc(s.text) + '</td><td>' + esc(P.fmtDate(e.recv)) + '</td></tr>';
        }).join('');
      }).join('') + '</tbody></table>';
    return section('vaccine', 'ワクチン', body);
  }

  function renderOrder(p, g) {
    if (!g.order.length) return section('order', '指示書（在宅移行初期管理料）', none(), { empty: true });
    const list = g.order.map((o) => o.x).sort((a, b) => String(b.doc.createdDate || '').localeCompare(String(a.doc.createdDate || '')));
    const body = '<table class="list"><thead><tr>' + th('order.date', '作成日') + th('order.period', '期間') + th('order.to', '宛先') + '</tr></thead><tbody>' +
      list.map((h) => '<tr><td>' + esc(P.fmtDate(h.doc.createdDate)) + '</td><td>' +
        (h.doc.periodStart || h.doc.periodEnd ? esc(P.fmtDate(h.doc.periodStart) + ' 〜 ' + P.fmtDate(h.doc.periodEnd)) : '<span class="muted">記載なし</span>') +
        '</td><td>' + esc(h.doc.pharmacy || '') + '</td></tr>').join('') + '</tbody></table>';
    return section('order', '指示書（在宅移行初期管理料）', body, { byName: byName(g.order) });
  }

  // ---------- 薬局用印刷（印刷しない項目の設定。全患者共通で保存） ----------
  const PRINT_KEY = 'patientView.print';
  const pset = (() => {
    const s = readJSON(PRINT_KEY) || {};
    return { mode: s.mode === 'pharm' ? 'pharm' : 'normal', off: Array.isArray(s.off) ? s.off.filter((k) => typeof k === 'string') : [], roundUp: s.roundUp !== false };
  })();
  function savePset() { try { localStorage.setItem(PRINT_KEY, JSON.stringify(pset)); } catch (e) { /* 保存できなくても表示は続ける */ } }
  function applyPk() {
    const pharm = pset.mode === 'pharm', off = new Set(pset.off);
    document.body.classList.toggle('pharm', pharm);
    $('#pharm-bar').hidden = !pharm;
    $('#print-btn').textContent = pharm ? 'この患者を印刷（薬局用）' : 'この患者を印刷';
    // 腎機能: 表示する採血・ラウンドアップ法
  $('#detail').addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'renal-ru') { pset.roundUp = t.checked; savePset(); renderDetail(); return; }
    if (!t.dataset.renalPick) return;
    renalPick[selKey] = Array.from(document.querySelectorAll('#detail [data-renal-pick]')).filter((x) => x.checked).map((x) => x.dataset.renalPick);
    renderDetail();
  });
  $('#detail').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-renal-all]');
    if (!b) return;
    const ids = Array.from(document.querySelectorAll('#detail [data-renal-pick]')).map((x) => x.dataset.renalPick);
    renalPick[selKey] = b.dataset.renalAll === 'all' ? ids : ids.slice(0, 1);
    renderDetail();
  });
  document.querySelectorAll('input[name=pmode]').forEach((r) => { r.checked = r.value === pset.mode; });
    document.querySelectorAll('#detail [data-pk]').forEach((el) => {
      const k = el.dataset.pk, isOff = off.has(k);
      el.classList.toggle('pk-off', isOff);
      if (el.dataset.pkNobtn) return;
      let b = el.querySelector(':scope > .pk-x, :scope > .pk-host > .pk-x, :scope > td:last-child > .pk-x');
      if (!b) {
        b = document.createElement('button');
        b.type = 'button'; b.className = 'pk-x no-print'; b.dataset.pkx = k;
        const host = el.querySelector(':scope > .pk-host');
        if (host) host.insertBefore(b, host.querySelector('.spacer'));
        else if (el.tagName === 'TR') el.lastElementChild.appendChild(b);
        else el.appendChild(b);
      }
      b.textContent = isOff ? '↺' : '✕';
      b.title = isOff ? '印刷に戻す' : '薬局用の印刷から外す';
      b.classList.toggle('on', isOff);
    });
    // 見出しを外した列は、その列のマスもまとめて外す
    document.querySelectorAll('#detail table').forEach((t) => {
      const ths = Array.from(t.querySelectorAll('thead th'));
      t.querySelectorAll('tbody tr').forEach((tr) => Array.from(tr.cells).forEach((c, i) => c.classList.toggle('pk-coloff', !!ths[i] && ths[i].classList.contains('pk-off'))));
    });
    $('#pk-reset').disabled = !pset.off.length;
  }

  // ---------- 印刷: 1行に収まらない表・行は文字を小さくする ----------
  // data-fitgroup が同じもの（処方内容の表）は、いちばん小さくする必要があるものに大きさをそろえる
  const FIT_MIN = 6.5;
  function fitAll() {
    const avail = (el) => { const cs = getComputedStyle(el); return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); };
    const over = (el) => {
      if (el.tagName !== 'TABLE') return el.scrollWidth > el.clientWidth + 0.5;
      if (el.getBoundingClientRect().width > avail(el.parentElement) + 0.5) return true;
      return Array.from(el.querySelectorAll('th, td')).some((c) => c.offsetParent && c.scrollWidth > c.clientWidth + 0.5);
    };
    // 1行に収まる文字の大きさ（そのままで収まれば null、最小でも収まらなければ 0）
    const needed = (el) => {
      if (!over(el)) return null;
      let lo = FIT_MIN, hi = parseFloat(getComputedStyle(el).fontSize);
      el.style.fontSize = lo + 'px';
      if (over(el)) { el.style.fontSize = ''; return 0; }
      for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; el.style.fontSize = m + 'px'; if (over(el)) hi = m; else lo = m; }
      el.style.fontSize = '';
      return lo;
    };
    const groups = new Map();
    const rxTables = Array.from(document.querySelectorAll('#detail table.rx-t')).filter((t) => t.offsetParent);
    if (rxTables.length) fitColumns(rxTables, avail);
    document.querySelectorAll('#detail table.list, #detail .fit').forEach((el) => {
      if (!el.offsetParent || el.classList.contains('rx-t')) return;   // 印刷しないもの・処方内容の表（fitColumns で済み）
      el.classList.add('fitnw', 'fitted');
      const key = el.dataset.fitgroup || el;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(el);
    });
    groups.forEach((els) => {
      const sizes = els.map(needed);
      if (sizes.every((v) => v == null)) return;
      if (sizes.some((v) => v === 0)) { els.forEach((el) => el.classList.remove('fitnw')); return; }   // 小さくしても収まらないときは折り返す
      const size = Math.min(...sizes.filter((v) => v != null));
      els.forEach((el) => { el.style.fontSize = size + 'px'; });
    });
  }
  // 処方内容の表（定期・臨時）: どの表も同じ列の幅・同じ文字の大きさにする。
  // 列の幅は全部の表を通して一番長い中身に合わせ、用紙に収まらなければ文字を小さくする（最小でも収まらなければ折り返す）
  function fitColumns(tables, avail) {
    const base = parseFloat(getComputedStyle(tables[0]).fontSize);
    const A = avail(tables[0].parentElement);
    const cols = (t) => Array.from(t.querySelectorAll('thead th'));
    tables.forEach((t) => { t.classList.add('fitnw', 'fitted'); t.style.tableLayout = 'auto'; t.style.width = 'auto'; cols(t).forEach((c) => { c.style.width = 'auto'; }); });   // 画面用の幅（%）を外して中身の長さを測る
    const measure = () => {
      const w = [];
      tables.forEach((t) => Array.from(t.rows).forEach((tr) => Array.from(tr.cells).forEach((c, i) => {
        if (c.offsetParent) w[i] = Math.max(w[i] || 0, c.getBoundingClientRect().width);
      })));
      return w;
    };
    const total = (w) => w.reduce((a, v) => a + (v || 0), 0);
    let size = base, w = measure();
    if (total(w) > A + 0.5) {
      let lo = FIT_MIN, hi = base;
      tables.forEach((t) => { t.style.fontSize = lo + 'px'; });
      if (total(measure()) > A + 0.5) {
        tables.forEach((t) => { t.style.fontSize = ''; t.classList.remove('fitnw'); });   // 小さくしても収まらないときは折り返す
        w = null;
      } else {
        for (let i = 0; i < 8; i++) {
          const m = (lo + hi) / 2;
          tables.forEach((t) => { t.style.fontSize = m + 'px'; });
          if (total(measure()) > A + 0.5) hi = m; else lo = m;
        }
        size = lo;
        tables.forEach((t) => { t.style.fontSize = size + 'px'; });
        w = measure();
      }
    }
    if (!w) {   // 折り返すときは中身の長さの割合で幅を分ける
      tables.forEach((t) => { t.style.fontSize = ''; });
      w = measure();
    }
    const sum = total(w) || 1;
    tables.forEach((t) => {
      t.style.width = '100%'; t.style.tableLayout = 'fixed';
      cols(t).forEach((c, i) => { if (w[i]) c.style.width = (w[i] / sum * 100) + '%'; });
    });
  }
  // ブラウザが用紙の上下に入れる日時・題名・ファイルの場所の代わりに、右上へ印刷日だけを出す
  // （用紙の余白に自分で文字を入れると、Chrome・Edge は自動の見出しを印刷しない）
  function setPageStyle() {
    let st = document.getElementById('page-style');
    if (!st) { st = document.createElement('style'); st.id = 'page-style'; document.head.appendChild(st); }
    st.textContent = '@page { size: A4 portrait; margin: 10mm; @top-right { content: "印刷日 ' + P.fmtDate(todayISO()) + '"; font-size: 8pt; color: #555; vertical-align: bottom; } }';
  }
  function beforePrint() { setPageStyle(); document.documentElement.classList.add('printlike'); fitAll(); }
  function afterPrint() {
    document.documentElement.classList.remove('printlike');
    document.querySelectorAll('#detail .fitted').forEach((el) => {
      el.style.fontSize = ''; el.style.width = ''; el.style.tableLayout = ''; el.classList.remove('fitted', 'fitnw');
      el.querySelectorAll('thead th').forEach((c) => { c.style.width = ''; });
    });
  }
  setPageStyle();
  window.addEventListener('beforeprint', beforePrint);
  window.addEventListener('afterprint', afterPrint);

  function renderDetail() {
    const p = people.find((x) => x.key === selKey);
    $('#print-btn').disabled = !p;
    if (!p) {
      $('#detail').innerHTML = '<div class="panel placeholder">左の患者リストから患者を選んでください。氏名・ふりがな・ID で検索できます。</div>';
      applyPk();
      return;
    }
    const g = gather(p);
    $('#detail').innerHTML = renderBasic(p) + renderShoho(p, g) + renderRenal(p, g) + renderStock(p, g) + renderJisan(p, g) + renderPd(p, g) + renderBlood(p, g) + renderVaccine(p, g) + renderOrder(p, g);
    applyPk();
  }

  // ---------- 操作 ----------
  $('#search').addEventListener('input', renderList);
  $('#only-rec').addEventListener('change', renderList);
  $('#list').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-key]');
    if (!li) return;
    selKey = li.dataset.key;
    renderList();
    renderDetail();
    window.scrollTo(0, 0);
  });
  // 「○○で開く」: まとめ画面の中ならそのアプリのタブに切り替えてこの患者を選ぶ。単独で開いているときはそのアプリを別のタブで開く
  $('#detail').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-open]');
    if (!b) return;
    const p = people.find((x) => x.key === selKey);
    if (inPortal) window.parent.postMessage({ portalOpen: 1, app: b.dataset.open, pid: p ? p.id : '', name: p ? p.name : '' }, '*');
    else window.open('../' + b.dataset.open + '/index.html', '_blank');
  });
  // 薬局用印刷: ✕ で外す・↺ で戻す
  $('#detail').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-pkx]');
    if (!b) return;
    const k = b.dataset.pkx, i = pset.off.indexOf(k);
    if (i >= 0) pset.off.splice(i, 1); else pset.off.push(k);
    savePset();
    applyPk();
  });
  // 腎機能: 表示する採血・ラウンドアップ法
  $('#detail').addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'renal-ru') { pset.roundUp = t.checked; savePset(); renderDetail(); return; }
    if (!t.dataset.renalPick) return;
    renalPick[selKey] = Array.from(document.querySelectorAll('#detail [data-renal-pick]')).filter((x) => x.checked).map((x) => x.dataset.renalPick);
    renderDetail();
  });
  $('#detail').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-renal-all]');
    if (!b) return;
    const ids = Array.from(document.querySelectorAll('#detail [data-renal-pick]')).map((x) => x.dataset.renalPick);
    renalPick[selKey] = b.dataset.renalAll === 'all' ? ids : ids.slice(0, 1);
    renderDetail();
  });
  document.querySelectorAll('input[name=pmode]').forEach((r) => r.addEventListener('change', () => { pset.mode = r.value; savePset(); applyPk(); }));
  $('#pk-reset').addEventListener('click', () => {
    if (!confirm('薬局用印刷で外した項目を、すべて印刷するように戻しますか？')) return;
    pset.off = []; savePset(); applyPk();
  });
  $('#reload-btn').addEventListener('click', refresh);
  $('#print-btn').addEventListener('click', () => window.print());
  // 他のアプリで入力して戻ってきたときに最新の内容にする
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('focus', () => { if (Date.now() - lastLoad > 3000) refresh(); });
  window.addEventListener('message', (e) => { if (e.source === window.parent && e.data && e.data.patientView === 'refresh') refresh(); });

  let lastLoad = 0;
  async function refresh() {
    lastLoad = Date.now();
    await loadAll();
    if (selKey && !people.some((x) => x.key === selKey)) selKey = '';
    renderList();
    renderDetail();
    $('#loaded').textContent = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) + ' に読み込み';
  }
  refresh();
})();
