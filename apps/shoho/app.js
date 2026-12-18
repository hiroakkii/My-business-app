/* 処方管理
 * 在宅患者の 前回往診日・処方日数・残薬 から次回往診予定日と残薬の日付を計算し、往診日を過ぎたら次の回へ進める。
 * 以前の Excel（処方管理台帳）と同じ計算（shoho-logic.js）。データはこのブラウザ（localStorage）に保存し、外部には送らない。
 */
(function () {
  'use strict';
  const L = window.ShohoLogic;
  const KEY = 'shohoKanri.v1';
  const MASTER_KEY = 'shohoKanri.master';   // 患者マスタ（取込のたびに置き換え）

  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const today = () => L.localToday();
  function nowStr() { const d = new Date(); return today() + 'T' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  const D = (iso) => L.fmtDate(iso);
  const DS = (iso) => (iso ? L.fmtShort(iso) : '');

  // ---------- 保存 ----------
  let db = load();
  let master = loadMaster();
  function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { d = null; }
    d = d && typeof d === 'object' ? d : {};
    return {
      version: 1,
      patients: Array.isArray(d.patients) ? d.patients.map(normPatient) : [],
      log: Array.isArray(d.log) ? d.log : [],
      facilities: Array.isArray(d.facilities) ? d.facilities.map(L.newFacility) : [],
      holidays: Array.isArray(d.holidays) ? d.holidays : [],
      addrRules: Array.isArray(d.addrRules) ? d.addrRules : [],
      extraIds: Array.isArray(d.extraIds) ? d.extraIds : [],
      pharmacies: Array.isArray(d.pharmacies) ? d.pharmacies : [],
      sender: Object.assign({ name: '', tel: '', fax: '' }, d.sender || {}),
      importedFrom: d.importedFrom || null,
      cumInit: d.cumInit || '',
    };
  }
  // 以前の形式（次回処方日数（残薬調整）spDays）は「次回だけの日数」mdays[0] に移す
  function normPatient(p) {
    const q = L.newPatient(Object.assign({}, p, { manual: L.manualOf(p), mdays: L.mdaysOf(p) }));
    delete q.spDays;
    return q;
  }
  function loadMaster() {
    let m = null;
    try { m = JSON.parse(localStorage.getItem(MASTER_KEY) || 'null'); } catch (e) { m = null; }
    return m && Array.isArray(m.list) ? m : { list: [], hasPharmacy: false };
  }
  // 累積処方日数: この機能を入れる前からいる患者は、入れた日から 0日で数え始める（1回だけ）
  function migrateCum() {
    if (db.cumInit) return false;
    db.patients = db.patients.map((p) => L.startCumZero(p, today()));
    db.cumInit = today();
    return true;
  }
  function save() {
    // 前回処方時点残薬が初めて入った患者は数え始める（前回往診日の処方を含める）
    db.patients = db.patients.map((p) => L.startCum(p, today()));
    try {
      localStorage.setItem(KEY, JSON.stringify(db));
      $('#save-status').textContent = '保存しました ' + new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
      return true;
    } catch (e) {
      alert('保存できませんでした（ブラウザの保存領域がいっぱいの可能性があります）。\n' + e.message);
      return false;
    }
  }
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) { db = load(); if (migrateCum()) save(); renderAll(); }
    if (e.key === MASTER_KEY) { master = loadMaster(); renderAll(); }
  });

  // ---------- 日付の欄（年/月/日 の文字＋カレンダー） ----------
  const CAL_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="12" rx="2" fill="none" stroke="currentColor"/><path d="M1.5 6h13M5 1v3M11 1v3" stroke="currentColor"/></svg>';
  $$('.date-in').forEach((box) => {
    box.innerHTML = '<input id="' + box.dataset.id + '" class="date-text" inputmode="numeric" placeholder="年/月/日" autocomplete="off">' +
      '<span class="cal-btn" title="カレンダーから選ぶ">' + CAL_SVG + '<input type="date" class="cal-native" tabindex="-1" aria-label="カレンダーから選ぶ"></span>';
    const text = $('.date-text', box), nat = $('.cal-native', box);
    const prime = () => { nat.value = L.dateFromInput(text.value, today()) || today(); };
    nat.addEventListener('pointerdown', prime);
    nat.addEventListener('focus', prime);
    nat.addEventListener('change', () => { if (nat.value) { setDate(text, nat.value); text.dispatchEvent(new Event('change', { bubbles: true })); } });
    text.addEventListener('change', () => {
      const iso = L.dateFromInput(text.value, today());
      if (iso) setDate(text, iso); else text.classList.toggle('bad', text.value.trim() !== '');
    });
  });
  function setDate(input, iso) { input.value = iso ? L.fmtDate(iso) : ''; input.classList.remove('bad'); }
  // 欄の日付（空欄は ''、読めないときは null）
  function getDate(input) { const v = input.value.trim(); return v ? L.dateFromInput(v, today()) : ''; }

  // ---------- 処方日を更新（開いたとき・画面に戻ったときに自動） ----------
  function rollAll(manual) {
    const t = today(), ns = nowStr();
    let people = 0, times = 0;
    db.patients = db.patients.map((p) => {
      const r = L.rollForward(p, t, ns);
      if (r.logs.length) { people++; times += r.logs.length; db.log.push.apply(db.log, r.logs); }
      return r.patient;
    });
    if (times) {
      save();
      showNotice(people + ' 名の処方日を繰り上げました（' + times + ' 回分。処方履歴に記録しました）。', false);
    } else if (manual) {
      showNotice('繰り上げる患者はいませんでした（処方日は最新です）。', false);
    }
    return times;
  }
  function showNotice(msg, warn) {
    const n = $('#notice');
    n.innerHTML = '<span>' + esc(msg) + '</span><span class="spacer"></span><button type="button" class="small">閉じる</button>';
    n.classList.toggle('warn', !!warn);
    n.hidden = false;
    $('button', n).onclick = () => { n.hidden = true; };
  }
  let lastRollDay = '';
  function autoRoll() {
    rollAll(false);
    lastRollDay = today();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && lastRollDay !== today()) { autoRoll(); renderAll(); } });
  window.addEventListener('focus', () => { if (lastRollDay !== today()) { autoRoll(); renderAll(); } });
  $('#btn-roll').addEventListener('click', () => { rollAll(true); lastRollDay = today(); renderAll(); });

  // ---------- タブ ----------
  let tab = 'list';
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    tab = b.dataset.tab;
    if (tab !== 'print' && pvKind) closePreview();
    $$('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
    ['list', 'fac', 'print', 'log', 'set'].forEach((t) => { $('#tab-' + t).hidden = t !== tab; });
    renderAll();
  });

  // ---------- 患者一覧 ----------
  let sortKey = 'kana', sortDesc = false;
  function masterIds() {
    if (!master.list.length) return null;
    return new Map(master.list.map((m) => [L.normId(m.id), m]));
  }
  // まとめ画面の「退院・死亡などのまとめて処理」用（確認はまとめ画面で行う）
  window.PortalDischarge = {
    action: '状態を「終了」にする（処方履歴は残る）',
    leave: { action: '状態を「休止」にする（再びマスタに載ったら自動で「在籍」に戻す）' },
    list() {
      const mids = masterIds();
      if (!mids) return [];
      const cnt = idCounts();
      return db.patients.filter((p) => p.status !== '終了' && L.masterCheck(p, mids, cnt) === 'missing')
        .map((p) => ({ key: p.id, pid: p.id, name: p.name, left: p.discharged || '',
          detail: (p.discharged ? '退院として休止中（' + L.fmtDate(p.discharged, false) + '）' : '状態 ' + (p.status || '在籍')) + (p.gh ? '・' + p.gh : '') }));
    },
    apply(keys, kind) {
      let n = 0;
      const t = today();
      db.patients.forEach((p) => {
        if (!keys.includes(p.id) || p.status === '終了') return;
        if (kind === 'leave') { p.status = '休止'; p.discharged = p.discharged || t; }
        else { p.status = '終了'; delete p.discharged; }
        n++;
      });
      save(); renderAll();
      return n + '名を「' + (kind === 'leave' ? '休止' : '終了') + '」にしました';
    },
  };
  function idCounts() {
    const c = new Map();
    db.patients.forEach((p) => { const k = L.normId(p.id); c.set(k, (c.get(k) || 0) + 1); });
    return c;
  }
  function facilityOrder() {
    const m = new Map();
    db.facilities.forEach((f, i) => m.set(L.facilityKey(f.gh), i));
    return m;
  }
  function fillSelect(sel, values, allLabel, extra) {
    const cur = sel.value;
    sel.innerHTML = '<option value="">' + allLabel + '</option>' + (extra || '') + values.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('');
    if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  }
  function renderFilters() {
    const ghs = [];
    const seen = new Set();
    db.facilities.forEach((f) => { const k = L.facilityKey(f.gh); if (!seen.has(k)) { seen.add(k); ghs.push(f.gh); } });
    db.patients.forEach((p) => { const k = L.facilityKey(p.gh); if (p.gh && !seen.has(k)) { seen.add(k); ghs.push(p.gh); } });
    fillSelect($('#f-gh'), ghs, 'すべて', '<option value="__home">個人宅（施設なし）</option>');
    const ph = [...new Set(db.patients.map((p) => p.pharmacy).filter(Boolean).concat(db.pharmacies))].sort((a, b) => a.localeCompare(b, 'ja'));
    fillSelect($('#f-pharm'), ph, 'すべて', '<option value="__none">（未設定）</option>');
    $('#pharm-list').innerHTML = ph.map((v) => '<option value="' + esc(v) + '">').join('');
    $('#gh-list').innerHTML = ghs.map((v) => '<option value="' + esc(v) + '">').join('');
  }
  function filtered() {
    const t = today();
    const q = $('#q').value, st = $('#f-status').value, gh = $('#f-gh').value, ph = $('#f-pharm').value, fl = $('#f-flag').value;
    const mids = masterIds(), cnt = idCounts();
    return db.patients.filter((p) => {
      const s = String(p.status || '在籍');
      if (st === 'active' && s === '終了') return false;
      if (st !== 'active' && st !== 'all' && s !== st) return false;
      if (gh === '__home' && p.gh) return false;
      if (gh && gh !== '__home' && L.facilityKey(p.gh) !== L.facilityKey(gh)) return false;
      if (ph === '__none' && p.pharmacy) return false;
      if (ph && ph !== '__none' && p.pharmacy !== ph) return false;
      if (q && !L.matches(p, q)) return false;
      if (fl) {
        const f = L.flags(p, t, L.masterCheck(p, mids, cnt));
        if (fl === 'overdue' && !f.overdue) return false;
        if (fl === 'zan' && !(f.zanPast || f.zanSoon)) return false;
        if (fl === 'need' && !f.needBasic) return false;
        if (fl === 'check' && !(f.manualOrder || f.short.some(Boolean))) return false;
        if (fl === 'master' && !f.master) return false;
      }
      return true;
    });
  }
  const STATUS_ORDER = { '在籍': 0, '': 0, '休止': 1, '終了': 2 };
  function sortList(list) {
    const fo = facilityOrder();
    const val = (p) => {
      const c = L.calc(p);
      switch (sortKey) {
        case 'id': return L.normId(p.id);
        case 'gh': return p.gh ? String(1000 + (fo.has(L.facilityKey(p.gh)) ? fo.get(L.facilityKey(p.gh)) : 900)) + L.facilityKey(p.gh) : '9999';
        case 'last': return p.last || '9999';
        case 'next': return c.next || '9999';
        case 'zan': return c.zanNow || '9999';
        case 'status': return String(STATUS_ORDER[p.status || ''] != null ? STATUS_ORDER[p.status || ''] : 3);
        default: return '';
      }
    };
    return list.map((p) => ({ p, v: val(p), k: L.kanaKey(p) })).sort((a, b) => {
      let r = a.v < b.v ? -1 : a.v > b.v ? 1 : 0;
      if (sortDesc) r = -r;
      return r || a.k.localeCompare(b.k, 'ja');
    }).map((x) => x.p);
  }
  // 色だけで伝えないよう、残薬の注意を文字でも出す（Apple Design のレビューで指摘）
  function zanNote(f, c, t) {
    if (f.zanPast) return '<small class="flag">切れています</small>';
    if (!f.zanSoon) return '';
    const n = L.diffDays(c.zanNow, t);
    return '<small class="flag">' + (n <= 0 ? '今日まで' : 'あと' + n + '日') + '</small>';
  }
  function renderList() {
    const t = today();
    const mids = masterIds(), cnt = idCounts();
    const list = sortList(filtered());
    $$('#list th[data-sort]').forEach((th) => { th.classList.toggle('sorted', th.dataset.sort === sortKey); th.classList.toggle('desc', th.dataset.sort === sortKey && sortDesc); });
    const rows = list.map((p) => {
      const c = L.calc(p), f = L.flags(p, t, L.masterCheck(p, mids, cnt)), pl = L.plan(p);
      // 処方日（手動）の列は手動で入れた日付だけ。日数は出さない（利用者の指定）
      const man = pl.map((r, k) => (r.manual ? VISIT[k] + ' ' + DS(r.date) : '')).filter(Boolean).join('<br>');
      const shortAny = f.short.some(Boolean);
      const tag = p.discharged ? '<span class="tag" title="退院として休止にしました。再びマスタに載ったら自動で「在籍」に戻します">退院 ' + esc(L.fmtDate(p.discharged, false)) + '</span>'
        : f.master === 'missing' ? '<span class="tag">マスタに無し</span>' : f.master === 'dup' ? '<span class="tag dup">IDが重複</span>' : '';
      return '<tr data-id="' + esc(p.id) + '" class="' + (f.ended ? 'ended' : '') + '">' +
        '<td class="c-sm">' + esc(p.id) + (tag ? '<small>' + tag + '</small>' : '') + '</td>' +
        '<td class="c-sm">' + esc(p.name) + rxBadge(p) + '<small>' + esc(p.kana) + '</small>' +
          '<button type="button" class="rx-open" data-rx="' + esc(p.id) + '" title="' + esc(p.name) + ' の処方内容（定期・臨時・他院・OTC）を開きます">処方内容</button></td>' +
        '<td class="wrap gh">' + esc(p.gh || '') + '<small>' + esc(p.pharmacy || '') + '</small></td>' +
        '<td class="num' + (f.needBasic && !L.posInt(p.days) ? ' need' : '') + '">' + esc(p.days) + '<small>' + (c.interval ? c.interval + '日ごと' + (c.intervalManual ? '（手入力）' : '') : '') + '</small></td>' +
        '<td class="d' + (f.needBasic && !p.last ? ' need' : '') + '">' + DS(p.last) + (!p.last && p.firstVisit ? '<small>初診 ' + DS(p.firstVisit) + '（処方前）</small>' : '') + '</td>' +
        '<td class="d' + (f.adjusted ? ' adj' : '') + '">' + DS(p.zanEnd) + '</td>' +
        '<td class="d c-sm' + (f.manualOrder || shortAny ? ' red' : '') + '"' + (shortAny ? ' title="' + VISIT[f.short.indexOf(true)] + 'の処方日より前に残薬が切れます"' : f.manualOrder ? ' title="手動の処方日の順番を確認してください"' : '') + '>' + man + (shortAny && !man ? VISIT[f.short.indexOf(true)] + ' 残薬不足' : '') +
          (man && shortAny ? '<small class="flag">' + VISIT[f.short.indexOf(true)] + ' 残薬不足</small>' : man && f.manualOrder ? '<small class="flag">順番を確認</small>' : '') + '</td>' +
        // 次回処方日数（特殊）は次回の日数を手入力したときだけ。次々回・3回先は患者の入力欄で確認する（利用者の指定）
        '<td class="num' + (pl[0] && pl[0].special ? ' adj' : '') + '">' + (pl[0] && pl[0].special ? esc(pl[0].days) : '') + '</td>' +
        '<td class="d auto' + (f.overdue ? ' red' : '') + '">' + DS(c.next) + (f.overdue ? '<small class="flag">過ぎています</small>' : '') + '</td>' +
        '<td class="d auto' + (f.zanPast ? ' red' : f.zanSoon ? ' soon' : '') + '">' + DS(c.zanNow) + zanNote(f, c, t) + '</td>' +
        '<td class="d auto">' + DS(c.zanNext) + '</td>' +
        '<td class="st-' + esc(p.status || '在籍') + '">' + esc(p.status || '在籍') + '</td>' +
        '<td class="wrap">' + esc(p.memo) + (p.note ? '<small>付記: ' + esc(p.note) + '</small>' : '') + '</td></tr>';
    });
    $('#list-body').innerHTML = rows.join('') || '<tr><td colspan="13" class="empty">' +
      (db.patients.length ? '条件に合う患者はいません' : 'まだ患者がいません。「Excel（処方管理台帳）から取込」でこれまでのデータを読み込むか、「患者マスタ取込」で患者を追加してください。') + '</td></tr>';
    // 状況
    const all = db.patients;
    const n = (s) => all.filter((p) => (p.status || '在籍') === s).length;
    const overdue = all.filter((p) => L.flags(p, t).overdue).length;
    const missing = mids ? all.filter((p) => L.masterCheck(p, mids, cnt) === 'missing' && p.status !== '終了' && !p.discharged).length : 0;
    $('#status-line').innerHTML = '在籍 ' + n('在籍') + '名・休止 ' + n('休止') + '名・終了 ' + n('終了') + '名（表示 ' + list.length + '名）　' +
      (overdue ? '<span class="bad">処方日が過ぎている患者が ' + overdue + ' 名います（処方日数・前回処方日を確認してください）。</span>' : '処方日は最新です。') +
      (missing ? '　<span class="bad">患者マスタに見当たらない患者が ' + missing + ' 名います（照合欄）。退院・死亡などなら状態を「終了」にしてください。</span>' : '') +
      (master.list.length ? '' : '　<span class="hint">患者マスタ未取込</span>');
  }
  $('#list thead').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (!th) return;
    if (sortKey === th.dataset.sort) sortDesc = !sortDesc; else { sortKey = th.dataset.sort; sortDesc = false; }
    renderList();
  });
  ['#q', '#f-status', '#f-gh', '#f-pharm', '#f-flag'].forEach((s) => $(s).addEventListener(s === '#q' ? 'input' : 'change', renderList));
  $('#btn-clear').addEventListener('click', () => {
    $('#q').value = ''; $('#f-status').value = 'active'; $('#f-gh').value = ''; $('#f-pharm').value = ''; $('#f-flag').value = '';
    renderList();
  });
  $('#list-body').addEventListener('click', (e) => {
    // 名前の下の「処方内容」: 患者の入力欄を開かずに処方内容を開く（利用者の指定）
    const rb = e.target.closest('button[data-rx]');
    if (rb) { openRx(rb.dataset.rx); return; }
    const tr = e.target.closest('tr[data-id]');
    if (tr) openEdit(tr.dataset.id);
  });

  const VISIT = ['次回', '次々回', '3回先'];
  // ---------- 患者の入力 ----------
  let editId = null, editFirst = '';   // editFirst: 初診日（初診として入力で入れた日）
  function findPatient(id) { return db.patients.find((p) => p.id === id); }
  const DATE_FIELDS = { last: '#e-last', zanEnd: '#e-zanend', m1: '#e-m1', m2: '#e-m2', m3: '#e-m3' };
  // 薬剤在庫管理のデータ（読むだけ。一覧を描くたびに読み直さないよう、少しの間だけ覚えておく）
  let stockCache = null, stockAt = 0;
  function stockDb() {
    const now = Date.now();
    if (now - stockAt > 1500) {
      stockAt = now;
      try { stockCache = JSON.parse(localStorage.getItem('abx-stock-control-v1') || 'null'); } catch (e) { stockCache = null; }
    }
    return stockCache;
  }
  function rxBadge(p) {
    const a = L.activeTempEnd(p, today());
    const st = L.stockOmamori(stockDb(), p).length;
    if (!a && !st) return '';
    return (a && a.temp ? ' <span class="rx-badge" title="続いている臨時処方があります">臨時' + (a.end ? ' ' + DS(a.end) + 'まで' : '') + '</span>' : '') +
      ((a && a.omamori) || st ? ' <span class="rx-badge omamori" title="お守りとして出している薬があります' + (st ? '（薬剤在庫管理に ' + st + '件）' : '') + '">お守り</span>' : '');
  }
  function cumInfo(p) {
    if (!L.cumStarted(p)) return '前回処方時点 残薬を入れると数え始めます（前回処方日に出した日数を含めます）。';
    if (p.cumEdited) return D(p.cumEdited) + ' に手入力した値に、そのあとの処方の日数を足しています。';
    if (p.cumAfter) return D(p.cumAfter) + ' の処方で残薬を調整したので、その次の処方から数えています。';
    return D(p.cumSince) + ' から数えています。';
  }
  // 数え直す前の累積（残薬調整の記録）
  function renderCumHist(p) {
    const box = $('#e-cum-hist'), list = Array.isArray(p.cumResets) ? p.cumResets : [];
    box.hidden = !list.length;
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="cum-hist"><b>残薬調整の記録</b>（新しい順）<table><thead><tr><th>調整した処方日</th><th>調整後の残薬</th><th>それまでの累積</th><th>メモ</th><th></th></tr></thead><tbody>' +
      list.map((r, i) => ({ r, i })).reverse().map(({ r, i }) => '<tr><td>' + esc(D(r.date)) + '</td><td>' + esc(r.zan ? D(r.zan) + ' まで' : '－') + '</td><td>' +
        (r.prevDays === '' ? '（数えていませんでした）' : esc(r.prevDays) + '日分' + (r.prevSince ? '<small>（' + esc(D(r.prevSince)) + ' から）</small>' : '')) + '</td><td>' + esc(r.memo || '') + '</td><td>' +
        (i === list.length - 1 ? '<button type="button" class="small undo" id="e-cumreset-undo" title="この数え直しを取り消して、前の累積に戻します">取り消す</button>' : '') + '</td></tr>').join('') +
      '</tbody></table></div>';
  }
  // ---- 腎機能管理の最新の結果（同じ患者IDの採血。腎機能管理が無い・記録が無いときは出さない） ----
  function renalLine(p) {
    const R = window.RenalLogic;
    if (!R || !p || !p.id) return '';
    let rd;
    try { rd = JSON.parse(localStorage.getItem('renalKanri.v1') || 'null'); } catch (e) { return ''; }
    const rp = rd && Array.isArray(rd.patients) ? rd.patients.find((x) => String(x.pid || '').trim() === String(p.id).trim()) : null;
    if (!rp || !(rp.labs || []).length) return '';
    // クレアチニンだけ・シスタチンCだけの採血もあるので、それぞれの最新を日付つきで出す
    const labs = rp.labs.filter((l) => R.parseISO(l.date) != null).sort((a, b) => b.date.localeCompare(a.date));
    const has = (v) => v != null && String(v).trim() !== '' && isFinite(Number(v));
    const labCr = labs.find((l) => has(l.cr)), labCys = labs.find((l) => has(l.cys));
    if (!labCr && !labCys) return '';
    const f = (v, d) => (v == null || !isFinite(v) ? null : Number(v).toFixed(d == null ? 1 : d));
    const cls = (g) => (!g ? '' : /G4|G5/.test(g.g) ? 'rg-bad' : /G3/.test(g.g) ? 'rg-warn' : '');
    const eg = (label, v, g) => f(v) == null ? '' : label + ' <b class="' + cls(g) + '">' + f(v) + (g ? '（' + esc(g.g) + '）' : '') + '</b>';
    const out = [];
    if (labCr) {
      const r = R.calc(labCr, rp, rp.bodies || []);
      out.push('<span class="rl-part">Cr <b>' + f(r.cr, 2) + '</b>（' + L.fmtDate(labCr.date, false) + ' 採血）: ' +
        [eg('eGFRcre', r.egfrCre, r.gradeCre), f(r.ccr) != null ? 'CCr <b>' + f(r.ccr) + '</b> mL/min' : ''].filter(Boolean).join('　') + '</span>');
    }
    if (labCys) {
      const r = R.calc(labCys, rp, rp.bodies || []);
      out.push('<span class="rl-part">シスタチンC <b>' + f(r.cys, 2) + '</b>（' + L.fmtDate(labCys.date, false) + ' 採血）: ' + (eg('eGFRcys', r.egfrCys, r.gradeCys) || '－') + '</span>');
    }
    // 同じ日に両方測った採血が最新のときだけ、区分の違いを知らせる
    const both = labCr && labCys && labCr === labCys ? R.calc(labCr, rp, rp.bodies || []) : null;
    return '腎機能: ' + out.join('<span class="rl-sep">／</span>') + (both && both.gradeDiffer ? '　<span class="rg-warn">⚠ eGFRcre と eGFRcys の区分が違います</span>' : '');
  }
  function showRenal(el, p) { const h = renalLine(p); el.innerHTML = h; el.hidden = !h; }

  function openEdit(id) {
    const p = findPatient(id);
    if (!p) return;
    editId = id;
    $('#e-title').textContent = p.name + '（' + p.id + '）';
    $('#e-sub').textContent = [p.kana, p.gh || '個人宅'].filter(Boolean).join('　');
    showRenal($('#e-renal'), p);
    const m = L.manualOf(p);
    setDate($('#e-last'), p.last); setDate($('#e-zanend'), p.zanEnd);
    setDate($('#e-m1'), m[0]); setDate($('#e-m2'), m[1]); setDate($('#e-m3'), m[2]);
    $('#e-days').value = p.days; $('#e-interval').value = p.interval || ''; $('#e-actdays').value = p.actDays;
    const md = L.mdaysOf(p);
    $('#e-d1').value = md[0]; $('#e-d2').value = md[1]; $('#e-d3').value = md[2];
    const st = $('#e-status');
    if (![...st.options].some((o) => o.value === (p.status || '在籍'))) st.insertAdjacentHTML('beforeend', '<option>' + esc(p.status) + '</option>');
    st.value = p.status || '在籍';
    $('#e-pharm').value = p.pharmacy || '';
    $('#e-memo').value = p.memo || ''; $('#e-note').value = p.note || '';
    $('#e-cum').value = L.cumStarted(p) ? p.cumDays : '';
    $('#e-cum-info').textContent = cumInfo(p);
    renderCumHist(p);
    $('#e-bump').textContent = '';
    editFirst = p.firstVisit || '';
    showFirstInfo();
    renderCalc();
    $('#edit').showModal();
  }
  // 入力欄の内容（読めない日付があれば { error }）
  function formValues() {
    const v = {};
    for (const k of Object.keys(DATE_FIELDS)) {
      const d = getDate($(DATE_FIELDS[k]));
      if (d === null) return { error: '日付が読み取れない欄があります（赤い欄）。年/月/日 の形で入れてください。' };
      v[k] = d;
    }
    const num = (s, label) => {
      const t = $(s).value.normalize('NFKC').trim();
      if (!t) return '';
      const n = L.posInt(t);
      if (!n || String(n) !== t.replace(/^0+/, '')) throw new Error(label + 'は日数（数字）で入れてください。');
      return n;
    };
    try {
      v.days = num('#e-days', '前回処方日数（基本）');
      v.interval = num('#e-interval', '処方間隔');
      v.mdays = [num('#e-d1', '次回の処方日数'), num('#e-d2', '次々回の処方日数'), num('#e-d3', '3回先の処方日数')];
      v.actDays = num('#e-actdays', '前回処方日数（実績）');
      const ct = $('#e-cum').value.normalize('NFKC').trim();
      if (ct && !/^\d+$/.test(ct)) throw new Error('累積処方日数は日数（0 以上の数字）で入れてください。');
      v.cum = ct === '' ? '' : Number(ct);
    } catch (e) { return { error: e.message }; }
    return {
      last: v.last, zanEnd: v.zanEnd, manual: [v.m1, v.m2, v.m3], days: v.days, interval: v.interval, mdays: v.mdays, actDays: v.actDays,
      status: $('#e-status').value, pharmacy: $('#e-pharm').value.trim(), memo: $('#e-memo').value.trim(), note: $('#e-note').value.trim(),
      cum: v.cum, firstVisit: editFirst,
    };
  }
  function showFirstInfo() {
    const el = $('#e-firstinfo');
    el.textContent = editFirst ? '初診日 ' + D(editFirst) : '';
    el.hidden = !editFirst;
  }
  function renderCalc() {
    const p = findPatient(editId);
    const v = formValues();
    const box = $('#e-calc');
    if (v.error) { box.innerHTML = '<div class="calc-warn">' + esc(v.error) + '</div>'; return; }
    const q = Object.assign({}, p, v);
    delete q.spDays;
    const c = L.calc(q), f = L.flags(q, today()), pl = L.plan(q);
    $('#e-interval').placeholder = '空欄なら自動' + (L.autoInterval(v.days) ? '（' + L.autoInterval(v.days) + '日）' : '');
    pl.forEach((r, k) => {
      const pa = $('#e-p' + (k + 1)), pz = $('#e-z' + (k + 1));
      pa.innerHTML = r.date ? esc(D(r.date)) + (r.manual ? '<small>手動</small>' : '') : '－';
      pa.classList.toggle('short', r.short);
      pa.title = r.short ? 'この処方日より前に残薬が切れます（' + D(r.zanBefore) + 'まで）' : '';
      pz.innerHTML = r.zanAfter ? esc(D(r.zanAfter)) + '<small>' + r.days + '日分' + (r.special ? '（その回だけ）' : '') + '</small>' : '－';
    });
    const cell = (lbl, val, cls) => '<div><span class="lbl">' + lbl + '</span><b class="' + (cls || '') + '">' + (val || '－') + '</b></div>';
    const shortK = pl.findIndex((r) => r.short);
    box.innerHTML = cell('処方間隔', c.interval ? c.interval + '日' + (c.intervalManual ? '（手入力）' : '') : '') +
      cell('次回処方予定日', D(c.next), f.overdue ? 'red' : '') +
      cell('現時点残薬', D(c.zanNow), f.zanPast ? 'red' : '') +
      cell('次回処方時の残薬', D(c.zanNext)) +
      (shortK >= 0 && f.short[shortK] !== undefined && L.isActive(q) ? '<div class="calc-warn">' + VISIT[shortK] + 'の処方日（' + esc(D(pl[shortK].date)) + '）より前に残薬が切れます（' + esc(D(pl[shortK].zanBefore)) + 'まで）。処方日か処方日数を確認してください。</div>' : '') +
      (f.needBasic ? '<div class="calc-warn">前回処方日と前回処方日数（基本）を入れると計算できます（初めての処方の前は「初診として入力」）。</div>' : '') +
      (f.beforeFirst && !f.needBasic ? '<div class="calc-note">最初の処方の前です（' + esc(D(pl[0].date)) + ' に最初の処方）。現時点残薬は、いま手元にある薬が続く日です。</div>' : '') +
      (f.manualOrder ? '<div class="calc-warn">手動の処方日の順番を確認してください（次々回・3回先は前の回より後の日付にします）。</div>' : '') +
'';
  }
  $('#edit-form').addEventListener('input', renderCalc);
  $('#edit-form').addEventListener('change', (e) => {
    // 手動の往診日: 今年の日付で90日以上前なら翌年にする（12月に「1/5」と入れたとき用）
    if (['e-m1', 'e-m2', 'e-m3'].includes(e.target.id)) {
      const d = getDate(e.target);
      if (d) {
        const b = L.bumpYear(d, today());
        if (b !== d) { setDate(e.target, b); $('#e-bump').textContent = '※ ' + D(d) + ' は過去の日付なので、翌年の ' + D(b) + ' にしました。'; }
      }
    }
    renderCalc();
  });
  // 入力欄の値を患者に入れる（累積処方日数は書き換えたときだけ手入力として残す）
  function withForm(p, v) {
    const cum = v.cum;
    const o = Object.assign({}, v);
    delete o.cum;
    let q = Object.assign({}, p, o);
    const cur = L.cumStarted(p) ? Number(p.cumDays) : '';
    if (cum !== '' && cum !== cur) q = L.setCum(q, cum, today());
    return L.startCum(q, today());
  }
  function applyForm() {
    const v = formValues();
    if (v.error) { alert(v.error); return false; }
    const i = db.patients.findIndex((p) => p.id === editId);
    db.patients[i] = withForm(db.patients[i], v);
    if (db.patients[i].status !== '休止') delete db.patients[i].discharged;   // 「退院」の印は休止の間だけ
    return true;
  }
  $('#edit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!applyForm()) return;
    // 入力した日付によっては、すぐ繰り上げの対象になる（Excel で開き直したときと同じ）
    const i = db.patients.findIndex((p) => p.id === editId);
    const r = L.rollForward(db.patients[i], today(), nowStr());
    if (r.logs.length) {
      db.patients[i] = r.patient; db.log.push.apply(db.log, r.logs);
      showNotice(db.patients[i].name + ' さんの処方日を ' + r.logs.length + ' 回分繰り上げました（入力した処方日が過ぎていたため。処方履歴に記録）。', false);
    }
    save();
    $('#edit').close();
    renderAll();
  });
  $('#e-cancel').addEventListener('click', () => $('#edit').close());

  // ---------- 累積処方日数: 残薬調整で数え直す ----------
  function crCurrent() {
    // 入力中の内容（処方日・残薬など）で予定を出す
    const p = findPatient(editId), v = formValues();
    return v.error ? p : Object.assign({}, p, v);
  }
  function crRender() {
    const d = getDate($('#cr-date')), q = crCurrent();
    const z = d ? L.zanAfterPresc(q, d) : '';
    $('#cr-zan-hint').textContent = z ? 'この処方で残薬が続く日（計算）: ' + D(z) + (getDate($('#cr-zan')) ? '' : '。調整後の残薬が空なら、この日を入れます。') : '';
    $('#cr-note').textContent = d ? D(d) + ' の処方は数えず、その次の処方から数えます。' : '';
  }
  $('#e-cumreset').addEventListener('click', () => {
    const q = crCurrent(), c = L.calc(q);
    setDate($('#cr-date'), c.next || q.last || today());
    setDate($('#cr-zan'), '');
    $('#cr-memo').value = '';
    crRender();
    $('#cumreset').showModal();
  });
  $('#cumreset-form').addEventListener('input', crRender);
  $('#cumreset-form').addEventListener('change', crRender);
  $('#cr-cancel').addEventListener('click', () => $('#cumreset').close());
  $('#cumreset-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const d = getDate($('#cr-date')), z0 = getDate($('#cr-zan'));
    if (d === null || z0 === null) { alert('日付が読み取れない欄があります（赤い欄）。年/月/日 の形で入れてください。'); return; }
    const zan = z0 || (d ? L.zanAfterPresc(crCurrent(), d) : '');
    const i = db.patients.findIndex((x) => x.id === editId);
    const p = db.patients[i];
    const r = L.resetCum(p, { date: d, zan, memo: $('#cr-memo').value }, today(), db.log);
    if (r.error) { alert(r.error); return; }
    if (!confirm(p.name + ' さんの累積処方日数を数え直します。\n' + D(d) + ' の処方で残薬調整' + (zan ? '（残薬 ' + D(zan) + ' まで）' : '') + '。その次の処方から数えます。\n' +
      '今の累積（' + (L.cumStarted(p) ? p.cumDays + '日分' : '数えていません') + '）は記録に残します。' + (r.logs.length ? '\n※ この日より後の処方 ' + r.logs.length + '件（' + r.days + '日分）は処方履歴にあるので足しておきます。' : '') + '\nよろしいですか?')) return;
    r.logs.forEach((l) => { l.cum = L.posInt(l.days) || 0; });   // 処方履歴を消したときに累積から引けるように
    db.patients[i] = r.patient;
    save();
    $('#e-cum').value = r.patient.cumDays;
    $('#e-cum-info').textContent = cumInfo(r.patient);
    renderCumHist(r.patient);
    $('#cumreset').close();
    $('#e-bump').textContent = '※ 累積処方日数を数え直しました（保存済み）。';
  });
  $('#e-cum-hist').addEventListener('click', (e) => {
    if (!e.target.closest('#e-cumreset-undo')) return;
    const i = db.patients.findIndex((x) => x.id === editId);
    const p = db.patients[i], last = (p.cumResets || [])[p.cumResets.length - 1];
    if (!last || !confirm(D(last.date) + ' の残薬調整による数え直しを取り消し、前の累積（' + (last.prevDays === '' ? '数えていない状態' : last.prevDays + '日分') + '）に戻しますか?\n（数え直したあとに足した日数も戻ります）')) return;
    db.patients[i] = L.undoCumReset(p);
    save();
    const q = db.patients[i];
    $('#e-cum').value = L.cumStarted(q) ? q.cumDays : '';
    $('#e-cum-info').textContent = cumInfo(q);
    renderCumHist(q);
    $('#e-bump').textContent = '※ 数え直しを取り消しました（保存済み）。';
  });

  // ---------- 初診として入力 ----------
  //   初診の日に処方しない（手元の薬を確認して、あとで最初の処方をする）場合も入れられるように
  function firstValues() {
    const g = (id) => getDate($(id));
    const vals = { visit: g('#f-visit'), until: g('#f-until'), rxDate: g('#f-rx') };
    if (Object.values(vals).some((x) => x === null)) return { error: '日付が読み取れない欄があります（赤い欄）。年/月/日 の形で入れてください。' };
    const stock = ($('input[name="f-stock"]:checked') || {}).value || 'until';
    return L.firstSetup(Object.assign(vals, { stock, stockDays: $('#f-days-left').value, days: $('#f-days').value }));
  }
  function renderFirst() {
    const stock = ($('input[name="f-stock"]:checked') || {}).value;
    $('#f-until').disabled = stock !== 'until'; $('#f-days-left').disabled = stock !== 'days';
    const r = firstValues(), box = $('#f-calc');
    if (r.error) { box.innerHTML = '<div class="calc-note">' + esc(r.error) + '</div>'; return; }
    const cell = (lbl, val) => '<div><span class="lbl">' + lbl + '</span><b>' + esc(val) + '</b></div>';
    box.innerHTML = cell('前回処方時点 残薬（最初の処方の前）', D(r.zanEnd)) + cell('最初の処方で残薬が続く日', D(r.zanAfter) + '（' + r.days + '日分）') +
      (r.short ? '<div class="calc-warn">' + (r.stockEnd ? '手元の薬は ' + esc(D(r.stockEnd)) + ' までで、最初の処方日より前に切れます。' : '手元に薬がありません。') + '最初の処方日から数えます。</div>' : '');
  }
  $('#e-first').addEventListener('click', () => {
    const v = formValues();
    $$('#first .date-text').forEach((x) => setDate(x, ''));
    setDate($('#f-visit'), editFirst || today());
    if (!v.error) {
      setDate($('#f-rx'), v.manual[0] || '');
      if (v.zanEnd && !v.last) setDate($('#f-until'), v.zanEnd);
    }
    $('#f-days-left').value = '';
    $('#f-days').value = v.error ? '' : v.days;
    $('input[name="f-stock"][value="until"]').checked = true;
    renderFirst();
    $('#first').showModal();
  });
  $('#first-form').addEventListener('input', renderFirst);
  $('#first-form').addEventListener('change', (e) => {
    if (e.target.id === 'f-rx') {   // 12月に「1/5」と入れたとき用
      const d = getDate(e.target);
      if (d) { const b = L.bumpYear(d, today()); if (b !== d) setDate(e.target, b); }
    }
    renderFirst();
  });
  $('#f-cancel').addEventListener('click', () => $('#first').close());
  $('#first-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const r = firstValues();
    if (r.error) { alert(r.error); return; }
    // 前回処方日・実績は空に、次回の処方日（手動）に最初の処方日。次回の処方日数（その回だけ）はそのまま
    setDate($('#e-last'), ''); $('#e-actdays').value = '';
    setDate($('#e-zanend'), r.zanEnd); setDate($('#e-m1'), r.rxDate); $('#e-days').value = r.days;
    editFirst = r.firstVisit;
    showFirstInfo();
    $('#first').close();
    renderCalc();
    $('#e-bump').textContent = '※ 初診として入力しました。「保存」を押すと決まります。';
  });
  $('#e-today').addEventListener('click', () => {
    const p = findPatient(editId);
    const v = formValues();
    if (v.error) { alert(v.error); return; }
    const q = withForm(p, v);
    const t = today();
    const pre = L.recordToday(q, t, nowStr());
    if (pre.error) { alert(pre.error); return; }
    if (!confirm(p.name + ' さんの処方日を本日（' + D(t) + '）に設定します。\n次回処方日は ' + D(pre.next) + ' になります。よろしいですか?')) return;
    const i = db.patients.findIndex((x) => x.id === editId);
    db.patients[i] = pre.patient;
    db.log.push(pre.log);
    save();
    $('#edit').close();
    renderAll();
  });
  $('#e-delete').addEventListener('click', () => {
    const p = findPatient(editId);
    if (!confirm(p.name + ' さんを処方管理から削除します（処方履歴は残ります）。\n退院・死亡などで処方が無くなったときは、削除せずに状態を「終了」にすることもできます。\n削除してよろしいですか?')) return;
    db.patients = db.patients.filter((x) => x.id !== editId);
    save();
    $('#edit').close();
    renderAll();
  });
  // ---------- 処方内容（定期処方・臨時処方） ----------
  let rxId = '', rxMode = null;   // rxMode: { kind:'reg'|'temp'|'other', replace?, tempId?, otherId? }
  let otcEditId = '';   // OTC・健康食品で直している品目
  const rxPatient = () => findPatient(rxId);
  function rxSet(fn) {
    const i = db.patients.findIndex((p) => p.id === rxId);
    if (i < 0) return;
    const p = db.patients[i];
    const rx = L.rxOf(p);
    fn(rx, p);
    db.patients[i] = Object.assign({}, p, { rx });
    save();
  }
  function rxTable(items, start) {
    const t = today();
    return '<table class="rx-tb"><thead><tr><th>薬剤名</th><th>量</th><th>用法</th><th>服用時点・使い方</th><th class="num">日数</th>' + (start ? '<th>いつまで</th>' : '') + '</tr></thead><tbody>' +
      items.map((it) => {
        const end = start ? L.rxEnd(start, it) : '';
        const left = end ? L.diffDays(end, t) + 1 : null;
        const cls = end ? (left <= 0 ? 'ended' : left <= 3 ? 'soon' : '') : '';
        const st = it.start && it.start !== start ? it.start : '';
        const wait = st && st > t;
        return '<tr class="' + cls + '"><td>' + esc(it.name) + (it.omamori ? ' <span class="rx-badge omamori">お守り</span>' : '') +
          (st ? ' <span class="rx-from' + (wait ? ' wait' : '') + '">' + DS(st) + 'から使用' + (wait ? '（まだ）' : '') + '</span>' : '') + '</td><td class="nowrap">' + esc(it.qty) + '</td><td class="nowrap">' + esc(it.usage) + '</td><td>' + esc(it.timing) + '</td>' +
          '<td class="num nowrap">' + (it.days ? esc(it.days) + '日間' : it.times ? esc(it.times) + '回分' : '') + '</td>' +
          (start ? '<td class="nowrap">' + (it.omamori ? '使うときに' : end ? DS(end) + (left <= 0 ? ' 終了' : '　あと' + left + '日') : '') + '</td>' : '') + '</tr>';
      }).join('') + '</tbody></table>';
  }
  function renderRx() {
    const p = rxPatient();
    if (!p) return;
    const rx = L.rxOf(p), t = today(), c = L.calc(p);
    $('#rx-title').textContent = p.name + '（' + p.id + '）の処方内容';
    $('#rx-sub').textContent = [p.kana, p.gh || '個人宅'].filter(Boolean).join('　');
    showRenal($('#rx-renal'), p);
    // 相互作用チェックへ送る（まとめ画面の中で開いているときだけ。送る薬が無ければ出さない）
    $('#rx-kegg').hidden = window.parent === window || !keggNames(p).length;
    // 定期処方（日付は処方管理の日数管理）
    $('#rx-reg-dates').innerHTML = '処方管理の日付: 前回処方日 <b>' + (D(p.last) || '－') + '</b>' + (p.days ? '・' + esc(L.prevActualDays(p)) + '日分' : '') +
      '　→　残薬 <b>' + (D(c.zanNow) || '－') + '</b> まで　／　次回処方予定日 <b>' + (D(c.next) || '－') + '</b>';
    const reg = rx.regular;
    $('#rx-reg-since').textContent = reg ? D(reg.since) + ' に登録' : '';
    $('#rx-reg-fix').hidden = !reg;
    $('#rx-reg-new').textContent = reg ? '貼り付けて置き換え' : '貼り付けて登録';
    const diff = reg ? L.regularDaysDiff(reg.items, p.days) : [];
    $('#rx-reg').innerHTML = reg ? (diff.length ? '<p class="calc-warn">定期処方の日数（' + diff.join('・') + '日）が、処方管理の処方日数（基本）' + esc(p.days) + '日と違います。</p>' : '') + rxTable(reg.items, '')
      : '<p class="rx-none">登録なし</p>';
    $('#rx-hist').hidden = !rx.regHistory.length;
    $('#rx-hist-sum').textContent = '変更の履歴（' + rx.regHistory.length + '件）';
    $('#rx-hist-body').innerHTML = rx.regHistory.map((h) => '<p class="hint">' + D(h.since) + ' 〜 ' + D(h.until) + '</p>' + rxTable(h.items, '')).join('');
    // 臨時処方（新しい順。終わったものは隠す）
    const showEnded = $('#rx-show-ended').checked;
    const list = rx.temp.map((x) => ({ x, s: L.tempState(x, t) })).sort((a, b) => String(b.x.start).localeCompare(String(a.x.start)));
    const shown = list.filter((o) => showEnded || o.s.state !== 'ended');
    const nEnded = list.length - list.filter((o) => o.s.state !== 'ended').length;
    const lab = { ended: '終了', open: '日数なし', omamori: 'お守り（使い切るか「終了にする」まで表示）' };
    $('#rx-temp').innerHTML = shown.map(({ x, s }) => '<div class="rx-temp st-' + s.state + '">' +
      '<div class="rx-h"><b>' + D(x.start) + ' から</b>' + (s.end ? '<span>' + DS(s.end) + ' まで</span>' : '') +
      '<span class="rx-st">' + (s.state === 'active' || s.state === 'soon' ? 'あと' + s.left + '日' + (s.omamori ? '・お守りあり' : '') : lab[s.state]) + (x.done ? '（終了にした）' : '') + '</span>' +
      (x.memo ? '<span class="hint">' + esc(x.memo) + '</span>' : '') + '<span class="spacer"></span>' +
      '<button type="button" class="small" data-tfix="' + esc(x.id) + '">直す</button>' +
      '<button type="button" class="small" data-tdone="' + esc(x.id) + '">' + (x.done ? '終了を取り消す' : '終了にする') + '</button>' +
      '<button type="button" class="small danger" data-tdel="' + esc(x.id) + '">削除</button></div>' +
      rxTable(x.items, x.start) + '</div>').join('') ||
      '<p class="rx-none">' + (list.length ? '続いている臨時処方はありません' : '登録なし') + '</p>';
    $('#rx-show-ended').parentElement.lastChild.textContent = ' 終わった処方も表示（' + nEnded + '件）';
    // お守り薬（薬剤在庫管理。見るだけ）
    const sdb = stockDb(), so = L.stockOmamori(sdb, p);
    $('#rx-stock-sec').hidden = !(sdb && Array.isArray(sdb.stocks));
    $('#rx-stock').innerHTML = so.length ? (so.some((o) => o.byName) ? '<p class="calc-warn">⚠ 患者IDの無い記録を氏名で照合しています（同姓同名に注意）。</p>' : '') +
      '<table class="rx-tb"><thead><tr><th>薬剤名</th><th>量</th><th>用法</th><th>服用時点・使い方</th><th class="num">日数</th><th class="num">数量</th><th>処方日</th><th>処方医</th><th>使用</th><th>備考</th></tr></thead><tbody>' +
      so.map((o) => '<tr><td>' + esc(o.s.drugName) + ' <span class="rx-badge omamori">お守り</span>' + (o.byName ? ' <span class="rx-from wait">氏名で照合</span>' : '') + '</td>' +
        '<td class="nowrap">' + esc(o.s.qty || '') + '</td><td class="nowrap">' + esc(o.s.usage || '') + '</td><td>' + esc(o.s.timing || '') + '</td>' +
        '<td class="num nowrap">' + (L.posInt(o.s.days) ? L.posInt(o.s.days) + '日間' : L.posInt(o.s.times) ? L.posInt(o.s.times) + '回分' : '') + '</td>' +
        '<td class="num nowrap">' + esc((o.s.quantity || '') + (o.s.quantity ? o.s.unit || '' : '')) + '</td>' +
        '<td class="nowrap">' + esc(D(o.s.prescribedDate)) + '</td><td>' + esc(o.s.prescriber || '') + '</td>' +
        '<td class="nowrap">' + (o.used.length ? DS(o.used[0]) + 'から使用' + (o.used.length > 1 ? '（' + o.used.length + '回）' : '') : '未使用') + '</td>' +
        '<td>' + esc(o.s.note || '') + '</td></tr>').join('') + '</tbody></table>'
      : '<p class="rx-none">在庫中のお守り薬はありません</p>';
    // 他院処方（処方日は持たない。医療機関の名前順）
    const others = rx.other.slice().sort((a, b) => String(a.clinic || '').localeCompare(String(b.clinic || ''), 'ja'));
    $('#rx-other').innerHTML = others.map((x) => '<div class="rx-other">' +
      '<div class="rx-h"><b>' + (x.clinic ? esc(x.clinic) : '<span class="hint">医療機関 未入力</span>') + '</b>' +
      (x.memo ? '<span class="hint">' + esc(x.memo) + '</span>' : '') + '<span class="spacer"></span>' +
      '<button type="button" class="small" data-ofix="' + esc(x.id) + '">直す</button>' +
      '<button type="button" class="small danger" data-odel="' + esc(x.id) + '">削除</button></div>' +
      rxTable(x.items, '') + '</div>').join('') || '<p class="rx-none">登録なし</p>';
    // OTC・健康食品
    $('#rx-otc').innerHTML = rx.otc.length ? '<table class="rx-tb rx-otc"><thead><tr><th>種類</th><th>品名</th><th>リンク</th><th>メモ</th><th></th></tr></thead><tbody>' +
      rx.otc.map((x) => {
        const u = L.safeUrl(x.url);
        return '<tr' + (x.id === otcEditId ? ' class="editing"' : '') + '><td class="nowrap">' + esc(L.OTC_KINDS[x.kind] || L.OTC_KINDS.other) + '</td><td>' + esc(x.name) + '</td>' +
          '<td class="url">' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(u) + '</a>' : esc(x.url || '')) + '</td>' +
          '<td>' + esc(x.memo || '') + '</td><td class="nowrap"><button type="button" class="small" data-cfix="' + esc(x.id) + '">直す</button> ' +
          '<button type="button" class="small danger" data-cdel="' + esc(x.id) + '">削除</button></td></tr>';
      }).join('') + '</tbody></table>' : '<p class="rx-none">登録なし</p>';
  }
  // 他院処方の医療機関（全患者で使った名前を候補に）
  function clinicNames() {
    const set = new Set();
    db.patients.forEach((p) => L.rxOf(p).other.forEach((x) => { if (x.clinic) set.add(x.clinic); }));
    return [...set].sort((a, b) => a.localeCompare(b, 'ja'));
  }
  function otcFormReset() {
    otcEditId = '';
    $('#otc-kind').value = 'otc';
    $('#otc-name').value = ''; $('#otc-url').value = ''; $('#otc-memo').value = '';
    $('#otc-save').textContent = '追加';
    $('#rx-otc-form').hidden = true;
    $('#otc-new').hidden = false;
  }
  function otcFormOpen() {
    $('#rx-otc-form').hidden = false;
    $('#otc-new').hidden = true;
    $('#otc-name').focus();
  }
  // 定期処方と、続いている臨時処方（終わったものは除く）の薬剤名
  function keggNames(p) {
    const rx = L.rxOf(p), t = today(), names = [];
    const add = (items) => (items || []).forEach((it) => { const n = String(it.name || '').trim(); if (n && !names.includes(n)) names.push(n); });
    if (rx.regular) add(rx.regular.items);
    rx.temp.forEach((x) => { if (L.tempState(x, t).state !== 'ended') add(x.items); });
    rx.other.forEach((x) => add(x.items));
    add(L.stockOmamori(stockDb(), p).map((o) => ({ name: o.s.drugName })));
    return names;
  }
  $('#rx-kegg').addEventListener('click', () => {
    const p = rxPatient();
    const names = p ? keggNames(p) : [];
    if (!names.length) return;
    $('#rx').close();
    window.parent.postMessage({ portalKegg: 1, text: names.join('\n') }, '*');
  });
  function openRx(id) {
    rxId = id;
    stockAt = 0;
    rxMode = null;
    otcFormReset();
    $('#rx-view').hidden = false; $('#rx-edit').hidden = true;
    renderRx();
    $('#rx').showModal();
  }
  // 入力表
  function rxRow(it) {
    const f = (k, cls) => '<td><input data-k="' + k + '" class="' + (cls || '') + '" value="' + esc(it[k]) + '" autocomplete="off"' +
      (k === 'name' ? ' data-drug-ac placeholder="文字を入れると候補が出ます"' : k === 'qty' ? ' placeholder="例: 1" title="数字だけ入れると、薬剤名から単位（錠→T、カプセル→C など）を付けます"' :
        k === 'usage' ? ' placeholder="選ぶ／入力"' : k === 'timing' ? ' placeholder="用法を選ぶと候補が出ます"' : '') + '></td>';
    return '<tr><td class="grip-td"><span class="grip" draggable="true" tabindex="0" role="button" aria-label="行を移動（↑↓キーでも動かせます）" title="つかんで上下に動かすと行を移動します（↑↓キーでも動かせます）">⠿</span></td>' + f('name', 'w-name') + f('qty', 'w-xs') + f('usage', 'w-xs') + f('timing') + f('days', 'w-xs num') + f('times', 'w-xs num') +
      '<td><input data-k="start" class="w-date" value="' + esc(it.start ? L.fmtDate(it.start, false) : '') + '" autocomplete="off" placeholder="処方日から" title="処方日と違う日から使う薬だけ入れてください（例: 2026/12/20、12/20）"></td>' +
      '<td class="ctr om-td"><label class="om-cell" title="お守り（使うときだけ。終わりの日を計算しません）"><input type="checkbox" data-k="omamori"' + (it.omamori ? ' checked' : '') + ' aria-label="お守り"></label></td>' +
      '<td class="rx-end nowrap"></td><td><button type="button" class="small danger" data-rowdel title="この行を消す">×</button></td></tr>';
  }
  function rxRowsRead() {
    const items = [];
    let bad = '';
    $$('#rx-rows tr').forEach((tr) => {
      const it = {};
      $$('input', tr).forEach((inp) => { it[inp.dataset.k] = inp.type === 'checkbox' ? inp.checked : inp.value.normalize('NFKC').trim(); });
      if (!it.name) return;
      let st = '';
      if (it.start) {
        st = L.dateFromInput(it.start, today());
        if (!st) bad = it.name + ' の使用開始日は 年/月/日 の形で入れてください。';
      }
      ['days', 'times'].forEach((k) => {
        if (it[k] === '') return;
        const n = L.posInt(it[k]);
        if (!n) bad = it.name + ' の' + (k === 'days' ? '日数' : '回分') + 'は数字で入れてください。';
        it[k] = n || '';
      });
      const o = { name: it.name, qty: it.qty, usage: it.usage, timing: it.timing, days: it.days, times: it.times };
      if (st) o.start = st;
      if (it.omamori) o.omamori = true;
      items.push(o);
    });
    return bad ? { error: bad } : { items };
  }
  function rxEditRefresh() {
    const p = rxPatient();
    const r = rxRowsRead();
    const items = r.items || [];
    if (rxMode.kind === 'reg') {
      const diff = L.regularDaysDiff(items, p.days);
      $('#rx-diff').hidden = !diff.length;
      $('#rx-diff').textContent = '定期処方の日数（' + diff.join('・') + '日）が、処方管理の処方日数（基本）' + p.days + '日と違います（処方日数は変えません。必要なら患者の入力欄で直してください）。';
    } else if (rxMode.kind === 'other') {
      $('#rx-diff').hidden = true;
    } else {
      $('#rx-diff').hidden = true;
      const start = getDate($('#rx-start'));
      $$('#rx-rows tr').forEach((tr) => {
        const it = { days: $('input[data-k="days"]', tr).value.normalize('NFKC'), omamori: $('input[data-k="omamori"]', tr).checked,
          start: L.dateFromInput($('input[data-k="start"]', tr).value, today()) || '' };
        const end = L.rxEnd(start, it);
        $('.rx-end', tr).textContent = it.omamori ? '使うときに' : end ? DS(end) + ' まで' : '';
      });
    }
  }
  function openRxEdit(mode, items, opts) {
    rxMode = mode;
    const o = opts || {};
    $('#rx-view').hidden = true; $('#rx-edit').hidden = false;
    $('#rx-edit-title').textContent = mode.kind === 'reg' ? (mode.replace ? '定期処方を貼り付けて' + (L.rxOf(rxPatient()).regular ? '置き換え' : '登録') : '定期処方を直す')
      : mode.kind === 'other' ? (mode.otherId ? '他院処方を直す' : '他院処方を貼り付けて追加')
      : (mode.tempId ? '臨時処方を直す' : '臨時処方を貼り付けて追加');
    $('#rx-temp-opts').hidden = mode.kind !== 'temp';
    $('#rx-other-opts').hidden = mode.kind !== 'other';
    $('#rx-clinic').value = o.clinic || '';
    $('#rx-omemo').value = mode.kind === 'other' ? o.memo || '' : '';
    $('#rx-clinics').innerHTML = clinicNames().map((n) => '<option value="' + esc(n) + '">').join('');
    $('.rx-ed .rx-end-h').style.display = mode.kind === 'temp' ? '' : 'none';
    setDate($('#rx-start'), o.start || today());
    $('#rx-memo').value = o.memo || '';
    $('#rx-text').value = '';
    $('#rx-skipped').hidden = true;
    $('#rx-rows').innerHTML = (items || []).map(rxRow).join('');
    styleRxEnd();
    $('#rx-sort-msg').textContent = '';
    rxEditRefresh();
    (items && items.length ? $('#rx-edit-save') : $('#rx-text')).focus();
  }
  function styleRxEnd() { $$('#rx-rows .rx-end').forEach((e) => { e.style.display = rxMode && rxMode.kind === 'temp' ? '' : 'none'; }); }
  $('#rx-parse').addEventListener('click', () => {
    const r = L.parseRx($('#rx-text').value);
    if (!r.items.length) { alert('薬剤を読み取れませんでした。カルテの処方の部分をそのまま貼り付けるか、「薬剤名 1錠 1×1 就寝前 91日分」のように薬剤名・量・用法・時点・日数を空白で区切って貼り付けてください。'); return; }
    if ($$('#rx-rows tr').length && !confirm('下の表を、読み取った内容に置き換えます。よろしいですか?')) return;
    $('#rx-rows').innerHTML = r.items.map(rxRow).join('');
    styleRxEnd();
    $('#rx-skipped').hidden = !r.skipped.length;
    $('#rx-skipped').textContent = '読み取れなかった行（表に入れていません）: ' + r.skipped.join(' ／ ');
    rxEditRefresh();
  });
  // 用法の順（1×1 → 2×1 → …）またはその逆に表の行を並べ替える（行の要素ごと動かすので、候補から選んだ規格なども残る）
  function sortRxRows(desc) {
    const rows = $$('#rx-rows tr').map((tr) => ({ tr, name: $('input[data-k="name"]', tr).value, usage: $('input[data-k="usage"]', tr).value,
      timing: $('input[data-k="timing"]', tr).value, times: $('input[data-k="times"]', tr).value }));
    if (rows.length < 2) return;
    const sorted = L.sortRxItems(rows, desc), what = desc ? '逆の順' : '用法の順';
    if (sorted.every((r, i) => r === rows[i])) { $('#rx-sort-msg').textContent = 'すでに' + what + 'に並んでいます'; return; }
    sorted.forEach((r) => $('#rx-rows').appendChild(r.tr));
    rxEditRefresh();
    $('#rx-sort-msg').textContent = what + 'に並べました（「保存」を押すと登録されます）';
  }
  $('#rx-sort').addEventListener('click', () => sortRxRows(false));
  $('#rx-sort-desc').addEventListener('click', () => sortRxRows(true));
  // 行の左の ⠿ をつかんで上下に動かす（持参薬管理と同じ）。⠿ にキーボードで移って ↑↓ でも動かせる
  {
    const tb = $('#rx-rows');
    let dragTr = null, dropRef, dropOk = false;
    const clearDrop = () => $$('.drop-before,.drop-after,.dragging', tb).forEach((t) => t.classList.remove('drop-before', 'drop-after', 'dragging'));
    const moved = () => { $('#rx-sort-msg').textContent = ''; rxEditRefresh(); };
    tb.addEventListener('dragstart', (e) => {
      const g = e.target.closest && e.target.closest('.grip');
      if (!g) { e.preventDefault(); return; }
      dragTr = g.closest('tr'); dropOk = false;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', '');
      e.dataTransfer.setDragImage(dragTr, 16, 12);
      $$('.drug-ac, .rx-pick').forEach((x) => { x.hidden = true; });
      setTimeout(() => dragTr && dragTr.classList.add('dragging'), 0);
    });
    tb.addEventListener('dragover', (e) => {
      const tr = e.target.closest('tr');
      if (!dragTr || !tr || tr.parentNode !== tb) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      const rc = tr.getBoundingClientRect(), after = e.clientY > rc.top + rc.height / 2;
      $$('.drop-before,.drop-after', tb).forEach((t) => t.classList.remove('drop-before', 'drop-after'));
      tr.classList.add(after ? 'drop-after' : 'drop-before');
      dropRef = after ? tr.nextSibling : tr; dropOk = true;
    });
    tb.addEventListener('drop', (e) => {
      if (!dragTr || !dropOk) return;
      e.preventDefault();
      if (dropRef !== dragTr) tb.insertBefore(dragTr, dropRef);
      clearDrop(); dragTr = null; moved();
    });
    tb.addEventListener('dragend', () => { dragTr = null; clearDrop(); });
    tb.addEventListener('keydown', (e) => {
      const g = e.target.closest && e.target.closest('.grip');
      if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const tr = g.closest('tr');
      if (e.key === 'ArrowUp' && tr.previousElementSibling) tb.insertBefore(tr, tr.previousElementSibling);
      else if (e.key === 'ArrowDown' && tr.nextElementSibling) tb.insertBefore(tr.nextElementSibling, tr);
      else return;
      g.focus(); moved();
    });
  }
  $('#rx-add-row').addEventListener('click', () => { $('#rx-rows').insertAdjacentHTML('beforeend', rxRow({ name: '', qty: '', usage: '', timing: '', days: '', times: '' })); styleRxEnd(); $('#rx-rows tr:last-child input').focus(); });
  $('#rx-rows').addEventListener('click', (e) => { const b = e.target.closest('button[data-rowdel]'); if (b) { b.closest('tr').remove(); rxEditRefresh(); } });
  $('#rx-rows').addEventListener('input', (e) => {
    if (e.target.dataset.k === 'name') delete e.target.dataset.spec;   // 候補から選んだ薬の規格（量の単位用）は、名前を書き換えたら使わない
    rxEditRefresh();
  });
  // 量に数字だけを入れたら、薬剤名（候補から選んだときは規格）から単位を付ける（錠→T、カプセル→C など）
  $('#rx-rows').addEventListener('change', (e) => {
    if (e.target.dataset.k !== 'qty') return;
    const nm = e.target.closest('tr').querySelector('input[data-k="name"]');
    const v = L.withUnit(e.target.value, nm.value, nm.dataset.spec);
    if (v !== e.target.value) { e.target.value = v; rxEditRefresh(); }
  });
  $('#rx-start').addEventListener('change', rxEditRefresh);
  $('#rx-edit-cancel').addEventListener('click', () => { rxMode = null; $('#rx-view').hidden = false; $('#rx-edit').hidden = true; renderRx(); });
  $('#rx-edit-save').addEventListener('click', () => {
    const r = rxRowsRead();
    if (r.error) { alert(r.error); return; }
    if (!r.items.length) { alert('薬剤がありません。貼り付けて「読み取る」を押すか、「＋ 行を追加」で入れてください。'); return; }
    const t = today(), mode = rxMode;
    // 薬剤在庫管理に同じ日・同じ薬のお守り薬があれば知らせる（二重の登録を防ぐ）
    if (mode.kind === 'temp' || mode.kind === 'reg') {
      const date = mode.kind === 'temp' ? getDate($('#rx-start')) : (mode.replace || !L.rxOf(rxPatient()).regular ? t : L.rxOf(rxPatient()).regular.since);
      stockAt = 0;
      const dup = L.stockDupes(L.stockOmamori(stockDb(), rxPatient()), r.items, date);
      if (dup.length && !confirm('次の薬は、薬剤在庫管理にお守り薬として同じ日（' + D(dup[0].date) + '）に登録されています。\n\n' +
        dup.map((x) => '・' + x.name + (x.stock.quantity ? ' ' + x.stock.quantity + (x.stock.unit || '') : '') + (x.stock.usage ? '（' + x.stock.usage + '）' : '')).join('\n') +
        '\n\n薬剤在庫管理のお守り薬は、この画面の「お守り薬（薬剤在庫管理）」に表示されます。ここにも入れると二重になります。\nこのまま保存しますか？')) return;
    }
    if (mode.kind === 'other') {
      const clinic = $('#rx-clinic').value.normalize('NFKC').trim(), memo = $('#rx-omemo').value.trim();
      if (!clinic && !confirm('処方医療機関が入っていません。このまま保存しますか?')) return;
      rxSet((rx) => {
        if (mode.otherId) rx.other = rx.other.map((x) => (x.id === mode.otherId ? Object.assign({}, x, { clinic, memo, items: r.items, updated: t }) : x));
        else rx.other.push({ id: 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), clinic, memo, items: r.items, created: t });
      });
    } else if (mode.kind === 'reg') {
      rxSet((rx) => {
        if (mode.replace && rx.regular) rx.regHistory.unshift({ items: rx.regular.items, since: rx.regular.since, until: t });
        rx.regular = { items: r.items, since: mode.replace || !rx.regular ? t : rx.regular.since };
      });
    } else {
      const start = getDate($('#rx-start'));
      if (!start) { alert('開始日を 年/月/日 の形で入れてください。'); return; }
      const memo = $('#rx-memo').value.trim();
      rxSet((rx) => {
        if (mode.tempId) {
          rx.temp = rx.temp.map((x) => (x.id === mode.tempId ? Object.assign({}, x, { start, memo, items: r.items }) : x));
        } else {
          rx.temp.push({ id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), start, memo, items: r.items, done: false, created: t });
        }
      });
    }
    rxMode = null;
    $('#rx-view').hidden = false; $('#rx-edit').hidden = true;
    renderRx();
    renderAll();
  });
  $('#rx-reg-new').addEventListener('click', () => openRxEdit({ kind: 'reg', replace: true }, []));
  $('#rx-reg-fix').addEventListener('click', () => openRxEdit({ kind: 'reg' }, L.rxOf(rxPatient()).regular.items));
  $('#rx-temp-new').addEventListener('click', () => openRxEdit({ kind: 'temp' }, []));
  $('#rx-show-ended').addEventListener('change', renderRx);
  $('#rx-other-new').addEventListener('click', () => openRxEdit({ kind: 'other' }, []));
  $('#rx-other').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.dataset.ofix || b.dataset.odel;
    const x = L.rxOf(rxPatient()).other.find((y) => y.id === id);
    if (!x) return;
    if (b.dataset.ofix) { openRxEdit({ kind: 'other', otherId: id }, x.items, { clinic: x.clinic, memo: x.memo }); return; }
    if (!confirm((x.clinic || '医療機関 未入力') + ' の他院処方を削除します。よろしいですか?')) return;
    rxSet((r) => { r.other = r.other.filter((y) => y.id !== id); });
    renderRx();
    renderAll();
  });
  // OTC・健康食品（品名とリンク）
  $('#otc-save').addEventListener('click', () => {
    const name = $('#otc-name').value.trim(), kind = $('#otc-kind').value, memo = $('#otc-memo').value.trim();
    const rawUrl = $('#otc-url').value.trim(), url = L.safeUrl(rawUrl);
    if (!name) { alert('品名を入れてください。'); $('#otc-name').focus(); return; }
    if (url === null) { alert('リンクは http:// か https:// で始まるアドレスを貼り付けてください。'); $('#otc-url').focus(); return; }
    rxSet((rx) => {
      if (otcEditId) rx.otc = rx.otc.map((x) => (x.id === otcEditId ? Object.assign({}, x, { kind, name, url, memo }) : x));
      else rx.otc.push({ id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind, name, url, memo, created: today() });
    });
    otcFormReset();
    renderRx();
    renderAll();
  });
  $('#otc-new').addEventListener('click', () => { otcFormReset(); otcFormOpen(); });
  $('#otc-cancel').addEventListener('click', () => { otcFormReset(); renderRx(); });
  $('#rx-otc-form').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); $('#otc-save').click(); } });
  $('#rx-otc').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.dataset.cfix || b.dataset.cdel;
    const x = L.rxOf(rxPatient()).otc.find((y) => y.id === id);
    if (!x) return;
    if (b.dataset.cfix) {
      otcEditId = id;
      $('#otc-kind').value = L.OTC_KINDS[x.kind] ? x.kind : 'other';
      $('#otc-name').value = x.name; $('#otc-url').value = x.url || ''; $('#otc-memo').value = x.memo || '';
      $('#otc-save').textContent = '直した内容で保存';
      renderRx();
      otcFormOpen();
      return;
    }
    if (!confirm(x.name + ' を削除します。よろしいですか?')) return;
    if (otcEditId === id) otcFormReset();
    rxSet((r) => { r.otc = r.otc.filter((y) => y.id !== id); });
    renderRx();
    renderAll();
  });
  $('#rx-temp').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const rx = L.rxOf(rxPatient());
    const id = b.dataset.tfix || b.dataset.tdone || b.dataset.tdel;
    const x = rx.temp.find((y) => y.id === id);
    if (!x) return;
    if (b.dataset.tfix) { openRxEdit({ kind: 'temp', tempId: id }, x.items, { start: x.start, memo: x.memo }); return; }
    if (b.dataset.tdel && !confirm(D(x.start) + ' からの臨時処方を削除します。よろしいですか?')) return;
    rxSet((r) => {
      if (b.dataset.tdel) r.temp = r.temp.filter((y) => y.id !== id);
      else r.temp = r.temp.map((y) => (y.id === id ? Object.assign({}, y, { done: !y.done }) : y));
    });
    renderRx();
    renderAll();
  });
  $('#rx-close').addEventListener('click', () => $('#rx').close());
  // 患者一覧から直接開いたときは、閉じたら一覧の「臨時」「お守り」印を描き直す
  $('#rx').addEventListener('close', () => { if (!$('#edit').open) renderList(); });
  $('#e-rx').addEventListener('click', () => openRx(editId));

  $('#e-history').addEventListener('click', () => {
    const p = findPatient(editId);
    $('#edit').close();
    $('#log-q').value = p.id;
    $('#tabs button[data-tab="log"]').click();
  });

  // ---------- まとめて入力（施設などの複数の患者に同じ内容を入れる） ----------
  let bulkSel = new Set();
  function bulkGroups() {
    const g = [];
    const seen = new Set();
    const add = (gh) => { const k = L.facilityKey(gh); if (gh && !seen.has(k)) { seen.add(k); g.push(gh); } };
    db.facilities.forEach((f) => add(f.gh));
    db.patients.forEach((p) => add(p.gh));
    return g.filter((gh) => db.patients.some((p) => L.isActive(p) && L.facilityKey(p.gh) === L.facilityKey(gh)));
  }
  function bulkTargets() {
    const v = $('#b-target').value;
    let list;
    if (v === '__shown') list = filtered();
    else if (v === '__home') list = db.patients.filter((p) => !p.gh);
    else list = db.patients.filter((p) => L.facilityKey(p.gh) === L.facilityKey(v));
    return list.filter(L.isActive).sort((a, b) => L.kanaKey(a).localeCompare(L.kanaKey(b), 'ja'));
  }
  function renderBulkPeople() {
    const list = bulkTargets();
    bulkSel = new Set(list.map((p) => p.id));
    $('#b-people').innerHTML = list.map((p) => '<label><input type="checkbox" data-bid="' + esc(p.id) + '" checked>' + esc(p.name) + '</label>').join('') ||
      '<span class="empty">在籍の患者がいません</span>';
    renderBulkPreview();
  }
  $('#btn-bulk').addEventListener('click', () => {
    const groups = bulkGroups();
    const cur = $('#f-gh').value;
    $('#b-target').innerHTML = groups.map((g) => '<option value="' + esc(g) + '">' + esc(g) + '</option>').join('') +
      '<option value="__home">個人宅（施設なし）</option><option value="__shown">いま一覧に表示している患者</option>';
    $('#bulk-form').reset();
    crDateAuto = true;
    $('#b-target').value = cur && groups.includes(cur) ? cur : (cur === '__home' ? '__home' : (groups[0] || '__shown'));
    $$('#bulk .date-text').forEach((el) => setDate(el, ''));
    renderBulkPeople();
    $('#bulk').showModal();
  });
  $('#b-target').addEventListener('change', renderBulkPeople);
  $('#b-people').addEventListener('change', (e) => {
    const c = e.target.closest('input[data-bid]');
    if (!c) return;
    if (c.checked) bulkSel.add(c.dataset.bid); else bulkSel.delete(c.dataset.bid);
    renderBulkPreview();
  });
  $('#b-all').addEventListener('click', () => { $$('#b-people input[data-bid]').forEach((c) => { c.checked = true; bulkSel.add(c.dataset.bid); }); renderBulkPreview(); });
  $('#b-none').addEventListener('click', () => { $$('#b-people input[data-bid]').forEach((c) => { c.checked = false; }); bulkSel.clear(); renderBulkPreview(); });
  // 入れた項目（{ error } か { v, labels }）
  function bulkValues() {
    const v = {}, labels = [];
    const dates = { visit: ['#b-visit', '処方した日'], last: ['#b-last', '前回処方日'], zanEnd: ['#b-zanend', '前回処方時点 残薬'], m1: ['#b-m1', '次回の処方日（手動）'], crdate: ['#b-crdate', '残薬を調整した処方日'], crzan: ['#b-crzan', '調整後の残薬'] };
    for (const k of Object.keys(dates)) {
      const d = getDate($(dates[k][0]));
      if (d === null) return { error: '「' + dates[k][1] + '」の日付が読み取れません。年/月/日 の形で入れてください。' };
      if (d) { v[k] = d; labels.push(dates[k][1]); }
    }
    const nums = { days: ['#b-days', '前回処方日数（基本）'], interval: ['#b-interval', '処方間隔'], d1: ['#b-d1', '次回の処方日数'] };
    for (const k of Object.keys(nums)) {
      const t = $(nums[k][0]).value.normalize('NFKC').trim();
      if (!t) continue;
      const n = L.posInt(t);
      if (!n || String(n) !== t.replace(/^0+/, '')) return { error: '「' + nums[k][1] + '」は日数（数字）で入れてください。' };
      v[k] = n; labels.push(nums[k][1]);
    }
    if ($('#b-status').value) { v.status = $('#b-status').value; labels.push('状態'); }
    // 残薬調整で数え直す（チェックを入れたときだけ。処方日が空なら患者ごとの次回処方予定日）
    ['残薬を調整した処方日', '調整後の残薬'].forEach((x) => { const i = labels.indexOf(x); if (i >= 0) labels.splice(i, 1); });
    if ($('#b-cr').checked) {
      v.cr = { date: v.crdate || '', zan: v.crzan || '', memo: $('#b-crmemo').value };
      labels.push('残薬調整で数え直す（' + (v.crdate ? D(v.crdate) + ' の処方' : '患者ごとの次回処方予定日の処方') + '）');
    }
    delete v.crdate; delete v.crzan;
    if (v.visit && v.visit > today()) return { error: '「処方した日」は今日までの日付にしてください（これからの処方は「次回の処方日（手動）」に入れます）。' };
    if (v.visit && v.last) return { error: '「処方した日を記録する」と「前回処方日」は同時に入れられません。どちらか一方にしてください。' };
    return { v, labels };
  }
  let crDateAuto = true;   // 残薬を調整した処方日を自動で入れる（手で直したら止める）
  function fillCrDate() {
    const on = $('#b-cr').checked;
    $$('#b-cr-fields input').forEach((el) => { el.disabled = !on; });
    if (!on || !crDateAuto) return;
    const r = bulkValues();
    const v = r.error ? {} : Object.assign({}, r.v);
    delete v.cr;
    const ns = nowStr();
    const nexts = db.patients.filter((p) => bulkSel.has(p.id)).map((p) => { const res = L.applyBulk(p, v, ns); return res.error ? '' : L.calc(res.patient).next; }).filter(Boolean);
    const uniq = [...new Set(nexts)];
    const d = uniq.length === 1 ? uniq[0] : '';
    setDate($('#b-crdate'), d);
    $('#b-crdate-hint').textContent = !nexts.length ? '次回処方予定日のある患者がいません' : uniq.length === 1 ? '選んだ患者の次回処方予定日です' :
      '次回処方予定日が患者によって違うので空けています（空なら患者ごとの次回処方予定日。いちばん多いのは ' + DS(L.majorityDate(nexts)) + '）';
  }
  function renderBulkPreview() {
    fillCrDate();
    const box = $('#b-preview'), ok = $('#b-ok');
    $('#b-count').textContent = bulkSel.size + '名を選んでいます';
    const r = bulkValues();
    ok.disabled = true;
    ok.textContent = '入力する';
    if (r.error) { box.innerHTML = '<p class="err">' + esc(r.error) + '</p>'; return; }
    if (!r.labels.length) { box.innerHTML = '<p class="hint">入れる項目を入力すると、変更前と変更後を表示します。</p>'; return; }
    const list = db.patients.filter((p) => bulkSel.has(p.id));
    if (!list.length) { box.innerHTML = '<p class="hint">患者を選んでください。</p>'; return; }
    const ns = nowStr();
    let errs = 0;
    const ch = (a, b) => (a === b ? DS(b) || '－' : (DS(a) || '－') + ' → <span class="chg">' + (DS(b) || '－') + '</span>');
    const cr = !!r.v.cr;
    const cumTxt = (p) => (L.cumStarted(p) ? p.cumDays + '日' : '－');
    const rows = list.map((p) => {
      const res = L.applyBulk(p, r.v, ns, db.log);
      if (res.error) { errs++; return '<tr><td>' + esc(p.name) + '</td><td colspan="' + (cr ? 6 : 4) + '" class="err">' + esc(res.error) + '</td></tr>'; }
      const a = L.calc(p), b = L.calc(res.patient);
      const rs = cr ? res.patient.cumResets[res.patient.cumResets.length - 1] : null;
      const crDay = rs ? DS(rs.date) + '<br>' : '';
      return '<tr><td>' + esc(p.name) + '</td><td>' + ch(p.last, res.patient.last) + '</td><td>' + ch(a.next, b.next) + '</td><td>' + ch(a.zanNow, b.zanNow) + '</td><td>' + ch(a.zanNext, b.zanNext) + '</td>' +
        (cr ? '<td>' + esc(cumTxt(p)) + ' → <span class="chg">' + esc(cumTxt(res.patient)) + '</span></td><td>' + crDay + (rs && rs.zan ? esc(DS(rs.zan)) + ' まで' + (r.v.cr.zan ? '' : '<small>（計算）</small>') : '<span class="err">わかりません</span>') + '</td>' : '') + '</tr>';
    });
    box.innerHTML = '<p>入れる項目: ' + esc(r.labels.join('・')) + '</p>' +
      '<table class="list"><thead><tr><th>名前</th><th>前回処方日</th><th>次回処方予定日</th><th>現時点残薬</th><th>次回処方時の残薬</th>' + (cr ? '<th>累積処方日数</th><th>調整した処方日<br>調整後の残薬（記録）</th>' : '') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table>' +
      (errs ? '<p class="err">入力できない患者が ' + errs + ' 名います。チェックを外すか、内容を直してください。</p>' : '');
    ok.disabled = !!errs;
    ok.textContent = list.length + '名に入力する';
  }
  $('#bulk-form').addEventListener('input', (e) => { if (e.target.id === 'b-crdate') crDateAuto = false; renderBulkPreview(); });
  $('#bulk-form').addEventListener('change', (e) => {
    if (e.target.id === 'b-cr' && e.target.checked) crDateAuto = true;
    if (e.target.id === 'b-crdate') crDateAuto = false;   // 手で直した処方日はそのまま
    if (e.target.id === 'b-m1' || e.target.id === 'b-crdate') {
      const d = getDate(e.target);
      if (d) { const b = L.bumpYear(d, today()); if (b !== d) setDate(e.target, b); }
    }
    renderBulkPreview();
  });
  $('#b-cancel').addEventListener('click', () => $('#bulk').close());
  $('#bulk-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const r = bulkValues();
    if (r.error || !r.labels.length) return;
    const ids = db.patients.filter((p) => bulkSel.has(p.id)).map((p) => p.id);
    if (!ids.length) return;
    if (!confirm(ids.length + '名に「' + r.labels.join('・') + '」を入力します。よろしいですか?')) return;
    const ns = nowStr();
    let done = 0;
    db.patients = db.patients.map((p) => {
      if (!bulkSel.has(p.id)) return p;
      const res = L.applyBulk(p, r.v, ns, db.log);
      if (res.error) return p;
      if (res.log) db.log.push(res.log);
      (res.crLogs || []).forEach((l) => { l.cum = L.posInt(l.days) || 0; });   // 数え直した後の処方（累積に足した分。処方履歴を消したときに引けるように）
      done++;
      return res.patient;
    });
    save();
    $('#bulk').close();
    const n = rollAll(false);   // 入れた日付によっては、すぐ繰り上げの対象になる（そのときはその旨を表示）
    if (!n) showNotice(done + '名に入力しました。', false);
    renderAll();
  });

  // ---------- 患者の追加 ----------
  $('#btn-add').addEventListener('click', () => {
    $('#add-form').reset();
    $('#a-hint').textContent = '';
    $('#add').showModal();
  });
  $('#a-id').addEventListener('change', () => {
    const m = master.list.find((x) => L.normId(x.id) === L.normId($('#a-id').value));
    if (m) { $('#a-name').value = m.name; $('#a-kana').value = m.kana; $('#a-gh').value = m.gh; $('#a-hint').textContent = '患者マスタから名前などを入れました。'; }
  });
  $('#a-cancel').addEventListener('click', () => $('#add').close());
  $('#add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = $('#a-id').value.trim(), name = $('#a-name').value.trim();
    if (!id || !name) return;
    if (db.patients.some((p) => L.normId(p.id) === L.normId(id))) { alert('ID「' + id + '」の患者はすでにいます。'); return; }
    const m = master.list.find((x) => L.normId(x.id) === L.normId(id));
    db.patients.push(L.newPatient({ id, name, kana: $('#a-kana').value.trim(), gh: $('#a-gh').value.trim(), pharmacy: m ? m.pharmacy : '' }));
    save();
    $('#add').close();
    renderAll();
    openEdit(id);
  });

  // ---------- 患者マスタ取込 ----------
  async function readSheets(file, names) {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const out = {};
    (names || wb.SheetNames).forEach((n) => {
      if (wb.Sheets[n]) out[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: true });
    });
    return { wb, sheets: out };
  }
  // 新しく出てきたグループホームを施設の一覧（並び順）の最後に加える
  function addNewFacilities(names) {
    const have = new Set(db.facilities.map((f) => L.facilityKey(f.gh)));
    let n = 0;
    names.forEach((g) => {
      const k = L.facilityKey(g);
      if (g && !have.has(k)) { have.add(k); db.facilities.push(L.newFacility({ gh: g })); n++; }
    });
    return n;
  }
  function applyMaster(pm, fileName) {
    master = { list: pm.list, hasPharmacy: pm.hasPharmacy, fileName, importedAt: new Date().toISOString() };
    localStorage.setItem(MASTER_KEY, JSON.stringify(master));
    const r = L.syncWithMaster(db.patients, pm.list, pm.hasPharmacy);
    db.patients = r.patients;
    // 退院で休止にしていた患者が再びマスタに載ったら「在籍」に戻す
    const ids = new Set(pm.list.map((m) => L.normId(m.id)));
    r.readmitted = [];
    db.patients.forEach((p) => {
      if (p.discharged && ids.has(L.normId(p.id))) { p.status = '在籍'; delete p.discharged; r.readmitted.push(p.name); }
    });
    const nf = addNewFacilities(pm.list.map((m) => m.gh));
    return Object.assign(r, { newFacilities: nf });
  }
  $('#master-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { wb } = await readSheets(file, []);
      // 患者マスタのシート（ID と 名前 の見出しがあるシート。処方管理台帳なら「患者マスタ」）
      let pm = null;
      const order = wb.SheetNames.includes('患者マスタ') ? ['患者マスタ'].concat(wb.SheetNames) : wb.SheetNames;
      for (const n of order) {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: true });
        const r = L.parseMasterRows(rows, { extraIds: db.extraIds, addrRules: db.addrRules });
        if (!r.error && r.list.length) { pm = r; break; }
        if (!pm) pm = r;
      }
      if (!pm || pm.error) { alert('患者マスタを読み込めませんでした。\n' + (pm && pm.error || '')); return; }
      const r = applyMaster(pm, file.name);
      save();
      renderAll();
      alert(pm.list.length + '名を読み込みました' + (pm.excluded ? '（' + pm.excluded + '名は除外）' : '') + '。\n' +
        '新しく追加した患者: ' + r.added + '名\n患者マスタに見当たらない患者: ' + r.missing + '名' +
        (r.readmitted.length ? '\n※ 退院から戻った患者 ' + r.readmitted.length + '名を「在籍」に戻しました（' + r.readmitted.join('、') + '）。前回処方日・処方日数を確かめてください。' : '') +
        (r.newFacilities ? '\n新しいグループホーム: ' + r.newFacilities + '件（設定の一番下に加えました）' : '') +
        (r.added ? '\n※ 追加した患者は前回処方日・処方日数（赤い欄）を入れてください。' : '') +
        (r.missing ? '\n※ マスタに見当たらない患者は「照合」欄に表示しています。退院・死亡などなら状態を「終了」にしてください（自動では消しません）。' : '') +
        (pm.hasPharmacy ? '' : '\n※ 患者マスタに「担当薬局」の列が無いため、担当薬局は変えていません。'));
    } catch (err) {
      alert('患者マスタを読み込めませんでした。\n' + err.message);
    }
  });

  // ---------- Excel（処方管理台帳）からの取込 ----------
  let pending = null;
  $('#book-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let res;
    try {
      const { sheets } = await readSheets(file, ['処方管理', '患者マスタ', '設定', '施設残薬・FAX', '月間カレンダー', '処方履歴']);
      res = L.parseWorkbook(sheets, today());
    } catch (err) { alert('Excel ファイルを読み込めませんでした。\n' + err.message); return; }
    if (res.error) { alert(res.error); return; }
    pending = { res, fileName: file.name };
    const st = (s) => res.patients.filter((p) => (p.status || '在籍') === s).length;
    const has = db.patients.length || db.log.length;
    let html = '<p>「' + esc(file.name) + '」から次の内容を読み込みます。</p><ul>' +
      '<li>処方管理: <b>' + res.patients.length + '名</b>（在籍 ' + st('在籍') + '・休止 ' + st('休止') + '・終了 ' + st('終了') + '）</li>' +
      '<li>処方履歴: ' + res.log.length + '件</li>' +
      '<li>患者マスタ: ' + (res.master ? res.master.list.length + '名' + (res.master.hasPharmacy ? '（担当薬局あり）' : '') : 'なし') + '</li>' +
      '<li>施設（並び順・略称・FAX の情報）: ' + res.facilities.length + '件、休日: ' + res.holidays.length + '件、住所から施設名: ' + res.addrRules.length + '件</li>' +
      '<li>月間カレンダーの薬局: ' + res.pharmacies.length + '件' + (res.sender && res.sender.name ? '、FAX用紙の差出人' : '') + '</li></ul>';
    if (res.mismatch.length) {
      html += '<p class="warn">Excel で計算されていた値と、このアプリの計算が違う欄が ' + res.mismatch.length + ' 件あります（Excel を保存した後に入力を変えた・式を書き換えた など）。取り込んだ後に確認してください。</p>' +
        '<table class="list"><thead><tr><th>患者ID</th><th>名前</th><th>欄</th><th>Excel</th><th>アプリ</th></tr></thead><tbody>' +
        res.mismatch.slice(0, 10).map((m) => '<tr><td>' + esc(m.id) + '</td><td>' + esc(m.name) + '</td><td>' + esc(m.label) + '</td><td>' + D(m.excel) + '</td><td>' + D(m.app) + '</td></tr>').join('') +
        '</tbody></table>' + (res.mismatch.length > 10 ? '<p class="hint">ほか ' + (res.mismatch.length - 10) + ' 件</p>' : '');
    } else if (res.patients.length) {
      html += '<p>次回処方予定日・現時点残薬・次回処方時の残薬は、全員 Excel の計算と同じでした。</p>';
    }
    if (res.warnings.length) html += '<ul class="warn">' + res.warnings.slice(0, 10).map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>';
    html += '<p>取り込んだ後、処方日を過ぎた患者は Excel を開いたときと同じように繰り上げます。</p>';
    if (has) html += '<p class="warn"><b>このアプリに入っている今のデータ（患者 ' + db.patients.length + '名・履歴 ' + db.log.length + '件）は、読み込んだ内容に置き換わります。</b></p>';
    $('#imp-body').innerHTML = html;
    $('#imp').showModal();
  });
  $('#imp-cancel').addEventListener('click', () => { pending = null; $('#imp').close(); });
  $('#imp-ok').addEventListener('click', () => {
    if (!pending) return;
    const { res, fileName } = pending;
    pending = null;
    const oldCum = new Map(db.patients.filter(L.cumStarted).map((p) => [L.normId(p.id), p]));
    db.patients = res.patients.map((p) => {
      const o = oldCum.get(L.normId(p.id));
      return o ? Object.assign({}, p, { cumDays: o.cumDays, cumSince: o.cumSince, cumEdited: o.cumEdited || '' }, o.cumAfter ? { cumAfter: o.cumAfter } : {}, o.cumResets ? { cumResets: o.cumResets } : {}) : L.startCumZero(p, today());
    });
    db.log = res.log;
    db.facilities = res.facilities;
    db.holidays = res.holidays;
    db.addrRules = res.addrRules;
    db.extraIds = res.extraIds.filter((x) => L.normId(x) !== 'WA');
    db.pharmacies = res.pharmacies;
    if (res.sender) db.sender = res.sender;
    db.importedFrom = { fileName, at: new Date().toISOString() };
    // 担当薬局は Excel の患者マスタから
    if (res.master) {
      const byId = new Map(res.master.list.map((m) => [L.normId(m.id), m]));
      db.patients.forEach((p) => { const m = byId.get(L.normId(p.id)); if (m && m.pharmacy) p.pharmacy = m.pharmacy; });
      if (!master.list.length) { master = { list: res.master.list, hasPharmacy: res.master.hasPharmacy, fileName, importedAt: new Date().toISOString() }; localStorage.setItem(MASTER_KEY, JSON.stringify(master)); }
    }
    addNewFacilities(db.patients.map((p) => p.gh));
    $('#imp').close();
    save();
    const n = rollAll(false);
    lastRollDay = today();
    if (!n) showNotice('Excel から ' + db.patients.length + '名を取り込みました。', false);
    renderAll();
  });

  // ---------- 施設残薬・FAX ----------
  function holidaySet() { return db.holidays.map((h) => h.date); }
  function renderFac() {
    const t = today(), hol = holidaySet();
    const rows = db.facilities.map((f, i) => {
      const c = L.facilityCalc(f, db.patients, t, hol);
      const inp = (k, cls, ph) => '<input data-i="' + i + '" data-k="' + k + '" class="' + (cls || '') + '" value="' + esc(f[k]) + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : '') + '>';
      return '<tr>' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + inp('name', 'w-m', f.abbr || f.gh) + '<small>' + esc(f.gh) + '</small></td>' +
        '<td class="num">' + c.count + '</td>' +
        '<td class="d auto">' + DS(c.zan) + '</td><td class="d auto">' + DS(c.zanNext) + '</td>' +
        '<td><input type="checkbox" data-i="' + i + '" data-k="fax"' + (f.fax ? ' checked' : '') + ' title="FAX用紙を作る施設"></td>' +
        '<td class="d auto">' + DS(c.visit) + (f.visitManual ? '<small>手動</small>' : '') + '</td>' +
        '<td class="d auto' + (c.shime === t ? ' today' : '') + '">' + DS(c.shime) + '</td>' +
        '<td class="d auto' + (c.faxDay === t ? ' today' : '') + '">' + DS(c.faxDay) + '</td>' +
        '<td class="d auto">' + DS(c.nextReg) + '</td>' +
        '<td>' + inp('memo', 'w-m') + '</td>' +
        '<td><input data-i="' + i + '" data-k="visitManual" class="w-s" placeholder="年/月/日" value="' + esc(f.visitManual ? L.fmtDate(f.visitManual, false) : '') + '"></td>' +
        '</tr>';
    });
    $('#fac-body').innerHTML = rows.join('') || '<tr><td colspan="12" class="empty">施設がありません（「設定」で追加するか、Excel から取り込んでください）</td></tr>';
  }
  $('#fac-body').addEventListener('change', (e) => {
    const el = e.target, f = db.facilities[+el.dataset.i];
    if (!f) return;
    const k = el.dataset.k;
    if (k === 'fax') f.fax = el.checked;
    else if (k === 'visitManual') {
      const v = el.value.trim();
      const d = v ? L.dateFromInput(v, today()) : '';
      if (d === null) { el.classList.add('bad'); alert('日付が読み取れません。年/月/日 の形で入れてください。'); return; }
      f.visitManual = d ? L.bumpYear(d, today()) : '';
    } else f[k] = el.value.trim();
    save();
    renderFac();
  });

  // ---------- 処方履歴 ----------
  function renderLog() {
    const q = $('#log-q').value, kind = $('#log-kind').value;
    const list = db.log.map((l, i) => ({ l, i })).filter(({ l }) =>
      (!kind || l.kind === kind) && (!q || L.matches({ name: l.name, id: l.id }, q)));
    list.sort((a, b) => (b.l.at || '').localeCompare(a.l.at || '') || (b.l.presc || '').localeCompare(a.l.presc || '') || b.i - a.i);
    const shown = list.slice(0, 500);
    $('#log-count').textContent = list.length + '件' + (list.length > shown.length ? '（新しい500件を表示）' : '');
    $('#log-body').innerHTML = shown.map(({ l, i }) => '<tr>' +
      '<td>' + esc(String(l.at || '').replace('T', ' ').replace(/-/g, '/')) + '</td><td>' + esc(l.id) + '</td><td>' + esc(l.name) + '</td>' +
      '<td>' + D(l.presc) + '</td><td class="num">' + esc(l.days) + '</td><td>' + D(l.zanEnd) + '</td><td>' + D(l.next) + '</td><td>' + esc(l.kind) + '</td>' +
      '<td><button type="button" class="small danger" data-del="' + i + '">削除</button></td></tr>').join('') ||
      '<tr><td colspan="9" class="empty">履歴はありません</td></tr>';
  }
  $('#log-q').addEventListener('input', renderLog);
  $('#log-kind').addEventListener('change', renderLog);
  $('#log-body').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-del]');
    if (!b) return;
    const l = db.log[+b.dataset.del];
    if (!confirm(l.name + ' さんの ' + D(l.presc) + ' の履歴を削除します。よろしいですか?\n（患者一覧の日付は変わりません）')) return;
    const pi = db.patients.findIndex((p) => L.normId(p.id) === L.normId(l.id));
    if (pi >= 0 && L.cumCounts(db.patients[pi], l) &&
      confirm('この処方の ' + l.cum + '日分は、累積処方日数（今 ' + db.patients[pi].cumDays + '日）に入っています。\n累積からも ' + l.cum + '日 引きますか?\n（「キャンセル」なら累積はそのまま）')) {
      db.patients[pi] = L.removeCum(db.patients[pi], l);
    }
    db.log.splice(+b.dataset.del, 1);
    save();
    renderLog();
  });

  // ---------- 設定 ----------
  function renderSet() {
    const active = (g) => db.patients.filter((p) => L.facilityKey(p.gh) === L.facilityKey(g) && L.isActive(p)).length;
    $('#set-fac').innerHTML = db.facilities.map((f, i) => '<tr>' +
      '<td>' + (i + 1) + '</td><td>' + esc(f.gh) + '</td>' +
      '<td><input data-fi="' + i + '" value="' + esc(f.abbr) + '" placeholder="省略可"></td>' +
      '<td class="num">' + active(f.gh) + '</td>' +
      '<td class="nowrap"><button type="button" class="small" data-up="' + i + '"' + (i ? '' : ' disabled') + '>↑</button> ' +
      '<button type="button" class="small" data-down="' + i + '"' + (i < db.facilities.length - 1 ? '' : ' disabled') + '>↓</button> ' +
      '<button type="button" class="small danger" data-fdel="' + i + '">削除</button></td></tr>').join('') ||
      '<tr><td colspan="5" class="empty">まだありません</td></tr>';
    const fin = (i, k, cls) => '<input data-fx="' + i + '" data-k="' + k + '" class="' + cls + '" value="' + esc(db.facilities[i][k]) + '">';
    $('#set-faxto').innerHTML = db.facilities.map((f, i) => '<tr>' +
      '<td>' + esc(f.abbr || f.gh) + '</td>' +
      '<td><input type="checkbox" data-fx="' + i + '" data-k="fax"' + (f.fax ? ' checked' : '') + ' aria-label="' + esc(f.gh) + ' の FAX用紙を作る"></td>' +
      '<td>' + fin(i, 'atena', 'w-m') + '</td><td>' + fin(i, 'tel', 'w-s') + '</td><td>' + fin(i, 'faxNo', 'w-s') + '</td></tr>').join('') ||
      '<tr><td colspan="5" class="empty">まだありません</td></tr>';
    const hol = db.holidays.map((h, i) => ({ h, i })).sort((a, b) => a.h.date.localeCompare(b.h.date));
    $('#set-hol').innerHTML = hol.map(({ h, i }) => '<tr' + (h.date < today() ? ' class="past"' : '') + '><td>' + D(h.date) + '</td><td>' + esc(h.label) + '</td>' +
      '<td><button type="button" class="small danger" data-hdel="' + i + '">削除</button></td></tr>').join('') ||
      '<tr><td colspan="3" class="empty">まだありません</td></tr>';
    $('#set-addr').innerHTML = db.addrRules.map((r, i) => '<tr><td>' + esc(r.text) + '</td><td>' + esc(r.gh) + '</td>' +
      '<td><button type="button" class="small danger" data-adel="' + i + '">削除</button></td></tr>').join('') ||
      '<tr><td colspan="3" class="empty">まだありません</td></tr>';
    $('#set-exc').innerHTML = '<span class="chip fixed">WA（共通）</span><span class="chip fixed">名前の [亘]（共通）</span>' +
      db.extraIds.map((x, i) => '<span class="chip">' + esc(x) + '<button type="button" data-xdel="' + i + '" title="削除">×</button></span>').join('');
    $('#set-pharm').innerHTML = db.pharmacies.map((x, i) => '<span class="chip">' + (i + 1) + '. ' + esc(x) + '<button type="button" data-pdel="' + i + '" title="削除">×</button></span>').join('') ||
      '<span class="hint">まだありません</span>';
    $('#snd-name').value = db.sender.name; $('#snd-tel').value = db.sender.tel; $('#snd-fax').value = db.sender.fax;
  }
  $('#tab-set').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.up != null) { const i = +d.up; [db.facilities[i - 1], db.facilities[i]] = [db.facilities[i], db.facilities[i - 1]]; }
    else if (d.down != null) { const i = +d.down; [db.facilities[i + 1], db.facilities[i]] = [db.facilities[i], db.facilities[i + 1]]; }
    else if (d.fdel != null) { if (!confirm('「' + db.facilities[+d.fdel].gh + '」を一覧から削除します（FAX の情報も消えます）。よろしいですか?')) return; db.facilities.splice(+d.fdel, 1); }
    else if (d.hdel != null) db.holidays.splice(+d.hdel, 1);
    else if (d.adel != null) db.addrRules.splice(+d.adel, 1);
    else if (d.xdel != null) db.extraIds.splice(+d.xdel, 1);
    else if (d.pdel != null) db.pharmacies.splice(+d.pdel, 1);
    else if (b.id === 'btn-new-fac') {
      const v = $('#new-fac').value.trim();
      if (!v) return;
      if (!addNewFacilities([v])) { alert('すでにあります。'); return; }
      $('#new-fac').value = '';
    } else if (b.id === 'btn-new-hol') {
      const dt = getDate($('#new-hol'));
      if (!dt) { alert('日付を入れてください。'); return; }
      if (db.holidays.some((h) => h.date === dt)) { alert('すでにあります。'); return; }
      db.holidays.push({ date: dt, label: $('#new-hol-label').value.trim() });
      setDate($('#new-hol'), ''); $('#new-hol-label').value = '';
    } else if (b.id === 'btn-new-addr') {
      const t = $('#new-addr-text').value.trim(), g = $('#new-addr-gh').value.trim();
      if (!t || !g) { alert('両方入れてください。'); return; }
      db.addrRules.push({ text: t, gh: g });
      $('#new-addr-text').value = ''; $('#new-addr-gh').value = '';
    } else if (b.id === 'btn-new-exc') {
      const v = $('#new-exc').value.trim();
      if (!v) return;
      if (!db.extraIds.includes(v)) db.extraIds.push(v);
      $('#new-exc').value = '';
    } else if (b.id === 'btn-new-pharm') {
      const v = $('#new-pharm').value.trim();
      if (!v) return;
      if (!db.pharmacies.includes(v)) db.pharmacies.push(v);
      $('#new-pharm').value = '';
    } else return;
    save();
    renderAll();
  });
  $('#tab-set').addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.fi != null) db.facilities[+el.dataset.fi].abbr = el.value.trim();
    else if (el.dataset.fx != null) {
      const f = db.facilities[+el.dataset.fx];
      if (el.dataset.k === 'fax') f.fax = el.checked; else f[el.dataset.k] = el.value.trim();
    }
    else if (el.id === 'snd-name') db.sender.name = el.value.trim();
    else if (el.id === 'snd-tel') db.sender.tel = el.value.trim();
    else if (el.id === 'snd-fax') db.sender.fax = el.value.trim();
    else return;
    save();
  });

  // ---------- 表示 ----------
  // ---------- 印刷 ----------
  const PR = window.ShohoPrint;
  let pvKind = '';
  function renderPrintMenu() {
    const t = today();
    ['#pr-week-start', '#pr-detail-start'].forEach((s) => { if (!$(s).value.trim()) setDate($(s), t); });
    if (!$('#pr-cal-month').value) $('#pr-cal-month').value = t.slice(0, 7);
    const sel = $('#pr-cal-pharm'), cur = sel.value;
    const { have, inPatients } = PR.calendarPharmacies(db, $('#pr-cal-month').value);
    const names = Array.from(new Set(have.filter((x) => x !== L.NO_PHARM).concat(Array.from(inPatients))))
      .sort((a, b) => { const ia = db.pharmacies.indexOf(a), ib = db.pharmacies.indexOf(b); return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib) || a.localeCompare(b, 'ja'); });
    if (have.includes(L.NO_PHARM)) names.push(L.NO_PHARM);
    sel.innerHTML = (db.pharmacies.length ? '<option value="">★ 登録した薬局をまとめて（設定の順）</option>' : '') +
      names.map((n) => '<option value="' + esc(n) + '">' + esc(n) + '</option>').join('') +
      (!names.length && !db.pharmacies.length ? '<option value="' + esc(L.NO_PHARM) + '">' + esc(L.NO_PHARM) + '</option>' : '');
    if (Array.from(sel.options).some((o) => o.value === cur)) sel.value = cur;
  }
  $('#pr-cal-month').addEventListener('change', renderPrintMenu);
  function buildPrint(kind) {
    const t = today(), hol = holidaySet();
    const start = (s) => { const d = getDate($(s)); return d || null; };
    if (kind === 'week' || kind === 'detail') {
      const d = start(kind === 'week' ? '#pr-week-start' : '#pr-detail-start');
      if (!d) return { error: '開始日を 年/月/日 の形で入れてください。' };
      return kind === 'week' ? PR.week(db, d, $('#pr-week-paper').value === 'l', t) : PR.detail(db, d, t);
    }
    if (kind === 'calendar') {
      const ym = $('#pr-cal-month').value;
      if (!/^\d{4}-\d{2}$/.test(ym)) return { error: '月を選んでください。' };
      return PR.calendar(db, ym, $('#pr-cal-pharm').value, t, hol);
    }
    if (kind === 'fax') return PR.fax(db, t, hol, t);
    if (kind === 'facZan') return PR.facilityZan(db, t, hol, t);
    if (kind === 'schedule') return PR.schedule(db, t, hol, t);
    return { error: '' };
  }
  function showPreview(kind) {
    const r = buildPrint(kind);
    if (r.error) { closePreview(); alert(r.error); return; }
    pvKind = kind;
    $('#pv-title').textContent = r.title;
    $('#pv-info').textContent = r.info || '';
    const [size, dir] = r.paper.split(' ');
    $('#pv-paper').innerHTML = 'この印刷物は <b>' + size + ' ' + (dir === 'landscape' ? '横' : '縦') + '</b> です。印刷画面の「用紙サイズ」を <b>' + size + '</b> にしてください';
    $('#pv-bar').hidden = false;
    $('#pv-note').hidden = false;
    $('#pr-menu').hidden = true;
    const pv = $('#pv');
    pv.innerHTML = r.pages.join('');
    PR.fitText(pv);
    let st = $('#print-page-style');
    if (!st) { st = document.createElement('style'); st.id = 'print-page-style'; document.head.appendChild(st); }
    st.textContent = '@page { size: ' + r.paper + '; margin: ' + r.margin[0] + 'mm ' + r.margin[1] + 'mm; }';
    document.body.classList.add('has-pv');
    window.scrollTo(0, 0);
  }
  function closePreview() {
    pvKind = '';
    $('#pv').innerHTML = '';
    $('#pv-bar').hidden = true;
    $('#pv-note').hidden = true;
    $('#pr-menu').hidden = false;
    document.body.classList.remove('has-pv');
    const st = $('#print-page-style');
    if (st) st.textContent = '';
  }
  $('#pr-menu').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-pv]');
    if (b) showPreview(b.dataset.pv);
  });
  $('#pv-close').addEventListener('click', closePreview);
  $('#pv-print').addEventListener('click', () => {
    if (!pvKind) return;
    showPreview(pvKind);   // 最新の内容で作り直してから印刷
    window.print();
  });

  function renderAll() {
    renderFilters();
    if (tab === 'list') renderList();
    if (tab === 'fac') renderFac();
    if (tab === 'print') renderPrintMenu();
    if (tab === 'log') renderLog();
    if (tab === 'set') renderSet();
  }
  if (migrateCum()) save();
  autoRoll();
  renderAll();
})();
