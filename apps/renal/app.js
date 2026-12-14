/* 腎機能管理
 * 患者ごとに 血液検査（採血日・年齢・血清クレアチニン・シスタチンC）と 身長・体重（測定日つき）を記録し、
 * eGFRcre・eGFRcys・CCr・個別化 eGFR（体表面積で換算した値）を計算して、一覧とグラフで推移を確認する。
 * データはこのブラウザ（localStorage）に保存し、外部には送らない。
 */
(function () {
  'use strict';
  const L = window.RenalLogic;
  const KEY = 'renalKanri.v1';
  const MASTER_KEY = 'renalKanri.master';   // 患者マスタ（全患者。検索して登録するときに使う）

  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function todayISO() { return L.toISO(Date.now()); }
  function fmt(v, d) { return v == null ? '' : Number(v).toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  const SEX = { M: '男性', F: '女性' };

  // ---------- 日付の欄（年/月/日 の文字＋カレンダー） ----------
  function getDate(input) { return L.dateFromInput(input.value); }
  function setDate(input, iso) { input.value = iso ? L.fmtDate(iso) : ''; input.classList.remove('bad'); }
  $$('.date-in').forEach((box) => {
    const text = $('.date-text', box), nat = $('.cal-native', box);
    const prime = () => { nat.value = L.dateFromInput(text.value) || todayISO(); };
    nat.addEventListener('pointerdown', prime);
    nat.addEventListener('focus', prime);
    nat.addEventListener('change', () => { if (nat.value) { setDate(text, nat.value); text.dispatchEvent(new Event('input', { bubbles: true })); } });
    text.addEventListener('change', () => {
      const iso = L.dateFromInput(text.value);
      if (iso) setDate(text, iso); else text.classList.toggle('bad', text.value.trim() !== '');
    });
  });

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
    return Object.assign({ id: uid(), name: '', pid: '', kana: '', birth: '', sex: '', note: '', labs: [], bodies: [] }, p, {
      labs: Array.isArray(p.labs) ? p.labs : [],
      bodies: Array.isArray(p.bodies) ? p.bodies : [],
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
      : '患者マスタ未取込（取り込むと、検索して患者を登録できます）';
  }
  // 登録済みの患者の空欄（ID・ふりがな・生年月日・性別）をマスタから補う
  function fillFromMaster(p) {
    const m = L.findInMaster(p, master.list);
    if (!m) return false;
    let changed = false;
    [['pid', 'id'], ['kana', 'kana'], ['birth', 'birth'], ['sex', 'sex']].forEach(([k, mk]) => {
      if (!p[k] && m[mk]) { p[k] = m[mk]; changed = true; }
    });
    return changed;
  }
  $('#master-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = wb.SheetNames.find((n) => /患者/.test(n)) || wb.SheetNames[0];
      // 生年月日は Excel の日付の数値のまま受け取る（表示形式によって年が2桁になるのを避ける）
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, defval: '', raw: true });
      const r = L.parseMasterRows(rows);
      if (r.error) throw new Error(r.error);
      if (!r.list.length) throw new Error('取り込める患者がありませんでした。' + (r.excluded ? '（ID に WA／名前に [亘] の ' + r.excluded + ' 名は除外）' : ''));
      master = { list: r.list, fileName: file.name, importedAt: new Date().toISOString() };
      localStorage.setItem(MASTER_KEY, JSON.stringify(master));
      let filled = false;
      db.patients.forEach((p) => { if (fillFromMaster(p)) filled = true; });
      if (filled) save();
      render();
      const missing = db.patients.filter((p) => !L.findInMaster(p, master.list)).length;
      alert('シート「' + sheet + '」から ' + r.list.length + ' 名を読み込みました。' +
        (r.excluded ? '\n（ID に WA、または名前に [亘] が入っている ' + r.excluded + ' 名は除外しました）' : '') +
        (r.noBirth ? '\n※ 生年月日が読めない患者が ' + r.noBirth + ' 名います（年齢は採血のときに入力してください）。' : '') +
        (missing ? '\n※ 登録済みの患者のうち ' + missing + ' 名が患者マスタにいません（患者リストに「マスタにない」と表示します）。' : ''));
    } catch (err) {
      alert('患者マスタを読み込めませんでした。\n' + err.message);
    }
  });

  // ---------- 患者リスト ----------
  function lastLab(p) { return p.labs.slice().sort((a, b) => b.date.localeCompare(a.date))[0] || null; }
  function renderPatients() {
    const q = $('#patient-search').value.trim();
    const list = db.patients.filter((p) => L.matches(p, q))
      .sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, 'ja'));
    $('#patient-count').textContent = db.patients.length + '名';
    let html = list.map((p) => {
      const last = lastLab(p);
      const r = last ? L.calc(last, p, p.bodies) : null;
      const differ = r && r.gradeDiffer
        ? '<span class="tag differ" title="最新の採血で eGFRcre と eGFRcys の区分が違います">区分差</span>' : '';
      const gone = master.list.length && !L.findInMaster(p, master.list)
        ? '<span class="tag" title="取り込んだ患者マスタにいません（死亡・退院などの可能性）">マスタにない</span>' : '';
      const sub = [p.pid, last ? '最終採血 ' + L.fmtDate(last.date) + (r.egfrCre != null ? '　eGFRcre ' + fmt(r.egfrCre, 1) : r.egfrCys != null ? '　eGFRcys ' + fmt(r.egfrCys, 1) : '') : '記録なし'];
      return '<li data-id="' + esc(p.id) + '" class="' + (p.id === db.selectedId ? 'sel' : '') + '">' + esc(p.name) + differ + gone +
        '<span class="sub">' + esc(sub.filter(Boolean).join('　')) + '</span></li>';
    }).join('');
    if (!list.length && !(q && master.list.length)) html = '<li class="empty">' + (db.patients.length ? '該当する患者はいません' : 'まだ患者がいません') + '</li>';
    // 検索中は、患者マスタの患者（未登録）も出す
    if (q && master.list.length) {
      const reg = (m) => db.patients.some((p) => (m.id && p.pid === m.id) || (!m.id && p.name === m.name));
      const hits = master.list.filter((m) => L.matches(m, q) && !reg(m));
      html += '<li class="group">患者マスタから登録' + (hits.length > 30 ? '（' + hits.length + '名中30名）' : '') + '</li>' +
        (hits.slice(0, 30).map((m, i) => '<li class="master" data-m="' + master.list.indexOf(m) + '" title="押すと登録します">＋ ' + esc(m.name) +
          '<span class="sub">' + esc([m.id, m.kana, m.birth ? L.fmtDate(m.birth) + '生' : '', SEX[m.sex] || ''].filter(Boolean).join('　')) + '</span></li>').join('') ||
          '<li class="empty">該当する患者はいません</li>');
    }
    $('#patient-list').innerHTML = html;
    $('#search-hint').hidden = !master.list.length || !!q;
  }
  function select(id, labId) {
    db.selectedId = id;
    copyId = labId || '';   // 全患者の一覧から開いたときは、押した採血の文章にする
    view = 'patient';   // 全患者の一覧から患者を選んだときは、患者の画面に戻す
    $('#btn-diff-view').classList.remove('on');
    save();
    resetLabForm();
    resetBodyForm();
    render();
  }
  $('#patient-list').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id], li[data-m]');
    if (!li) return;
    if (li.dataset.m != null) {
      const m = master.list[+li.dataset.m];
      if (!m) return;
      const p = normPatient({ id: uid(), name: m.name, pid: m.id, kana: m.kana, birth: m.birth, sex: m.sex, createdAt: new Date().toISOString() });
      db.patients.push(p);
      $('#patient-search').value = '';
      select(p.id);
      return;
    }
    select(li.dataset.id);
  });
  $('#patient-search').addEventListener('input', renderPatients);

  // マスタにない患者の登録
  $('#btn-new-patient').addEventListener('click', () => {
    const f = $('#add-form');
    f.reset();
    $('#add-dialog').showModal();
    f.name.focus();
  });
  $('#add-cancel').addEventListener('click', () => $('#add-dialog').close());
  $('#add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const name = f.name.value.trim();
    if (!name) return;
    const birthText = f.birth.value.trim();
    const birth = birthText ? L.dateFromInput(birthText) : '';
    if (birthText && !birth) { alert('生年月日を読み取れません。例: 1940/01/02、S15.1.2'); f.birth.focus(); return; }
    const pid = f.pid.value.trim();
    if (pid && db.patients.some((p) => p.pid === pid) && !confirm('患者ID「' + pid + '」の患者はすでに登録されています。追加しますか？')) return;
    if (!pid && !confirm('患者IDが入っていません。\nIDが無いと、患者情報閲覧などでは氏名だけで照合するため、同姓同名の別の患者と取り違えるおそれがあります。\n\nこのまま登録しますか？')) return;
    const p = normPatient({ id: uid(), name, pid, kana: f.kana.value.trim(), birth: birth || '', sex: f.sex.value, createdAt: new Date().toISOString() });
    db.patients.push(p);
    $('#add-dialog').close();
    select(p.id);
  });

  // ---------- 患者情報 ----------
  $$('[data-p]').forEach((inp) => {
    const ev = inp.tagName === 'SELECT' || inp.dataset.kind === 'date' ? 'change' : 'input';
    inp.addEventListener(ev, () => {
      const p = cur(); if (!p) return;
      if (inp.dataset.kind === 'date') {
        const v = inp.value.trim();
        const iso = v ? L.dateFromInput(v) : '';
        if (v && !iso) { inp.classList.add('bad'); return; }
        inp.classList.remove('bad');
        p.birth = iso || '';
        inp.value = iso ? L.fmtDate(iso) : '';
      } else {
        p[inp.dataset.p] = inp.value;
      }
      save();
      renderPatients();
      if (inp.dataset.p === 'birth' || inp.dataset.p === 'sex') renderData(p);
    });
  });
  // まとめ画面の「退院・死亡などのまとめて処理」用（確認はまとめ画面で行う）
  window.PortalDischarge = {
    action: '患者を削除（血液検査・身長体重の記録も削除）',
    list() {
      if (!master.list.length) return [];
      return db.patients.filter((p) => !L.findInMaster(p, master.list))
        .map((p) => ({ key: p.id, pid: p.pid, name: p.name, detail: '血液検査 ' + p.labs.length + '件・身長体重 ' + p.bodies.length + '件' }));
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
    if (!confirm(p.name + ' さんのデータ（血液検査 ' + p.labs.length + '件・身長体重 ' + p.bodies.length + '件）をすべて削除します。（削除したあと15秒間は「元に戻す」で戻せます）よろしいですか？')) return;
    db.patients = db.patients.filter((x) => x !== p);
    db.selectedId = '';
    save();
    render();
  });
  // eGFRcre と eGFRcys で区分が違う患者: 患者欄の一番上に表示する（最新の採血で違う／過去に違ったことがある）
  function renderDifferBanner(results) {
    const box = $('#differ-banner');
    const r = results[0];
    const past = results.slice(1).filter((x) => x.gradeDiffer);
    if (r && r.gradeDiffer) {
      box.className = 'differ-banner';
      box.innerHTML = '<span class="mark" aria-hidden="true">!</span><div><b>eGFRcre と eGFRcys で区分が違う患者です</b>' +
        '<span>最新の採血 ' + esc(L.fmtDate(r.date)) + '：eGFRcre ' + fmt(r.egfrCre, 1) + '（' + r.gradeCre.g + '）／ eGFRcys ' + fmt(r.egfrCys, 1) + '（' + r.gradeCys.g + '）' +
        (past.length ? '　過去にも ' + past.length + '回' : '') + '</span></div>';
      box.hidden = false;
    } else if (past.length) {
      box.className = 'differ-banner past';
      box.innerHTML = '<span class="mark" aria-hidden="true">!</span><div><b>過去の採血で eGFRcre と eGFRcys の区分が違ったことがあります</b>' +
        '<span>' + past.length + '回（そのうち最新は ' + esc(L.fmtDate(past[0].date)) + '）。' + latestNote(r) + '</span></div>';
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }
  // 最新の採血について: 両方測っていれば「同じ区分」、片方しか無ければ比べられない旨
  function latestNote(r) {
    const d = '最新の採血（' + L.fmtDate(r.date) + '）';
    if (r.gradeCre && r.gradeCys) return esc(d + 'では同じ区分です。');
    const missing = !r.gradeCre && !r.gradeCys ? 'クレアチニン・シスタチンC' : !r.gradeCys ? 'シスタチンC' : 'クレアチニン';
    return esc(d + 'は' + missing + 'を測っていないため、区分を比べていません。');
  }
  function renderPatientHint(p) {
    const age = p.birth ? L.ageAt(p.birth, todayISO()) : null;
    const notes = [];
    if (age != null) notes.push('現在 ' + age + '歳');
    if (!p.birth) notes.push('生年月日が未入力です（採血のたびに年齢を入力してください）');
    if (!p.sex) notes.push('性別が未入力です（女性の係数が使えません。男性の式で計算します）');
    $('#patient-hint').textContent = notes.join('　／　');
    $('#patient-hint').classList.toggle('warn', !p.birth || !p.sex);
  }

  // ---------- 血液検査の入力 ----------
  const labForm = $('#lab-form');
  function msg(el, text, err) { el.textContent = text; el.classList.toggle('err', !!err); }
  function resetLabForm() {
    labForm.reset();
    labForm.id.value = '';
    setDate(labForm.date, todayISO());
    labForm.classList.remove('editing');
    $('#lab-submit').textContent = '検査値を追加';
    $('#lab-cancel').hidden = true;
    labForm.age.dataset.auto = '1';
    autoAge();
  }
  // 生年月日があれば、採血日の満年齢を自動で入れる（手で直したら、そのまま）
  function autoAge() {
    const p = cur();
    const date = getDate(labForm.date);
    const a = p && p.birth && date ? L.ageAt(p.birth, date) : null;
    if (labForm.age.dataset.auto === '1') labForm.age.value = a == null ? '' : a;
    $('#age-hint').textContent = p && p.birth
      ? (a != null && L.num(labForm.age.value) !== a ? '※ 生年月日から計算した採血日の年齢は ' + a + '歳です。' : '年齢は生年月日（' + L.fmtDate(p.birth) + '）から採血日の満年齢を入れています。')
      : '生年月日が未入力のため、年齢を入力してください。';
    preview();
  }
  labForm.date.addEventListener('input', autoAge);
  labForm.date.addEventListener('change', autoAge);
  labForm.age.addEventListener('input', () => { labForm.age.dataset.auto = labForm.age.value.trim() === '' ? '1' : '0'; autoAge(); });
  [labForm.cr, labForm.cys].forEach((i) => i.addEventListener('input', preview));

  // 入力中の値で、計算結果をその場で表示する
  function preview() {
    const p = cur();
    const box = $('#lab-preview');
    const date = getDate(labForm.date);
    const lab = { date: date || todayISO(), age: labForm.age.value, cr: labForm.cr.value, cys: labForm.cys.value };
    if (!p || (L.num(lab.cr) == null && L.num(lab.cys) == null)) { box.innerHTML = ''; return; }
    const r = L.calc(Object.assign({}, lab, { age: L.num(lab.age) }), p, p.bodies);
    box.innerHTML = '<b>計算結果（入力中）</b> ' + resultChips(r);
  }
  function resultChips(r) {
    const chip = (name, v, unit, g, extra) => v == null ? '' :
      '<span class="chip"><span class="k">' + name + '</span> <b>' + fmt(v, 1) + '</b> <small>' + unit + '</small>' + (g ? ' <span class="g g-' + g.g + '">' + g.g + '</span>' : '') + (extra || '') + '</span>';
    return [
      chip('標準化eGFRcre', r.egfrCre, 'mL/min/1.73m²', r.gradeCre, r.roundUp ? ' <small class="r">R ' + fmt(r.egfrCreR, 1) + '</small>' : ''),
      chip('標準化eGFRcys', r.egfrCys, 'mL/min/1.73m²', r.gradeCys),
      chip('CCr', r.ccr, 'mL/min', null, r.roundUp && r.ccrR != null ? ' <small class="r">R ' + fmt(r.ccrR, 1) + '</small>' : ''),
      chip('個別化eGFRcre', r.indCre, 'mL/min'),
      chip('個別化eGFRcys', r.indCys, 'mL/min'),
    ].join('') + (r.ccr == null && r.cr != null ? '<span class="hint">　CCr は体重があると計算します</span>' : '') +
      (r.warnings.length ? '<div class="warn-line">' + r.warnings.map(esc).join('／') + '</div>' : '');
  }

  labForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = cur(); if (!p) return;
    const date = getDate(labForm.date);
    if (!date) { msg($('#lab-msg'), '採血日を正しく入力してください（例: 2026/12/01）。', true); labForm.date.focus(); return; }
    const cr = L.num(labForm.cr.value), cys = L.num(labForm.cys.value);
    const ageText = labForm.age.value.trim(), age = L.num(ageText);
    if (ageText && (age == null || age < 0 || age > 130)) { msg($('#lab-msg'), '年齢を正しく入力してください。', true); return; }
    if (labForm.cr.value.trim() && !(cr > 0)) { msg($('#lab-msg'), '血清クレアチニンを数字で入力してください。', true); return; }
    if (labForm.cys.value.trim() && !(cys > 0)) { msg($('#lab-msg'), '血清シスタチンCを数字で入力してください。', true); return; }
    if (cr == null && cys == null) { msg($('#lab-msg'), '血清クレアチニンかシスタチンCのどちらかを入力してください。', true); return; }
    if (age == null && !(p.birth && L.ageAt(p.birth, date) != null)) { msg($('#lab-msg'), '年齢を入力してください（生年月日が未入力のため）。', true); return; }
    if (cr != null && (cr < 0.1 || cr > 20) && !confirm('血清クレアチニン ' + cr + ' mg/dL で登録しますか？（単位: mg/dL）')) return;
    if (cys != null && (cys < 0.2 || cys > 10) && !confirm('血清シスタチンC ' + cys + ' mg/L で登録しますか？（単位: mg/L）')) return;
    // 生年月日から計算できる年齢と同じなら保存しない（生年月日を直したときに合わせて変わるように）
    const birthAge = p.birth ? L.ageAt(p.birth, date) : null;
    const rec = { date, age: age != null && age !== birthAge ? age : null, cr, cys, memo: labForm.memo.value.trim() };
    const id = labForm.id.value;
    if (id) {
      const r = p.labs.find((x) => x.id === id);
      if (r) Object.assign(r, rec, { updatedAt: new Date().toISOString() });
      copyId = id;
      msg($('#lab-msg'), L.fmtDate(date) + ' の検査値を更新しました。');
    } else {
      const same = p.labs.find((x) => x.date === date);
      if (same && !confirm(L.fmtDate(date) + ' の検査値はすでにあります。もう1件追加しますか？\n（「キャンセル」で戻り、一覧の「編集」で直せます）')) return;
      const nid = uid();
      p.labs.push(Object.assign({ id: nid, createdAt: new Date().toISOString() }, rec));
      copyId = nid;   // コピー用の文章は、入れたばかりの採血に切り替える
      msg($('#lab-msg'), L.fmtDate(date) + ' の検査値を追加しました。');
    }
    save();
    resetLabForm();
    render();
  });
  $('#lab-cancel').addEventListener('click', () => { resetLabForm(); msg($('#lab-msg'), ''); });

  // ---------- 身長・体重 ----------
  const bodyForm = $('#body-form');
  function resetBodyForm() {
    bodyForm.reset();
    bodyForm.id.value = '';
    setDate(bodyForm.date, todayISO());
    bodyForm.classList.remove('editing');
    $('#body-submit').textContent = '測定値を追加';
    $('#body-cancel').hidden = true;
  }
  bodyForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = cur(); if (!p) return;
    const date = getDate(bodyForm.date);
    if (!date) { msg($('#body-msg'), '測定日を正しく入力してください（例: 2026/12/01）。', true); return; }
    const h = L.num(bodyForm.height.value), w = L.num(bodyForm.weight.value);
    if (bodyForm.height.value.trim() && !(h > 0)) { msg($('#body-msg'), '身長を数字で入力してください。', true); return; }
    if (bodyForm.weight.value.trim() && !(w > 0)) { msg($('#body-msg'), '体重を数字で入力してください。', true); return; }
    if (h == null && w == null) { msg($('#body-msg'), '身長か体重を入力してください。', true); return; }
    if (h != null && (h < 50 || h > 230) && !confirm('身長 ' + h + ' cm で登録しますか？（単位: cm）')) return;
    if (w != null && (w < 10 || w > 250) && !confirm('体重 ' + w + ' kg で登録しますか？')) return;
    const rec = { date, height: h, weight: w };
    const id = bodyForm.id.value;
    if (id) {
      const b = p.bodies.find((x) => x.id === id);
      if (b) Object.assign(b, rec, { updatedAt: new Date().toISOString() });
      msg($('#body-msg'), L.fmtDate(date) + ' の測定値を更新しました。');
    } else {
      p.bodies.push(Object.assign({ id: uid(), createdAt: new Date().toISOString() }, rec));
      msg($('#body-msg'), L.fmtDate(date) + ' の測定値を追加しました。');
    }
    save();
    resetBodyForm();
    render();
  });
  $('#body-cancel').addEventListener('click', () => { resetBodyForm(); msg($('#body-msg'), ''); });
  function renderBodies(p) {
    const list = p.bodies.slice().sort((a, b) => b.date.localeCompare(a.date));
    $('#body-table tbody').innerHTML = list.map((b) => {
      const h = L.num(b.height), w = L.num(b.weight);
      return '<tr' + (bodyForm.id.value === b.id ? ' class="hl"' : '') + '><td class="date-cell">' + esc(L.fmtDate(b.date)) + '</td>' +
        '<td class="num">' + (h != null ? fmt(h, 1) + ' cm' : '－') + '</td><td class="num">' + (w != null ? fmt(w, 1) + ' kg' : '－') + '</td>' +
        '<td class="num">' + (h != null && w != null ? fmt(L.bmi(w, h), 1) : '') + '</td><td class="num">' + (h != null && w != null ? fmt(L.bsa(w, h), 2) + ' m²' : '') + '</td>' +
        '<td><div class="ops"><button type="button" class="small" data-body-edit="' + esc(b.id) + '">編集</button><button type="button" class="small danger" data-body-del="' + esc(b.id) + '">削除</button></div></td></tr>';
    }).join('') || '<tr><td colspan="6" class="empty">まだ測定値がありません</td></tr>';
  }
  $('#body-table').addEventListener('click', (e) => {
    const p = cur(); if (!p) return;
    const ed = e.target.closest('[data-body-edit]'), del = e.target.closest('[data-body-del]');
    if (ed) {
      const b = p.bodies.find((x) => x.id === ed.dataset.bodyEdit); if (!b) return;
      bodyForm.id.value = b.id;
      setDate(bodyForm.date, b.date);
      bodyForm.height.value = b.height != null ? b.height : '';
      bodyForm.weight.value = b.weight != null ? b.weight : '';
      bodyForm.classList.add('editing');
      $('#body-submit').textContent = 'この内容で更新';
      $('#body-cancel').hidden = false;
      renderBodies(p);
      bodyForm.height.focus();
    } else if (del) {
      const b = p.bodies.find((x) => x.id === del.dataset.bodyDel); if (!b) return;
      if (!confirm(L.fmtDate(b.date) + ' の身長・体重を削除しますか？')) return;
      p.bodies = p.bodies.filter((x) => x !== b);
      if (bodyForm.id.value === b.id) resetBodyForm();
      save();
      render();
    }
  });

  // ---------- 最新の結果 ----------
  function renderLatest(p, results) {
    const box = $('#latest-box');
    if (!results.length) {
      box.innerHTML = '<h2>最新の結果</h2><p class="hint">まだ血液検査の記録がありません。下の「血液検査」に採血日と検査値を入れてください。</p>';
      return;
    }
    const r = results[0];
    const bodyNote = r.weight != null
      ? '体重 ' + fmt(r.weight, 1) + ' kg（' + L.fmtDate(r.weightDate) + '）' + (r.height != null ? '・身長 ' + fmt(r.height, 1) + ' cm（' + L.fmtDate(r.heightDate) + '）・体表面積 ' + fmt(r.bsa, 2) + ' m²' : '・身長は未登録')
      : '体重が未登録のため CCr は計算していません';
    const prev = results[1];
    const trend = (k) => {
      if (!prev || r[k] == null || prev[k] == null) return '';
      const d = r[k] - prev[k];
      return '<small class="trend">前回比 ' + (d > 0 ? '+' : d < 0 ? '−' : '±') + fmt(Math.abs(d), 1) + '</small>';
    };
    const card = (name, v, unit, g, k, sub) => '<div class="lt-card' + (v == null ? ' none' : '') + '"><div class="k">' + name + '</div>' +
      '<div class="v">' + (v == null ? '－' : fmt(v, 1)) + ' <small>' + unit + '</small></div>' +
      (g ? '<div class="g g-' + g.g + '">' + g.g + ' ' + esc(g.text) + '</div>' : '') + (sub || '') + trend(k) + '</div>';
    box.innerHTML = '<div class="lt-head"><h2>最新の結果</h2><span>採血日 <b>' + esc(L.fmtDate(r.date)) + '</b>　' + (r.age != null ? r.age + '歳' : '年齢不明') +
      '　' + (SEX[r.sex] || '性別未入力') + '　Cr ' + (r.cr != null ? fmt(r.cr, 2) + ' mg/dL' : '－') + '　シスタチンC ' + (r.cys != null ? fmt(r.cys, 2) + ' mg/L' : '－') + '</span></div>' +
      '<div class="lt-cards">' +
      card('標準化eGFRcre', r.egfrCre, 'mL/min/1.73m²', r.gradeCre, 'egfrCre', r.roundUp ? '<div class="r">ラウンドアップ法 ' + fmt(r.egfrCreR, 1) + '</div>' : '') +
      card('標準化eGFRcys', r.egfrCys, 'mL/min/1.73m²', r.gradeCys, 'egfrCys') +
      card('CCr', r.ccr, 'mL/min', null, 'ccr', r.roundUp && r.ccrR != null ? '<div class="r">ラウンドアップ法 ' + fmt(r.ccrR, 1) + '</div>' : '') +
      card('個別化eGFRcre', r.indCre, 'mL/min', null, 'indCre') +
      card('個別化eGFRcys', r.indCys, 'mL/min', null, 'indCys') +
      '</div><p class="hint">' + (r.diff != null ? '差　' + diffHtml(r) + '　' : '') + esc(bodyNote) + (r.gradeDiffer ? '　<span class="differ-badge">区分差</span> eGFRcre と eGFRcys で区分が違います' : '') + '</p>' +
      (r.warnings.length ? '<p class="warn-line">' + r.warnings.map(esc).join('／') + '</p>' : '');
  }

  // eGFRcre と eGFRcys の差（大きさだけを表示。15 以上は赤）
  function diffHtml(r) {
    if (r.diff == null) return '<span class="muted">－</span>';
    const t = fmt(Math.abs(r.diff), 1);
    return r.diffBig ? '<span class="diff-big" title="差の大きさが ' + L.DIFF_ALERT + ' 以上">' + t + '</span>' : t;
  }

  // ---------- コピー用の文章 ----------
  let copyId = '';   // 選んでいる採血（空なら最新）
  function renderCopy(results) {
    const sel = $('#copy-date');
    $('#copy-box').hidden = !results.length;
    if (!results.length) return;
    if (!results.some((r) => r.id === copyId)) copyId = results[0].id;
    const same = (d) => results.filter((x) => x.date === d).length > 1;
    sel.innerHTML = results.map((r, i) => '<option value="' + esc(r.id) + '"' + (r.id === copyId ? ' selected' : '') + '>' +
      esc(L.fmtDate(r.date)) + (same(r.date) ? '（' + (results.filter((x) => x.date === r.date).indexOf(r) + 1) + '件目）' : '') +
      (i === 0 ? '（最新）' : '') + (r.gradeDiffer ? '　区分差' : '') + '</option>').join('');
    const r = results.find((x) => x.id === copyId);
    $('#copy-text').value = L.copyText(r);
    $('#copy-text').rows = Math.max(4, $('#copy-text').value.split('\n').length + 1);
  }
  $('#copy-date').addEventListener('change', (e) => {
    copyId = e.target.value;
    msg($('#copy-msg'), '');
    const p = cur(); if (p) renderCopy(computeAll(p));
  });
  $('#copy-btn').addEventListener('click', async () => {
    const ta = $('#copy-text');
    const text = ta.value;
    if (!text) return;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; }
    if (!ok) {   // タブの中など、クリップボードへの書き込みが許されていないとき
      ta.focus(); ta.select();
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.setSelectionRange(0, 0); ta.blur();
    }
    msg($('#copy-msg'), ok ? 'コピーしました（' + $('#copy-date').selectedOptions[0].textContent.split('（')[0].trim() + ' の採血）' : 'コピーできませんでした。文章を選んで Ctrl+C でコピーしてください。', !ok);
  });

  // ---------- 一覧 ----------
  function computeAll(p) {
    return p.labs.filter((x) => L.parseISO(x.date) != null)
      .slice().sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .map((lab) => Object.assign(L.calc(lab, p, p.bodies), { id: lab.id, memo: lab.memo || '' }));
  }
  function renderLabs(p, results) {
    const g = (x) => x ? '<span class="g g-' + x.g + '">' + x.g + '</span>' : '<span class="muted">－</span>';
    const dd = (iso, base) => {
      const n = L.daysBetween(base, iso);
      return n === 0 ? '同日' : L.fmtDate(iso);
    };
    $('#lab-table tbody').innerHTML = results.map((r) => {
      const used = [];
      if (r.weight != null) used.push(fmt(r.weight, 1) + 'kg（' + dd(r.weightDate, r.date) + '）');
      if (r.height != null) used.push(fmt(r.height, 1) + 'cm（' + dd(r.heightDate, r.date) + '）');
      return '<tr class="' + (r.gradeDiffer ? 'differ' : '') + (labForm.id.value === r.id ? ' hl' : '') + '">' +
        '<td class="date-cell">' + esc(L.fmtDate(r.date)) + '</td>' +
        '<td class="num">' + (r.age != null ? r.age : '－') + '</td>' +
        '<td class="num">' + (r.cr != null ? fmt(r.cr, 2) : '－') + '</td>' +
        '<td class="num">' + (r.cys != null ? fmt(r.cys, 2) : '－') + '</td>' +
        '<td class="num"><b>' + (r.egfrCre != null ? fmt(r.egfrCre, 1) : '－') + '</b>' + (r.roundUp ? '<div class="r">R ' + fmt(r.egfrCreR, 1) + '</div>' : '') + '</td>' +
        '<td class="num"><b>' + (r.egfrCys != null ? fmt(r.egfrCys, 1) : '－') + '</b></td>' +
        '<td class="num">' + diffHtml(r) + '</td>' +
        '<td class="grades">' + g(r.gradeCre) + ' ／ ' + g(r.gradeCys) + (r.gradeDiffer ? ' <span class="differ-badge">区分差</span>' : '') + '</td>' +
        '<td class="num">' + (r.ccr != null ? fmt(r.ccr, 1) : '－') + (r.roundUp && r.ccrR != null ? '<div class="r">R ' + fmt(r.ccrR, 1) + '</div>' : '') + '</td>' +
        '<td class="num">' + (r.indCre != null ? fmt(r.indCre, 1) : '－') + '</td>' +
        '<td class="num">' + (r.indCys != null ? fmt(r.indCys, 1) : '－') + '</td>' +
        '<td class="used">' + (used.length ? used.map(esc).join('<br>') : '<span class="muted">未登録</span>') + '</td>' +
        '<td>' + esc(r.memo) + '</td>' +
        '<td class="no-print"><div class="ops"><button type="button" class="small" data-lab-edit="' + esc(r.id) + '">編集</button><button type="button" class="small danger" data-lab-del="' + esc(r.id) + '">削除</button></div></td></tr>';
    }).join('') || '<tr><td colspan="14" class="empty">まだ血液検査の記録がありません</td></tr>';
  }
  $('#lab-table').addEventListener('click', (e) => {
    const p = cur(); if (!p) return;
    const ed = e.target.closest('[data-lab-edit]'), del = e.target.closest('[data-lab-del]');
    if (ed) {
      const r = p.labs.find((x) => x.id === ed.dataset.labEdit); if (!r) return;
      labForm.id.value = r.id;
      setDate(labForm.date, r.date);
      const birthAge = p.birth ? L.ageAt(p.birth, r.date) : null;
      labForm.age.dataset.auto = r.age != null ? '0' : '1';
      labForm.age.value = r.age != null ? r.age : (birthAge != null ? birthAge : '');
      labForm.cr.value = r.cr != null ? r.cr : '';
      labForm.cys.value = r.cys != null ? r.cys : '';
      labForm.memo.value = r.memo || '';
      labForm.classList.add('editing');
      $('#lab-submit').textContent = 'この内容で更新';
      $('#lab-cancel').hidden = false;
      msg($('#lab-msg'), L.fmtDate(r.date) + ' の検査値を編集しています。');
      autoAge();
      renderLabs(p, computeAll(p));
      labForm.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      labForm.cr.focus();
    } else if (del) {
      const r = p.labs.find((x) => x.id === del.dataset.labDel); if (!r) return;
      if (!confirm(L.fmtDate(r.date) + ' の検査値を削除しますか？')) return;
      p.labs = p.labs.filter((x) => x !== r);
      if (labForm.id.value === r.id) resetLabForm();
      save();
      render();
    }
  });

  // ---------- グラフ ----------
  function renderCharts(p, results) {
    const rs = results.slice().reverse();
    const latest = rs.length ? L.parseISO(rs[rs.length - 1].date) : L.parseISO(todayISO());
    const from = L.rangeStart(db.range, latest);
    const inRange = rs.filter((r) => L.parseISO(r.date) >= from);
    // 同じ日に複数あれば、後に入れたものを使う
    const pts = (k) => {
      const m = new Map();
      inRange.forEach((r) => { if (r[k] != null) m.set(r.date, r[k]); });
      return Array.from(m, ([d, v]) => ({ t: L.parseISO(d), v }));
    };
    const t0 = inRange.length ? L.parseISO(inRange[0].date) : null;
    const t1 = inRange.length ? L.parseISO(inRange[inRange.length - 1].date) : null;
    const span = t0 != null ? { from: t0, to: t1 } : {};
    const css = getComputedStyle(document.documentElement);
    const c1 = css.getPropertyValue('--series-1').trim(), c2 = css.getPropertyValue('--series-2').trim();
    const at = (t) => inRange.filter((r) => L.parseISO(r.date) === t).pop();
    const gradeText = (t) => {
      const r = at(t); if (!r) return '';
      return [r.gradeCre ? 'cre: ' + r.gradeCre.g : '', r.gradeCys ? 'cys: ' + r.gradeCys.g : ''].filter(Boolean).join('　') + (r.age != null ? '　' + r.age + '歳' : '');
    };
    RenalCharts.line($('#chart-egfr'), Object.assign({
      label: '標準化 eGFR の推移', unit: 'mL/min/1.73m²', decimals: 1,
      series: [{ name: '標準化eGFRcre', color: c1, points: pts('egfrCre') }, { name: '標準化eGFRcys', color: c2, points: pts('egfrCys') }],
      extra: gradeText,
    }, span));
    const ind = [{ name: '個別化eGFRcre', color: c1, points: pts('indCre') }, { name: '個別化eGFRcys', color: c2, points: pts('indCys') }];
    $('#card-ind').hidden = !ind.some((s) => s.points.length);
    if (!$('#card-ind').hidden) {
      RenalCharts.line($('#chart-ind'), Object.assign({
        label: '個別化 eGFR の推移', unit: 'mL/min', decimals: 1, series: ind,
        extra: (t) => { const r = at(t); return r && r.bsa != null ? '体表面積 ' + fmt(r.bsa, 2) + ' m²' : ''; },
      }, span));
    }
    RenalCharts.line($('#chart-ccr'), Object.assign({
      label: 'CCr の推移', unit: 'mL/min', decimals: 1, series: [{ name: 'CCr', color: c1, points: pts('ccr') }],
      extra: (t) => { const r = at(t); return r && r.weight != null ? '体重 ' + fmt(r.weight, 1) + ' kg（' + L.fmtDate(r.weightDate) + '）' : ''; },
    }, span));
    RenalCharts.line($('#chart-cr'), Object.assign({
      label: '血清クレアチニンの推移', unit: 'mg/dL', decimals: 2, series: [{ name: '血清クレアチニン', color: c1, points: pts('cr') }],
    }, span));
    RenalCharts.line($('#chart-cys'), Object.assign({
      label: '血清シスタチンCの推移', unit: 'mg/L', decimals: 2, series: [{ name: '血清シスタチンC', color: c2, points: pts('cys') }],
    }, span));
  }
  $('#range').addEventListener('change', (e) => { db.range = e.target.value; save(); const p = cur(); if (p) renderCharts(p, computeAll(p)); });
  let resizeTimer = null;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { const p = cur(); if (p) renderCharts(p, computeAll(p)); }, 150); });

  // ---------- 計算式・印刷 ----------
  $('#btn-formula').addEventListener('click', () => $('#formula-dialog').showModal());
  $('#formula-close').addEventListener('click', () => $('#formula-dialog').close());
  $('#btn-print').addEventListener('click', () => window.print());
  window.addEventListener('beforeprint', () => {
    $('#print-date').textContent = $('#diff-print-date').textContent = '印刷日 ' + L.fmtDate(todayISO());
    const p = cur(); if (!p || view === 'diff') return;
    // 用紙の幅（A4横・余白10mm ≒ 1040px）でグラフを描き直す
    $$('.chart').forEach((c) => { c.style.width = c.closest('.charts-2') ? '500px' : '1040px'; });
    renderCharts(p, computeAll(p));
  });
  window.addEventListener('afterprint', () => {
    $$('.chart').forEach((c) => { c.style.width = ''; });
    const p = cur(); if (p && view !== 'diff') renderCharts(p, computeAll(p));
  });

  // ---------- 全患者の差がある結果 ----------
  let view = 'patient';   // 'patient' | 'diff'
  const diffOpt = { cond: 'either', per: 'all', from: '', to: '', date: '', sort: 'date', dir: -1 };
  function readDiffOpt() {
    diffOpt.cond = $('#diff-cond').value;
    diffOpt.per = $('#diff-per').value;
    ['from', 'to', 'date'].forEach((k) => {
      const inp = $('#diff-' + k), v = inp.value.trim();
      const iso = v ? L.dateFromInput(v) : '';
      inp.classList.toggle('bad', !!v && !iso);
      diffOpt[k] = iso || '';
    });
  }
  function renderDiff() {
    readDiffOpt();
    $('#diff-date-label').hidden = diffOpt.per !== 'date';
    const rows = L.diffList(db.patients, diffOpt);
    const nPatients = new Set(rows.map((x) => x.patient.id)).size;
    const cond = $('#diff-cond').selectedOptions[0].textContent;
    const period = diffOpt.from || diffOpt.to ? '採血日 ' + (diffOpt.from ? L.fmtDate(diffOpt.from) : '') + '〜' + (diffOpt.to ? L.fmtDate(diffOpt.to) : '') : '全期間';
    $('#diff-summary').innerHTML = '<b>' + nPatients + '名・' + rows.length + '件</b>　' + esc(cond) + '　／　' + esc(period) +
      (diffOpt.per !== 'all' ? '　／　' + esc($('#diff-per').selectedOptions[0].textContent) + (diffOpt.per === 'date' ? '（' + (diffOpt.date ? L.fmtDate(diffOpt.date) : '採血日を入れてください') + '）' : '') : '');
    $$('#diff-table th[data-dsort]').forEach((th) => {
      th.classList.toggle('sort-asc', th.dataset.dsort === diffOpt.sort && diffOpt.dir === 1);
      th.classList.toggle('sort-desc', th.dataset.dsort === diffOpt.sort && diffOpt.dir === -1);
    });
    const g = (x) => x ? '<span class="g g-' + x.g + '">' + x.g + '</span>' : '<span class="muted">－</span>';
    $('#diff-table tbody').innerHTML = rows.map(({ patient: p, r, count }) =>
      '<tr data-pid="' + esc(p.id) + '" data-lab="' + esc(r.id) + '" class="' + (r.gradeDiffer ? 'differ' : '') + '">' +
      '<td class="date-cell">' + esc(L.fmtDate(r.date)) + '</td>' +
      '<td class="nm">' + esc(p.name) + '</td><td>' + esc(p.pid || '') + '</td>' +
      '<td class="num">' + (r.age != null ? r.age : '－') + '</td>' +
      '<td class="num">' + fmt(r.cr, 2) + '</td><td class="num">' + fmt(r.cys, 2) + '</td>' +
      '<td class="num"><b>' + fmt(r.egfrCre, 1) + '</b></td><td class="num"><b>' + fmt(r.egfrCys, 1) + '</b></td>' +
      '<td class="num">' + diffHtml(r) + '</td>' +
      '<td class="grades">' + g(r.gradeCre) + ' ／ ' + g(r.gradeCys) + (r.gradeDiffer ? ' <span class="differ-badge">区分差</span>' : '') + '</td>' +
      '<td class="num">' + count + '件</td></tr>').join('') ||
      '<tr><td colspan="11" class="empty">' + (diffOpt.per === 'date' && !diffOpt.date ? '表示する採血日を入れてください' : '条件に合う結果はありません') + '</td></tr>';
  }
  function setView(v) {
    view = v;
    $('#btn-diff-view').classList.toggle('on', v === 'diff');
    render();
  }
  $('#btn-diff-view').addEventListener('click', () => setView(view === 'diff' ? 'patient' : 'diff'));
  $('#diff-back').addEventListener('click', () => setView('patient'));
  ['#diff-cond', '#diff-per'].forEach((s) => $(s).addEventListener('change', renderDiff));
  ['#diff-from', '#diff-to', '#diff-date'].forEach((s) => {
    $(s).addEventListener('change', renderDiff);
    $(s).addEventListener('input', () => { if (!$(s).value.trim() || L.dateFromInput($(s).value)) renderDiff(); });
  });
  $('#diff-clear').addEventListener('click', () => {
    $('#diff-cond').value = 'either'; $('#diff-per').value = 'all';
    ['#diff-from', '#diff-to', '#diff-date'].forEach((s) => { $(s).value = ''; });
    diffOpt.sort = 'date'; diffOpt.dir = -1;
    renderDiff();
  });
  $('#diff-table thead').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-dsort]'); if (!th) return;
    const k = th.dataset.dsort;
    if (diffOpt.sort === k) diffOpt.dir = -diffOpt.dir;
    else { diffOpt.sort = k; diffOpt.dir = k === 'name' ? 1 : -1; }
    renderDiff();
  });
  $('#diff-table tbody').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-pid]'); if (!tr) return;
    select(tr.dataset.pid, tr.dataset.lab);
    window.scrollTo(0, 0);
  });

  // ---------- 全体 ----------
  function renderData(p) {
    const results = computeAll(p);
    renderPatientHint(p);
    renderDifferBanner(results);
    renderLatest(p, results);
    renderCopy(results);
    renderBodies(p);
    renderLabs(p, results);
    autoAge();
    $('#range').value = db.range;
    renderCharts(p, results);
  }
  function render() {
    renderMaster();
    renderPatients();
    const p = cur();
    const diff = view === 'diff';
    $('#diff-view').hidden = !diff;
    $('#empty-main').hidden = diff || !!p;
    $('#patient-view').hidden = diff || !p;
    $('#btn-print').disabled = !diff && !p;
    $('#btn-print').textContent = diff ? '一覧を印刷' : 'この患者を印刷';
    if (diff) { renderDiff(); return; }
    if (!master.list.length && !db.patients.length) {
      $('#empty-main').textContent = '左の「患者マスタ取込（Excel）」で患者マスタを取り込み、検索欄から患者を選んでください。マスタにない患者は「＋ マスタにない患者を登録」から登録できます。';
    } else {
      $('#empty-main').textContent = '左の検索欄に患者の氏名・ID・ふりがなを入れて選んでください（登録済みの患者はリストから選べます）。';
    }
    if (!p) return;
    $$('[data-p]').forEach((inp) => {
      if (document.activeElement === inp) return;
      inp.value = inp.dataset.kind === 'date' ? (p.birth ? L.fmtDate(p.birth) : '') : (p[inp.dataset.p] || '');
    });
    renderData(p);
  }

  // 別のタブ・画面で変更されたら読み込み直す
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) { db = load(); render(); }
    if (e.key === MASTER_KEY) { master = loadMaster(); render(); }
  });

  resetLabForm();
  resetBodyForm();
  render();
})();
