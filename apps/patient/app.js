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
    d.shohoMaster.forEach((p) => add('shoho', p.id, p.name, { kana: p.kana, birth: p.birth, addr: p.addr, gh: p.gh }));
    d.shoho.patients.forEach((p) => add('shoho', p.id, p.name, { kana: p.kana, gh: p.gh }));
    d.stock.patients.forEach((p) => add('stock', p.id, p.name, { kana: p.kana }));
    d.jisan.master.forEach((p) => add('jisan', p.pid, p.name, { kana: p.kana }));
    d.renal.patients.forEach((p) => add('renal', p.pid, p.name, { kana: p.kana, birth: p.birth, sex: p.sex }));
    d.pd.patients.forEach((p) => add('pd', p.pid, p.name, { kana: p.kana }));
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
    if (g.vaccine.some((v) => v.list.length)) out.push('ワクチン');
    if (g.order.length) out.push('指示書');
    return out;
  }

  const VACCINES = [
    { id: 'flu', label: 'インフルエンザ' }, { id: 'covid', label: 'コロナ' },
    { id: 'zoster', label: '帯状疱疹' }, { id: 'pneumo', label: '肺炎球菌' },
  ];
  const APP_LABEL = { shoho: '処方管理', renal: '腎機能管理', stock: '薬剤在庫管理', jisan: '持参薬管理', pd: '腹膜透析管理', vaccine: 'ワクチン接種管理', order: '指示書' };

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
  function section(app, title, body, opts) {
    const o = opts || {};
    const open = o.noOpen ? '' : '<button type="button" class="small no-print" data-open="' + app + '">' + esc(APP_LABEL[app]) + 'で開く</button>';
    return '<section class="panel card' + (o.empty ? ' empty' : '') + '"><div class="card-head"><h2>' + esc(title) + '</h2>' +
      (o.byName ? '<span class="byname" title="ID が入っていない記録を、氏名が同じなので表示しています">氏名で照合</span>' : '') +
      '<span class="spacer"></span>' + open + '</div>' + body + '</section>';
  }
  const none = (t) => '<p class="none">' + esc(t || '記録なし') + '</p>';
  const byName = (arr) => arr.some((o) => o.how === 'name');

  function renderBasic(p) {
    const age = P.ageAt(p.birth);
    const row = (k, v) => '<tr><th>' + k + '</th><td>' + (v ? esc(v) : '<span class="muted">－</span>') + '</td></tr>';
    return '<section class="panel card basic"><div class="card-head"><h2>' + esc(p.name || '（氏名なし）') + ' <small>' + esc(p.kana) + '</small></h2></div>' +
      '<table class="kv">' + row('ID', p.id) + row('生年月日', p.birth ? P.fmtDate(p.birth) + (age != null ? '（' + age + '歳）' : '') : '') +
      row('性別', P.sexText(p.sex)) + row('住所', p.addr) + row('グループホーム', p.gh) + '</table></section>';
  }

  function renderRenal(p, g) {
    const pts = g.renal.map((o) => o.x).filter((x) => (x.labs || []).length);
    if (!pts.length) return section('renal', '腎機能', none(), { empty: true });
    const rp = pts[0];
    const labs = (rp.labs || []).filter((x) => R.parseISO(x.date) != null).slice().sort((a, b) => b.date.localeCompare(a.date));
    const r = R.calc(labs[0], rp, rp.bodies || []);
    const val = (v, u) => (v == null || !isFinite(v) ? '<span class="muted">－</span>' : fmt(v, 1) + ' <small>' + u + '</small>');
    const grade = (x) => x ? '<span class="g g-' + x.g + '">' + x.g + ' ' + esc(x.text) + '</span>' : '';
    const differ = labs.map((l) => R.calc(l, rp, rp.bodies || [])).filter((x) => x.gradeDiffer);
    const bodies = (rp.bodies || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const h = bodies.find((b) => b.height != null && b.height !== ''), w = bodies.find((b) => b.weight != null && b.weight !== '');
    const body =
      '<p class="sub">最新の採血 <b>' + esc(P.fmtDate(r.date)) + '</b>' + (r.age != null ? '　' + r.age + '歳' : '') +
      '　Cr ' + (r.cr != null ? fmt(r.cr, 2) + ' mg/dL' : '－') + '　シスタチンC ' + (r.cys != null ? fmt(r.cys, 2) + ' mg/L' : '－') + '</p>' +
      '<table class="list"><thead><tr><th>標準化eGFRcre</th><th>標準化eGFRcys</th><th>個別化eGFRcre</th><th>個別化eGFRcys</th><th>CCr</th></tr></thead><tbody><tr>' +
      '<td>' + val(r.egfrCre, 'mL/min/1.73m²') + '<br>' + grade(r.gradeCre) + '</td>' +
      '<td>' + val(r.egfrCys, 'mL/min/1.73m²') + '<br>' + grade(r.gradeCys) + '</td>' +
      '<td>' + val(r.indCre, 'mL/min') + '</td><td>' + val(r.indCys, 'mL/min') + '</td>' +
      '<td>' + val(r.ccr, 'mL/min') + '</td></tr></tbody></table>' +
      '<p class="sub">' +
      (r.gradeDiffer ? '<span class="alert">最新の採血で eGFRcre と eGFRcys の区分が違います</span>　'
        : differ.length ? '<span class="warn">過去に区分が違った採血が ' + differ.length + '回（そのうち最新は ' + esc(P.fmtDate(differ[0].date)) + '）</span>　' : '') +
      '最新の身長 ' + (h ? esc(h.height) + ' cm（' + esc(P.fmtDate(h.date)) + '）' : '－') +
      '　最新の体重 ' + (w ? esc(w.weight) + ' kg（' + esc(P.fmtDate(w.date)) + '）' : '－') +
      '　採血の記録 ' + labs.length + '件</p>';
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
      ? '<table class="list"><thead><tr><th>薬剤名</th><th>数量</th><th>処方日</th><th>処方医</th><th>期限</th></tr></thead><tbody>' +
        active.map((s) => {
          const st = stockStatus(s), c = COLOR[st] || ['', ''];
          return '<tr class="' + c[0] + '"><td>' + esc(s.drugName) + '</td><td>' + esc((s.quantity || '') + (s.unit || '')) + '</td><td>' + esc(P.fmtDate(s.prescribedDate)) +
            '</td><td>' + esc(s.prescriber || '') + '</td><td>' + (c[1] ? '<span class="chip ' + c[0] + '">' + c[1] + '</span>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>'
      : none('在庫中のお守り薬なし');
    if (usages.length) {
      body += '<h3>使用記録</h3><table class="list"><thead><tr><th>使用開始日</th><th>薬剤名</th><th>開始指示医師</th><th>処方メモ</th></tr></thead><tbody>' +
        usages.slice(0, 10).map((u) => {
          const m = S.memoState(u);
          return '<tr class="' + (m === 'waiting' ? 'red' : m === 'unissued' ? 'yellow' : '') + '"><td>' + esc(P.fmtDate(u.startDate)) + '</td><td>' + esc(u.drugName) +
            '</td><td>' + esc(u.doctorName || '') + '</td><td>' + esc(MEMO[m] || '') + '</td></tr>';
        }).join('') + '</tbody></table>' + (usages.length > 10 ? '<p class="sub">ほか ' + (usages.length - 10) + '件（薬剤在庫管理の使用記録で確認できます）</p>' : '');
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
    const info = [['確認日', String(pt.dt || r.dt || '').replace('T', ' ')], ['アレルギー・副作用歴', pt.allergy], ['一包化', pt.pack], ['粉砕', pt.crush], ['投与経路', pt.route]]
      .filter((x) => x[1]).map((x) => '<span><b>' + esc(x[0]) + '</b> ' + esc(x[1]) + '</span>').join('');
    const body = '<p class="sub kvline">' + info + '</p>' +
      (packDays.length ? '<p class="sub">一包化の残り: ' + esc(packDays.join('・')) + '</p>' : '') +
      (rows.length ? '<table class="list"><thead><tr><th>薬剤名</th><th>用法</th><th>残り</th><th>一包化</th></tr></thead><tbody>' +
        rows.map((x) => '<tr><td>' + esc(x.name) + '</td><td>' + esc([x.dose, x.use || x.freq].filter(Boolean).join(' ')) + '</td><td>' +
          esc(x.remDays ? x.remDays + '日分' : x.rem ? x.rem : '') + '</td><td>' + (x.pack ? '✓' : '') + '</td></tr>').join('') + '</tbody></table>'
        : none('薬の登録なし')) +
      '<p class="sub">薬 ' + rows.length + '種類' + (recs.length > 1 ? '　（持参薬の記録 ' + recs.length + '件のうち最新）' : '') + '</p>';
    return section('jisan', '持参薬', body, { byName: byName(g.jisan) });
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
      '<p class="sub">初期体重 ' + (iw ? '<b>' + esc(iw.kg) + ' kg</b>（' + esc(P.fmtDate(iw.date)) + 'から）' : '－') +
      (x.menuSince ? '　今のメニューの開始日 ' + esc(P.fmtDate(x.menuSince)) : '') + '</p>' +
      (dx.length ? '<ul class="dx">' + dx.map((s) => '<li>' + s + '</li>').join('') + '</ul>' : none('透析液の登録なし')) +
      (last ? '<p class="sub">最新の報告 <b>' + esc(P.fmtDate(last.date)) + '</b>　' +
        (last.off ? '透析休み　' : '初期排液 ' + v(last.drain, 'mL') + '　APD総除水量 ' + v(last.uf, 'mL') + '　') +
        '体重 ' + v(last.weight, 'kg') + '　血圧 ' + (last.sbp != null || last.dbp != null ? esc((last.sbp != null ? last.sbp : '－') + '/' + (last.dbp != null ? last.dbp : '－')) + ' mmHg' : '－') + '</p>'
        : none('報告の記録なし')) +
      (miss.length ? '<p class="sub"><span class="warn">記録の抜けが ' + miss.length + '日あります</span></p>' : '');
    return section('pd', '腹膜透析', body, { byName: byName(g.pd) });
  }

  // 処方管理（次回往診予定日・残薬の日付は処方管理と同じ計算）
  // 処方内容（定期処方・続いている臨時処方）
  function rxHtml(S, x) {
    if (!S.rxOf) return '';
    const rx = S.rxOf(x), t = S.localToday();
    const line = (it) => '<tr><td>' + esc(it.name) + '</td><td>' + esc([it.qty, it.usage, it.timing].filter(Boolean).join(' ')) + '</td><td>' +
      (it.days ? esc(it.days) + '日間' : it.times ? esc(it.times) + '回分' : '') + '</td></tr>';
    let h = '';
    if (rx.regular) {
      h += '<p class="sub"><b>定期処方</b>（' + esc(S.fmtDate(rx.regular.since)) + ' に登録）</p><table class="list"><tbody>' + rx.regular.items.map(line).join('') + '</tbody></table>';
    }
    const temps = rx.temp.map((y) => ({ y, s: S.tempState(y, t) })).filter((o) => o.s.state !== 'ended')
      .sort((a, b) => String(b.y.start).localeCompare(String(a.y.start)));
    temps.forEach(({ y, s }) => {
      h += '<p class="sub"><b>臨時処方</b> ' + esc(S.fmtDate(y.start)) + ' から' + (s.end ? ' ' + esc(S.fmtDate(s.end)) + ' まで（あと' + s.left + '日）' : '') +
        (y.memo ? '　' + esc(y.memo) : '') + '</p><table class="list"><tbody>' + y.items.map(line).join('') + '</tbody></table>';
    });
    return h;
  }
  function renderShoho(p, g) {
    if (!g.shoho.length) return section('shoho', '処方・往診予定（処方管理）', none(), { empty: true });
    const S = window.ShohoLogic, x = g.shoho[0].x, c = S.calc(x), f = S.flags(x, S.localToday());
    const d = (iso, bad) => (iso ? '<b' + (bad ? ' class="warn"' : '') + '>' + esc(S.fmtDate(iso)) + '</b>' : '－');
    const man = S.manualOf(x).map((v, i) => (v ? ['次回', '次々回', '3回先'][i] + ' ' + esc(S.fmtDate(v)) : '')).filter(Boolean);
    const logs = g.shohoLog.map((o) => o.x).sort((a, b) => String(b.presc || '').localeCompare(String(a.presc || ''))).slice(0, 3);
    const body =
      '<p class="sub">状態 <b>' + esc(x.status || '在籍') + '</b>　' + esc(x.gh || '個人宅') + (x.pharmacy ? '　担当薬局 ' + esc(x.pharmacy) : '') + '</p>' +
      '<table class="list"><tbody>' +
      '<tr><th>前回往診日</th><td>' + d(x.last) + '</td><th>処方日数</th><td>' + (x.days ? esc(x.days) + '日' + (c.interval ? '（' + c.interval + '日ごと' + (c.intervalManual ? '・手入力' : '') + '）' : '') : '－') +
        S.mdaysOf(x).map((v, i) => (v ? '　<small>' + ['次回', '次々回', '3回先'][i] + 'は ' + esc(v) + '日分</small>' : '')).join('') + '</td></tr>' +
      '<tr><th>次回往診予定日</th><td>' + d(c.next, f.overdue) + (man.length ? '<br><small>手動: ' + man.join('、') + '</small>' : '') + '</td>' +
        '<th>現時点の残薬</th><td>' + d(c.zanNow, f.zanPast) + (f.zanSoon ? ' <span class="warn">3日以内</span>' : '') + '<br><small>次回処方時の残薬 ' + (c.zanNext ? esc(S.fmtDate(c.zanNext)) : '－') + '</small></td></tr>' +
      (S.cumStarted && S.cumStarted(x) ? '<tr><th>累積処方日数</th><td colspan="3"><b>' + esc(x.cumDays) + '日分</b>　<small>' +
        (x.cumEdited ? esc(S.fmtDate(x.cumEdited)) + ' に手入力した値から' : esc(S.fmtDate(x.cumSince)) + ' から') + '</small></td></tr>' : '') +
      '</tbody></table>' +
      (x.memo || x.note ? '<p class="sub">' + esc([x.memo, x.note ? '付記: ' + x.note : ''].filter(Boolean).join('　')) + '</p>' : '') +
      (logs.length ? '<p class="sub">最近の処方: ' + logs.map((l) => esc(S.fmtDate(l.presc) + ' ' + l.days + '日分（' + l.kind + '）')).join('、') + '</p>' : '') +
      rxHtml(S, x);
    return section('shoho', '処方・往診予定（処方管理）', body);
  }

  function renderVaccine(p, g) {
    const today = todayISO();
    const any = g.vaccine.some((v) => v.list.length);
    if (!p.id) return section('vaccine', 'ワクチン', none('ID が無いため照合できません'), { empty: true });
    if (!any) return section('vaccine', 'ワクチン', none(), { empty: true });
    const body = '<table class="list"><thead><tr><th>ワクチン</th><th>状態</th><th>受付日</th></tr></thead><tbody>' +
      g.vaccine.map(({ v, list }) => {
        if (!list.length) return '<tr><td>' + esc(v.label) + '</td><td class="muted">記録なし</td><td></td></tr>';
        return list.slice().sort((a, b) => String(b.recv || '').localeCompare(String(a.recv || ''))).map((e, i) => {
          const s = P.vaccineState(e, today);
          return '<tr class="vs-' + s.key + '"><td>' + (i ? '' : esc(v.label)) + '</td><td>' + esc(s.text) + '</td><td>' + esc(P.fmtDate(e.recv)) + '</td></tr>';
        }).join('');
      }).join('') + '</tbody></table>';
    return section('vaccine', 'ワクチン', body);
  }

  function renderOrder(p, g) {
    if (!g.order.length) return section('order', '指示書（在宅移行初期管理料）', none(), { empty: true });
    const list = g.order.map((o) => o.x).sort((a, b) => String(b.doc.createdDate || '').localeCompare(String(a.doc.createdDate || '')));
    const body = '<table class="list"><thead><tr><th>作成日</th><th>期間</th><th>宛先</th></tr></thead><tbody>' +
      list.map((h) => '<tr><td>' + esc(P.fmtDate(h.doc.createdDate)) + '</td><td>' +
        (h.doc.periodStart || h.doc.periodEnd ? esc(P.fmtDate(h.doc.periodStart) + ' 〜 ' + P.fmtDate(h.doc.periodEnd)) : '<span class="muted">記載なし</span>') +
        '</td><td>' + esc(h.doc.pharmacy || '') + '</td></tr>').join('') + '</tbody></table>';
    return section('order', '指示書（在宅移行初期管理料）', body, { byName: byName(g.order) });
  }

  function renderDetail() {
    const p = people.find((x) => x.key === selKey);
    $('#print-btn').disabled = !p;
    if (!p) {
      $('#detail').innerHTML = '<div class="panel placeholder">左の患者リストから患者を選んでください。氏名・ふりがな・ID で検索できます。</div>';
      return;
    }
    const g = gather(p);
    $('#print-date').textContent = '印刷日 ' + P.fmtDate(todayISO());
    $('#detail').innerHTML = renderBasic(p) + renderShoho(p, g) + renderRenal(p, g) + renderStock(p, g) + renderJisan(p, g) + renderPd(p, g) + renderVaccine(p, g) + renderOrder(p, g);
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
