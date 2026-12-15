/* 血液製剤管理
 * 患者ごとに 血液製剤の投与（投与日・製剤・本数・単位数・投与量）と 採血（Hb・Plt・フェリチン）を記録する。
 * 赤血球製剤の累積単位数が 40 単位を超えたら、フェリチンの確認を促す（超えた日以降にフェリチンを記録したら消える）。
 * 投与と採血のタイミングを1つのグラフで表示する。データはこのブラウザ（localStorage）に保存し、外部には送らない。
 */
(function () {
  'use strict';
  const L = window.BloodLogic;
  const KEY = 'bloodKanri.v1';
  const MASTER_KEY = 'bloodKanri.master';   // 患者マスタ（全患者。検索して登録するときに使う）
  const COLORS = { rbc: '#c0392b', pc: '#b7791f', ffp: '#2f6fb5', other: '#6b7480', lab: '#4b5563', hb: '#a32646', plt: '#b7791f', cum: '#c0392b', fer: '#7c3aed' };

  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function todayISO() { return L.toISO(Date.now()); }
  function fmt(v, d) { return v == null ? '' : Number(v).toLocaleString('ja-JP', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }); }
  function fmtN(v) { const n = L.num(v); return n == null ? '' : String(Math.round(n * 100) / 100); }   // 入力どおりの桁（余分な 0 を付けない）
  const SEX = { M: '男性', F: '女性' };

  // ---------- 日付の欄（年/月/日 の文字＋カレンダー） ----------
  function getDate(input) { return L.dateFromInput(input.value); }
  function setDate(input, iso) { input.value = iso ? L.fmtDate(iso) : ''; input.classList.remove('bad'); }
  $$('.date-in').forEach((box) => {
    const text = $('.date-text', box), nat = $('.cal-native', box);
    const prime = () => { nat.value = L.dateFromInput(text.value) || todayISO(); };
    nat.addEventListener('pointerdown', prime);
    nat.addEventListener('focus', prime);
    nat.addEventListener('change', () => { if (nat.value) { setDate(text, nat.value); text.dispatchEvent(new Event('input', { bubbles: true })); text.dispatchEvent(new Event('change', { bubbles: true })); } });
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
      facility: typeof d.facility === 'string' ? d.facility : '',   // 管理簿の印刷に出す医療機関名
      favs: Array.isArray(d.favs) ? d.favs : [],   // よく使う製剤 [{id, product, name, bags, units, ml}]
    };
  }
  function normPatient(p) {
    return Object.assign({ id: uid(), name: '', pid: '', kana: '', birth: '', sex: '', address: '', note: '', cumSince: '', txs: [], labs: [], acks: [] }, p, {
      txs: Array.isArray(p.txs) ? p.txs : [],
      labs: Array.isArray(p.labs) ? p.labs : [],
      acks: Array.isArray(p.acks) ? p.acks : [],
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
  function msg(el, text, err) { el.textContent = text; el.classList.toggle('err', !!err); }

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
  function fillFromMaster(p) {
    const m = L.findInMaster(p, master.list);
    if (!m) return false;
    let changed = false;
    [['pid', 'id'], ['kana', 'kana'], ['birth', 'birth'], ['sex', 'sex'], ['address', 'address']].forEach(([k, mk]) => {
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
        (missing ? '\n※ 登録済みの患者のうち ' + missing + ' 名が患者マスタにいません（患者リストに「マスタにない」と表示します）。' : ''));
    } catch (err) {
      alert('患者マスタを読み込めませんでした。\n' + err.message);
    }
  });

  // ---------- 患者リスト ----------
  function lastTx(p) { return p.txs.filter((t) => L.parseISO(t.date) != null).sort((a, b) => b.date.localeCompare(a.date))[0] || null; }
  function renderPatients() {
    const q = $('#patient-search').value.trim();
    const list = db.patients.filter((p) => L.matches(p, q))
      .sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, 'ja'));
    $('#patient-count').textContent = db.patients.length + '名';
    let html = list.map((p) => {
      const st = L.ferritinStatus(p);
      const last = lastTx(p);
      const tag = st.warn ? '<span class="tag fer-tag" title="赤血球製剤の累積が ' + st.limit + ' 単位を超えました。フェリチンを確認してください">フェリチン確認</span>'
        : st.soon && st.total ? '<span class="tag soon-tag" title="あと ' + st.toNext + ' 単位で ' + st.next + ' 単位を超えます">もうすぐ ' + st.next + '単位</span>' : '';
      const gone = master.list.length && !L.findInMaster(p, master.list)
        ? '<span class="tag" title="取り込んだ患者マスタにいません（死亡・退院などの可能性）">マスタにない</span>' : '';
      const sub = [p.pid, last ? '最終投与 ' + L.fmtDate(last.date) : '投与なし', st.total ? '赤血球 累積' + fmt(st.total, 0) + '単位' : ''];
      return '<li data-id="' + esc(p.id) + '" class="' + (p.id === db.selectedId ? 'sel' : '') + '">' + esc(p.name) + tag + gone +
        '<span class="sub">' + esc(sub.filter(Boolean).join('　')) + '</span></li>';
    }).join('');
    if (!list.length && !(q && master.list.length)) html = '<li class="empty">' + (db.patients.length ? '該当する患者はいません' : 'まだ患者がいません') + '</li>';
    if (q && master.list.length) {
      const reg = (m) => db.patients.some((p) => (m.id && p.pid === m.id) || (!m.id && p.name === m.name));
      const hits = master.list.filter((m) => L.matches(m, q) && !reg(m));
      html += '<li class="group">患者マスタから登録' + (hits.length > 30 ? '（' + hits.length + '名中30名）' : '') + '</li>' +
        (hits.slice(0, 30).map((m) => '<li class="master" data-m="' + master.list.indexOf(m) + '" title="押すと登録します">＋ ' + esc(m.name) +
          '<span class="sub">' + esc([m.id, m.kana, m.birth ? L.fmtDate(m.birth) + '生' : '', SEX[m.sex] || ''].filter(Boolean).join('　')) + '</span></li>').join('') ||
          '<li class="empty">該当する患者はいません</li>');
    }
    $('#patient-list').innerHTML = html;
    $('#search-hint').hidden = !master.list.length || !!q;
  }
  function select(id) {
    ledgerOpen = false;
    db.selectedId = id;
    calAdded = [];
    calLabDate = '';
    save();
    resetLabForm();
    resetTxForm();
    render();
  }
  $('#patient-list').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id], li[data-m]');
    if (!li) return;
    if (li.dataset.m != null) {
      const m = master.list[+li.dataset.m];
      if (!m) return;
      const p = normPatient({ id: uid(), name: m.name, pid: m.id, kana: m.kana, birth: m.birth, sex: m.sex, address: m.address || '', createdAt: new Date().toISOString() });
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
    const p = normPatient({ id: uid(), name, pid, kana: f.kana.value.trim(), birth: birth || '', sex: f.sex.value, address: f.address.value.trim(), createdAt: new Date().toISOString() });
    db.patients.push(p);
    $('#add-dialog').close();
    select(p.id);
  });

  // ---------- 患者情報 ----------
  $$('[data-p]').forEach((inp) => {
    const ev = inp.tagName === 'SELECT' || inp.dataset.kind === 'date' ? 'change' : 'input';
    inp.addEventListener(ev, () => {
      const p = cur(); if (!p) return;
      const k = inp.dataset.p;
      if (inp.dataset.kind === 'date') {
        const v = inp.value.trim();
        const iso = v ? L.dateFromInput(v) : '';
        if (v && !iso) { inp.classList.add('bad'); return; }
        inp.classList.remove('bad');
        p[k] = iso || '';
        inp.value = iso ? L.fmtDate(iso) : '';
      } else {
        p[k] = inp.value;
      }
      save();
      renderPatients();
      if (k === 'cumSince') renderData(p);
    });
  });
  // 住所を変えたら、これまでの投与の記録（投与したときの住所）も直すかを聞く（転居なら そのまま残す）
  let addrBefore = '';
  $('[data-p="address"]').addEventListener('focus', () => { const p = cur(); addrBefore = p ? p.address || '' : ''; });
  $('[data-p="address"]').addEventListener('change', () => {
    const p = cur(); if (!p) return;
    const now = (p.address || '').trim(), was = (addrBefore || '').trim();
    // 前の住所で記録した投与（住所を持たない古い記録も、前の住所として扱う）
    const olds = was && was !== now ? p.txs.filter((t) => (t.addr || was) === was) : [];
    if (olds.length) {
      const fix = now && confirm('これまでの投与 ' + olds.length + ' 件の記録の住所（' + was + '）も、新しい住所に直しますか？\n\n' +
        '・入力の間違いを直した →「OK」\n・転居した →「キャンセル」（投与したときの住所のまま管理簿に残します）');
      olds.forEach((t) => { t.addr = fix ? now : was; });
      save();
    }
    addrBefore = now;
    renderData(p);
  });
  function renderAddrHint(p) {
    const m = master.list.length ? L.findInMaster(p, master.list) : null;
    const box = $('#addr-hint');
    if (m && m.address && m.address !== (p.address || '').trim()) {
      box.innerHTML = '患者マスタの住所：' + esc(m.address) + ' <button type="button" class="small" id="addr-use">この住所にする</button>';
      $('#addr-use').addEventListener('click', () => {
        const inp = $('[data-p="address"]');
        addrBefore = p.address || '';
        inp.value = m.address;
        p.address = m.address;
        save();
        inp.dispatchEvent(new Event('change'));
        render();
      });
    } else if (!(p.address || '').trim()) {
      box.innerHTML = '<span class="miss">住所が入っていません（管理簿に必要です）</span>';
    } else box.innerHTML = '';
  }
  // マスタにいなくなった患者（退院・死亡）のまとめて処理の対象にはしない（管理簿の記録として残すため）
  $('#btn-delete-patient').addEventListener('click', () => {
    const p = cur(); if (!p) return;
    if (p.txs.length && !confirm(p.name + ' さんには血液製剤の投与の記録が ' + p.txs.length + ' 件あります。\n' +
      '投与の記録は管理簿として保存が必要です（特定生物由来製品の記録は20年間の保存とされています）。\n' +
      '削除すると管理簿からも消えます。必要なら先に管理簿を印刷するか、バックアップしてください。\n\nそれでも削除しますか？')) return;
    if (!confirm(p.name + ' さんのデータ（投与 ' + p.txs.length + '件・採血 ' + p.labs.length + '件）をすべて削除します。（削除したあと15秒間は「元に戻す」で戻せます）よろしいですか？')) return;
    db.patients = db.patients.filter((x) => x !== p);
    db.selectedId = '';
    save();
    render();
  });

  // ---------- フェリチンの確認の知らせ ----------
  function renderBanner(p, st) {
    const box = $('#fer-banner');
    if (st.warn) {
      box.className = 'fer-banner';
      box.innerHTML = '<span class="mark" aria-hidden="true">!</span><div><b>フェリチンを確認してください</b>' +
        '<span>赤血球製剤の累積が ' + st.limit + ' 単位を超えました（' + esc(L.fmtDate(st.crossDate)) + ' の投与で累積 ' + fmt(st.total, 0) + ' 単位' +
        (p.cumSince ? '・' + esc(L.fmtDate(p.cumSince)) + ' から数えて' : '') + '）。' +
        esc(L.fmtDate(st.crossDate)) + ' 以降の採血でフェリチンを入れると、この知らせは消えます。</span></div>' +
        '<div class="fer-btns no-print"><button type="button" class="primary" id="fer-input">フェリチンを入力</button>' +
        '<button type="button" id="fer-ack">値を入れずに確認済みにする</button></div>';
      box.hidden = false;
      $('#fer-input').addEventListener('click', () => {
        resetLabForm();
        labForm.scrollIntoView({ block: 'center', behavior: 'smooth' });
        labForm.ferritin.focus();
      });
      $('#fer-ack').addEventListener('click', openAck);
    } else if (st.soon && st.total) {
      box.className = 'fer-banner soon';
      box.innerHTML = '<span class="mark" aria-hidden="true">!</span><div><b>もうすぐ ' + st.next + ' 単位を超えます</b>' +
        '<span>赤血球製剤の累積 ' + fmt(st.total, 0) + ' 単位（あと ' + fmt(st.toNext, 0) + ' 単位を超えると、フェリチンの確認をお知らせします）。</span></div>';
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }

  // ---------- まとめ ----------
  function renderSummary(p, st) {
    const hb = L.latestLab(p.labs, 'hb'), plt = L.latestLab(p.labs, 'plt'), fer = L.latestLab(p.labs, 'ferritin');
    const last = lastTx(p);
    const card = (k, v, sub, cls) => '<div class="lt-card' + (cls ? ' ' + cls : '') + '"><div class="k">' + k + '</div><div class="v">' + v + '</div>' + (sub ? '<div class="s">' + sub + '</div>' : '') + '</div>';
    const ferState = st.level === 0 ? '' : st.confirmed
      ? '<span class="ok">確認済み（' + esc(L.fmtDate(st.confirmDate)) + (st.confirmBy && st.confirmBy.kind === 'ack' ? '・値なし' : '') + '）</span>'
      : '<span class="bad">未確認</span>';
    const sum = L.summary(p.txs);
    $('#summary-box').innerHTML = '<h2>まとめ</h2><div class="lt-cards">' +
      card('赤血球製剤の累積', fmt(st.total, 0) + ' <small>単位</small>',
        (p.cumSince ? esc(L.fmtDate(p.cumSince)) + ' から' : 'すべての投与') + '　' + st.count + '回' + (st.level ? '<br>' + st.limit + ' 単位超え：' + ferState : '<br>次の確認の目安：' + st.next + ' 単位（あと ' + fmt(st.toNext, 0) + '）'),
        st.warn ? 'warn' : st.soon && st.total ? 'soon' : '') +
      card('最新の Hb', hb ? fmt(hb.hb, 1) + ' <small>g/dL</small>' : '－', hb ? esc(L.fmtDate(hb.date)) : '') +
      card('最新の Plt', plt ? esc(L.pltText(plt)) + ' <small>×10⁴/μL</small>' : '－', plt ? esc(L.fmtDate(plt.date)) : '') +
      card('最新のフェリチン', fer ? fmtN(fer.ferritin) + ' <small>ng/mL</small>' : '－', fer ? esc(L.fmtDate(fer.date)) : '測った記録なし') +
      card('最後の投与', last ? esc(L.fmtDate(last.date)) : '－', last ? esc(L.productName(last)) + (last.units != null ? '　' + fmtN(last.units) + '単位' : '') : '') +
      '</div><p class="hint">これまでの合計：' + Object.keys(L.CATS).filter((c) => sum[c].count).map((c) =>
        esc(L.CATS[c].short) + ' ' + sum[c].count + '回・' + fmt(sum[c].units, 0) + '単位' + (sum[c].ml ? '・' + fmt(sum[c].ml, 0) + 'mL' : '')).join('　／　') + (p.txs.length ? '' : 'まだ投与の記録がありません') + '</p>';
  }

  // ---------- 採血の入力 ----------
  const labForm = $('#lab-form');
  function resetLabForm() {
    labForm.reset();
    labForm.id.value = '';
    setDate(labForm.date, todayISO());
    labForm.classList.remove('editing');
    $('#lab-submit').textContent = '採血を追加';
    syncLt();
    $('#lab-cancel').hidden = true;
  }
  labForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = cur(); if (!p) return;
    const date = getDate(labForm.date);
    if (!date) { msg($('#lab-msg'), '採血日を正しく入力してください（例: 2026/12/01）。', true); labForm.date.focus(); return; }
    const v = {};
    for (const [k, name] of [['hb', 'Hb'], ['plt', 'Plt'], ['ferritin', 'フェリチン']]) {
      const t = labForm[k].value.trim();
      const pv = k === 'plt' ? L.parseLt(t) : { v: L.num(t), lt: false };
      v[k] = pv.v;
      if (k === 'plt') v.pltLt = pv.lt && pv.v != null;
      if (t && !(v[k] >= 0)) { msg($('#lab-msg'), name + 'を数字で入力してください。', true); labForm[k].focus(); return; }
    }
    if (v.hb == null && v.plt == null && v.ferritin == null) { msg($('#lab-msg'), 'Hb・Plt・フェリチンのどれかを入力してください。', true); return; }
    if (v.hb != null && (v.hb < 2 || v.hb > 25) && !confirm('Hb ' + v.hb + ' g/dL で登録しますか？（単位: g/dL）')) return;
    if (v.plt != null && v.plt > 200 && !confirm('Plt ' + v.plt + ' ×10⁴/μL で登録しますか？\n（「万/μL」で入れます。例: 2.5万 → 2.5）')) return;
    const rec = { date, hb: v.hb, plt: v.plt, pltLt: !!v.pltLt, ferritin: v.ferritin, memo: labForm.memo.value.trim() };
    const before = L.ferritinStatus(p);
    const id = labForm.id.value;
    if (id) {
      const r = p.labs.find((x) => x.id === id);
      if (r) Object.assign(r, rec, { updatedAt: new Date().toISOString() });
      msg($('#lab-msg'), L.fmtDate(date) + ' の採血を更新しました。');
    } else {
      const same = p.labs.find((x) => x.date === date);
      if (same && !confirm(L.fmtDate(date) + ' の採血はすでにあります。もう1件追加しますか？\n（「キャンセル」で戻り、一覧の「編集」で直せます）')) return;
      p.labs.push(Object.assign({ id: uid(), createdAt: new Date().toISOString() }, rec));
      msg($('#lab-msg'), L.fmtDate(date) + ' の採血を追加しました。');
    }
    const after = L.ferritinStatus(p);
    if (before.warn && !after.warn) msg($('#lab-msg'), $('#lab-msg').textContent + 'フェリチンを確認したので、知らせを消しました。');
    save();
    resetLabForm();
    // 続けて投与を入れるときのために、投与日を採血日に合わせる（投与日をまだ触っていないとき）
    if (!txForm.id.value && !txForm.dataset.touched) setDate(txForm.date, date);
    render();
  });
  $('#lab-cancel').addEventListener('click', () => { resetLabForm(); msg($('#lab-msg'), ''); });

  // Plt の「1.0未満」ボタン（押すと欄に「1.0未満」、もう一度押すと消す）
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.lt-btn'); if (!b) return;
    const inp = b.parentElement.querySelector('input'); if (!inp || inp.disabled) return;
    inp.value = L.parseLt(inp.value).lt ? '' : '1.0未満';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.focus();
  });
  function syncLt() {
    $$('.lt-btn').forEach((b) => { const i = b.parentElement.querySelector('input'); b.classList.toggle('on', !!i && L.parseLt(i.value).lt); b.disabled = !!i && i.disabled; });
  }
  document.addEventListener('input', (e) => {
    if (e.target.name !== 'plt') return;
    const b = e.target.parentElement.querySelector('.lt-btn');
    if (b) b.classList.toggle('on', L.parseLt(e.target.value).lt);
  });

  // ---------- 投与の入力 ----------
  const txForm = $('#tx-form');
  txForm.product.innerHTML = '<option value="">（選んでください）</option>' + Object.keys(L.CATS).map((c) =>
    '<optgroup label="' + esc(L.CATS[c].label) + '">' + L.PRODUCTS.filter((p) => p.cat === c).map((p) =>
      '<option value="' + esc(p.code) + '">' + esc(p.name) + (p.units != null ? '（' + p.code + '）' : '') + '</option>').join('') + '</optgroup>').join('');
  function resetTxForm() {
    const keep = txForm.product.value;
    txForm.reset();
    txForm.lot.value = '';
    txForm.id.value = '';
    txForm.product.value = keep;   // 同じ製剤を続けて入れることが多いので残す
    txForm.bags.value = 1;
    delete txForm.dataset.touched;
    setDate(txForm.date, todayISO());
    txForm.classList.remove('editing');
    $('#tx-submit').textContent = '投与を追加';
    $('#tx-cancel').hidden = true;
    txForm.units.dataset.auto = txForm.ml.dataset.auto = '1';
    autoAmount();
  }
  // 製剤と本数から単位数・投与量の目安を入れる（手で直したら、そのまま）
  function autoAmount() {
    const pr = L.product(txForm.product.value);
    $('#tx-name-f').hidden = !(pr && pr.units == null);
    const d = L.defaults(txForm.product.value, txForm.bags.value);
    if (txForm.units.dataset.auto === '1') txForm.units.value = d.units == null ? '' : d.units;
    if (txForm.ml.dataset.auto === '1') txForm.ml.value = d.ml == null ? '' : d.ml;
    preLab();
  }
  function preLab() {
    const p = cur();
    const date = getDate(txForm.date);
    const l = p && date ? L.labBefore(p.labs, date) : null;
    $('#tx-pre').innerHTML = !p ? '' : l
      ? '投与前の採血：' + esc(L.fmtDate(l.date)) + (l.date === date ? '（同じ日）' : '') + '　' + labText(l)
      : '<span class="warn-text">' + (date ? esc(L.fmtDate(date)) + ' まで7日以内の採血の記録がありません（先に「① 採血」に入れられます）。' : '') + '</span>';
  }
  function labText(l) {
    return [l.hb != null ? 'Hb ' + fmt(l.hb, 1) : '', l.plt != null ? 'Plt ' + L.pltText(l) : '', l.ferritin != null ? 'フェリチン ' + fmtN(l.ferritin) : ''].filter(Boolean).map(esc).join('　');
  }
  txForm.product.addEventListener('change', () => { txForm.units.dataset.auto = txForm.ml.dataset.auto = '1'; autoAmount(); });
  txForm.bags.addEventListener('input', autoAmount);
  txForm.units.addEventListener('input', () => { txForm.units.dataset.auto = txForm.units.value.trim() === '' ? '1' : '0'; });
  txForm.ml.addEventListener('input', () => { txForm.ml.dataset.auto = txForm.ml.value.trim() === '' ? '1' : '0'; });
  txForm.date.addEventListener('input', () => { txForm.dataset.touched = '1'; preLab(); });
  txForm.date.addEventListener('change', preLab);
  txForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = cur(); if (!p) return;
    const date = getDate(txForm.date);
    if (!date) { msg($('#tx-msg'), '投与日を正しく入力してください（例: 2026/12/01）。', true); txForm.date.focus(); return; }
    const pr = L.product(txForm.product.value);
    if (!pr) { msg($('#tx-msg'), '血液製剤を選んでください。', true); txForm.product.focus(); return; }
    const name = txForm.name.value.trim();
    if (pr.units == null && !name) { msg($('#tx-msg'), '製剤名を入力してください。', true); txForm.name.focus(); return; }
    const bags = L.num(txForm.bags.value), units = L.num(txForm.units.value), ml = L.num(txForm.ml.value);
    if (!(bags > 0)) { msg($('#tx-msg'), '本数を数字で入力してください。', true); txForm.bags.focus(); return; }
    if (txForm.units.value.trim() && !(units >= 0)) { msg($('#tx-msg'), '単位数を数字で入力してください。', true); return; }
    if (txForm.ml.value.trim() && !(ml >= 0)) { msg($('#tx-msg'), '投与量を数字で入力してください。', true); return; }
    if (pr.cat === 'rbc' && units == null) { msg($('#tx-msg'), '赤血球製剤は単位数を入力してください（累積の計算に使います）。', true); txForm.units.focus(); return; }
    if (units != null && units > 40 && !confirm(units + ' 単位で登録しますか？')) return;
    const lot = L.splitLots(txForm.lot.value).join('、');
    const id = txForm.id.value;
    const old = id ? p.txs.find((x) => x.id === id) : null;
    const addr = (old && old.addr) || (p.address || '').trim();
    const lack = [!lot ? 'ロット番号' : '', !addr ? '住所（患者欄）' : ''].filter(Boolean);
    if (lack.length && !confirm(lack.join('・') + 'が入っていません。\n血液製剤の管理簿には、投与日・氏名・住所・製品名・ロット番号が必要です。\n\n' +
      'このまま保存して、あとで入れますか？（一覧と管理簿に「未記入」と表示します）')) { (!lot ? txForm.lot : $('[data-p="address"]')).focus(); return; }
    const rec = { date, product: pr.code, cat: pr.cat, name: pr.units == null ? name : '', bags, units, ml, lot, addr, memo: txForm.memo.value.trim() };
    const before = L.ferritinStatus(p);
    if (id) {
      const t = old;
      if (t) Object.assign(t, rec, { updatedAt: new Date().toISOString() });
      msg($('#tx-msg'), L.fmtDate(date) + ' の投与を更新しました。');
    } else {
      p.txs.push(Object.assign({ id: uid(), createdAt: new Date().toISOString() }, rec));
      msg($('#tx-msg'), L.fmtDate(date) + ' の投与（' + L.productName(rec) + '）を追加しました。');
    }
    const after = L.ferritinStatus(p);
    save();
    resetTxForm();
    render();
    ferritinAlert(before, after);
  });
  $('#tx-cancel').addEventListener('click', () => { resetTxForm(); msg($('#tx-msg'), ''); });

  // 投与の登録（入力欄・カレンダー共通）。登録後に 40 単位を超えたら知らせる
  function ferritinAlert(before, after) {
    if (after.warn && (!before.warn || after.level > before.level)) {
      alert('赤血球製剤の累積が ' + after.limit + ' 単位を超えました（累積 ' + fmt(after.total, 0) + ' 単位）。\nフェリチンを確認してください。\n\n' +
        L.fmtDate(after.crossDate) + ' 以降の採血でフェリチンを入れると、この知らせは消えます。');
    }
  }

  // ---------- よく使う製剤（お気に入り） ----------
  function favLabel(f) {
    const pr = L.product(f.product);
    const name = pr && pr.units != null ? pr.name : (f.name || (pr ? pr.name : ''));
    return name + ((L.num(f.bags) || 1) > 1 ? ' ×' + f.bags + '本' : '') + (pr && pr.units == null && f.units != null ? ' ' + fmtN(f.units) + '単位' : '');
  }
  function renderFavs() {
    const html = '<span class="fav-label">★ よく使う製剤</span>' + (db.favs.length
      ? db.favs.map((f) => '<span class="fav-chip"><button type="button" class="small" data-fav="' + esc(f.id) + '" title="押すと製剤・本数・単位数・投与量を入れます">' + esc(favLabel(f)) + '</button>' +
        '<button type="button" class="small fav-x" data-fav-del="' + esc(f.id) + '" title="お気に入りから外す" aria-label="外す">×</button></span>').join('')
      : '<span class="hint">まだありません（「② 血液製剤の投与」で製剤を選んで「☆ お気に入りに登録」）</span>');
    $$('[data-fav-for]').forEach((box) => { box.innerHTML = html; });
  }
  function applyFav(form, f) {
    form.product.value = f.product;
    form.name.value = f.name || '';
    form.bags.value = f.bags || 1;
    form.units.value = f.units == null ? '' : f.units;
    form.ml.value = f.ml == null ? '' : f.ml;
    // 製剤の目安どおりの量なら、本数を変えたときに単位数・量も変わるようにする
    const d = L.defaults(f.product, f.bags || 1);
    form.units.dataset.auto = d.units != null && d.units === f.units ? '1' : '0';
    form.ml.dataset.auto = d.ml != null && d.ml === f.ml ? '1' : '0';
  }
  document.addEventListener('click', (e) => {
    const use = e.target.closest('[data-fav]'), del = e.target.closest('[data-fav-del]');
    if (!use && !del) return;
    const box = e.target.closest('[data-fav-for]');
    if (use) {
      const f = db.favs.find((x) => x.id === use.dataset.fav); if (!f) return;
      if (box.dataset.favFor === 'cal') { applyFav(calForm, f); calAuto(); }
      else { applyFav(txForm, f); autoAmount(); txForm.lot.focus(); }
    } else {
      const f = db.favs.find((x) => x.id === del.dataset.favDel); if (!f) return;
      if (!confirm('「' + favLabel(f) + '」をよく使う製剤から外しますか？')) return;
      db.favs = db.favs.filter((x) => x !== f);
      save();
      renderFavs();
    }
  });
  $('#tx-fav').addEventListener('click', () => {
    const pr = L.product(txForm.product.value);
    if (!pr) { msg($('#tx-msg'), '先に血液製剤を選んでください。', true); txForm.product.focus(); return; }
    const name = pr.units == null ? txForm.name.value.trim() : '';
    if (pr.units == null && !name) { msg($('#tx-msg'), '製剤名を入れてから登録してください。', true); txForm.name.focus(); return; }
    const f = { id: uid(), product: pr.code, name, bags: L.num(txForm.bags.value) || 1, units: L.num(txForm.units.value), ml: L.num(txForm.ml.value) };
    if (db.favs.some((x) => x.product === f.product && (x.name || '') === f.name && x.bags === f.bags && x.units === f.units && x.ml === f.ml)) {
      msg($('#tx-msg'), '同じ内容がすでに「よく使う製剤」にあります。'); return;
    }
    db.favs.push(f);
    save();
    renderFavs();
    msg($('#tx-msg'), '「' + favLabel(f) + '」をよく使う製剤に登録しました。');
  });

  // ---------- カレンダーでまとめて入力 ----------
  let calMode = 'tx', calYM = null, calLabDate = '', calAdded = [];
  const calForm = $('#cal-tx-form'), calLab = $('#cal-lab-form');
  calForm.product.innerHTML = txForm.product.innerHTML;
  calForm.units.dataset.auto = calForm.ml.dataset.auto = '1';
  function calAuto() {
    const pr = L.product(calForm.product.value);
    $('#cal-name-f').hidden = !(pr && pr.units == null);
    const d = L.defaults(calForm.product.value, calForm.bags.value);
    if (calForm.units.dataset.auto === '1') calForm.units.value = d.units == null ? '' : d.units;
    if (calForm.ml.dataset.auto === '1') calForm.ml.value = d.ml == null ? '' : d.ml;
    calStep();
  }
  calForm.product.addEventListener('change', () => { calForm.units.dataset.auto = calForm.ml.dataset.auto = '1'; calAuto(); });
  calForm.bags.addEventListener('input', calAuto);
  calForm.name.addEventListener('input', calStep);
  calForm.units.addEventListener('input', () => { calForm.units.dataset.auto = calForm.units.value.trim() === '' ? '1' : '0'; calStep(); });
  calForm.ml.addEventListener('input', () => { calForm.ml.dataset.auto = calForm.ml.value.trim() === '' ? '1' : '0'; calStep(); });
  calForm.addEventListener('submit', (e) => e.preventDefault());
  function calRec() {
    const pr = L.product(calForm.product.value);
    if (!pr) return { err: '先に血液製剤を選んでください（★ よく使う製剤 からも選べます）。' };
    const name = calForm.name.value.trim();
    if (pr.units == null && !name) return { err: '製剤名を入れてください。' };
    const bags = L.num(calForm.bags.value), units = L.num(calForm.units.value), ml = L.num(calForm.ml.value);
    if (!(bags > 0)) return { err: '本数を数字で入れてください。' };
    if (pr.cat === 'rbc' && units == null) return { err: '赤血球製剤は単位数を入れてください（累積の計算に使います）。' };
    return { rec: { product: pr.code, cat: pr.cat, name: pr.units == null ? name : '', bags, units, ml } };
  }
  function calStep() {
    const r = calRec();
    const el = $('#cal-step');
    el.classList.toggle('err', !!r.err);
    el.innerHTML = r.err ? esc(r.err)
      : 'カレンダーの日付を押すと、その日に「<b>' + esc(L.productName(r.rec)) + '</b>　' + fmtN(r.rec.bags) + '本' +
        (r.rec.units != null ? '・' + fmtN(r.rec.units) + '単位' : '') + (r.rec.ml != null ? '・' + fmtN(r.rec.ml) + 'mL' : '') + '」を記録します。';
  }
  $$('[data-cal-mode]').forEach((b) => b.addEventListener('click', () => { calMode = b.dataset.calMode; const p = cur(); if (p) renderCal(p); }));
  const ymOf = (iso) => iso.slice(0, 7);
  function shiftYM(ym, n) { const d = new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1); return L.toISO(d.getTime()).slice(0, 7); }
  $('#cal-prev').addEventListener('click', () => { calYM = shiftYM(calYM, -1); renderCal(cur()); });
  $('#cal-next').addEventListener('click', () => { calYM = shiftYM(calYM, 1); renderCal(cur()); });
  $('#cal-today').addEventListener('click', () => { calYM = ymOf(todayISO()); renderCal(cur()); });
  function renderCal(p) {
    if (!p) return;
    if (!calYM) calYM = ymOf(todayISO());
    $$('[data-cal-mode]').forEach((b) => b.classList.toggle('on', b.dataset.calMode === calMode));
    $('#cal-side-tx').hidden = calMode !== 'tx';
    $('#cal-side-lab').hidden = calMode !== 'lab';
    $('#cal-panel').classList.toggle('lab-mode', calMode === 'lab');
    $('#cal-mode-hint').textContent = calMode === 'tx' ? '製剤を選んで、投与した日付を順に押してください' : '日付を押すと、右に採血の入力欄が出ます';
    const y = +calYM.slice(0, 4), m = +calYM.slice(5, 7) - 1;
    $('#cal-title').textContent = y + '年' + (m + 1) + '月';
    const first = new Date(y, m, 1), start = new Date(y, m, 1 - first.getDay());
    const last = new Date(y, m + 1, 0);
    const weeks = Math.ceil((first.getDay() + last.getDate()) / 7);
    const today = todayISO();
    const byDay = new Map();
    p.txs.forEach((t) => { if (!byDay.has(t.date)) byDay.set(t.date, { tx: [], lab: null }); byDay.get(t.date).tx.push(t); });
    p.labs.forEach((l) => { if (!byDay.has(l.date)) byDay.set(l.date, { tx: [], lab: null }); const d = byDay.get(l.date); d.lab = d.lab === 'F' || l.ferritin != null ? 'F' : 'o'; });
    let html = ['日', '月', '火', '水', '木', '金', '土'].map((w, i) => '<div class="cal-w' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '') + '">' + w + '</div>').join('');
    for (let i = 0; i < weeks * 7; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const iso = L.toISO(d.getTime());
      const info = byDay.get(iso);
      const cats = new Map();
      (info ? info.tx : []).forEach((t) => { const c = L.catOf(t); cats.set(c, (cats.get(c) || 0) + (L.num(t.units) || 0)); });
      const marks = Array.from(cats, ([c, u]) => '<i class="m-tx" style="background:' + COLORS[c] + '">' + (u ? fmt(u, 0) : '') + '</i>').join('') +
        (info && info.lab ? '<i class="m-lab' + (info.lab === 'F' ? ' f' : '') + '">' + (info.lab === 'F' ? 'F' : '') + '</i>' : '');
      const cls = ['cal-day', d.getMonth() !== m ? 'out' : '', iso === today ? 'today' : '', d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : '',
        calMode === 'lab' && iso === calLabDate ? 'sel' : '', calAdded.some((id) => { const t = p.txs.find((x) => x.id === id); return t && t.date === iso; }) ? 'added' : ''].filter(Boolean).join(' ');
      html += '<button type="button" class="' + cls + '" data-cal-date="' + iso + '" title="' + esc(L.fmtDate(iso)) + '"><span class="dn">' + d.getDate() + '</span><span class="mk">' + marks + '</span></button>';
    }
    $('#cal-grid').innerHTML = html;
    calStep();
    renderCalAdded(p);
    renderCalLab(p);
  }
  $('#cal-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cal-date]'); if (!b) return;
    const p = cur(); if (!p) return;
    const date = b.dataset.calDate;
    if (calMode === 'lab') {
      calLabDate = date;
      renderCal(p);
      calLab.hb.focus();
      return;
    }
    const r = calRec();
    if (r.err) { calStep(); calForm.product.focus(); return; }
    const same = p.txs.filter((t) => t.date === date && t.product === r.rec.product && (t.name || '') === r.rec.name);
    if (same.length && !confirm(L.fmtDate(date) + ' には同じ製剤（' + L.productName(r.rec) + '）の投与がすでに ' + same.length + ' 件あります。もう1件追加しますか？')) return;
    const before = L.ferritinStatus(p);
    const t = Object.assign({ id: uid(), date, lot: '', addr: (p.address || '').trim(), memo: '', createdAt: new Date().toISOString() }, r.rec);
    p.txs.push(t);
    calAdded.push(t.id);
    save();
    renderData(p);
    renderPatients();
    ferritinAlert(before, L.ferritinStatus(p));
    const inp = $('#cal-added [data-cal-lot="' + t.id + '"]');
    if (inp) inp.focus();
  });
  function renderCalAdded(p) {
    calAdded = calAdded.filter((id) => p.txs.some((t) => t.id === id));
    const list = calAdded.map((id) => p.txs.find((t) => t.id === id)).sort((a, b) => a.date.localeCompare(b.date));
    $('#cal-added tbody').innerHTML = list.map((t) =>
      '<tr><td class="date-cell">' + esc(L.fmtDate(t.date)) + '</td><td><span class="cat-dot" style="background:' + COLORS[L.catOf(t)] + '"></span>' + esc(L.productName(t)) + '</td>' +
      '<td class="num">' + (t.units != null ? fmtN(t.units) + '単位' : '') + '</td>' +
      '<td><input class="cal-lot" data-cal-lot="' + esc(t.id) + '" value="' + esc(t.lot || '') + '" placeholder="ロット番号（複数は「、」）"></td>' +
      '<td><button type="button" class="small danger" data-cal-del="' + esc(t.id) + '">削除</button></td></tr>').join('') ||
      '<tr><td class="empty" colspan="5">まだありません。日付を押すと、ここに並びます。</td></tr>';
  }
  $('#cal-added').addEventListener('change', (e) => {
    const inp = e.target.closest('[data-cal-lot]'); if (!inp) return;
    const p = cur(); if (!p) return;
    const t = p.txs.find((x) => x.id === inp.dataset.calLot); if (!t) return;
    t.lot = L.splitLots(inp.value).join('、');
    inp.value = t.lot;
    save();
    renderTxs(p);   // カレンダーは描き直さない（次の欄へ移れるように）
  });
  $('#cal-added').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('[data-cal-lot]')) return;
    e.preventDefault();
    const all = $$('#cal-added [data-cal-lot]');
    const next = all[all.indexOf(e.target) + 1];
    e.target.dispatchEvent(new Event('change', { bubbles: true }));
    if (next) next.focus(); else e.target.blur();
  });
  $('#cal-added').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cal-del]'); if (!b) return;
    const p = cur(); if (!p) return;
    const t = p.txs.find((x) => x.id === b.dataset.calDel); if (!t) return;
    if (!confirm(L.fmtDate(t.date) + ' の投与（' + L.productName(t) + '）を削除しますか？')) return;
    p.txs = p.txs.filter((x) => x !== t);
    save();
    renderData(p);
    renderPatients();
  });
  function renderCalLab(p) {
    const has = !!calLabDate;
    $('#cal-lab-date').textContent = has ? L.fmtDate(calLabDate) : 'カレンダーの日付を押してください';
    $('#cal-lab-save').disabled = !has;
    ['hb', 'plt', 'ferritin', 'memo'].forEach((k) => { calLab[k].disabled = !has; });
    if (calLab.dataset.date === calLabDate) return;   // 同じ日を描き直すときは入力中の値を残す
    calLab.dataset.date = calLabDate;
    const l = has ? p.labs.filter((x) => x.date === calLabDate).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] : null;
    calLab.dataset.id = l ? l.id : '';
    ['hb', 'plt', 'ferritin'].forEach((k) => { calLab[k].value = l && l[k] != null ? (k === 'plt' ? L.pltText(l) : l[k]) : ''; });
    calLab.memo.value = l ? l.memo || '' : '';
    $('#cal-lab-state').textContent = !has ? '' : l ? '（この日の採血があります。直して保存できます）' : '（新しく記録します）';
    $('#cal-lab-save').textContent = l ? '更新' : '保存';
    syncLt();
    msg($('#cal-lab-msg'), '');
  }
  calLab.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = cur(); if (!p || !calLabDate) return;
    const v = {};
    for (const [k, name] of [['hb', 'Hb'], ['plt', 'Plt'], ['ferritin', 'フェリチン']]) {
      const t = calLab[k].value.trim();
      const pv = k === 'plt' ? L.parseLt(t) : { v: L.num(t), lt: false };
      v[k] = pv.v;
      if (k === 'plt') v.pltLt = pv.lt && pv.v != null;
      if (t && !(v[k] >= 0)) { msg($('#cal-lab-msg'), name + 'を数字で入力してください。', true); calLab[k].focus(); return; }
    }
    if (v.hb == null && v.plt == null && v.ferritin == null) { msg($('#cal-lab-msg'), 'Hb・Plt・フェリチンのどれかを入力してください。', true); calLab.hb.focus(); return; }
    if (v.hb != null && (v.hb < 2 || v.hb > 25) && !confirm('Hb ' + v.hb + ' g/dL で登録しますか？（単位: g/dL）')) return;
    if (v.plt != null && v.plt > 200 && !confirm('Plt ' + v.plt + ' ×10⁴/μL で登録しますか？\n（「万/μL」で入れます。例: 2.5万 → 2.5）')) return;
    const rec = { date: calLabDate, hb: v.hb, plt: v.plt, pltLt: !!v.pltLt, ferritin: v.ferritin, memo: calLab.memo.value.trim() };
    const before = L.ferritinStatus(p);
    const old = calLab.dataset.id ? p.labs.find((x) => x.id === calLab.dataset.id) : null;
    if (old) Object.assign(old, rec, { updatedAt: new Date().toISOString() });
    else p.labs.push(Object.assign({ id: uid(), createdAt: new Date().toISOString() }, rec));
    const after = L.ferritinStatus(p);
    save();
    const d = calLabDate;
    calLab.dataset.date = '';   // 保存した値で表示し直す
    renderData(p);
    renderPatients();
    msg($('#cal-lab-msg'), L.fmtDate(d) + ' の採血を' + (old ? '更新' : '保存') + 'しました。' + (before.warn && !after.warn ? 'フェリチンを確認したので、知らせを消しました。' : '') + '続けて次の日付を押せます。');
  });

  // ---------- フェリチンの確認だけを記録 ----------
  function openAck() {
    const f = $('#ack-form');
    f.reset();
    setDate(f.date, todayISO());
    $('#ack-dialog').showModal();
  }
  $('#btn-ack').addEventListener('click', openAck);
  $('#ack-cancel').addEventListener('click', () => $('#ack-dialog').close());
  $('#ack-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = cur(); if (!p) return;
    const f = e.target;
    const date = getDate(f.date);
    if (!date) { alert('確認した日を正しく入力してください（例: 2026/12/01）。'); return; }
    const st = L.ferritinStatus(p);
    if (st.warn && date < st.crossDate && !confirm('確認した日が、' + st.limit + ' 単位を超えた日（' + L.fmtDate(st.crossDate) + '）より前です。この日付では知らせは消えません。記録しますか？')) return;
    p.acks.push({ id: uid(), date, memo: f.memo.value.trim(), createdAt: new Date().toISOString() });
    save();
    $('#ack-dialog').close();
    render();
  });

  // ---------- 一覧 ----------
  function renderTxs(p) {
    const cum = new Map(L.rbcCumulative(p.txs, p.cumSince).map((c) => [c.tx.id, c.cum]));
    const st = L.ferritinStatus(p);
    const list = p.txs.filter((t) => L.parseISO(t.date) != null).sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    $('#tx-table tbody').innerHTML = list.map((t) => {
      const c = L.catOf(t), l = L.labBefore(p.labs, t.date), cv = cum.get(t.id);
      const over = cv != null && st.step && Math.ceil(cv / st.step) - 1 > Math.ceil((cv - (L.num(t.units) || 0)) / st.step) - 1 && cv > st.step;
      return '<tr class="' + (txForm.id.value === t.id ? 'hl' : '') + '">' +
        '<td class="date-cell">' + esc(L.fmtDate(t.date)) + '</td>' +
        '<td><span class="cat-dot" style="background:' + COLORS[c] + '"></span>' + esc(L.productName(t)) + '</td>' +
        '<td class="lot">' + (L.splitLots(t.lot).length ? L.splitLots(t.lot).map(esc).join('<br>') : '<span class="miss">未記入</span>') + '</td>' +
        '<td class="num">' + fmtN(t.bags) + '</td><td class="num"><b>' + (t.units != null ? fmtN(t.units) : '－') + '</b></td>' +
        '<td class="num">' + (t.ml != null ? fmtN(t.ml) : '－') + '</td>' +
        '<td class="num">' + (cv != null ? '<b' + (over ? ' class="over" title="ここで ' + Math.floor((cv - 0.0001) / st.step) * st.step + ' 単位を超えました"' : '') + '>' + fmt(cv, 0) + '</b>' : '<span class="muted">' + (c === 'rbc' ? '数え始め前' : '') + '</span>') + '</td>' +
        '<td class="pre">' + (l ? esc(L.fmtDate(l.date)) + (l.date === t.date ? '（同日）' : '') + '<br>' + labText(l) : '<span class="muted">なし</span>') + '</td>' +
        '<td>' + esc(t.memo || '') + '</td>' +
        '<td class="no-print"><div class="ops"><button type="button" class="small" data-tx-edit="' + esc(t.id) + '">編集</button><button type="button" class="small danger" data-tx-del="' + esc(t.id) + '">削除</button></div></td></tr>';
    }).join('') || '<tr><td colspan="10" class="empty">まだ投与の記録がありません</td></tr>';
    $('#tx-total').textContent = p.txs.length ? p.txs.length + '件' : '';
    const miss = L.ledgerRows([p], { onlyMissing: true });
    const what = Array.from(new Set([].concat.apply([], miss.map((r) => r.missing))));
    $('#tx-missing').textContent = miss.length ? '管理簿に必要な項目（' + what.join('・') + '）が入っていない投与が ' + miss.length + ' 件あります' : '';
  }
  $('#tx-table').addEventListener('click', (e) => {
    const p = cur(); if (!p) return;
    const ed = e.target.closest('[data-tx-edit]'), del = e.target.closest('[data-tx-del]');
    if (ed) {
      const t = p.txs.find((x) => x.id === ed.dataset.txEdit); if (!t) return;
      txForm.id.value = t.id;
      setDate(txForm.date, t.date);
      txForm.dataset.touched = '1';
      txForm.product.value = t.product;
      txForm.name.value = t.name || '';
      txForm.bags.value = t.bags != null ? t.bags : 1;
      txForm.units.value = t.units != null ? t.units : '';
      txForm.ml.value = t.ml != null ? t.ml : '';
      txForm.units.dataset.auto = txForm.ml.dataset.auto = '0';
      txForm.memo.value = t.memo || '';
      txForm.lot.value = t.lot || '';
      autoAmount();
      txForm.classList.add('editing');
      $('#tx-submit').textContent = 'この内容で更新';
      $('#tx-cancel').hidden = false;
      msg($('#tx-msg'), L.fmtDate(t.date) + ' の投与を編集しています。');
      renderTxs(p);
      txForm.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else if (del) {
      const t = p.txs.find((x) => x.id === del.dataset.txDel); if (!t) return;
      if (!confirm(L.fmtDate(t.date) + ' の投与（' + L.productName(t) + '）を削除しますか？')) return;
      p.txs = p.txs.filter((x) => x !== t);
      if (txForm.id.value === t.id) resetTxForm();
      save();
      render();
    }
  });
  function renderLabs(p) {
    const st = L.ferritinStatus(p);
    const rows = p.labs.filter((l) => L.parseISO(l.date) != null).map((l) => ({ kind: 'lab', date: l.date, at: l.createdAt, r: l }))
      .concat(p.acks.filter((a) => L.parseISO(a.date) != null).map((a) => ({ kind: 'ack', date: a.date, at: a.createdAt, r: a })))
      .sort((a, b) => b.date.localeCompare(a.date) || String(b.at || '').localeCompare(String(a.at || '')));
    const conf = st.confirmBy;
    $('#lab-table tbody').innerHTML = rows.map(({ kind, r }) => {
      const isConf = conf && conf.id === r.id && conf.kind === kind;
      const ops = kind === 'lab'
        ? '<button type="button" class="small" data-lab-edit="' + esc(r.id) + '">編集</button><button type="button" class="small danger" data-lab-del="' + esc(r.id) + '">削除</button>'
        : '<button type="button" class="small danger" data-ack-del="' + esc(r.id) + '">削除</button>';
      return '<tr class="' + (kind === 'ack' ? 'ack' : '') + (labForm.id.value === r.id ? ' hl' : '') + '">' +
        '<td class="date-cell">' + esc(L.fmtDate(r.date)) + '</td>' +
        (kind === 'lab'
          ? '<td class="num">' + (r.hb != null ? fmt(r.hb, 1) : '－') + '</td><td class="num">' + (r.plt != null ? esc(L.pltText(r)) : '－') + '</td>' +
            '<td class="num">' + (r.ferritin != null ? '<b>' + fmtN(r.ferritin) + '</b>' : '－') + (isConf ? ' <span class="tag ok-tag">' + st.limit + '単位超えの確認</span>' : '') + '</td>'
          : '<td class="num muted">－</td><td class="num muted">－</td><td class="num"><span class="tag ok-tag">確認済み（値なし）</span>' + (isConf ? ' <span class="tag ok-tag">' + st.limit + '単位超えの確認</span>' : '') + '</td>') +
        '<td>' + esc(r.memo || '') + '</td>' +
        '<td class="no-print"><div class="ops">' + ops + '</div></td></tr>';
    }).join('') || '<tr><td colspan="6" class="empty">まだ採血の記録がありません</td></tr>';
  }
  $('#lab-table').addEventListener('click', (e) => {
    const p = cur(); if (!p) return;
    const ed = e.target.closest('[data-lab-edit]'), del = e.target.closest('[data-lab-del]'), ack = e.target.closest('[data-ack-del]');
    if (ed) {
      const r = p.labs.find((x) => x.id === ed.dataset.labEdit); if (!r) return;
      labForm.id.value = r.id;
      setDate(labForm.date, r.date);
      ['hb', 'plt', 'ferritin'].forEach((k) => { labForm[k].value = r[k] != null ? (k === 'plt' ? L.pltText(r) : r[k]) : ''; });
      labForm.memo.value = r.memo || '';
      syncLt();
      labForm.classList.add('editing');
      $('#lab-submit').textContent = 'この内容で更新';
      $('#lab-cancel').hidden = false;
      msg($('#lab-msg'), L.fmtDate(r.date) + ' の採血を編集しています。');
      renderLabs(p);
      labForm.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else if (del) {
      const r = p.labs.find((x) => x.id === del.dataset.labDel); if (!r) return;
      if (!confirm(L.fmtDate(r.date) + ' の採血を削除しますか？')) return;
      p.labs = p.labs.filter((x) => x !== r);
      if (labForm.id.value === r.id) resetLabForm();
      save();
      render();
    } else if (ack) {
      const r = p.acks.find((x) => x.id === ack.dataset.ackDel); if (!r) return;
      if (!confirm(L.fmtDate(r.date) + ' のフェリチンの確認の記録を削除しますか？')) return;
      p.acks = p.acks.filter((x) => x !== r);
      save();
      render();
    }
  });

  // ---------- グラフ ----------
  function renderChart(p) {
    const txs = p.txs.filter((t) => L.parseISO(t.date) != null);
    const labs = p.labs.filter((l) => L.parseISO(l.date) != null);
    const acks = p.acks.filter((a) => L.parseISO(a.date) != null);
    const all = txs.map((t) => t.date).concat(labs.map((l) => l.date), acks.map((a) => a.date)).sort();
    const latest = all.length ? L.parseISO(all[all.length - 1]) : L.parseISO(todayISO());
    const from = L.rangeFrom(db.range, latest);
    const T = (d) => L.parseISO(d);
    const lanes = Object.keys(L.CATS).map((c) => {
      // 同じ日の同じ種類はまとめて1つの印にする（数字は単位数の合計）
      const m = new Map();
      txs.filter((t) => L.catOf(t) === c).forEach((t) => m.set(t.date, (m.get(t.date) || 0) + (L.num(t.units) || 0)));
      return { name: L.CATS[c].short, color: COLORS[c], always: c === 'rbc' && txs.length > 0, events: Array.from(m, ([d, u]) => ({ t: T(d), text: u ? fmt(u, 0) : '' })) };
    });
    const labDays = new Map();
    labs.forEach((l) => labDays.set(l.date, labDays.get(l.date) || l.ferritin != null));
    acks.forEach((a) => labDays.set(a.date, true));
    lanes.push({ name: '採血', color: COLORS.lab, markColor: COLORS.fer, kind: 'lab', always: true, events: Array.from(labDays, ([d, f]) => ({ t: T(d), mark: f ? 'F' : '' })) });
    const pts = (k) => {
      const m = new Map();
      labs.slice().sort((a, b) => a.date.localeCompare(b.date)).forEach((l) => { const v = L.num(l[k]); if (v != null) m.set(l.date, v); });
      return Array.from(m, ([d, v]) => ({ t: T(d), v }));
    };
    const cum = L.rbcCumulative(p.txs, p.cumSince);
    const cumMap = new Map();
    cum.forEach((c) => cumMap.set(c.date, c.cum));
    const st = L.ferritinStatus(p);
    const refs = [];
    for (let k = 1; k <= st.level + 1; k++) refs.push({ v: k * st.step, text: k * st.step + '単位', color: k === st.level && st.warn ? '#c0392b' : '#8a6d3b' });
    const guides = txs.map((t) => ({ t: T(t.date), color: COLORS[L.catOf(t)], opacity: 0.28 }))
      .concat(labs.map((l) => ({ t: T(l.date), color: COLORS.lab, opacity: 0.35, dash: '2 3' })));
    const panels = [
      { name: 'Hb', unit: 'g/dL', decimals: 1, color: COLORS.hb, points: pts('hb') },
      { name: 'Plt', unit: '×10⁴/μL', decimals: 1, color: COLORS.plt, points: pts('plt') },
      { name: '赤血球製剤の累積', unit: '単位', decimals: 0, color: COLORS.cum, step: true, zero: true, points: Array.from(cumMap, ([d, v]) => ({ t: T(d), v })), refs },
    ];
    if (labs.some((l) => l.ferritin != null)) panels.push({ name: 'フェリチン', unit: 'ng/mL', decimals: 0, color: COLORS.fer, points: pts('ferritin') });
    const fromT = isFinite(from) ? Math.max(from, all.length ? T(all[0]) : from) : null;
    BloodCharts.timeline($('#chart-timeline'), {
      label: '投与と採血のタイミング', from: fromT, to: latest, panelH: printing ? 90 : 132,
      lanes, panels, guides,
      tip: (t) => {
        const d = L.toISO(t);
        const rows = txs.filter((x) => x.date === d).map((x) => '<div><i style="background:' + COLORS[L.catOf(x)] + '"></i>' + esc(L.productName(x)) + '　' +
          (x.units != null ? fmtN(x.units) + '単位' : '') + (x.ml != null ? '・' + fmtN(x.ml) + 'mL' : '') + '</div>');
        labs.filter((l) => l.date === d).forEach((l) => rows.push('<div><i style="background:' + COLORS.lab + '"></i>採血　' + labText(l) + '</div>'));
        acks.filter((a) => a.date === d).forEach((a) => rows.push('<div><i style="background:' + COLORS.fer + '"></i>フェリチン確認（値なし）' + (a.memo ? '　' + esc(a.memo) : '') + '</div>'));
        const c = cum.filter((x) => x.date <= d).pop();
        if (c) rows.push('<div class="muted">赤血球 累積 ' + fmt(c.cum, 0) + ' 単位</div>');
        return '<div class="d">' + esc(L.fmtDate(d)) + '</div>' + rows.join('');
      },
    });
  }
  $('#range').addEventListener('change', (e) => { db.range = e.target.value; save(); const p = cur(); if (p) renderChart(p); });
  let resizeTimer = null;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { const p = cur(); if (p) renderChart(p); }, 150); });

  // ---------- 印刷 ----------
  let printing = false;
  $('#btn-print').addEventListener('click', () => window.print());
  window.addEventListener('beforeprint', () => {
    $('#print-date').textContent = '印刷日 ' + L.fmtDate(todayISO());
    if (ledgerOpen) { renderLedger(); return; }
    const p = cur(); if (!p) return;
    printing = true;
    $('#chart-timeline').style.width = '1040px';   // 用紙の幅（A4横・余白10mm）で描き直す
    renderChart(p);
  });
  window.addEventListener('afterprint', () => {
    if (!printing) return;
    printing = false;
    $('#chart-timeline').style.width = '';
    const p = cur(); if (p) renderChart(p);
  });

  // ---------- 管理簿（全患者） ----------
  let ledgerOpen = false;
  const lg = { from: '', to: '', patientId: '', onlyMissing: false };
  function ledgerFilter() {
    return { from: lg.from, to: lg.to, patientId: lg.patientId, onlyMissing: lg.onlyMissing };
  }
  function renderLedger() {
    const sel = $('#ledger-patient');
    const pts = db.patients.filter((p) => p.txs.length).sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, 'ja'));
    if (lg.patientId && !pts.some((p) => p.id === lg.patientId)) lg.patientId = '';
    sel.innerHTML = '<option value="">すべての患者（' + pts.length + '名）</option>' +
      pts.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name + (p.pid ? '（' + p.pid + '）' : '')) + '</option>').join('');
    sel.value = lg.patientId;
    $('#ledger-missing').checked = lg.onlyMissing;
    const fac = $('#ledger-facility');
    if (document.activeElement !== fac) fac.value = db.facility || '';
    const rows = L.ledgerRows(db.patients, ledgerFilter());
    const all = L.ledgerRows(db.patients, Object.assign(ledgerFilter(), { onlyMissing: false }));
    const missN = all.filter((r) => r.missing.length).length;
    $('#ledger-warn').textContent = missN ? '入っていない項目がある行が ' + missN + ' 件あります（表の赤い「未記入」）。行の「開く」で患者の画面に移り、その投与を直せます。' : '';
    const p1 = lg.patientId ? db.patients.find((p) => p.id === lg.patientId) : null;
    $('#ledger-fac').textContent = db.facility ? '医療機関名：' + db.facility : '';
    $('#ledger-range').textContent = '期間：' + (lg.from || lg.to ? (lg.from ? L.fmtDate(lg.from) : '') + ' 〜 ' + (lg.to ? L.fmtDate(lg.to) : '') : 'すべて') +
      (p1 ? '　患者：' + p1.name : '') + (lg.onlyMissing ? '　（未記入のある行だけ）' : '');
    $('#ledger-count').textContent = rows.length + '件';
    $('#ledger-date').textContent = '印刷日 ' + L.fmtDate(todayISO());
    const miss = (s) => '<span class="miss">' + s + '</span>';
    $('#ledger-table tbody').innerHTML = rows.map((r, i) =>
      '<tr class="' + (r.missing.length ? 'lack' : '') + '">' +
      '<td class="num">' + (i + 1) + '</td>' +
      '<td class="date-cell">' + esc(L.fmtDate(r.date)) + '</td>' +
      '<td>' + esc(r.pid) + '</td>' +
      '<td class="nm">' + (r.name ? esc(r.name) : miss('未記入')) + '</td>' +
      '<td class="addr">' + (r.address ? esc(r.address) : miss('未記入')) + '</td>' +
      '<td>' + (r.product ? esc(r.product) : miss('未記入')) + '</td>' +
      '<td class="lot">' + (r.lots.length ? r.lots.map(esc).join('<br>') : miss('未記入')) + '</td>' +
      '<td class="num">' + fmtN(r.bags) + '</td>' +
      '<td class="num">' + (r.units != null ? fmtN(r.units) : '') + '</td>' +
      '<td class="num">' + (r.ml != null ? fmtN(r.ml) : '') + '</td>' +
      '<td class="memo">' + esc(r.memo) + '</td>' +
      '<td class="no-print"><button type="button" class="small" data-lg-open="' + esc(r.patient.id) + '" data-lg-tx="' + esc(r.tx.id) + '">開く</button></td></tr>'
    ).join('') || '<tr><td colspan="12" class="empty">' + (db.patients.some((p) => p.txs.length) ? 'この条件の投与はありません' : 'まだ投与の記録がありません') + '</td></tr>';
  }
  $('#btn-ledger').addEventListener('click', () => { ledgerOpen = !ledgerOpen; render(); window.scrollTo(0, 0); });
  $('#ledger-close').addEventListener('click', () => { ledgerOpen = false; render(); });
  [['#ledger-from', 'from'], ['#ledger-to', 'to']].forEach(([sel, k]) => {
    $(sel).addEventListener('change', () => {
      const v = $(sel).value.trim();
      const iso = v ? L.dateFromInput(v) : '';
      if (v && !iso) { $(sel).classList.add('bad'); return; }
      lg[k] = iso || '';
      setDate($(sel), lg[k]);
      renderLedger();
    });
  });
  $$('[data-lq]').forEach((b) => b.addEventListener('click', () => {
    const d = new Date(), y = d.getFullYear(), m = d.getMonth();
    const iso = (yy, mm, dd) => L.toISO(new Date(yy, mm, dd).getTime());
    const q = b.dataset.lq;
    if (q === 'month') { lg.from = iso(y, m, 1); lg.to = iso(y, m + 1, 0); }
    else if (q === 'last') { lg.from = iso(y, m - 1, 1); lg.to = iso(y, m, 0); }
    else if (q === 'year') { lg.from = iso(y, 0, 1); lg.to = iso(y, 11, 31); }
    else if (q === 'lastyear') { lg.from = iso(y - 1, 0, 1); lg.to = iso(y - 1, 11, 31); }
    else { lg.from = lg.to = ''; }
    setDate($('#ledger-from'), lg.from);
    setDate($('#ledger-to'), lg.to);
    renderLedger();
  }));
  $('#ledger-patient').addEventListener('change', (e) => { lg.patientId = e.target.value; renderLedger(); });
  $('#ledger-missing').addEventListener('change', (e) => { lg.onlyMissing = e.target.checked; renderLedger(); });
  $('#ledger-facility').addEventListener('input', (e) => { db.facility = e.target.value; save(); $('#ledger-fac').textContent = db.facility ? '医療機関名：' + db.facility : ''; });
  $('#ledger-table').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lg-open]'); if (!b) return;
    select(b.dataset.lgOpen);
    const ed = $('#tx-table [data-tx-edit="' + CSS.escape(b.dataset.lgTx) + '"]');
    if (ed) ed.click();
  });

  // ---------- 以前の帳簿（特定生物由来製品使用記録簿）の取込 ----------
  const nameKey = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, '');
  let imp = null;   // { file, blocks: [{ ...block, target, rows:[{...row, on, dup}] }] }
  function productOptions(sel) {
    return Object.keys(L.CATS).map((c) => '<optgroup label="' + esc(L.CATS[c].label) + '">' + L.PRODUCTS.filter((p) => p.cat === c).map((p) =>
      '<option value="' + esc(p.code) + '"' + (p.code === sel ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</optgroup>').join('');
  }
  function impTargets(b) {
    const k = nameKey(b.name);
    const regs = db.patients.filter((p) => k && nameKey(p.name) === k);
    const ms = master.list.filter((m) => k && nameKey(m.name) === k && !regs.some((p) => p.pid && p.pid === m.id));
    return regs.map((p) => ({ v: 'reg:' + p.id, label: '登録済みの ' + p.name + (p.pid ? '（' + p.pid + '）' : '（IDなし）') }))
      .concat(ms.map((m) => ({ v: 'm:' + master.list.indexOf(m), label: '患者マスタの ' + m.name + (m.id ? '（' + m.id + '）' : '') + 'として登録' })))
      .concat([{ v: 'new', label: '新しい患者として登録（マスタにいない）' }, { v: 'skip', label: 'この患者は取り込まない' }]);
  }
  function impTargetPatient(v) {
    return v && v.startsWith('reg:') ? db.patients.find((p) => p.id === v.slice(4)) : null;
  }
  function impDup(target, r) {
    const p = impTargetPatient(target);
    return !!(p && r.date && p.txs.some((t) => t.date === r.date && (L.splitLots(t.lot).join('、') === r.lot || (!r.lot && t.product === r.product))));
  }
  $('#ledger-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const blocks = [];
      wb.SheetNames.forEach((sn) => {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '', raw: true });
        L.parseLedgerSheet(rows, sn).forEach((b) => blocks.push(b));
      });
      if (!blocks.length) throw new Error('記録の行が見つかりませんでした。\n「使用年月日」「特定生物由来製品名称」「製造番号又は製造記号」の見出しの下に記録がある Excel を選んでください。');
      blocks.forEach((b) => {
        b.target = impTargets(b)[0].v;
        if (!b.name) b.target = 'skip';
        b.rows.forEach((r) => { r.dup = impDup(b.target, r); r.on = !!r.date && !!r.rawProduct && !r.dup; });
      });
      imp = { file: file.name, blocks };
      renderImp();
      $('#imp-dialog').showModal();
    } catch (err) {
      alert('帳簿を読み込めませんでした。\n' + err.message);
    }
  });
  function renderImp() {
    const n = imp.blocks.reduce((a, b) => a + b.rows.length, 0);
    $('#imp-sum').textContent = '「' + imp.file + '」から ' + imp.blocks.length + ' 名・' + n + ' 行を読みました。';
    $('#imp-body').innerHTML = imp.blocks.map((b, bi) => {
      const opts = impTargets(b).map((o) => '<option value="' + esc(o.v) + '"' + (o.v === b.target ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('');
      const off = b.target === 'skip';
      return '<section class="imp-block' + (off ? ' off' : '') + '" data-b="' + bi + '">' +
        '<div class="imp-head"><b>' + (b.name ? esc(b.name) : '<span class="miss">氏名なし</span>') + '</b>' +
        '<span class="hint">シート「' + esc(b.sheet) + '」' + (b.address ? '　住所：' + esc(b.address) : '　<span class="miss">住所なし</span>') + (b.other ? '　その他：' + esc(b.other) : '') + '</span>' +
        '<select data-imp-target>' + opts + '</select></div>' +
        (off ? '' : '<table class="list imp-table"><thead><tr><th><input type="checkbox" data-imp-all' + (b.rows.every((r) => r.on) ? ' checked' : '') + ' title="すべて"></th>' +
          '<th>帳簿の使用年月日</th><th>取り込む日付</th><th>帳簿の製品名称</th><th>製剤</th><th class="num">単位数</th><th>ロット番号</th><th>備考</th><th>注意</th></tr></thead><tbody>' +
          b.rows.map((r, ri) => {
            const pr = L.product(r.product);
            const warn = [].concat(r.errs, r.dateNote ? [r.dateNote] : [], r.dup ? ['同じ記録が登録済み'] : [],
              r.rawProduct && !r.sure ? ['製剤は推定できませんでした（その他として登録）'] : [],
              pr && pr.cat === 'rbc' && L.num(r.units) == null ? ['単位数を入れてください'] : [], !r.lot ? ['ロット番号なし'] : []);
            return '<tr data-r="' + ri + '" class="' + (r.on ? '' : 'skip') + '">' +
              '<td><input type="checkbox" data-imp-on' + (r.on ? ' checked' : '') + '></td>' +
              '<td class="raw">' + esc(r.rawDate) + '</td>' +
              '<td><input class="imp-date' + (r.date ? '' : ' bad') + '" data-imp-date value="' + esc(r.date ? L.fmtDate(r.date) : '') + '" placeholder="例: 2021/05/08"></td>' +
              '<td class="raw">' + esc(r.rawProduct) + '</td>' +
              '<td><select data-imp-prod>' + productOptions(r.product) + '</select>' + (pr && pr.units == null ? '<input data-imp-name value="' + esc(r.name) + '" placeholder="製剤名">' : '') + '</td>' +
              '<td class="num"><input class="imp-units" data-imp-units inputmode="decimal" value="' + esc(r.units == null ? '' : r.units) + '"></td>' +
              '<td class="lot">' + (r.lot ? esc(r.lot).replace(/、/g, '<br>') : '<span class="miss">なし</span>') + '</td>' +
              '<td>' + esc(r.memo) + '</td>' +
              '<td class="imp-warn">' + warn.map(esc).join('<br>') + '</td></tr>';
          }).join('') + '</tbody></table>') + '</section>';
    }).join('');
    const on = imp.blocks.filter((b) => b.target !== 'skip').reduce((a, b) => a + b.rows.filter((r) => r.on).length, 0);
    $('#imp-ok').textContent = 'チェックした ' + on + ' 行を取り込む';
    $('#imp-ok').disabled = !on;
  }
  $('#imp-body').addEventListener('change', (e) => {
    const sec = e.target.closest('[data-b]'); if (!sec) return;
    const b = imp.blocks[+sec.dataset.b];
    const tr = e.target.closest('tr[data-r]');
    const r = tr ? b.rows[+tr.dataset.r] : null;
    if (e.target.matches('[data-imp-target]')) {
      b.target = e.target.value;
      b.rows.forEach((x) => { const was = x.dup; x.dup = impDup(b.target, x); if (x.dup !== was) x.on = !!x.date && !x.dup; });
    } else if (e.target.matches('[data-imp-all]')) {
      b.rows.forEach((x) => { x.on = e.target.checked && !!x.date; });
    } else if (r && e.target.matches('[data-imp-on]')) {
      r.on = e.target.checked && !!r.date;
    } else if (r && e.target.matches('[data-imp-date]')) {
      const v = e.target.value.trim();
      r.date = L.ledgerDate(v, null).date;
      r.errs = r.errs.filter((x) => !/日付|年月日|年が/.test(x));
      if (!r.date) r.errs.push('使用年月日を読めません');
      r.dateNote = '';
      r.dup = impDup(b.target, r);
      r.on = !!r.date && !r.dup;
    } else if (r && e.target.matches('[data-imp-prod]')) {
      r.product = e.target.value;
      const pr = L.product(r.product);
      r.sure = true;
      if (pr && pr.units != null) { r.units = pr.units * Math.max(1, L.splitLots(r.lot).length); r.ml = pr.ml * Math.max(1, L.splitLots(r.lot).length); r.name = ''; }
      else { r.ml = null; if (!r.name) r.name = r.rawProduct; }
    } else if (r && e.target.matches('[data-imp-units]')) {
      r.units = L.num(e.target.value);
    } else if (r && e.target.matches('[data-imp-name]')) {
      r.name = e.target.value.trim();
    } else return;
    renderImp();
  });
  $('#imp-cancel').addEventListener('click', () => { $('#imp-dialog').close(); imp = null; });
  $('#imp-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!imp) return;
    let nTx = 0, nNew = 0, firstId = '';
    const now = new Date().toISOString();
    imp.blocks.forEach((b) => {
      if (b.target === 'skip') return;
      const rows = b.rows.filter((r) => r.on && r.date);
      if (!rows.length) return;
      let p = impTargetPatient(b.target);
      if (!p) {
        const m = b.target.startsWith('m:') ? master.list[+b.target.slice(2)] : null;
        p = normPatient(m ? { id: uid(), name: m.name, pid: m.id, kana: m.kana, birth: m.birth, sex: m.sex, address: m.address || b.address, createdAt: now }
          : { id: uid(), name: b.name, address: b.address, createdAt: now });
        db.patients.push(p);
        nNew++;
      }
      if (!p.address && b.address) p.address = b.address;
      if (b.other && !String(p.note || '').includes(b.other)) p.note = [p.note, 'その他（帳簿）：' + b.other].filter(Boolean).join('　');
      rows.forEach((r) => {
        const pr = L.product(r.product) || L.product('other');
        const lots = L.splitLots(r.lot);
        const bags = Math.max(1, lots.length);
        let units = L.num(r.units), ml = r.ml;
        if (pr.units != null) { const d = L.defaults(pr.code, bags); if (units == null) units = d.units; if (ml == null) ml = d.ml; }
        p.txs.push({ id: uid(), date: r.date, product: pr.code, cat: pr.cat, name: pr.units == null ? (r.name || r.rawProduct) : '', bags, units: units == null ? null : units,
          ml: ml == null ? null : ml, lot: lots.join('、'), addr: b.address || p.address || '', memo: r.memo, createdAt: now, importedFrom: imp.file });
        nTx++;
      });
      if (!firstId) firstId = p.id;
    });
    save();
    $('#imp-dialog').close();
    imp = null;
    if (firstId && !db.selectedId) db.selectedId = firstId;
    render();
    alert('帳簿から投与 ' + nTx + ' 件を取り込みました。' + (nNew ? '\n新しく登録した患者：' + nNew + ' 名' : '') +
      '\n\n「管理簿（全患者）」で、取り込んだ記録を確認できます。');
  });

  // ---------- 全体 ----------
  function renderData(p) {
    const st = L.ferritinStatus(p);
    renderAddrHint(p);
    renderBanner(p, st);
    renderSummary(p, st);
    renderTxs(p);
    renderLabs(p);
    preLab();
    renderFavs();
    renderCal(p);
    syncLt();
    $('#range').value = db.range;
    renderChart(p);
  }
  function render() {
    renderMaster();
    renderPatients();
    const p = cur();
    $('#ledger-view').hidden = !ledgerOpen;
    document.body.classList.toggle('ledger-mode', ledgerOpen);
    $('#btn-ledger').classList.toggle('on', ledgerOpen);
    $('#btn-print').textContent = ledgerOpen ? '管理簿を印刷' : 'この患者を印刷';
    if (ledgerOpen) {
      $('#empty-main').hidden = true;
      $('#patient-view').hidden = true;
      $('#btn-print').disabled = false;
      renderLedger();
      return;
    }
    $('#empty-main').hidden = !!p;
    $('#patient-view').hidden = !p;
    $('#btn-print').disabled = !p;
    $('#empty-main').textContent = !master.list.length && !db.patients.length
      ? '左の「患者マスタ取込（Excel）」で患者マスタを取り込み、検索欄から患者を選んでください。マスタにない患者は「＋ マスタにない患者を登録」から登録できます。'
      : '左の検索欄に患者の氏名・ID・ふりがなを入れて選んでください（登録済みの患者はリストから選べます）。';
    if (!p) return;
    $$('[data-p]').forEach((inp) => {
      if (document.activeElement === inp) return;
      const v = p[inp.dataset.p] || '';
      inp.value = inp.dataset.kind === 'date' ? (v ? L.fmtDate(v) : '') : v;
    });
    renderData(p);
  }

  // 別のタブ・画面で変更されたら読み込み直す
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) { db = load(); render(); }
    if (e.key === MASTER_KEY) { master = loadMaster(); render(); }
  });

  resetLabForm();
  resetTxForm();
  render();
})();
