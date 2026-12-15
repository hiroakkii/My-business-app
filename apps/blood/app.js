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
    };
  }
  function normPatient(p) {
    return Object.assign({ id: uid(), name: '', pid: '', kana: '', birth: '', sex: '', note: '', cumSince: '', txs: [], labs: [], acks: [] }, p, {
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
    db.selectedId = id;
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
  // まとめ画面の「退院・死亡などのまとめて処理」用（確認はまとめ画面で行う）
  window.PortalDischarge = {
    action: '患者を削除（投与・採血の記録も削除）',
    list() {
      if (!master.list.length) return [];
      return db.patients.filter((p) => !L.findInMaster(p, master.list))
        .map((p) => ({ key: p.id, pid: p.pid, name: p.name, detail: '投与 ' + p.txs.length + '件・採血 ' + p.labs.length + '件' }));
    },
    apply(keys, kind) {
      if (kind === 'leave') return '退院の患者は、そのまま残しました';
      const before = db.patients.length;
      db.patients = db.patients.filter((p) => !keys.includes(p.id));
      if (keys.includes(db.selectedId)) db.selectedId = '';
      save(); render();
      return (before - db.patients.length) + '名を削除しました';
    },
  };
  $('#btn-delete-patient').addEventListener('click', () => {
    const p = cur(); if (!p) return;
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
      card('最新の Plt', plt ? fmtN(plt.plt) + ' <small>×10⁴/μL</small>' : '－', plt ? esc(L.fmtDate(plt.date)) : '') +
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
      v[k] = L.num(t);
      if (t && !(v[k] >= 0)) { msg($('#lab-msg'), name + 'を数字で入力してください。', true); labForm[k].focus(); return; }
    }
    if (v.hb == null && v.plt == null && v.ferritin == null) { msg($('#lab-msg'), 'Hb・Plt・フェリチンのどれかを入力してください。', true); return; }
    if (v.hb != null && (v.hb < 2 || v.hb > 25) && !confirm('Hb ' + v.hb + ' g/dL で登録しますか？（単位: g/dL）')) return;
    if (v.plt != null && v.plt > 200 && !confirm('Plt ' + v.plt + ' ×10⁴/μL で登録しますか？\n（「万/μL」で入れます。例: 2.5万 → 2.5）')) return;
    const rec = { date, hb: v.hb, plt: v.plt, ferritin: v.ferritin, memo: labForm.memo.value.trim() };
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

  // ---------- 投与の入力 ----------
  const txForm = $('#tx-form');
  txForm.product.innerHTML = '<option value="">（選んでください）</option>' + Object.keys(L.CATS).map((c) =>
    '<optgroup label="' + esc(L.CATS[c].label) + '">' + L.PRODUCTS.filter((p) => p.cat === c).map((p) =>
      '<option value="' + esc(p.code) + '">' + esc(p.name) + (p.units != null ? '（' + p.code + '）' : '') + '</option>').join('') + '</optgroup>').join('');
  function resetTxForm() {
    const keep = txForm.product.value;
    txForm.reset();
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
    return [l.hb != null ? 'Hb ' + fmt(l.hb, 1) : '', l.plt != null ? 'Plt ' + fmtN(l.plt) : '', l.ferritin != null ? 'フェリチン ' + fmtN(l.ferritin) : ''].filter(Boolean).map(esc).join('　');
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
    const rec = { date, product: pr.code, cat: pr.cat, name: pr.units == null ? name : '', bags, units, ml, memo: txForm.memo.value.trim() };
    const before = L.ferritinStatus(p);
    const id = txForm.id.value;
    if (id) {
      const t = p.txs.find((x) => x.id === id);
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
    if (after.warn && (!before.warn || after.level > before.level)) {
      alert('赤血球製剤の累積が ' + after.limit + ' 単位を超えました（累積 ' + fmt(after.total, 0) + ' 単位）。\nフェリチンを確認してください。\n\n' +
        L.fmtDate(after.crossDate) + ' 以降の採血でフェリチンを入れると、この知らせは消えます。');
    }
  });
  $('#tx-cancel').addEventListener('click', () => { resetTxForm(); msg($('#tx-msg'), ''); });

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
        '<td class="num">' + fmtN(t.bags) + '</td><td class="num"><b>' + (t.units != null ? fmtN(t.units) : '－') + '</b></td>' +
        '<td class="num">' + (t.ml != null ? fmtN(t.ml) : '－') + '</td>' +
        '<td class="num">' + (cv != null ? '<b' + (over ? ' class="over" title="ここで ' + Math.floor((cv - 0.0001) / st.step) * st.step + ' 単位を超えました"' : '') + '>' + fmt(cv, 0) + '</b>' : '<span class="muted">' + (c === 'rbc' ? '数え始め前' : '') + '</span>') + '</td>' +
        '<td class="pre">' + (l ? esc(L.fmtDate(l.date)) + (l.date === t.date ? '（同日）' : '') + '<br>' + labText(l) : '<span class="muted">なし</span>') + '</td>' +
        '<td>' + esc(t.memo || '') + '</td>' +
        '<td class="no-print"><div class="ops"><button type="button" class="small" data-tx-edit="' + esc(t.id) + '">編集</button><button type="button" class="small danger" data-tx-del="' + esc(t.id) + '">削除</button></div></td></tr>';
    }).join('') || '<tr><td colspan="9" class="empty">まだ投与の記録がありません</td></tr>';
    $('#tx-total').textContent = p.txs.length ? p.txs.length + '件' : '';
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
          ? '<td class="num">' + (r.hb != null ? fmt(r.hb, 1) : '－') + '</td><td class="num">' + (r.plt != null ? fmtN(r.plt) : '－') + '</td>' +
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
      ['hb', 'plt', 'ferritin'].forEach((k) => { labForm[k].value = r[k] != null ? r[k] : ''; });
      labForm.memo.value = r.memo || '';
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
    const p = cur(); if (!p) return;
    printing = true;
    $('#chart-timeline').style.width = '1040px';   // 用紙の幅（A4横・余白10mm）で描き直す
    renderChart(p);
  });
  window.addEventListener('afterprint', () => {
    printing = false;
    $('#chart-timeline').style.width = '';
    const p = cur(); if (p) renderChart(p);
  });

  // ---------- 全体 ----------
  function renderData(p) {
    const st = L.ferritinStatus(p);
    renderBanner(p, st);
    renderSummary(p, st);
    renderTxs(p);
    renderLabs(p);
    preLab();
    $('#range').value = db.range;
    renderChart(p);
  }
  function render() {
    renderMaster();
    renderPatients();
    const p = cur();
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
