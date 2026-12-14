/* 腹膜透析管理
 * 患者ごとに 初期体重（履歴つき）・透析液・報告の記録（初期排液・APD総除水量・体重・血圧）を管理し、グラフにする。
 * データはこのブラウザ（localStorage）に保存し、外部には送らない。
 */
(function () {
  'use strict';
  const P = window.PdLogic;
  const KEY = 'pdKanri.v1';
  const MASTER_KEY = 'pdKanri.master';   // 患者マスタ（腹膜透析の患者を追加するときの候補。全患者が入る）
  const DIALYSATES = window.PD_DIALYSATES || [];

  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function todayISO() { return P.toISO(Date.now()); }
  // ---------- 日付の欄（年/月/日 の文字＋カレンダー） ----------
  // 読み取り: 'YYYY-MM-DD'（読めなければ null）／書き込み: 'YYYY/MM/DD' で表示
  function getDate(input) { return P.dateFromInput(input.value); }
  function setDate(input, iso) { input.value = iso ? P.fmtDate(iso) : ''; input.classList.remove('bad'); }
  $$('.date-in').forEach((box) => {
    const text = $('.date-text', box), nat = $('.cal-native', box);
    // カレンダーを開く前に、入力中の日付を合わせておく
    const prime = () => { nat.value = P.dateFromInput(text.value) || P.toISO(Date.now()); };
    nat.addEventListener('pointerdown', prime);
    nat.addEventListener('focus', prime);
    nat.addEventListener('change', () => { if (nat.value) { setDate(text, nat.value); text.dispatchEvent(new Event('input', { bubbles: true })); } });
    text.addEventListener('change', () => {
      const iso = P.dateFromInput(text.value);
      if (iso) setDate(text, iso); else text.classList.toggle('bad', text.value.trim() !== '');
    });
  });

  function fmt(v, d) { return v == null ? '' : Number(v).toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d }); }

  // ---------- 保存 ----------
  let db = load();
  function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { d = null; }
    d = d && typeof d === 'object' ? d : {};
    return {
      version: 1,
      patients: Array.isArray(d.patients) ? d.patients.map(normPatient) : [],
      selectedId: d.selectedId || '',
      range: d.range || 'all',
    };
  }
  function normPatient(p) {
    return Object.assign({ id: uid(), name: '', pid: '', kana: '', note: '', initialWeights: [], dialysates: [], records: [], menuSince: '', menuHistory: [] }, p, {
      menuHistory: Array.isArray(p.menuHistory) ? p.menuHistory : [],
      initialWeights: Array.isArray(p.initialWeights) ? p.initialWeights : [],
      dialysates: Array.isArray(p.dialysates) ? p.dialysates : [],
      records: Array.isArray(p.records) ? p.records : [],
    });
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(db));
      $('#save-status').textContent = '保存しました ' + new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      alert('データを保存できませんでした。ブラウザの設定（保存領域）をご確認ください。\n' + e.message);
    }
  }
  function cur() { return db.patients.find((p) => p.id === db.selectedId) || null; }

  // ---------- 患者マスタ（Excel） ----------
  let master = loadMaster();
  function loadMaster() {
    try {
      const m = JSON.parse(localStorage.getItem(MASTER_KEY) || 'null');
      return m && Array.isArray(m.list) ? m : { list: [], fileName: '', importedAt: '' };
    } catch (e) { return { list: [], fileName: '', importedAt: '' }; }
  }
  function renderMaster() {
    $('#master-status').textContent = master.list.length
      ? '患者マスタ ' + master.list.length + '名（' + new Date(master.importedAt).toLocaleDateString('ja-JP') + ' 取込）'
      : '患者マスタ未取込（取り込むと、患者の追加で候補が出ます）';
    $('#dl-master-name').innerHTML = master.list.map((m) => '<option value="' + esc(m.name) + '">' + esc([m.id, m.kana].filter(Boolean).join(' ')) + '</option>').join('');
    $('#dl-master-id').innerHTML = master.list.filter((m) => m.id).map((m) => '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>').join('');
  }
  $('#master-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = wb.SheetNames.find((n) => /患者/.test(n)) || wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, defval: '', raw: false });
      const r = P.parseMasterRows(rows);
      if (r.error) throw new Error(r.error);
      if (!r.list.length) throw new Error('取り込める患者がありませんでした。' + (r.excluded ? '（ID に WA／名前に [亘] の ' + r.excluded + ' 名は除外）' : ''));
      master = { list: r.list, fileName: file.name, importedAt: new Date().toISOString() };
      localStorage.setItem(MASTER_KEY, JSON.stringify(master));
      // 登録済みの患者のふりがな・IDが空なら、マスタから補う
      let filled = false;
      db.patients.forEach((p) => {
        const m = master.list.find((x) => (p.pid && x.id === p.pid) || (!p.pid && x.name === p.name));
        if (!m) return;
        if (!p.kana && m.kana) { p.kana = m.kana; filled = true; }
        if (!p.pid && m.id) { p.pid = m.id; filled = true; }
      });
      if (filled) save();
      render();
      const missing = db.patients.filter((p) => !P.inMaster(p, master.list)).length;
      alert('シート「' + sheet + '」から ' + r.list.length + ' 名を読み込みました。' +
        (r.excluded ? '\n（ID に WA、または名前に [亘] が入っている ' + r.excluded + ' 名は除外しました）' : '') +
        (missing ? '\n※ 腹膜透析の患者のうち ' + missing + ' 名が患者マスタにいません（患者リストに「マスタにない」と表示します）。' : ''));
    } catch (err) {
      alert('患者マスタを読み込めませんでした。\n' + err.message);
    }
  });
  // 患者の追加: マスタの氏名・IDを選んだら、残りの欄を自動で入れる
  $('#add-form [name=name]').addEventListener('input', (e) => {
    const m = master.list.find((x) => x.name === e.target.value.trim());
    if (m) { const f = $('#add-form'); f.pid.value = m.id; f.kana.value = m.kana; }
  });
  $('#add-form [name=pid]').addEventListener('input', (e) => {
    const m = master.list.find((x) => x.id && x.id === e.target.value.trim());
    if (m) { const f = $('#add-form'); f.name.value = m.name; f.kana.value = m.kana; }
  });

  // ---------- 患者リスト ----------
  function renderPatients() {
    const q = $('#patient-search').value;
    const terms = String(q || '').normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
    const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/\s+/g, '');
    const list = db.patients
      .filter((p) => terms.every((t) => norm(p.name + p.pid + p.kana).includes(norm(t))))
      .sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, 'ja'));
    $('#patient-count').textContent = db.patients.length + '名';
    $('#patient-list').innerHTML = list.map((p) => {
      const last = p.records.slice().sort((a, b) => b.date.localeCompare(a.date))[0];
      const gone = master.list.length && !P.inMaster(p, master.list)
        ? '<span class="tag" title="取り込んだ患者マスタにいません（死亡・退院などの可能性）">マスタにない</span>' : '';
      return '<li data-id="' + esc(p.id) + '" class="' + (p.id === db.selectedId ? 'sel' : '') + '">' + esc(p.name) + gone +
        '<span class="sub">' + esc([p.pid, last ? '最終報告 ' + P.fmtDate(last.date) : '記録なし'].filter(Boolean).join('　')) + '</span></li>';
    }).join('') || '<li class="empty">' + (db.patients.length ? '該当する患者はいません' : 'まだ患者がいません') + '</li>';
  }

  $('#patient-list').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    if (menuEdit && li.dataset.id !== db.selectedId) {
      if (!confirm('透析液のメニューの変更が確定されていません。\n「OK」で変更をやめて（元のメニューに戻して）ほかの患者に移ります。')) return;
      cancelMenuEdit();
    }
    db.selectedId = li.dataset.id;
    save();
    resetRecForm();
    render();
  });
  $('#patient-search').addEventListener('input', renderPatients);

  // 新規患者: ボタンで登録画面を開く
  $('#btn-new-patient').addEventListener('click', () => {
    const f = $('#add-form');
    f.reset();
    $('#add-hint').textContent = master.list.length
      ? '患者氏名か患者IDを入力すると患者マスタの候補が出ます。選ぶと残りが自動で入ります。'
      : '患者マスタを取り込むと、氏名やIDの候補が出るようになります。';
    $('#add-dialog').showModal();
    f.name.focus();
  });
  $('#add-cancel').addEventListener('click', () => $('#add-dialog').close());
  $('#add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const name = f.name.value.trim();
    if (!name) return;
    const pid = f.pid.value.trim();
    if (pid && db.patients.some((p) => p.pid === pid) && !confirm('患者ID「' + pid + '」の患者はすでに登録されています。追加しますか？')) return;
    if (!pid && !confirm('患者IDが入っていません。\nIDが無いと、患者情報閲覧などでは氏名だけで照合するため、同姓同名の別の患者と取り違えるおそれがあります。\n\nこのまま登録しますか？')) return;
    const p = normPatient({ id: uid(), name, pid, kana: f.kana.value.trim(), createdAt: new Date().toISOString() });
    db.patients.push(p);
    db.selectedId = p.id;
    f.reset();
    $('#add-dialog').close();
    save();
    resetRecForm();
    render();
  });

  // ---------- 患者情報 ----------
  $$('[data-p]').forEach((inp) => inp.addEventListener('input', () => {
    const p = cur(); if (!p) return;
    p[inp.dataset.p] = inp.value;
    save();
    renderPatients();
  }));
  // まとめ画面の「退院・死亡などのまとめて処理」用（確認はまとめ画面で行う）
  window.PortalDischarge = {
    action: '患者を削除（初期体重・透析液・報告の記録も削除）',
    list() {
      if (!master.list.length) return [];
      return db.patients.filter((p) => !P.inMaster(p, master.list))
        .map((p) => ({ key: p.id, pid: p.pid, name: p.name, detail: '報告の記録 ' + p.records.length + '件' }));
    },
    apply(keys) {
      const before = db.patients.length;
      db.patients = db.patients.filter((p) => !keys.includes(p.id));
      if (keys.includes(db.selectedId)) db.selectedId = '';
      save(); render();
      return (before - db.patients.length) + '名を削除しました';
    },
  };
  $('#btn-delete-patient').addEventListener('click', () => {
    const p = cur(); if (!p) return;
    if (!confirm(p.name + ' さんのデータ（初期体重・透析液・報告の記録 ' + p.records.length + '件）をすべて削除します。（削除したあと15秒間は「元に戻す」で戻せます）よろしいですか？')) return;
    db.patients = db.patients.filter((x) => x !== p);
    db.selectedId = '';
    save();
    render();
  });

  // ---------- 初期体重 ----------
  let iwMode = 'first'; // first=最初の登録 / change=変更
  function renderInitialWeight(p) {
    const hist = P.sortedWeights(p.initialWeights);
    const now = P.initialWeightAt(p.initialWeights, todayISO()) || hist[hist.length - 1];
    const form = $('#iw-form');
    if (!hist.length) {
      $('#iw-current').innerHTML = '<p class="hint">まだ登録されていません。退院後、クリニックの介入を始めたときの体重を登録してください（最初の1回だけ）。</p>';
      iwMode = 'first';
    } else {
      $('#iw-current').innerHTML = '<div class="iw-now">現在の初期体重 <b>' + fmt(P.num(now.kg), 1) + '</b> kg　<span class="hint">（' + esc(P.fmtDate(now.date)) + ' から）</span></div>';
    }
    const showForm = !hist.length || iwMode === 'change';
    form.hidden = !showForm;
    $('#iw-change').hidden = !hist.length || iwMode === 'change';
    $('#iw-cancel').hidden = iwMode !== 'change';
    $('#iw-note-label').hidden = !hist.length;
    $('#iw-submit').textContent = hist.length ? 'この内容で変更' : '初期体重を登録';
    $('#iw-hint').textContent = hist.length && iwMode === 'change'
      ? '入院などのあと再介入したときの日付と体重を入れてください。それより前の記録は、これまでの初期体重と比べます。' : '';
    if (showForm && !form.date.value) setDate(form.date, todayISO());
    $('#iw-history').hidden = !hist.length;
    $('#iw-history tbody').innerHTML = hist.slice().reverse().map((h, i) =>
      '<tr><td>' + esc(P.fmtDate(h.date)) + (i === hist.length - 1 ? ' <small class="hint">（最初）</small>' : '') + '</td>' +
      '<td class="num">' + fmt(P.num(h.kg), 1) + ' kg</td><td>' + esc(h.note || '') + '</td>' +
      '<td class="no-print"><div class="ops"><button type="button" class="small danger" data-iw-del="' + esc(h.id) + '">削除</button></div></td></tr>').join('');
  }

  $('#iw-change').addEventListener('click', () => {
    iwMode = 'change';
    const f = $('#iw-form'); f.reset(); setDate(f.date, todayISO());
    renderInitialWeight(cur());
    f.kg.focus();
  });
  $('#iw-cancel').addEventListener('click', () => { iwMode = 'first'; $('#iw-form').reset(); renderInitialWeight(cur()); });
  $('#iw-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = cur(); if (!p) return;
    const f = e.target;
    const kg = P.num(f.kg.value);
    if (kg == null || kg <= 0 || kg > 300) { alert('体重を kg の数値で入力してください。'); return; }
    const date = getDate(f.date);
    if (!date) { alert('日付を「2026/12/01」のように 年/月/日 で入力してください。'); return; }
    const hist = P.sortedWeights(p.initialWeights);
    if (hist.length && hist.some((h) => h.date === date) && !confirm(P.fmtDate(date) + ' の初期体重はすでにあります。同じ日付でもう1件追加しますか？（新しい方を使います）')) return;
    if (hist.length && date < hist[0].date && !confirm('最初の初期体重（' + P.fmtDate(hist[0].date) + '）より前の日付です。よろしいですか？')) return;
    p.initialWeights.push({ id: uid(), date, kg, note: hist.length ? f.note.value.trim() : '介入開始', createdAt: new Date().toISOString() });
    iwMode = 'first';
    f.reset();
    save();
    render();
  });
  $('#iw-history').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-iw-del]');
    const p = cur(); if (!b || !p) return;
    const h = p.initialWeights.find((x) => x.id === b.dataset.iwDel); if (!h) return;
    const only = p.initialWeights.length === 1;
    if (!confirm(P.fmtDate(h.date) + ' の初期体重 ' + fmt(P.num(h.kg), 1) + ' kg を削除しますか？' + (only ? '\n（削除すると、初期体重を最初から登録し直せます）' : ''))) return;
    p.initialWeights = p.initialWeights.filter((x) => x !== h);
    save();
    render();
  });

  // ---------- 透析液 ----------
  $('#dx-total').textContent = DIALYSATES.length;
  let dxHits = [], dxSel = -1;
  function renderDxResults() {
    const q = $('#dx-query').value.trim();
    const box = $('#dx-results');
    if (!q) { box.hidden = true; return; }
    dxHits = P.searchDialysates(DIALYSATES, q).slice(0, 80);
    dxSel = dxHits.length ? 0 : -1;
    box.innerHTML = dxHits.map((d, i) =>
      '<div class="it' + (i === dxSel ? ' sel' : '') + '" data-i="' + i + '"><div>' + esc(d.name) + '</div>' +
      '<div class="l2">' + esc([d.spec, d.maker, d.price ? d.price + '円' : '', d.trans ? '経過措置 ' + d.trans : ''].filter(Boolean).join(' / ')) + '</div></div>'
    ).join('') || '<div class="none">見つかりません（薬価基準の腹膜透析液から探しています）</div>';
    box.hidden = false;
  }
  function addDialysate(d) {
    const p = cur(); if (!p || !d) return;
    if (p.dialysates.some((x) => x.code === d.code) && !confirm('「' + d.name + ' ' + d.spec + '」はすでに登録されています。もう1つ追加しますか？')) return;
    p.dialysates.push({ id: uid(), code: d.code, name: d.name, spec: d.spec, maker: d.maker, link: '', memo: '' });
    if (!p.menuSince && !menuEdit) p.menuSince = todayISO();   // 最初のメニューの開始日（直せます）
    $('#dx-query').value = '';
    $('#dx-results').hidden = true;
    save();
    renderDialysates(p);
    // 選んだ透析液の「1日の使用量」をすぐ入力できるように
    const li = $('#dx-list li:last-child');
    if (li) { li.classList.add('need-daily'); const q = $('input[data-dx="dailyQty"]', li); q.focus(); li.scrollIntoView({ block: 'nearest' }); }
  }
  $('#dx-query').addEventListener('input', renderDxResults);
  $('#dx-query').addEventListener('keydown', (e) => {
    if ($('#dx-results').hidden || e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      dxSel = Math.max(0, Math.min(dxHits.length - 1, dxSel + (e.key === 'ArrowDown' ? 1 : -1)));
      $$('#dx-results .it').forEach((it, i) => it.classList.toggle('sel', i === dxSel));
      const s = $('#dx-results .sel'); if (s) s.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') { e.preventDefault(); addDialysate(dxHits[dxSel]); }
    else if (e.key === 'Escape') $('#dx-results').hidden = true;
  });
  $('#dx-results').addEventListener('mousedown', (e) => {
    const it = e.target.closest('.it'); if (!it) return;
    e.preventDefault();
    addDialysate(dxHits[+it.dataset.i]);
  });
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('.dx-search')) $('#dx-results').hidden = true; });

  function renderDialysates(p) {
    $('#dx-list').innerHTML = p.dialysates.map((d) => {
      const url = P.safeLink(d.link) || P.pmdaUrl(d.code);
      return '<li data-id="' + esc(d.id) + '">' +
        '<div class="nm">' + esc(d.name) + '</div>' +
        '<div class="meta">' + esc([d.spec, d.maker, d.code ? '薬価基準コード ' + d.code : ''].filter(Boolean).join(' / ')) + '</div>' +
        '<div class="row daily"><span class="lbl">1日の使用量</span>' +
          '<input class="qty" data-dx="dailyQty" inputmode="decimal" value="' + esc(d.dailyQty || '') + '" placeholder="例: 4">' +
          '<select data-dx="dailyUnit">' + DAILY_UNITS.map((u) => '<option' + (u === (d.dailyUnit || '袋') ? ' selected' : '') + '>' + u + '</option>').join('') + '</select>' +
          '<span class="calc">' + esc(liters(d)) + '</span></div>' +
        '<div class="row">' +
          (url ? '<a class="pmda" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(url) + '">添付文書(PMDA)</a>' : '') +
          '<input data-dx="memo" value="' + esc(d.memo) + '" placeholder="使い方のメモ（例: APD 夜間、日中1回）">' +
          '<button type="button" class="small danger no-print" data-dx-del>削除</button>' +
        '</div>' +
        '<div class="row no-print"><input data-dx="link" value="' + esc(d.link) + '" placeholder="リンク（PMDAのページのアドレスを貼り付け。空欄なら自動のリンクを使います）"></div>' +
        '</li>';
    }).join('') || '<li class="empty">透析液はまだ登録されていません。</li>';
    renderDxSummary(p);
    renderMenu(p);
  }

  // ---------- 透析液のメニューの変更と履歴 ----------
  // 変更中: { pid: 患者, snap: 変更前のメニュー }。確定すると前のメニューを「開始日〜変更日の前日」として記録する
  let menuEdit = null;
  function menuItemText(x) {
    return x.name + ' ' + x.spec;
  }
  function renderMenu(p) {
    const since = $('#menu-since');
    if (document.activeElement !== since) setDate(since, p.menuSince || '');
    const editing = !!(menuEdit && menuEdit.pid === p.id);
    $('#menu-changing').hidden = !editing;
    $('#menu-change').hidden = editing || !p.dialysates.length;
    $('#dx-list').classList.toggle('changing', editing);
    // 過去のメニュー（ふだんは閉じておく）
    const hist = p.menuHistory.slice().sort((a, b) => String(b.to).localeCompare(String(a.to)));
    const box = $('#menu-hist-box'), list = $('#menu-hist'), tg = $('#menu-hist-toggle');
    box.hidden = !hist.length;
    if (!hist.length) { list.hidden = true; return; }
    tg.textContent = '過去のメニュー（' + hist.length + '件）' + (list.hidden ? ' ▾' : ' ▴');
    tg.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
    list.innerHTML = hist.map((h) => {
      const days = P.spanDays(h.from, h.to);
      return '<div class="mh"><div class="mh-head"><span class="mh-period">' + esc(h.from ? P.fmtDate(h.from) : '（開始日不明）') + ' 〜 ' + esc(P.fmtDate(h.to)) + '</span>' +
        (days ? '<span class="hint">（' + days + '日間）</span>' : '') + '<span class="spacer"></span>' +
        '<button type="button" class="small danger no-print" data-mh-del="' + esc(h.id) + '">この記録を削除</button></div>' +
        '<ul>' + (h.items.length ? h.items.map((x) => '<li>' + esc(menuItemText(x)) + '<span class="amt">' + esc(P.dailyText(x) || '1日の使用量 未入力') + '</span>' +
          (x.memo ? ' <span class="hint">' + esc(x.memo) + '</span>' : '') + '</li>').join('') : '<li class="hint">透析液なし</li>') + '</ul></div>';
    }).join('');
  }
  $('#menu-since').addEventListener('change', () => {
    const p = cur(); if (!p) return;
    const iso = getDate($('#menu-since'));
    if ($('#menu-since').value.trim() && !iso) return;   // 読めない日付（欄が赤くなる）
    const lastTo = p.menuHistory.map((h) => h.to).sort().pop();
    if (iso && lastTo && iso <= lastTo && !confirm('開始日が、過去のメニューの終わり（' + P.fmtDate(lastTo) + '）以前になっています。よろしいですか？')) { setDate($('#menu-since'), p.menuSince); return; }
    p.menuSince = iso || '';
    save();
  });
  $('#menu-change').addEventListener('click', () => {
    const p = cur(); if (!p) return;
    menuEdit = { pid: p.id, snap: JSON.parse(JSON.stringify(p.dialysates)) };
    setDate($('#menu-date'), todayISO());
    $('#menu-msg').textContent = '';
    renderMenu(p);
    $('#dx-query').focus();
  });
  function cancelMenuEdit() {
    const p = db.patients.find((x) => menuEdit && x.id === menuEdit.pid);
    if (p) p.dialysates = menuEdit.snap;
    menuEdit = null;
    save();
  }
  $('#menu-cancel').addEventListener('click', () => {
    cancelMenuEdit();
    const p = cur(); if (p) renderDialysates(p);
  });
  $('#menu-commit').addEventListener('click', () => {
    const p = cur(); if (!p || !menuEdit) return;
    const date = getDate($('#menu-date'));
    const m = $('#menu-msg');
    if (!date) { m.textContent = '変更日を「2026/12/01」のように 年/月/日 で入力してください。'; return; }
    if (p.menuSince && date <= p.menuSince) { m.textContent = '変更日は、今のメニューの開始日（' + P.fmtDate(p.menuSince) + '）より後の日付にしてください。'; return; }
    if (P.sameMenu(menuEdit.snap, p.dialysates)) { m.textContent = 'メニューが変わっていません。透析液や1日の使用量を変えてから確定してください（やめる場合は「やめる」）。'; return; }
    p.menuHistory.push({ id: uid(), from: p.menuSince || '', to: P.dayBefore(date), items: P.menuItems(menuEdit.snap), recordedAt: new Date().toISOString() });
    p.menuSince = date;
    menuEdit = null;
    save();
    renderDialysates(p);
  });
  $('#menu-hist-toggle').addEventListener('click', () => {
    $('#menu-hist').hidden = !$('#menu-hist').hidden;
    const p = cur(); if (p) renderMenu(p);
  });
  $('#menu-hist').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mh-del]'); const p = cur(); if (!b || !p) return;
    const h = p.menuHistory.find((x) => x.id === b.dataset.mhDel); if (!h) return;
    if (!confirm((h.from ? P.fmtDate(h.from) : '（開始日不明）') + ' 〜 ' + P.fmtDate(h.to) + ' のメニューの記録を削除しますか？')) return;
    p.menuHistory = p.menuHistory.filter((x) => x !== h);
    save();
    renderMenu(p);
  });
  const DAILY_UNITS = ['袋', '回', 'L', 'mL'];
  // 1日の液量（袋で入れたとき、規格の液量から計算。例: 「＝ 8L」）
  function liters(d) {
    const q = P.num(d.dailyQty), L = P.bagLiters(d.spec);
    return q != null && (d.dailyUnit || '袋') === '袋' && L != null ? '＝ ' + Math.round(q * L * 100) / 100 + 'L' : '';
  }
  // 一番下のまとめ: 透析液の種類と1日の使用量
  function renderDxSummary(p) {
    const box = $('#dx-summary');
    if (!p.dialysates.length) { box.innerHTML = ''; return; }
    const rows = p.dialysates.map((d) => {
      const t = P.dailyText(d);
      return '<tr><td>' + esc(d.name) + '<br><small class="hint">' + esc(d.spec) + '</small></td>' +
        '<td class="amt' + (t ? '' : ' none') + '">' + esc(t || '未入力') + '</td><td>' + esc(d.memo || '') + '</td></tr>';
    }).join('');
    box.innerHTML = '<h3>使用中の透析液と1日の使用量</h3>' +
      '<table><thead><tr><th>透析液</th><th>1日の使用量</th><th>メモ</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }
  $('#dx-list').addEventListener('input', (e) => {
    const inp = e.target.closest('[data-dx]'); const p = cur(); if (!inp || !p) return;
    const li = inp.closest('li');
    const d = p.dialysates.find((x) => x.id === li.dataset.id); if (!d) return;
    d[inp.dataset.dx] = inp.value.trim();
    if (inp.dataset.dx === 'dailyQty' || inp.dataset.dx === 'dailyUnit') {
      $('.daily .calc', li).textContent = liters(d);
      li.classList.toggle('need-daily', P.num(d.dailyQty) == null);
    }
    renderDxSummary(p);
    save();
  });
  $('#dx-list').addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-dx="link"]'); const p = cur(); if (!inp || !p) return;
    if (inp.value.trim() && !P.safeLink(inp.value)) alert('リンクは https:// で始まるアドレスを貼り付けてください。');
    renderDialysates(p);
  });
  $('#dx-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dx-del]'); const p = cur(); if (!b || !p) return;
    const d = p.dialysates.find((x) => x.id === b.closest('li').dataset.id); if (!d) return;
    if (!confirm('「' + d.name + ' ' + d.spec + '」を透析液の一覧から外しますか？')) return;
    p.dialysates = p.dialysates.filter((x) => x !== d);
    save();
    renderDialysates(p);
  });

  // ---------- 報告の記録 ----------
  const recForm = $('#rec-form');
  function resetRecForm() {
    recForm.reset();
    recForm.id.value = '';
    setDate(recForm.date, todayISO());
    recForm.classList.remove('editing', 'filling');
    applyOff();
    $('#rec-submit').textContent = '記録を追加';
    $('#rec-cancel').hidden = true;
  }
  // 透析休み: 初期排液・APD総除水量の欄を使えなくする（体重・血圧はそのまま入力できる）
  function applyOff() {
    const on = recForm.off.checked;
    ['drain', 'uf'].forEach((k) => {
      const inp = recForm[k];
      if (on) inp.value = '';
      inp.disabled = on;
      inp.placeholder = on ? '透析休み' : (k === 'drain' ? '例: 1850' : '例: 650');
    });
    recForm.off.closest('label').classList.toggle('on', on);
  }
  recForm.off.addEventListener('change', applyOff);

  function msg(text, err) {
    const m = $('#rec-msg'); m.textContent = text; m.classList.toggle('err', !!err);
  }
  recForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = cur(); if (!p) return;
    const f = recForm;
    const date = getDate(f.date);
    if (!date) { msg('報告日を「2026/12/01」のように 年/月/日 で入力してください。', true); return; }
    const vals = { drain: P.num(f.drain.value), uf: P.num(f.uf.value), weight: P.num(f.weight.value), sbp: P.num(f.sbp.value), dbp: P.num(f.dbp.value) };
    const bad = ['drain', 'uf', 'weight', 'sbp', 'dbp'].filter((k) => f[k].value.trim() !== '' && vals[k] == null);
    if (bad.length) { msg('数字で入力してください: ' + bad.map((k) => ({ drain: '初期排液', uf: 'APD総除水量', weight: '体重', sbp: '血圧（上）', dbp: '血圧（下）' }[k])).join('・'), true); return; }
    const off = f.off.checked;
    if (off) { vals.drain = null; vals.uf = null; }
    if (!off && Object.values(vals).every((v) => v == null) && !f.memo.value.trim()) { msg('初期排液・APD総除水量・体重・血圧のどれかを入力するか、「透析休み」にチェックしてください。', true); return; }
    if ((vals.sbp == null) !== (vals.dbp == null)) { msg('血圧は上と下の両方を入力してください。', true); return; }
    if (vals.weight != null && (vals.weight <= 0 || vals.weight > 300)) { msg('体重は kg で入力してください。', true); return; }
    const rec = Object.assign({ date, memo: f.memo.value.trim(), off }, vals);
    if (f.id.value) {
      const r = p.records.find((x) => x.id === f.id.value);
      if (r) Object.assign(r, rec, { updatedAt: new Date().toISOString() });
      msg(P.fmtDate(rec.date) + ' の記録を直しました。');
    } else {
      if (p.records.some((x) => x.date === rec.date) && !confirm(P.fmtDate(rec.date) + ' の記録はすでにあります。もう1件追加しますか？\n（「キャンセル」で追加しません。直す場合は一覧の「編集」を使ってください）')) return;
      p.records.push(Object.assign({ id: uid(), createdAt: new Date().toISOString() }, rec));
      msg(P.fmtDate(rec.date) + ' の記録を追加しました。');
    }
    save();
    resetRecForm();
    render();
  });
  $('#rec-cancel').addEventListener('click', () => { resetRecForm(); msg(''); renderRecords(cur()); });

  // 一覧の日付に付ける曜日
  const WD = '日月火水木金土';
  function wdTag(iso) {
    return '<span class="wd">（' + WD[P.weekdayOf(iso)] + '）</span>';
  }

  // ---------- 一覧の並べ替え・絞り込み（画面を開いている間だけ有効。グラフには影響しない） ----------
  const view = { sortKey: '', sortDir: 1, filter: { wd: [], off: '', ranges: {} } };
  const RANGE_LABEL = { drain: ['初期排液', 'mL'], uf: ['APD総除水量', 'mL'], weight: ['体重', 'kg'], diff: ['初期体重との差', 'kg'], sbp: ['血圧（上）', 'mmHg'], dbp: ['血圧（下）', 'mmHg'] };
  function filterSummary() {
    const f = view.filter, parts = [];
    if (f.wd.length) parts.push(f.wd.slice().sort().map((d) => WD[d]).join('・') + '曜');
    Object.keys(RANGE_LABEL).forEach((k) => {
      const rg = f.ranges[k] || {}, lo = P.num(rg.min), hi = P.num(rg.max);
      if (lo == null && hi == null) return;
      const [nm, u] = RANGE_LABEL[k];
      parts.push(nm + ' ' + (lo != null && hi != null ? lo + '〜' + hi + u : lo != null ? lo + u + '以上' : hi + u + '以下'));
    });
    if (f.off) parts.push(f.off === 'only' ? '透析休みだけ' : '透析休みを除く');
    return parts.join('、');
  }
  function renderFilterUi() {
    const active = P.filterActive(view.filter);
    $('#flt-summary').textContent = active ? '条件: ' + filterSummary() : '';
    $('#flt-clear').hidden = !active;
    $('#flt-toggle').classList.toggle('on', active);
    $$('#flt-wd button').forEach((b) => b.classList.toggle('on', view.filter.wd.includes(+b.dataset.wd)));
    $$('#flt-panel input[data-rg]').forEach((i) => i.classList.toggle('on', P.num(i.value) != null));
    $$('#rec-table th[data-sort]').forEach((th) => {
      const on = th.dataset.sort === view.sortKey;
      th.classList.toggle('sort-asc', on && view.sortDir === 1);
      th.classList.toggle('sort-desc', on && view.sortDir === -1);
    });
  }
  $('#flt-toggle').addEventListener('click', () => {
    const pnl = $('#flt-panel'); pnl.hidden = !pnl.hidden;
    $('#flt-toggle').textContent = pnl.hidden ? '絞り込み ▾' : '絞り込み ▴';
    $('#flt-toggle').setAttribute('aria-expanded', pnl.hidden ? 'false' : 'true');
  });
  $('#flt-wd').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-wd]'); if (!b) return;
    const d = +b.dataset.wd, wd = view.filter.wd;
    view.filter.wd = wd.includes(d) ? wd.filter((x) => x !== d) : wd.concat(d);
    renderRecords(cur());
  });
  $('#flt-panel').addEventListener('input', (e) => {
    const i = e.target.closest('input[data-rg]'); if (!i) return;
    const k = i.dataset.rg;
    view.filter.ranges[k] = Object.assign({}, view.filter.ranges[k], { [i.dataset.b]: i.value });
    renderRecords(cur());
  });
  $('#flt-off').addEventListener('change', (e) => { view.filter.off = e.target.value; renderRecords(cur()); });
  $('#flt-clear').addEventListener('click', () => {
    view.filter = { wd: [], off: '', ranges: {} };
    $$('#flt-panel input[data-rg]').forEach((i) => { i.value = ''; });
    $('#flt-off').value = '';
    renderRecords(cur());
  });
  // 見出しを押すと並べ替え: 1回目 ▲（小さい順・古い順）→ 2回目 ▼ → 3回目 元の並び（新しい日付順）
  $('#rec-table thead').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]'); if (!th) return;
    const k = th.dataset.sort;
    if (view.sortKey !== k) { view.sortKey = k; view.sortDir = 1; }
    else if (view.sortDir === 1) view.sortDir = -1;
    else view.sortKey = '';
    renderRecords(cur());
  });
  function renderRecords(p) {
    const editing = recForm.id.value;
    const shown = P.filterRecords(p.records, view.filter, p.initialWeights);
    const rows = P.sortRecords(shown, view.sortKey, view.sortDir, p.initialWeights);
    renderFilterUi();
    $('#flt-count').textContent = P.filterActive(view.filter) ? '表示 ' + rows.length + ' 件 / 全 ' + p.records.length + ' 件' : '全 ' + p.records.length + ' 件';
    $('#rec-table tbody').innerHTML = rows.map((r) => {
      const iw = P.initialWeightAt(p.initialWeights, r.date);
      const diff = r.weight != null && iw ? r.weight - P.num(iw.kg) : null;
      const diffTxt = diff == null ? '' : '<span class="' + (diff > 0 ? 'diff-up' : diff < 0 ? 'diff-down' : '') + '">' + (diff > 0 ? '+' : diff < 0 ? '−' : '±') + fmt(Math.abs(diff), 1) + ' kg</span>';
      return '<tr data-id="' + esc(r.id) + '" class="' + (r.id === editing ? 'hl' : '') + '">' +
        '<td class="date-cell">' + esc(P.fmtDate(r.date)) + wdTag(r.date) + '</td>' +
        (r.off ? '<td class="off" colspan="2"><span>透析休み</span></td>'
          : '<td class="num">' + (r.drain != null ? fmt(r.drain, 0) + ' mL' : '') + '</td>' +
            '<td class="num">' + (r.uf != null ? fmt(r.uf, 0) + ' mL' : '') + '</td>') +
        '<td class="num">' + (r.weight != null ? fmt(r.weight, 1) + ' kg' : '') + '</td>' +
        '<td class="num">' + diffTxt + '</td>' +
        '<td class="num">' + (r.sbp != null ? fmt(r.sbp, 0) + '/' + fmt(r.dbp, 0) + ' mmHg' : '') + '</td>' +
        '<td>' + esc(r.memo || '') + '</td>' +
        '<td class="no-print"><div class="ops"><button type="button" class="small" data-act="edit">編集</button><button type="button" class="small danger" data-act="del">削除</button></div></td></tr>';
    }).join('') || '<tr><td colspan="8" class="empty">' + (p.records.length ? '条件に合う記録はありません。「条件をクリア」で全件を表示します。' : 'まだ記録がありません。上の欄に報告の内容を入力してください。') + '</td></tr>';
  }
  // 記録の抜け: 1行の注意だけ出し、押すと抜けている日付の一覧を開く。日付を押すとその日の入力欄にする
  function renderGaps(p) {
    const gaps = P.missingDates(p.records);
    const box = $('#gap-box'), list = $('#gap-list'), tg = $('#gap-toggle');
    box.hidden = !gaps.length;
    if (!gaps.length) { list.hidden = true; return; }
    const open = !list.hidden;
    tg.textContent = '⚠ 記録のない日が ' + gaps.length + ' 日あります（' + (open ? 'クリックで閉じる' : 'クリックで一覧') + '）';
    tg.setAttribute('aria-expanded', open ? 'true' : 'false');
    list.innerHTML = '<p class="hint">最初の記録日から最新の記録日までで、記録のない日です。日付を押すと、その日の記録を入力できます（透析を休んだ日は「透析休み」にチェック）。</p>' +
      gaps.map((d) => '<button type="button" data-gap="' + d + '">' + esc(P.fmtDate(d)) + '（' + '日月火水木金土'[new Date(P.parseISO(d)).getDay()] + '）</button>').join('');
  }
  $('#gap-toggle').addEventListener('click', () => { $('#gap-list').hidden = !$('#gap-list').hidden; renderGaps(cur()); });
  $('#gap-list').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-gap]'); if (!b) return;
    resetRecForm();
    setDate(recForm.date, b.dataset.gap);
    recForm.classList.add('filling');
    msg(P.fmtDate(b.dataset.gap) + ' の記録を入力して「記録を追加」を押してください。');
    recForm.scrollIntoView({ block: 'nearest' });
    recForm.drain.focus();
  });

  $('#rec-table').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); const p = cur(); if (!b || !p) return;
    const r = p.records.find((x) => x.id === b.closest('tr').dataset.id); if (!r) return;
    if (b.dataset.act === 'edit') {
      recForm.id.value = r.id;
      setDate(recForm.date, r.date);
      recForm.off.checked = !!r.off;
      applyOff();
      ['drain', 'uf', 'weight', 'sbp', 'dbp'].forEach((k) => { recForm[k].value = r[k] == null ? '' : r[k]; });
      recForm.memo.value = r.memo || '';
      recForm.classList.remove('filling');
      recForm.classList.add('editing');
      $('#rec-submit').textContent = '直した内容を保存';
      $('#rec-cancel').hidden = false;
      msg(P.fmtDate(r.date) + ' の記録を編集しています。');
      renderRecords(p);
      recForm.scrollIntoView({ block: 'nearest' });
    } else if (confirm(P.fmtDate(r.date) + ' の記録を削除しますか？')) {
      p.records = p.records.filter((x) => x !== r);
      if (recForm.id.value === r.id) resetRecForm();
      save();
      render();
    }
  });

  // ---------- グラフ ----------
  function renderCharts(p) {
    const recs = p.records.filter((r) => P.parseISO(r.date) != null);
    const latest = recs.length ? Math.max(...recs.map((r) => P.parseISO(r.date))) : P.parseISO(todayISO());
    const from = P.rangeStart(db.range, latest);
    const inRange = recs.filter((r) => P.parseISO(r.date) >= from);
    const pts = (k) => inRange.filter((r) => r[k] != null).map((r) => ({ t: P.parseISO(r.date), v: r[k] }));
    const t0 = inRange.length ? Math.min(...inRange.map((r) => P.parseISO(r.date))) : null;
    const t1 = inRange.length ? Math.max(...inRange.map((r) => P.parseISO(r.date))) : null;
    const css = getComputedStyle(document.documentElement);
    const c1 = css.getPropertyValue('--series-1').trim(), c2 = css.getPropertyValue('--series-2').trim(), cr = css.getPropertyValue('--ref').trim();

    // 初期排液と APD総除水量は量の桁が違うので、別々のグラフにする（除水量の上下が見やすいように）
    // 横軸（期間）は4つのグラフでそろえる
    const span = t0 != null ? { from: t0, to: t1 } : {};
    const offDays = inRange.filter((r) => r.off).map((r) => P.parseISO(r.date));
    PdCharts.line($('#chart-drain'), Object.assign({
      label: '初期排液の推移', series: [{ name: '初期排液', color: c1, points: pts('drain') }], unit: 'mL', decimals: 0, offDays,
    }, span));
    PdCharts.line($('#chart-uf'), Object.assign({
      label: 'APD総除水量の推移', series: [{ name: 'APD総除水量', color: c2, points: pts('uf') }], unit: 'mL', decimals: 0, zero: true, offDays,
    }, span));
    const segs = t0 != null ? P.weightSegments(p.initialWeights, t1 - t0 < P.DAY * 2 ? t0 - P.DAY * 3 : t0, t1 - t0 < P.DAY * 2 ? t1 + P.DAY * 3 : t1) : [];
    PdCharts.line($('#chart-weight'), Object.assign({
      label: '体重の推移と初期体重',
      series: [{ name: '体重', color: c1, points: pts('weight') }],
      refs: [{ name: '初期体重', color: cr, segments: segs.map((s) => ({ t0: s.t0, t1: s.t1, v: s.kg })) }],
      unit: 'kg', decimals: 1,
      extra: (t) => {
        const r = inRange.find((x) => P.parseISO(x.date) === t && x.weight != null);
        const iw = P.initialWeightAt(p.initialWeights, P.toISO(t));
        if (!r || !iw) return '';
        const d = r.weight - P.num(iw.kg);
        return '初期体重との差　' + (d > 0 ? '+' : d < 0 ? '−' : '±') + fmt(Math.abs(d), 1) + ' kg';
      },
    }, span));
    PdCharts.line($('#chart-bp'), Object.assign({
      label: '血圧の推移',
      series: [{ name: '収縮期（上）', color: c1, points: pts('sbp') }, { name: '拡張期（下）', color: c2, points: pts('dbp') }],
      unit: 'mmHg', decimals: 0,
    }, span));
  }
  $('#range').addEventListener('change', (e) => { db.range = e.target.value; save(); const p = cur(); if (p) renderCharts(p); });
  let resizeTimer = null;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { const p = cur(); if (p) renderCharts(p); }, 150); });

  // ---------- 印刷 ----------
  $('#btn-print').addEventListener('click', () => window.print());
  window.addEventListener('beforeprint', () => {
    $('#print-date').textContent = '印刷日 ' + P.fmtDate(todayISO());
    const p = cur(); if (!p) return;
    // 用紙の幅（A4縦・余白10mm ≒ 700px）でグラフを描き直す
    $$('.chart').forEach((c) => { c.style.width = '700px'; });
    renderCharts(p);
  });
  window.addEventListener('afterprint', () => {
    $$('.chart').forEach((c) => { c.style.width = ''; });
    const p = cur(); if (p) renderCharts(p);
  });

  // ---------- 全体 ----------
  function render() {
    renderMaster();
    renderPatients();
    const p = cur();
    $('#empty-main').hidden = !!p;
    $('#patient-view').hidden = !p;
    $('#btn-print').disabled = !p;
    if (!p) return;
    $$('[data-p]').forEach((inp) => { if (document.activeElement !== inp) inp.value = p[inp.dataset.p] || ''; });
    renderInitialWeight(p);
    renderDialysates(p);
    renderRecords(p);
    renderGaps(p);
    $('#range').value = db.range;
    renderCharts(p);
  }

  // 別のタブ・画面で変更されたら読み込み直す
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) { db = load(); render(); }
    if (e.key === MASTER_KEY) { master = loadMaster(); render(); }
  });

  resetRecForm();
  render();
})();
