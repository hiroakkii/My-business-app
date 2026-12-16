/* 在宅 抗菌薬・解熱鎮痛薬 在庫管理 */
(function () {
  'use strict';

  const L = window.StockLogic;
  const STORAGE_KEY = 'abx-stock-control-v1';
  const CATEGORIES = ['抗菌薬', '解熱鎮痛薬', '麻薬'];

  const DEFAULT_SETTINGS = {
    memoTitle: '処方メモ（お守り薬）',
    doctors: [],
  };

  // ---------- データ保存 ----------
  let db = load();

  function load() {
    let data = null;
    try {
      data = JSON.parse(localStorage.getItem(STORAGE_KEY));
    } catch (e) {
      data = null;
    }
    data = data || {};
    const saved = data.settings || {};
    if (saved.memoTitle === '処方メモ（在庫薬使用）') delete saved.memoTitle; // 旧初期値は新しい表題に置き換える
    return {
      drugs: data.drugs || [],
      patients: data.patients || [],
      stocks: data.stocks || [],
      usages: data.usages || [],
      settings: Object.assign({}, DEFAULT_SETTINGS, saved),
      nextUsageNo: data.nextUsageNo || 1,
      favSets: Array.isArray(data.favSets) ? data.favSets : [], // お気に入りセット [{id, name, drugName, quantity, unit, usage, note}]
    };
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch (e) {
      alert('データを保存できませんでした。ブラウザの設定（保存領域）をご確認ください。\n' + e.message);
    }
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // ---------- 共通 ----------
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function today() {
    return L.parseDate(new Date());
  }

  function fmtISO(iso) {
    const d = L.parseDate(iso || '');
    return d ? L.formatDate(d) : '';
  }

  function formData(form) {
    const o = {};
    new FormData(form).forEach((v, k) => { o[k] = typeof v === 'string' ? v.trim() : v; });
    return o;
  }

  function fillForm(form, obj) {
    $$('input, select, textarea', form).forEach((el) => {
      if (!el.name || !(el.name in obj)) return;
      if (el.type === 'checkbox') el.checked = !!obj[el.name];
      else el.value = obj[el.name] == null ? '' : obj[el.name];
    });
  }

  function findDrug(name) {
    return db.drugs.find((d) => d.name === name);
  }

  // 実際の使用期限があればそれを優先し、無ければ処方日＋製造からの有効期限で判定する
  function judge(prescribedDate, expiryMonths, actualExpiry) {
    const p = L.parseDate(prescribedDate || '');
    const ym = L.parseYearMonth(actualExpiry || '');
    let t;
    if (ym) t = L.actualThresholds(ym);
    else if (p && expiryMonths) t = L.thresholds(p, expiryMonths);
    else return null;
    return {
      status: L.statusByThresholds(t, today()),
      yellow: t.yellow,
      red: t.red,
      actual: !!ym,
      elapsed: p ? L.elapsedText(p, today()) : '',
    };
  }

  // 使用開始指示済みで、処方メモが未発行の使用記録（あれば）
  function pendingUsage(s) {
    return db.usages.find((u) => u.stockId === s.id && u.kind !== 'removed' && !u.memoIssued) || null;
  }

  function latestUsage(s) {
    const list = db.usages.filter((u) => u.stockId === s.id && u.kind !== 'removed');
    return list.length ? list[list.length - 1] : null;
  }

  function stockStatus(s) {
    return judge(s.prescribedDate, s.expiryMonths, s.actualExpiry);
  }

  function expiryLabel(s) {
    const ym = L.parseYearMonth(s.actualExpiry || '');
    return (ym ? '<b>' + ym.y + '年' + ym.m + '月まで</b><br><small>実際の期限</small>' : '') +
      (ym && s.expiryMonths ? '<br>' : '') +
      (s.expiryMonths ? (ym ? '<small>製造から ' + L.monthsText(s.expiryMonths) + '</small>' : L.monthsText(s.expiryMonths)) : '');
  }

  const STATUS_LABEL = { green: '期限内', yellow: '黄', red: '赤' };

  function downloadBlob(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  // ---------- タブ ----------
  function showTab(name) {
    $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    $$('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
    render();
  }

  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (b) showTab(b.dataset.tab);
  });

  // お守り薬一覧の「指示未記載」から、使用記録を指示未記載で絞り込んで開く
  $('#stock-summary').addEventListener('click', (e) => {
    if (e.target.closest('#stock-orphan-chip')) { openOrphans(); return; }
    if (!e.target.closest('#stock-waiting-chip')) return;
    $('#usage-filter-memo').value = 'waiting';
    $('#usage-filter-doctor').value = '';
    $('#usage-sort').value = 'waiting';
    showTab('usage');
  });

  // ---------- 入力補助 (datalist) ----------
  function renderDatalists() {
    $('#dl-drugs').innerHTML = db.drugs.map((d) =>
      '<option value="' + esc(d.name) + '">' + esc(d.category + (d.spec ? ' ' + d.spec : '') + ' / 有効期限 ' + L.monthsText(d.expiryMonths)) + '</option>'
    ).join('');
    $('#dl-doctors').innerHTML = db.settings.doctors.map((n) => '<option value="' + esc(n) + '">').join('');
    // 患者マスタ（ID・カナを補足表示）＋ これまでに在庫登録した患者名
    const known = new Set(db.patients.map((p) => p.name));
    const others = Array.from(new Set(db.stocks.map((s) => s.patientName).filter((n) => n && !known.has(n)))).sort();
    $('#dl-patients').innerHTML =
      db.patients.map((p) => '<option value="' + esc(p.name) + '">' + esc([p.id, p.kana].filter(Boolean).join(' ')) + '</option>').join('') +
      others.map((n) => '<option value="' + esc(n) + '">').join('');
  }

  // ---------- 在庫一覧 ----------
  // 見出しを押したときの並べ替え（key が空なら元の並び）。dir: 1=昇順(▲) / -1=降順(▼)
  const stockSort = { key: '', dir: 1 };

  // 患者マスタのふりがな（ID、無ければ氏名で探す）
  function patientKana(s) {
    const p = (s.patientId && db.patients.find((x) => x.id === s.patientId)) ||
      db.patients.find((x) => x.name === s.patientName);
    return (p && p.kana) || '';
  }

  // 患者名の並べ替えには、患者マスタのふりがなを使う（無ければ氏名）
  function patientSortKey(s) {
    return patientKana(s) || s.patientName || '';
  }

  function stockSortValue(r, key) {
    const { s, info, pending } = r;
    switch (key) {
      case 'status': return pending ? 0 : s.state !== '在庫' ? 5 : !info ? 4 : { red: 1, yellow: 2, green: 3 }[info.status];
      case 'patient': return patientSortKey(s);
      case 'drug': return s.drugName || '';
      case 'qty': { const n = parseFloat(s.quantity); return isNaN(n) ? null : n; }
      case 'prescribed': return s.prescribedDate || null;
      case 'expiry': return info ? info.red.getTime() : null;
      case 'yellow': return info ? info.yellow.getTime() : null;
      case 'prescriber': return s.prescriber || '';
    }
    return null;
  }

  function compareBy(key, dir) {
    return (a, b) => {
      const x = stockSortValue(a, key), y = stockSortValue(b, key);
      // 値の無いもの（期限が未入力など）は、どちらの向きでも最後にする
      const ex = x == null || x === '', ey = y == null || y === '';
      if (ex || ey) return ex === ey ? 0 : ex ? 1 : -1;
      const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'ja');
      return c * dir;
    };
  }

  function renderStockSortMarks() {
    $$('#stock-table th[data-sort]').forEach((th) => {
      const on = th.dataset.sort === stockSort.key;
      th.classList.toggle('sort-asc', on && stockSort.dir === 1);
      th.classList.toggle('sort-desc', on && stockSort.dir === -1);
      th.setAttribute('aria-sort', on ? (stockSort.dir === 1 ? 'ascending' : 'descending') : 'none');
    });
  }

  $('#stock-table thead').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (!th) return;
    const key = th.dataset.sort;
    // 1回目 ▲ → 2回目 ▼ → 3回目 元の並び
    if (stockSort.key !== key) { stockSort.key = key; stockSort.dir = 1; }
    else if (stockSort.dir === 1) stockSort.dir = -1;
    else stockSort.key = '';
    renderStock();
  });

  function renderStock() {
    const q = $('#stock-search').value.trim();
    const cat = $('#stock-filter-category').value;
    const st = $('#stock-filter-status').value;
    const showClosed = $('#stock-show-closed').checked;
    const order = { red: 0, yellow: 1, green: 2 };

    // 元の並び: メモ未発行 → お守り薬 → 赤 → 黄 → 期限内 → 患者名 → 処方日
    const standard = (a, b) =>
      (b.pending ? 1 : 0) - (a.pending ? 1 : 0) ||
      (a.s.state === '在庫' ? 0 : 1) - (b.s.state === '在庫' ? 0 : 1) ||
      (order[a.info && a.info.status] ?? 3) - (order[b.info && b.info.status] ?? 3) ||
      a.s.patientName.localeCompare(b.s.patientName, 'ja') ||
      a.s.prescribedDate.localeCompare(b.s.prescribedDate);
    const byColumn = stockSort.key ? compareBy(stockSort.key, stockSort.dir) : null;

    const rows = db.stocks
      .map((s) => ({ s: s, info: stockStatus(s), pending: pendingUsage(s) }))
      .filter(({ s, info, pending }) => {
        if (!showClosed && s.state !== '在庫' && !pending) return false;
        if (cat && s.category !== cat) return false;
        if (st && (!info || info.status !== st)) return false;
        // 患者名・ふりがな（患者マスタ）・患者ID・薬剤名で検索。ひらがな／カタカナ、全角／半角の違いは無視
        if (q && !L.matchesQuery([s.patientName, patientKana(s), s.patientId, s.drugName], q)) return false;
        return true;
      })
      .sort((a, b) => (byColumn && byColumn(a, b)) || standard(a, b));
    renderStockSortMarks();

    const active = db.stocks.filter((s) => s.state === '在庫').map(stockStatus).filter(Boolean);
    const pendingCount = db.stocks.filter((s) => pendingUsage(s)).length;
    const waitingCount = db.usages.filter((u) => L.memoState(u) === 'waiting').length;
    const orphanCount = L.stocksMissingFromMaster(db.stocks, db.patients).length;
    const count = (k) => active.filter((i) => i.status === k).length;
    $('#stock-summary').innerHTML =
      'お守り薬 <b>' + active.length + '</b> 件　' +
      '<span class="chip red">赤 ' + count('red') + '</span>' +
      '<span class="chip yellow">黄 ' + count('yellow') + '</span>' +
      '<span class="chip green">期限内 ' + count('green') + '</span>' +
      (pendingCount ? '　<span class="chip red">処方メモ未発行 ' + pendingCount + '</span>' : '') +
      (waitingCount ? '　<button type="button" class="chip red link" id="stock-waiting-chip" title="使用記録を、指示未記載で絞り込んで開きます">処方メモの指示未記載 ' + waitingCount + '</button>' : '') +
      (orphanCount ? '　<button type="button" class="chip yellow link" id="stock-orphan-chip" title="死亡・退院などで患者マスタから外れた患者のお守り薬を一覧にします">患者マスタにない患者 ' + orphanCount + '件</button>' : '');

    $('#stock-table tbody').innerHTML = rows.map(({ s, info, pending }) => {
      const cls = pending ? 'row-pending' : s.state !== '在庫' ? 'row-closed' : info ? 'row-' + info.status : '';
      const statusCell = pending
        ? '<span class="chip red">メモ未発行</span><br><small>使用開始 ' + fmtISO(pending.startDate) + '</small>'
        : s.state !== '在庫'
          ? esc(s.state)
          : info ? '<span class="chip ' + info.status + '">' + STATUS_LABEL[info.status] + '</span>' : '-';
      const ops = pending
        ? '<button data-act="memo" data-id="' + s.id + '" class="primary small">処方メモ発行</button>' +
          '<button data-act="edit-use" data-id="' + s.id + '" class="small">使用開始を編集</button>' +
          '<button data-act="cancel-use" data-id="' + s.id + '" class="small danger">使用開始を取り消す</button>'
        : s.state === '在庫'
        ? (s.category === '抗菌薬' ? '<button data-act="use" data-id="' + s.id + '" class="primary small">使用開始指示</button>' : '') +
          '<button data-act="edit" data-id="' + s.id + '" class="small">編集</button>' +
          '<button data-act="discard" data-id="' + s.id + '" class="small">廃棄</button>'
        : (latestUsage(s) && s.state === '使用済'
          ? '<button data-act="cancel-use" data-id="' + s.id + '" class="small danger">使用開始を取り消す</button>'
          : '<button data-act="restore" data-id="' + s.id + '" class="small">お守り薬に戻す</button>') +
          '<button data-act="delete" data-id="' + s.id + '" class="small danger">削除</button>';
      return '<tr class="' + cls + '">' +
        '<td>' + statusCell + '</td>' +
        '<td>' + esc(s.patientName) + (s.patientId ? '<br><small>' + esc(s.patientId) + '</small>' : '') + '</td>' +
        '<td>' + esc(s.drugName) + '<br><small>' + esc(s.category) + '</small>' + (L.hasRx(s) ? '<br><small class="usage">' + esc(L.rxText(s)) + '</small>' : s.usage ? '<br><small class="usage">用法: ' + esc(s.usage) + '</small>' : '') + '</td>' +
        '<td class="num">' + esc(s.quantity) + esc(s.unit) + '</td>' +
        '<td>' + fmtISO(s.prescribedDate) + (info ? '<br><small>' + esc(info.elapsed) + '</small>' : '') + '</td>' +
        '<td>' + expiryLabel(s) + '</td>' +
        '<td>' + (info ? '<span class="dot yellow"></span>' + L.formatDate(info.yellow) + '<br><span class="dot red"></span>' + L.formatDate(info.red) : '') + '</td>' +
        '<td>' + esc(s.prescriber) + '</td>' +
        '<td><div class="ops">' + ops + '</div></td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="9" class="empty">該当するお守り薬はありません</td></tr>';
  }

  ['#stock-search', '#stock-filter-category', '#stock-filter-status', '#stock-show-closed'].forEach((sel) =>
    $(sel).addEventListener('input', renderStock));

  $('#stock-table').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const s = db.stocks.find((x) => x.id === b.dataset.id);
    if (!s) return;
    switch (b.dataset.act) {
      case 'use': openUseDialog(s); break;
      case 'memo': openMemo([pendingUsage(s)]); break;
      case 'edit-use': openUseDialog(null, pendingUsage(s)); break;
      case 'cancel-use': {
        const u = latestUsage(s);
        if (!u) break;
        const msg = s.patientName + ' の「' + s.drugName + '」の使用開始指示（使用開始日 ' + fmtISO(u.startDate) + '）を取り消します。\n' +
          '使用記録No.' + u.no + ' は削除され、お守り薬は一覧に戻ります。' +
          (u.memoIssued ? '\n※ 処方メモは発行済みです。' : '') + '\nよろしいですか？';
        if (!confirm(msg)) break;
        db.usages = db.usages.filter((x) => x !== u);
        if (s.state === '使用済') s.state = '在庫';
        save(); render();
        break;
      }
      case 'edit': editStock(s); break;
      case 'discard':
        if (confirm(s.patientName + ' の「' + s.drugName + '」を廃棄済にしますか？')) {
          s.state = '廃棄'; save(); render();
        }
        break;
      case 'restore': s.state = '在庫'; save(); render(); break;
      case 'delete':
        if (confirm('このお守り薬のデータを削除します。よろしいですか？（使用記録は残ります）')) {
          db.stocks = db.stocks.filter((x) => x !== s); save(); render();
        }
        break;
    }
  });

  // ---------- お守り薬登録 ----------
  const stockForm = $('#stock-form');
  const rowsBox = $('#drug-rows');
  let editingId = '';

  function categoryOptions() {
    return CATEGORIES.map((c) => '<option>' + c + '</option>').join('');
  }

  function addDrugRow(values) {
    const v = values || {};
    const row = document.createElement('div');
    row.className = 'drug-row';
    row.innerHTML =
      '<div class="drug-row-head"><b class="drug-no"></b><span class="drug-row-ops">' +
        '<button type="button" class="small" data-act="fav-from-row" title="この薬剤・数量・単位・用法・備考をお気に入りセットに登録します">☆ お気に入りに登録</button> ' +
        '<button type="button" class="small danger" data-act="remove-row">この薬剤を削除</button></span></div>' +
      '<div class="form drug-row-body">' +
      '<label>薬剤名 <span class="req">*</span><input data-f="drugName" list="dl-drugs" required placeholder="薬剤マスタから入力補助されます"><small class="hint" data-r="hint"></small><div class="warn" data-r="warn"></div></label>' +
      '<label>区分 <span class="req">*</span><select data-f="category" required>' + categoryOptions() + '</select></label>' +
      '<div class="wide rx-line"><table class="rx-in"><thead><tr><th>量</th><th>用法</th><th>服用時点・使い方</th><th>日数</th><th>回分</th></tr></thead><tbody><tr>' +
        '<td><input data-f="qty" class="w-xs" placeholder="例: 3C"></td><td><input data-f="usage" class="w-xs" placeholder="3×1"></td>' +
        '<td><input data-f="timing" placeholder="毎食前・発熱時 など"></td><td><input data-f="days" class="w-xs num" inputmode="numeric" placeholder="日"></td>' +
        '<td><input data-f="times" class="w-xs num" inputmode="numeric" placeholder="回"></td></tr></tbody></table>' +
        '<input data-f="rxpaste" class="rx-paste" placeholder="まとめて貼り付け（例: アモキシシリンカプセル［Tab］3C［Tab］3×1［Tab］毎食前［Tab］5日間）"></div>' +
      '<label>数量（在庫の数）<span class="inline"><input data-f="quantity" type="number" min="0" step="any"><input data-f="unit" class="unit" placeholder="T"></span>' +
        '<small class="hint" data-r="qcheck">日数があれば 量（1日量）×日数、回分があれば 量（1回量）×回分 が自動で入ります。</small></label>' +
      '<label>有効期限（製造から）<span class="inline">' +
        '<input data-f="expiryYears" type="number" min="0" step="1" class="short"> 年 ' +
        '<input data-f="expiryMonthsRest" type="number" min="0" max="11" step="1" class="short"> ヶ月</span>' +
        '<small class="hint">薬剤マスタの値が自動で入ります。個別に変更も可能です。</small></label>' +
      '<label>実際の使用期限（任意）<input data-f="actualExpiry" type="month">' +
        '<small class="hint">薬局等で確認できた場合のみ。「2027年10月まで」なら 2027年10月 と入力（月末まで有効として判定）。入力すると製造からの期限より優先され、期限まで1年未満で黄色、期限を超えると赤色になります。</small></label>' +
      '<label class="wide">備考<input data-f="note"></label>' +
      '<div class="preview wide" data-r="preview"></div>' +
      '</div>';
    rowsBox.appendChild(row);
    const f = (n) => $('[data-f=' + n + ']', row);
    f('drugName').value = v.drugName || '';
    f('category').value = v.category || CATEGORIES[0];
    f('quantity').value = v.quantity || '';
    f('unit').value = v.unit || '';
    ['qty', 'usage', 'timing', 'days', 'times'].forEach((k) => { f(k).value = v[k] == null ? '' : v[k]; });
    f('note').value = v.note || '';
    // 数量が計算と違う（手で入れた）なら、量・日数を変えても数量は変えない
    row.dataset.qmanual = v.quantity !== undefined && v.quantity !== '' && L.quantityCheck(v) !== 'ok' ? '1' : '';
    updateQCheck(row);
    f('actualExpiry').value = v.actualExpiry || '';
    f('expiryYears').value = v.expiryMonths ? Math.floor(v.expiryMonths / 12) : '';
    f('expiryMonthsRest').value = v.expiryMonths ? v.expiryMonths % 12 : '';
    renumberRows();
    updateRowPreview(row);
    updateRowWarn(row);
    return row;
  }

  // マスタの有効期限を確認していない薬剤を選んだら警告し、薬剤マスタへ誘導する
  function updateRowWarn(row) {
    const d = editingId ? null : findDrug($('[data-f=drugName]', row).value);
    const el = $('[data-r=warn]', row);
    el.innerHTML = d && !d.verified
      ? '⚠ この薬剤の有効期限は<b>未確認</b>です（マスタの設定: ' + L.monthsText(d.expiryMonths) + '）。' +
        '実際の有効期限を確認し、薬剤マスタで「確認済みにする」を押してください。<br>' +
        '<a href="#" data-act="open-master" data-name="' + esc(d.name) + '">薬剤マスタで確認する →</a>'
      : '';
  }

  function renumberRows() {
    const rows = $$('.drug-row', rowsBox);
    rows.forEach((r, i) => {
      $('.drug-no', r).textContent = '薬剤 ' + (i + 1);
      $('[data-act=remove-row]', r).style.display = rows.length > 1 && !editingId ? '' : 'none';
    });
    $('#drug-add-wrap').style.display = editingId ? 'none' : '';
    $('#fav-bar').style.display = editingId ? 'none' : '';
  }

  // ---------- お気に入りセット ----------
  function renderFavButtons() {
    $('#fav-buttons').innerHTML = db.favSets.map((s) =>
      '<button type="button" data-fav="' + esc(s.id) + '" title="' + esc(L.favSetDetail(s) + (s.usage && !L.hasRx(s) ? ' 用法: ' + s.usage : '') + (s.note ? '（' + s.note + '）' : '')) + '">' + esc(L.favSetLabel(s)) + '</button>'
    ).join('') || '<span class="empty">まだ登録されていません。各薬剤の「☆ お気に入りに登録」か、設定タブで登録できます。</span>';
  }

  // セットの内容を、空いている薬剤欄（無ければ新しい欄）に入れる
  function applyFavSet(s) {
    let row = $$('.drug-row', rowsBox).find((r) => !$('[data-f=drugName]', r).value.trim());
    if (!row) row = addDrugRow();
    const f = (n) => $('[data-f=' + n + ']', row);
    f('drugName').value = s.drugName || '';
    // 区分・有効期限・単位を薬剤マスタから入れる（薬剤欄の input の処理）
    f('drugName').dispatchEvent(new Event('input', { bubbles: true }));
    ['qty', 'usage', 'timing', 'days', 'times'].forEach((k) => { f(k).value = s[k] == null ? '' : s[k]; });
    f('quantity').value = s.quantity || '';
    if (s.unit) f('unit').value = s.unit;
    row.dataset.qmanual = '';
    autoQuantity(row);
    f('note').value = s.note || '';
    updateRowPreview(row);
    row.classList.add('fav-flash');
    setTimeout(() => row.classList.remove('fav-flash'), 900);
  }

  $('#fav-buttons').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-fav]');
    if (!b) return;
    const s = db.favSets.find((x) => x.id === b.dataset.fav);
    if (s) applyFavSet(s);
  });

  const favForm = $('#fav-form');

  function renderFavList() {
    const n = db.favSets.length;
    $('#fav-list').innerHTML = db.favSets.map((s, i) =>
      '<li><span>' + esc(L.favSetLabel(s)) + (s.name ? '<small>' + esc(L.favSetDetail(s)) + '</small>' : '') +
        (s.usage && !L.hasRx(s) ? '<small>用法: ' + esc(s.usage) + '</small>' : '') +
        (s.note ? '<small>備考: ' + esc(s.note) + '</small>' : '') + '</span><span class="fav-ops">' +
        '<button type="button" class="small" data-fact="up" data-i="' + i + '"' + (i === 0 ? ' disabled' : '') + ' title="前へ">↑</button>' +
        '<button type="button" class="small" data-fact="down" data-i="' + i + '"' + (i === n - 1 ? ' disabled' : '') + ' title="後ろへ">↓</button>' +
        '<button type="button" class="small" data-fact="edit" data-i="' + i + '">編集</button>' +
        '<button type="button" class="small danger" data-fact="delete" data-i="' + i + '">削除</button></span></li>'
    ).join('') || '<li class="empty">登録されていません</li>';
  }

  function resetFavForm() {
    favForm.reset();
    favForm.id.value = '';
    $('#fav-save').textContent = 'セットを追加';
    $('#fav-cancel').hidden = true;
  }

  favForm.drugName.addEventListener('input', () => {
    const d = findDrug(favForm.drugName.value);
    if (d) favForm.unit.value = L.unitOfDrug(d);
  });

  favForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData(favForm);
    if (!f.drugName) return;
    const rec = { name: f.name, drugName: f.drugName, qty: f.qty, usage: f.usage, timing: f.timing, days: f.days, times: f.times, quantity: f.quantity, unit: f.unit, note: f.note };
    const c = L.calcQuantity(rec);
    if (c && !rec.quantity) { rec.quantity = String(c.n); rec.unit = rec.unit || L.abbrUnit(c.unit); }
    const cur = f.id && db.favSets.find((x) => x.id === f.id);
    if (cur) Object.assign(cur, rec);
    else db.favSets.push(Object.assign({ id: uid() }, rec));
    save();
    resetFavForm();
    render();
  });

  $('#fav-cancel').addEventListener('click', resetFavForm);

  $('#fav-list').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-fact]');
    if (!b) return;
    const i = Number(b.dataset.i);
    const s = db.favSets[i];
    if (!s) return;
    if (b.dataset.fact === 'edit') {
      favForm.reset();
      fillForm(favForm, s);
      $('#fav-save').textContent = '変更を保存';
      $('#fav-cancel').hidden = false;
      favForm.drugName.focus();
      return;
    }
    if (b.dataset.fact === 'delete') {
      if (!confirm('お気に入りセット「' + L.favSetLabel(s) + '」を削除しますか？（登録済みのお守り薬は変わりません）')) return;
      db.favSets = db.favSets.filter((x) => x !== s);
      if (favForm.id.value === s.id) resetFavForm();
    } else {
      const j = b.dataset.fact === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= db.favSets.length) return;
      db.favSets[i] = db.favSets[j];
      db.favSets[j] = s;
    }
    save();
    render();
  });

  // 薬剤欄の内容をお気に入りセットに登録する
  function favFromRow(row) {
    const g = (n) => $('[data-f=' + n + ']', row).value.trim();
    if (!g('drugName')) { alert('薬剤名を入力してから登録してください。'); return; }
    const rec = { drugName: g('drugName'), qty: g('qty'), usage: g('usage'), timing: g('timing'), days: g('days'), times: g('times'),
      quantity: g('quantity'), unit: g('unit'), note: g('note') };
    const same = db.favSets.find((x) => ['drugName', 'qty', 'usage', 'timing', 'days', 'times', 'quantity', 'unit', 'note'].every((k) => String(x[k] == null ? '' : x[k]) === rec[k]));
    if (same) { alert('同じ内容のお気に入りセット「' + L.favSetLabel(same) + '」が登録済みです。'); return; }
    const name = prompt('お気に入りセットのボタンの名前（空欄なら「' + L.favSetDetail(rec) + '」）', '');
    if (name === null) return;
    db.favSets.push(Object.assign({ id: uid(), name: name.trim() }, rec));
    save();
    render();
  }


  // 量・日数・回分から数量（在庫の数）を入れる（手で数量を入れた行は変えない）
  function autoQuantity(row) {
    const f = (n) => $('[data-f=' + n + ']', row);
    const c = L.calcQuantity({ qty: f('qty').value, days: f('days').value, times: f('times').value });
    if (c && row.dataset.qmanual !== '1') {
      f('quantity').value = c.n;
      if (c.unit) f('unit').value = L.abbrUnit(c.unit);
    }
    updateQCheck(row);
  }
  function updateQCheck(row) {
    const f = (n) => $('[data-f=' + n + ']', row);
    const it = { qty: f('qty').value, days: f('days').value, times: f('times').value, quantity: f('quantity').value.trim(), unit: f('unit').value };
    const c = L.calcQuantity(it), chk = L.quantityCheck(it), el = $('[data-r=qcheck]', row);
    if (!c) { el.className = 'hint'; el.textContent = '日数があれば 量（1日量）×日数、回分があれば 量（1回量）×回分 が自動で入ります。'; return; }
    const how = it.qty.trim() + '×' + (String(it.days).trim() ? String(it.days).trim() + '日' : String(it.times).trim() + '回分') + '＝' + c.n + L.abbrUnit(c.unit);
    el.className = chk === 'diff' ? 'hint warn-text' : 'hint';
    el.textContent = chk === 'diff' ? '⚠ 数量が 量×日数（' + how + '）と合いません' : '計算: ' + how + (chk === 'ok' ? ' ✓' : '');
  }
  // 「まとめて貼り付け」欄に1行の処方を貼ったら、量・用法・服用時点・日数・回分に振り分ける
  function pasteRx(row) {
    const box = $('[data-f=rxpaste]', row), v = box.value;
    if (!/\t|\s{2,}|日間|日分|回分|×/.test(v)) return;
    const r = L.parseRxLine(v);
    const f = (n) => $('[data-f=' + n + ']', row);
    if (r.name && !f('drugName').value.trim()) { f('drugName').value = r.name; f('drugName').dispatchEvent(new Event('input', { bubbles: true })); }
    ['qty', 'usage', 'timing', 'days', 'times'].forEach((k) => { f(k).value = r[k]; });
    box.value = '';
    autoQuantity(row);
  }

  function rowExpiry(row) {
    return (Number($('[data-f=expiryYears]', row).value) || 0) * 12 + (Number($('[data-f=expiryMonthsRest]', row).value) || 0);
  }

  function updateRowPreview(row) {
    const j = judge(stockForm.prescribedDate.value, rowExpiry(row), $('[data-f=actualExpiry]', row).value);
    $('[data-r=preview]', row).innerHTML = j
      ? (j.actual ? '（実際の使用期限で判定）　' : '') +
        '<span class="chip yellow">黄色</span> ' + L.formatDate(j.yellow) + ' から　' +
        '<span class="chip red">赤色</span> ' + L.formatDate(j.red) + ' から'
      : '';
  }

  function resetStockForm() {
    editingId = '';
    stockForm.reset();
    stockForm.id.value = '';
    stockForm.prescribedDate.value = L.toISO(today());
    rowsBox.innerHTML = '';
    addDrugRow();
    $('#register-title').textContent = 'お守り薬登録';
  }

  function editStock(s) {
    resetStockForm();
    editingId = s.id;
    fillForm(stockForm, s);
    rowsBox.innerHTML = '';
    addDrugRow(s);
    $('#register-title').textContent = 'お守り薬の編集';
    showTab('register');
  }

  // 患者マスタにある患者名を選んだら、患者IDを自動で入れる
  stockForm.patientName.addEventListener('input', () => {
    const p = db.patients.find((x) => x.name === stockForm.patientName.value.trim());
    if (p && p.id) stockForm.patientId.value = p.id;
  });

  stockForm.prescribedDate.addEventListener('input', () => $$('.drug-row', rowsBox).forEach(updateRowPreview));

  rowsBox.addEventListener('input', (e) => {
    const row = e.target.closest('.drug-row');
    if (!row) return;
    const f = (n) => $('[data-f=' + n + ']', row);
    if (e.target === f('drugName')) {
      const d = findDrug(f('drugName').value);
      if (d) {
        f('category').value = d.category;
        f('expiryYears').value = Math.floor(d.expiryMonths / 12) || '';
        f('expiryMonthsRest').value = d.expiryMonths % 12 || '';
        // 数量の単位: 薬剤マスタの単位・規格・薬剤名から（錠 → T、カプセル → C）。分からなければ空欄にして手入力
        f('unit').value = L.unitOfDrug(d);
        $('[data-r=hint]', row).textContent = '薬剤マスタ: ' + d.category + (d.spec ? ' / ' + d.spec : '') + ' / 有効期限 ' + L.monthsText(d.expiryMonths);
      } else {
        $('[data-r=hint]', row).textContent = f('drugName').value && db.drugs.length ? 'マスタに無い薬剤です（区分・有効期限を手入力してください）' : '';
      }
    }
    if (['qty', 'days', 'times'].some((k) => e.target === f(k))) autoQuantity(row);
    if (e.target === f('quantity') || e.target === f('unit')) { row.dataset.qmanual = f('quantity').value.trim() ? '1' : ''; updateQCheck(row); }
    if (e.target === f('rxpaste')) pasteRx(row);
    updateRowPreview(row);
    updateRowWarn(row);
  });

  rowsBox.addEventListener('click', (e) => {
    const link = e.target.closest('[data-act=open-master]');
    if (link) {
      e.preventDefault();
      $('#master-search').value = link.dataset.name;
      $('#master-unverified').checked = false;
      showTab('master');
      return;
    }
    const fav = e.target.closest('[data-act=fav-from-row]');
    if (fav) { favFromRow(fav.closest('.drug-row')); return; }
    const b = e.target.closest('[data-act=remove-row]');
    if (!b) return;
    b.closest('.drug-row').remove();
    renumberRows();
  });

  $('#drug-add').addEventListener('click', () => {
    addDrugRow().querySelector('[data-f=drugName]').focus();
  });

  stockForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData(stockForm);
    if (!L.parseDate(f.prescribedDate)) { alert('処方日を正しく入力してください。'); return; }
    const recs = [];
    const rows = $$('.drug-row', rowsBox);
    for (let i = 0; i < rows.length; i++) {
      const g = (n) => $('[data-f=' + n + ']', rows[i]).value.trim();
      const expiryMonths = rowExpiry(rows[i]);
      const actualExpiry = g('actualExpiry');
      if (!expiryMonths && !actualExpiry) { alert('薬剤 ' + (i + 1) + '：製造からの有効期限、または実際の使用期限を入力してください。'); return; }
      recs.push({
        patientName: f.patientName,
        patientId: f.patientId,
        drugName: g('drugName'),
        category: g('category'),
        quantity: g('quantity'),
        unit: g('unit'),
        prescribedDate: f.prescribedDate,
        expiryMonths: expiryMonths,
        actualExpiry: actualExpiry,
        prescriber: f.prescriber,
        qty: g('qty'),
        usage: g('usage'),
        timing: g('timing'),
        days: g('days'),
        times: g('times'),
        note: g('note'),
      });
    }
    const unverified = Array.from(new Set(recs.map((r) => findDrug(r.drugName)).filter((d) => d && !d.verified).map((d) => d.name)));
    // 登録の前に内容を確認する（Enter キーで送信されたときも）
    const lines = [
      (editingId ? 'この内容で変更しますか？' : 'この内容で登録しますか？'),
      '',
      '患者名：' + f.patientName + (f.patientId ? '（ID ' + f.patientId + '）' : ''),
      '処方日：' + L.formatDate(L.parseDate(f.prescribedDate)),
      '処方医：' + (f.prescriber || '（未入力）'),
    ];
    recs.forEach((r, i) => {
      const q = r.quantity ? ' ' + r.quantity + r.unit : '';
      lines.push('薬剤 ' + (i + 1) + '：' + r.drugName + (L.hasRx(r) ? '　' + L.rxText(r) + '　（数量' + q + '）' : q) + '（' + r.category + '）' + (r.note ? ' 備考: ' + r.note : ''));
    });
    if (!f.patientId) {
      lines.push('', '⚠ 患者IDが入っていません。', 'IDが無いと、患者情報閲覧などでは氏名だけで照合するため、同姓同名の別の患者と取り違えるおそれがあります。',
        '（「キャンセル」で戻り、患者名の候補から選ぶと ID が入ります）');
    }
    if (!editingId && unverified.length) {
      lines.push('', '⚠ 次の薬剤は、有効期限をまだ確認していません。', '・' + unverified.join('\n・'),
        '（「キャンセル」で戻り、薬剤マスタで確認できます）');
    }
    if (!confirm(lines.join('\n'))) return;
    if (editingId) {
      Object.assign(db.stocks.find((s) => s.id === editingId), recs[0]);
    } else {
      const now = new Date().toISOString();
      recs.forEach((r) => db.stocks.push(Object.assign({ id: uid(), state: '在庫', createdAt: now }, r)));
    }
    save();
    if (!editingId && recs.length > 1) alert(recs.length + ' 種類のお守り薬を登録しました。');
    resetStockForm();
    showTab('stock');
    window.scrollTo(0, 0); // 一覧は一番上から表示する
  });

  $('#stock-form-reset').addEventListener('click', resetStockForm);

  // ---------- 使用開始指示 ----------
  const useDialog = $('#use-dialog');
  const useForm = $('#use-form');

  function openUseDialog(stock, usage) {
    useForm.reset();
    useForm.stockId.value = stock ? stock.id : '';
    useForm.usageId.value = usage ? usage.id : '';
    const target = usage || {
      startDate: L.toISO(today()),
      quantity: stock.quantity,
      markUsed: true,
    };
    fillForm(useForm, target);
    const src = usage || stock;
    $('#use-target').innerHTML =
      '<b>' + esc(src.patientName) + '</b> 様　' + esc(src.drugName) +
      '（' + esc(src.category) + '）　お守り薬の処方日 ' + fmtISO(src.prescribedDate);
    $('#use-unit').textContent = src.unit || '';
    useForm.markUsed.closest('label').style.display = usage ? 'none' : '';
    useDialog.showModal();
  }

  useForm.addEventListener('submit', (e) => {
    const action = e.submitter ? e.submitter.value : 'save';
    if (action === 'cancel') return;
    e.preventDefault();
    const f = formData(useForm);
    f.markUsed = useForm.markUsed.checked;
    let usage;
    if (f.usageId) {
      usage = db.usages.find((u) => u.id === f.usageId);
      Object.assign(usage, {
        startDate: f.startDate, doctorName: f.doctorName, quantity: f.quantity,
        recorder: f.recorder, note: f.note,
      });
    } else {
      const s = db.stocks.find((x) => x.id === f.stockId);
      usage = {
        id: uid(),
        no: db.nextUsageNo++,
        stockId: s.id,
        patientName: s.patientName,
        patientId: s.patientId,
        drugName: s.drugName,
        category: s.category,
        unit: s.unit,
        prescribedDate: s.prescribedDate,
        prescriber: s.prescriber,
        startDate: f.startDate,
        doctorName: f.doctorName,
        quantity: f.quantity,
        recorder: f.recorder,
        note: f.note,
        memoIssued: false,
        memoIssuedAt: '',
        instructed: false,
        instructedAt: '',
        createdAt: new Date().toISOString(),
      };
      db.usages.push(usage);
      if (f.markUsed) s.state = '使用済';
    }
    save();
    useDialog.close();
    render();
    if (action === 'save') openMemo([usage]);
  });

  // ---------- 使用記録（データシート） ----------
  // 処方メモの状態: unissued=未発行（黄）/ waiting=発行済だが医師の指示が未記載（赤）/ written=記載済み
  const MEMO_ORDER = { waiting: 0, unissued: 1, written: 2, removed: 3 };

  function stampNow() {
    const now = new Date();
    return L.toISO(now) + 'T' + now.toTimeString().slice(0, 8);
  }

  // 画面の絞り込み・並び順を反映した使用記録
  function usageRows() {
    const q = $('#usage-search').value.trim();
    const memo = $('#usage-filter-memo').value;
    const doc = $('#usage-filter-doctor').value;
    const sort = $('#usage-sort').value;
    const rows = db.usages.filter((u) => {
      const st = L.memoState(u);
      if (memo && memo !== 'removed' && st === 'removed') return false;
      if (memo === 'removed' && st !== 'removed') return false;
      if (memo === 'waiting' && st !== 'waiting') return false;
      if (memo === 'no' && st !== 'unissued') return false;
      if (memo === 'yes' && st === 'unissued') return false;
      if (memo === 'written' && st !== 'written') return false;
      if (doc && L.doctorKey(u.doctorName) !== doc) return false;
      if (q && !(u.patientName + ' ' + u.doctorName + ' ' + u.drugName).includes(q)) return false;
      return true;
    });
    const byNo = (a, b) => b.no - a.no;
    // 指示未記載 → 未発行 → 記載済み。未記載の中では発行が古い（待たせている）順
    const waitFirst = (a, b) => {
      const sa = L.memoState(a), sb = L.memoState(b);
      if (sa !== sb) return MEMO_ORDER[sa] - MEMO_ORDER[sb];
      if (sa === 'waiting') return String(a.memoIssuedAt).localeCompare(String(b.memoIssuedAt)) || byNo(a, b);
      return byNo(a, b);
    };
    if (sort === 'waiting') rows.sort(waitFirst);
    else if (sort === 'doctor') {
      rows.sort((a, b) => L.doctorKey(a.doctorName).localeCompare(L.doctorKey(b.doctorName), 'ja') || waitFirst(a, b));
    } else if (sort === 'start') rows.sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || a.no - b.no);
    else rows.sort(byNo);
    return rows;
  }

  function memoCell(u) {
    const st = L.memoState(u);
    if (st === 'removed') {
      return '<span class="chip gray">死亡または退院による削除</span>' +
        (u.removedAt ? '<br><small>削除日 ' + esc(fmtISO(u.removedAt.slice(0, 10))) + '</small>' : '');
    }
    if (st === 'unissued') return '<span class="chip yellow">未発行</span>';
    if (st === 'written') {
      return '<span class="chip green">指示記載済</span>' +
        (u.instructedAt ? '<br><small>確認 ' + esc(fmtISO(u.instructedAt.slice(0, 10))) + '</small>' : '');
    }
    const days = L.waitingDays(u, today());
    return '<span class="chip red">指示未記載</span><br><small>発行 ' + esc(fmtISO(String(u.memoIssuedAt).slice(0, 10))) +
      (days != null ? '（' + days + '日経過）' : '') + '</small>';
  }

  function renderUsage() {
    // 医師の絞り込み（未記載の件数つき）
    const groups = L.groupByDoctor(db.usages.filter((u) => u.kind !== 'removed'));
    const waitingOf = (g) => g.items.filter((u) => L.memoState(u) === 'waiting').length;
    const docSel = $('#usage-filter-doctor');
    const prevDoc = docSel.value;
    docSel.innerHTML = '<option value="">医師: すべて</option>' + groups.map((g) => {
      const n = waitingOf(g);
      return '<option value="' + esc(g.key) + '">' + esc(g.name) + (n ? '（指示未記載 ' + n + '）' : '') + '</option>';
    }).join('');
    docSel.value = groups.some((g) => g.key === prevDoc) ? prevDoc : '';

    const rows = usageRows();

    // 集計
    const cnt = { waiting: 0, unissued: 0, written: 0, removed: 0 };
    db.usages.forEach((u) => { cnt[L.memoState(u)]++; });
    $('#usage-summary').innerHTML =
      '使用記録 <b>' + db.usages.length + '</b> 件　' +
      '<span class="chip red">指示未記載 ' + cnt.waiting + '</span>' +
      '<span class="chip yellow">メモ未発行 ' + cnt.unissued + '</span>' +
      '<span class="chip green">記載済 ' + cnt.written + '</span>' +
      (cnt.removed ? '<span class="chip gray">死亡・退院による削除 ' + cnt.removed + '</span>' : '') +
      (cnt.waiting
        ? '<span class="sum-docs">指示未記載の医師別：' + groups.filter(waitingOf).map((g) =>
          '<button type="button" class="chip red link" data-doc="' + esc(g.key) + '" title="この医師の未記載だけを表示">' +
          esc(g.name) + ' ' + waitingOf(g) + '件</button>').join('') + '</span>'
        : '');
    const badge = $('#usage-badge');
    badge.textContent = cnt.waiting;
    badge.hidden = !cnt.waiting;

    // 「表示中をすべて記載済にする」は、指示未記載で絞り込んでいるときだけ
    const markAll = $('#usage-mark-all');
    markAll.hidden = !($('#usage-filter-memo').value === 'waiting' && rows.length);

    $('#usage-table tbody').innerHTML = rows.map((u) => {
      const st = L.memoState(u);
      if (st === 'removed') {
        return '<tr class="row-removed">' +
          '<td class="num">' + u.no + '</td>' +
          '<td>' + esc(u.patientName) + (u.patientId ? '<br><small>' + esc(u.patientId) + '</small>' : '') + '</td>' +
          '<td>-</td><td>-</td>' +
          '<td>' + esc(u.drugName) + (u.quantity ? '<br><small>' + esc(u.quantity) + esc(u.unit || '') + '</small>' : '') + '</td>' +
          '<td>' + memoCell(u) + '</td>' +
          '<td><div class="ops"><button data-act="delete" data-id="' + u.id + '" class="small danger">削除</button></div></td></tr>';
      }
      return '<tr class="row-' + st + '">' +
        '<td class="num">' + u.no + '</td>' +
        '<td>' + esc(u.patientName) + '</td>' +
        '<td>' + fmtISO(u.startDate) + '</td>' +
        '<td>' + esc(u.doctorName) + '</td>' +
        '<td>' + esc(u.drugName) + '</td>' +
        '<td>' + memoCell(u) + '</td>' +
        '<td><div class="ops">' +
        (st === 'waiting' ? '<button data-act="written" data-id="' + u.id + '" class="small ok" title="医師が処方メモに指示を記載したことを記録します">指示記載を確認</button>' : '') +
        (st === 'written' ? '<button data-act="unwritten" data-id="' + u.id + '" class="small">記載を取り消す</button>' : '') +
        '<button data-act="memo" data-id="' + u.id + '" class="' + (st === 'unissued' ? 'primary ' : '') + 'small">' + (st === 'unissued' ? '処方メモ発行' : '再印刷') + '</button>' +
        '<button data-act="edit" data-id="' + u.id + '" class="small">編集</button>' +
        (st !== 'unissued' ? '<button data-act="unissue" data-id="' + u.id + '" class="small">未発行に戻す</button>' : '') +
        '<button data-act="delete" data-id="' + u.id + '" class="small danger">削除</button>' +
        '</div></td></tr>';
    }).join('') || '<tr><td colspan="7" class="empty">該当する使用記録はありません</td></tr>';
  }

  ['#usage-search', '#usage-filter-memo', '#usage-filter-doctor', '#usage-sort'].forEach((sel) => $(sel).addEventListener('input', renderUsage));

  // 医師別の件数をクリックすると、その医師の未記載だけを表示
  $('#usage-summary').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-doc]');
    if (!b) return;
    $('#usage-filter-memo').value = 'waiting';
    $('#usage-filter-doctor').value = b.dataset.doc;
    $('#usage-sort').value = 'waiting';
    renderUsage();
  });

  $('#usage-mark-all').addEventListener('click', () => {
    const targets = usageRows().filter((u) => L.memoState(u) === 'waiting');
    if (!targets.length) return;
    const docs = Array.from(new Set(targets.map((u) => u.doctorName))).join('、');
    if (!confirm('表示中の ' + targets.length + ' 件（' + docs + '）を、医師の指示が記載済みとして記録します。\nよろしいですか？')) return;
    const stamp = stampNow();
    targets.forEach((u) => { u.instructed = true; u.instructedAt = stamp; });
    save();
    render();
  });

  $('#usage-table').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const u = db.usages.find((x) => x.id === b.dataset.id);
    if (!u) return;
    switch (b.dataset.act) {
      case 'memo': openMemo([u]); break;
      case 'edit': openUseDialog(null, u); break;
      case 'written': u.instructed = true; u.instructedAt = stampNow(); save(); render(); break;
      case 'unwritten': u.instructed = false; u.instructedAt = ''; save(); render(); break;
      case 'unissue': u.memoIssued = false; u.memoIssuedAt = ''; u.instructed = false; u.instructedAt = ''; save(); render(); break;
      case 'delete':
        if (confirm('No.' + u.no + ' の使用記録を削除しますか？')) {
          db.usages = db.usages.filter((x) => x !== u); save(); render();
        }
        break;
    }
  });

  // データシート形式で Excel 出力 (患者名 / 使用開始日 / 開始指示医師 / 処方メモ発行 を先頭に配置)
  $('#usage-export').addEventListener('click', () => {
    const rows = db.usages.slice().sort((a, b) => a.no - b.no).map((u) => {
      const st = L.memoState(u);
      const days = st === 'waiting' ? L.waitingDays(u, today()) : null;
      if (st === 'removed') {
        return {
          'No.': u.no, '患者名': u.patientName, '使用開始日': '', '開始指示医師': '', '処方メモ発行': '－', 'メモ発行日': '',
          '医師の指示記載': '', '記載確認日': '', '未記載の経過日数': '', '患者ID': u.patientId || '', '区分': u.category,
          '薬剤名': u.drugName, '数量': u.quantity ? u.quantity + (u.unit || '') : '', 'お守り薬の処方日': fmtISO(u.prescribedDate),
          'お守り薬の処方医': u.prescriber || '', '記入者': '',
          '備考': '死亡または退院による削除（' + fmtISO(String(u.removedAt || '').slice(0, 10)) + '）',
        };
      }
      return {
        'No.': u.no,
        '患者名': u.patientName,
        '使用開始日': fmtISO(u.startDate),
        '開始指示医師': u.doctorName,
        '処方メモ発行': u.memoIssued ? '済' : '未',
        'メモ発行日': u.memoIssuedAt ? fmtISO(u.memoIssuedAt.slice(0, 10)) : '',
        '医師の指示記載': st === 'written' ? '済' : st === 'waiting' ? '未' : '',
        '記載確認日': u.instructedAt ? fmtISO(u.instructedAt.slice(0, 10)) : '',
        '未記載の経過日数': days == null ? '' : days,
        '患者ID': u.patientId || '',
        '区分': u.category,
        '薬剤名': u.drugName,
        '数量': u.quantity ? u.quantity + (u.unit || '') : '',
        'お守り薬の処方日': fmtISO(u.prescribedDate),
        'お守り薬の処方医': u.prescriber || '',
        '記入者': u.recorder || '',
        '備考': u.note || '',
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ 'No.': '', '患者名': '', '使用開始日': '', '開始指示医師': '', '処方メモ発行': '', 'メモ発行日': '', '医師の指示記載': '' }]);
    ws['!cols'] = [6, 14, 12, 12, 10, 12, 12, 12, 12, 10, 10, 24, 8, 12, 24, 12, 12, 20].map((w) => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'データシート');
    XLSX.writeFile(wb, '在庫薬使用データシート_' + L.toISO(today()) + '.xlsx');
  });

  // ---------- 医師別 指示未記載一覧（印刷用） ----------
  function waitingTargets() {
    const incl = $('#waiting-include-unissued').checked;
    return db.usages.filter((u) => {
      const st = L.memoState(u);
      return st === 'waiting' || (incl && st === 'unissued');
    });
  }

  function renderWaitingList() {
    const sel = $('#waiting-doctor');
    const prev = sel.value;
    const groups = L.groupByDoctor(waitingTargets());
    sel.innerHTML = '<option value="">医師: すべて（医師ごとに1ページ）</option>' +
      groups.map((g) => '<option value="' + esc(g.key) + '">' + esc(g.name) + '（' + g.items.length + '件）</option>').join('');
    sel.value = groups.some((g) => g.key === prev) ? prev : '';
    const shown = groups.filter((g) => !sel.value || g.key === sel.value);
    const now = today();
    $('#waiting-sheet').innerHTML = shown.map((g) => {
      const rows = g.items.map((u) => {
        const days = L.waitingDays(u, now);
        const unissued = L.memoState(u) === 'unissued';
        return '<tr' + (!unissued && days != null && days >= 7 ? ' class="over"' : '') + '>' +
          '<td class="fit"><span>' + esc(u.patientName) + '</span></td>' +
          '<td>' + esc(u.drugName) + '</td>' +
          '<td class="c fit"><span>' + fmtISO(u.startDate) + '</span></td>' +
          '<td class="c fit"><span>' + (unissued ? '（未発行）' : fmtISO(String(u.memoIssuedAt).slice(0, 10))) + '</span></td>' +
          '<td class="c fit"><span>' + (unissued || days == null ? '' : days + '日') + '</span></td></tr>';
      }).join('');
      return '<div class="wl">' +
        '<div class="wl-date">作成日 ' + L.formatDate(now) + '</div>' +
        '<h2 class="memo-title">' + esc(db.settings.memoTitle) + '　指示未記載一覧</h2>' +
        '<div class="wl-doc">' + esc(g.name) + '　（' + g.items.length + '件）</div>' +
        // 日付・経過の列は日付が収まる幅に固定し、残りを患者名と薬剤名で分ける
        '<table class="wl-table"><colgroup><col style="width:24%"><col><col style="width:8.2em"><col style="width:8.2em"><col style="width:4.4em"></colgroup>' +
        '<thead><tr><th>患者名</th><th>薬剤名</th><th>使用開始日</th><th>メモ発行日</th><th>経過</th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table></div>';
    }).join('') || '<div class="wl"><div class="wl-empty">処方メモに指示が未記載の使用記録はありません。</div></div>';
    fitCells();
  }

  // 患者名・日付・経過が列に収まらないときは、2段に折り返さず文字を小さくして1行に収める
  // （使うPCの文字の形で幅が変わるため、実際の表示で測る。画面の表示は印刷より狭いので、画面で収まれば印刷でも収まる）
  function fitCells() {
    $$('#waiting-sheet td.fit').forEach((td) => {
      const span = td.firstElementChild;
      const cs = getComputedStyle(td);
      const avail = td.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (!span || avail <= 0) return;
      let size = 14;
      span.style.fontSize = size + 'px';
      while (span.offsetWidth > avail && size > 7) { size -= 0.5; span.style.fontSize = size + 'px'; }
    });
  }

  function openWaitingList(docKey) {
    $('#waiting-include-unissued').checked = false;
    $('#waiting-doctor').value = '';
    document.body.classList.add('waiting-open');   // 表示してから描画する（文字の大きさを幅に合わせるため）
    renderWaitingList();
    if (docKey) { $('#waiting-doctor').value = docKey; renderWaitingList(); }
  }

  $('#usage-waiting-list').addEventListener('click', () => openWaitingList($('#usage-filter-doctor').value));
  $('#waiting-doctor').addEventListener('input', renderWaitingList);
  $('#waiting-include-unissued').addEventListener('input', renderWaitingList);
  $('#waiting-print').addEventListener('click', () => window.print());
  $('#waiting-close').addEventListener('click', () => document.body.classList.remove('waiting-open'));

  // ---------- 処方メモ ----------
  let memoTargets = [];

  function memoHTML(u) {
    const cell = (v) => esc(v) || '&nbsp;';
    return '<div class="memo">' +
      '<div class="memo-head">' +
        '<div class="memo-no">No. ' + u.no + '　発行日 ' + (u.memoIssued ? fmtISO(u.memoIssuedAt.slice(0, 10)) : L.formatDate(today())) + '</div>' +
      '</div>' +
      '<h2 class="memo-title">' + esc(db.settings.memoTitle) + '</h2>' +
      '<table class="memo-table">' +
        '<colgroup><col style="width:20%"><col style="width:30%"><col style="width:20%"><col style="width:30%"></colgroup>' +
        '<tr><th>患者名</th><td colspan="3" class="memo-patient">' + cell(u.patientName) + '　様' +
          (u.patientId ? '<span class="memo-pid">（ID: ' + esc(u.patientId) + '）</span>' : '') + '</td></tr>' +
        '<tr><th>使用開始日</th><td>' + fmtISO(u.startDate) + '</td>' +
            '<th>開始指示医師</th><td>' + cell(u.doctorName) + '</td></tr>' +
        '<tr><th class="memo-inst-th">指示内容</th><td colspan="3" class="memo-inst">&nbsp;</td></tr>' +
        '<tr><th>指示記入日</th><td colspan="3" class="memo-date">　　　　　年　　　月　　　日</td></tr>' +
      '</table>' +
    '</div>';
  }

  // 処方メモは A5 横で印刷する（医師別 未記載一覧などは style.css の A4 のまま）
  const MEMO_PAGE_CSS = '@page { size: A5 landscape; margin: 8mm; }';

  function setMemoPage(on) {
    let el = document.getElementById('memo-page-style');
    if (on && !el) {
      el = document.createElement('style');
      el.id = 'memo-page-style';
      el.textContent = MEMO_PAGE_CSS;
      document.head.appendChild(el);
    } else if (!on && el) {
      el.remove();
    }
  }

  function openMemo(usages) {
    memoTargets = usages;
    $('#memo-sheet').innerHTML = usages.map(memoHTML).join('');
    setMemoPage(true);
    document.body.classList.add('memo-open');
  }

  function closeMemo() {
    setMemoPage(false);
    document.body.classList.remove('memo-open');
    memoTargets = [];
    render();
  }

  $('#memo-print').addEventListener('click', () => {
    window.print();
    if (!confirm('印刷できましたか？\n「OK」で処方メモを発行済として記録します。')) return;
    const now = new Date();
    const stamp = L.toISO(now) + 'T' + now.toTimeString().slice(0, 8);
    memoTargets.forEach((u) => {
      if (!u.memoIssued) { u.memoIssued = true; u.memoIssuedAt = stamp; }
    });
    save();
    closeMemo();
  });
  $('#memo-close').addEventListener('click', closeMemo);

  // ---------- 薬剤マスタ ----------
  // 見出しの表記ゆれを吸収して列を特定する
  const HEADER_ALIASES = {
    code: ['コード', '薬剤コード', 'yjコード', 'ｺｰﾄﾞ', '薬価基準収載医薬品コード'],
    category: ['対象区分', '区分', '分類', '種別', '薬効分類'],
    name: ['薬剤名', '医薬品名', '品名', '商品名', '名称', '薬品名'],
    spec: ['規格', '規格単位', '含量'],
    unit: ['単位'],
    dosage: ['用法用量', '用法・用量', '標準用法', '標準用法用量'],
  };

  function normHeader(h) {
    return String(h || '').replace(/[\s　()（）]/g, '').toLowerCase();
  }

  function normCategory(v) {
    const s = String(v || '');
    if (/抗菌|抗生/.test(s)) return '抗菌薬';
    if (/麻薬/.test(s)) return '麻薬';
    if (/解熱|鎮痛|NSAIDs|アセトアミノフェン/i.test(s)) return '解熱鎮痛薬';
    return '';
  }

  function parseMasterRows(rows) {
    if (!rows.length) return { drugs: [], skipped: 0 };
    const headers = Object.keys(rows[0]);
    const col = {};
    headers.forEach((h) => {
      const n = normHeader(h);
      Object.keys(HEADER_ALIASES).forEach((k) => {
        if (!col[k] && HEADER_ALIASES[k].some((a) => normHeader(a) === n)) col[k] = h;
      });
      if (/有効期限|有効期間|使用期限/.test(n)) {
        if (/月/.test(n)) col.expiryM = col.expiryM || h;
        else col.expiryY = col.expiryY || h; // 「有効期限(年)」「有効期限」は年として扱う
      }
    });
    // 「対象区分」列がある場合は最優先。その場合「区分」列(内用薬/外用薬)は剤形として扱う
    const explicit = headers.find((h) => normHeader(h) === '対象区分');
    if (explicit) col.category = explicit;
    const formCol = explicit ? headers.find((h) => normHeader(h) === '区分') : null;
    if (!col.name) throw new Error('「薬剤名」の列が見つかりません。');
    if (!col.expiryY && !col.expiryM) throw new Error('「有効期限(年)」または「有効期限(月)」の列が見つかりません。');

    let skipped = 0;
    const drugs = [];
    rows.forEach((r) => {
      const name = String(r[col.name] || '').trim().normalize('NFKC'); // 全角英数(２００ｍｇ)を半角に揃え、入力しやすくする
      if (!name) return;
      const years = col.expiryY ? parseFloat(String(r[col.expiryY]).replace(/[^\d.]/g, '')) || 0 : 0;
      const months = col.expiryM ? parseFloat(String(r[col.expiryM]).replace(/[^\d.]/g, '')) || 0 : 0;
      const expiryMonths = Math.round(years * 12 + months);
      const category = normCategory(col.category ? r[col.category] : '');
      if (explicit && !category) return; // 対象外の医薬品は黙って除外
      if (!expiryMonths || !category) { skipped++; return; }
      drugs.push({
        id: uid(),
        code: col.code ? String(r[col.code] || '').trim() : '',
        category: category,
        name: name,
        form: formCol ? String(r[formCol] || '').trim() : '',
        spec: col.spec ? String(r[col.spec] || '').trim().normalize('NFKC') : '',
        unit: col.unit ? String(r[col.unit] || '').trim() : '',
        dosage: col.dosage ? String(r[col.dosage] || '').trim() : '',
        expiryMonths: expiryMonths,
      });
    });
    return { drugs: drugs, skipped: skipped };
  }

  $('#master-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const name = ['薬剤マスタ', '医薬品マスタ'].find((n) => wb.SheetNames.includes(n)) ||
        wb.SheetNames.find((n) => /マスタ|master/i.test(n)) || wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '', raw: false });
      const result = parseMasterRows(rows);
      if (!result.drugs.length) throw new Error('取り込める薬剤がありませんでした。');
      if ($('#master-replace').checked) {
        const olds = new Map(db.drugs.map((x) => [x.name, x]));
        db.drugs = result.drugs.map((d) => carryVerified(d, olds.get(d.name)));
      } else {
        result.drugs.forEach((d) => {
          const i = db.drugs.findIndex((x) => x.name === d.name);
          if (i >= 0) db.drugs[i] = Object.assign(carryVerified(d, db.drugs[i]), { id: db.drugs[i].id });
          else db.drugs.push(d);
        });
      }
      save();
      render();
      alert('シート「' + name + '」から ' + result.drugs.length + ' 件を読み込みました。' +
        (result.skipped ? '\n区分または有効期限が読み取れない ' + result.skipped + ' 行はスキップしました。' : ''));
    } catch (err) {
      alert('薬剤マスタを読み込めませんでした。\n' + err.message);
    }
  });

  $('#master-template').addEventListener('click', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['コード', '区分', '薬剤名', '規格', '単位', '有効期限(年)', '有効期限(月)', '用法用量'],
      ['', '抗菌薬', '（例）〇〇錠250mg', '250mg', '錠', 3, '', '1回1錠 1日3回 毎食後'],
      ['', '解熱鎮痛薬', '（例）△△錠200mg', '200mg', '錠', 2, '', '1回1錠 発熱時'],
    ]);
    ws['!cols'] = [10, 12, 28, 10, 6, 12, 12, 26].map((w) => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '薬剤マスタ');
    XLSX.writeFile(wb, '薬剤マスタ_ひな形.xlsx');
  });

  $('#master-add').addEventListener('click', () => {
    db.drugs.push({ id: uid(), code: '', category: '抗菌薬', name: '', spec: '', unit: '', dosage: '', expiryMonths: 24, editing: true });
    renderMaster();
  });

  function verifiedLabel(d) {
    return d.verified
      ? '<span class="chip green">確認済</span><br><small>' + esc(fmtISO(d.verifiedAt)) + '</small>'
      : '<span class="chip yellow">未確認</span>';
  }

  // 薬剤マスタの再読み込みで確認済みの印が消えないよう、同名・同じ有効期限なら引き継ぐ
  function carryVerified(d, old) {
    if (old && old.verified && old.expiryMonths === d.expiryMonths) {
      d.verified = true;
      d.verifiedAt = old.verifiedAt;
    }
    return d;
  }

  const MASTER_LIMIT = 300;

  function renderMaster() {
    const q = $('#master-search').value.trim().normalize('NFKC');
    const onlyUnverified = $('#master-unverified').checked;
    const matched = db.drugs.filter((d) =>
      d.editing ||
      ((!q || (d.name + ' ' + d.code).includes(q)) && (!onlyUnverified || !d.verified)));
    const shown = matched.slice(0, MASTER_LIMIT);
    $('#master-summary').textContent = '薬剤マスタ ' + db.drugs.length + ' 件（未確認 ' + db.drugs.filter((d) => !d.verified).length + ' 件）' +
      (matched.length > MASTER_LIMIT ? '　該当 ' + matched.length + ' 件のうち先頭 ' + MASTER_LIMIT + ' 件を表示' : '');
    $('#master-table tbody').innerHTML = shown.map((d) => {
      if (d.editing) {
        return '<tr data-id="' + d.id + '" class="editing">' +
          '<td><input data-f="code" value="' + esc(d.code) + '" class="short"></td>' +
          '<td><select data-f="category">' + CATEGORIES.map((c) => '<option' + (c === d.category ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></td>' +
          '<td><input data-f="name" value="' + esc(d.name) + '"></td>' +
          '<td><input data-f="spec" value="' + esc(d.spec) + '" class="short"></td>' +
          '<td><input data-f="unit" value="' + esc(d.unit) + '" class="short"></td>' +
          '<td><input data-f="expiryMonths" type="number" min="1" value="' + d.expiryMonths + '" class="short"> ヶ月</td>' +
          '<td>' + verifiedLabel(d) + '</td>' +
          '<td><div class="ops"><button data-act="ok" class="primary small">確定</button><button data-act="del" class="small danger">削除</button></div></td>' +
          '</tr>';
      }
      return '<tr data-id="' + d.id + '">' +
        '<td>' + esc(d.code) + '</td><td>' + esc(d.category) + '</td><td>' + esc(d.name) + '</td>' +
        '<td>' + esc(d.spec) + '</td><td>' + (d.unit ? esc(L.abbrUnit(d.unit))
          : L.unitOfDrug(d) ? esc(L.unitOfDrug(d)) + '<br><small title="単位の列が空のため、規格または薬剤名から判定しています">（規格から）</small>' : '') + '</td>' +
        '<td>' + L.monthsText(d.expiryMonths) + '</td>' +
        '<td>' + verifiedLabel(d) + '</td>' +
        '<td><div class="ops">' +
          (d.verified
            ? '<button data-act="unverify" class="small">未確認に戻す</button>'
            : '<button data-act="verify" class="primary small">確認済みにする</button>') +
          '<button data-act="edit" class="small">編集</button><button data-act="del" class="small danger">削除</button></div></td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="8" class="empty">' + (db.drugs.length ? '該当する薬剤はありません' : '薬剤マスタが未登録です。Excelファイルを読み込んでください。') + '</td></tr>';
  }

  ['#master-search', '#master-unverified'].forEach((sel) => $(sel).addEventListener('input', renderMaster));

  $('#master-table').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const tr = b.closest('tr');
    const d = db.drugs.find((x) => x.id === tr.dataset.id);
    if (b.dataset.act === 'edit') {
      d.editing = true;
    } else if (b.dataset.act === 'verify') {
      d.verified = true;
      d.verifiedAt = L.toISO(today());
    } else if (b.dataset.act === 'unverify') {
      d.verified = false;
      d.verifiedAt = '';
    } else if (b.dataset.act === 'del') {
      if (!d.name || confirm('「' + d.name + '」をマスタから削除しますか？')) db.drugs = db.drugs.filter((x) => x !== d);
    } else if (b.dataset.act === 'ok') {
      $$('[data-f]', tr).forEach((el) => {
        d[el.dataset.f] = el.dataset.f === 'expiryMonths' ? Number(el.value) : el.value.trim();
      });
      if (!d.name || !(d.expiryMonths > 0)) { alert('薬剤名と有効期限を入力してください。'); return; }
      delete d.editing;
    }
    save();
    render();
  });

  // ---------- 患者マスタ ----------
  const PATIENT_ALIASES = {
    id: ['患者id', '患者番号', 'id', 'カルテ番号', '患者コード', '診察券番号'],
    name: ['患者名', '氏名', '名前', '患者氏名'],
    kana: ['カナ', 'フリガナ', 'ふりがな', '患者カナ', '氏名カナ', 'カナ氏名', '患者名カナ', '患者名(カナ)'],
  };

  // 患者マスタから除外する患者（業務アプリまとめ版の運用ルール。訪問リスト印刷以外のアプリで使用）
  // ・ID に「WA」を含む　・名前に「[亘]」を含む（全角の ＷＡ ／ ［亘］、【亘】、(亘) も対象）
  function isExcludedPatient(id, name) {
    const n = (s) => String(s == null ? '' : s).normalize('NFKC').toUpperCase();
    return n(id).includes('WA') || /[\[【(]\s*亘\s*[\]】)]/.test(n(name));
  }

  function parsePatientRows(rows) {
    if (!rows.length) return [];
    const col = {};
    Object.keys(rows[0]).forEach((h) => {
      const n = normHeader(h);
      Object.keys(PATIENT_ALIASES).forEach((k) => {
        if (!col[k] && PATIENT_ALIASES[k].some((a) => normHeader(a) === n)) col[k] = h;
      });
    });
    if (!col.name) throw new Error('「患者名」（または氏名）の列が見つかりません。');
    const seen = new Set();
    const list = [];
    list.excluded = 0;
    rows.forEach((r) => {
      const name = String(r[col.name] || '').trim();
      const id = col.id ? String(r[col.id] || '').trim() : '';
      if (!name) return;
      if (isExcludedPatient(id, name)) { list.excluded++; return; }
      const key = id + '|' + name;
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ id: id, name: name, kana: col.kana ? String(r[col.kana] || '').trim() : '' });
    });
    return list;
  }

  $('#patient-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const name = wb.SheetNames.find((n) => /患者/.test(n)) || wb.SheetNames[0];
      const list = parsePatientRows(XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '', raw: false }));
      const excluded = list.excluded;
      if (!list.length) throw new Error('取り込める患者がありませんでした。' + (excluded ? '（ID に WA／名前に [亘] の ' + excluded + ' 名は除外）' : ''));
      if ($('#patient-replace').checked) {
        db.patients = list;
      } else {
        list.forEach((p) => {
          const i = p.id ? db.patients.findIndex((x) => x.id === p.id) : -1;
          if (i >= 0) db.patients[i] = p; else db.patients.push(p);
        });
      }
      save();
      render();
      const orphans = L.stocksMissingFromMaster(db.stocks, db.patients);
      alert('シート「' + name + '」から ' + list.length + ' 名を読み込みました。' +
        (excluded ? '\n（ID に WA、または名前に [亘] が入っている ' + excluded + ' 名は除外しました）' : '') +
        (orphans.length ? '\n※ 患者マスタにない患者のお守り薬が ' + orphans.length + ' 件あります（死亡・退院などの可能性）。薬剤在庫管理の画面で確認してください。' : ''));
      if (orphans.length) openOrphans();
    } catch (err) {
      alert('患者マスタを読み込めませんでした。\n' + err.message);
    }
  });

  // ---------- 患者マスタにない患者のお守り薬（死亡・退院など） ----------
  function orphanStocks() {
    return L.stocksMissingFromMaster(db.stocks, db.patients);
  }

  function openOrphans() {
    const list = orphanStocks().slice().sort((a, b) =>
      (a.patientName || '').localeCompare(b.patientName || '', 'ja') || String(a.prescribedDate).localeCompare(String(b.prescribedDate)));
    const people = new Map();
    list.forEach((s) => {
      const k = (s.patientId || '') + '|' + s.patientName;
      if (!people.has(k)) people.set(k, []);
      people.get(k).push(s);
    });
    $('#orphan-lead').textContent = list.length
      ? '取り込んだ患者マスタに見つからない患者が ' + people.size + ' 名、そのお守り薬が ' + list.length + ' 件あります。死亡・退院などで患者マスタから外れた可能性があります。'
      : '患者マスタにない患者のお守り薬はありません。';
    const rows = [];
    people.forEach((items) => {
      const s0 = items[0];
      rows.push('<tr class="pt-head"><td class="chk"><input type="checkbox" data-person="' + esc(s0.id) + '" checked title="この患者の分をまとめて選択"></td>' +
        '<td colspan="5">' + esc(s0.patientName) + (s0.patientId ? '　<small>ID: ' + esc(s0.patientId) + '</small>' : '') + '（' + items.length + '件）</td></tr>');
      items.forEach((s) => {
        rows.push('<tr><td class="chk"><input type="checkbox" data-stock="' + esc(s.id) + '" data-owner="' + esc(s0.id) + '" checked></td>' +
          '<td></td><td>' + esc(s.drugName) + '<br><small>' + esc(s.category) + '</small></td>' +
          '<td class="num">' + esc(s.quantity) + esc(s.unit) + '</td><td>' + fmtISO(s.prescribedDate) + '</td><td>' + esc(s.state) + '</td></tr>');
      });
    });
    $('#orphan-table tbody').innerHTML = rows.join('') || '<tr><td colspan="6" class="empty">ありません</td></tr>';
    updateOrphanCount();
    if (!$('#orphan-dialog').open) $('#orphan-dialog').showModal();
  }

  function orphanChecks() {
    return $$('#orphan-table input[data-stock]');
  }

  function updateOrphanCount() {
    const all = orphanChecks();
    const sel = all.filter((c) => c.checked).length;
    $('#orphan-count').textContent = all.length ? '選択 ' + sel + ' / ' + all.length + ' 件' : '';
    $('#orphan-delete-selected').disabled = !sel;
    $('#orphan-delete-all').disabled = !all.length;
    $$('#orphan-table input[data-person]').forEach((p) => {
      const mine = all.filter((c) => c.dataset.owner === p.dataset.person);
      const n = mine.filter((c) => c.checked).length;
      p.checked = n === mine.length;
      p.indeterminate = n > 0 && n < mine.length;
    });
  }

  $('#orphan-table').addEventListener('change', (e) => {
    const p = e.target.closest('input[data-person]');
    if (p) orphanChecks().filter((c) => c.dataset.owner === p.dataset.person).forEach((c) => { c.checked = p.checked; });
    updateOrphanCount();
  });
  $('#orphan-all').addEventListener('click', () => { orphanChecks().forEach((c) => { c.checked = true; }); updateOrphanCount(); });
  $('#orphan-none').addEventListener('click', () => { orphanChecks().forEach((c) => { c.checked = false; }); updateOrphanCount(); });
  $('#orphan-close').addEventListener('click', () => $('#orphan-dialog').close());

  // お守り薬を削除し、使用記録に「死亡または退院による削除」を残す
  function removeOrphans(ids) {
    const targets = db.stocks.filter((s) => ids.includes(s.id));
    if (!targets.length) return;
    const people = new Set(targets.map((s) => s.patientName)).size;
    if (!confirm('お守り薬 ' + targets.length + ' 件（' + people + ' 名分）を削除します。\n' +
      '使用記録に「死亡または退院による削除」として記録します。\nよろしいですか？')) return;
    removeOrphansNow(ids, '死亡または退院による削除');
    if (orphanStocks().length) openOrphans(); else $('#orphan-dialog').close();
  }
  function removeOrphansNow(ids, note) {
    const targets = db.stocks.filter((s) => ids.includes(s.id));
    if (!targets.length) return 0;
    const stamp = stampNow();
    targets.forEach((s) => {
      db.usages.push({
        id: uid(), no: db.nextUsageNo++, kind: 'removed', stockId: s.id,
        patientName: s.patientName, patientId: s.patientId, drugName: s.drugName, category: s.category, unit: s.unit,
        prescribedDate: s.prescribedDate, prescriber: s.prescriber, quantity: s.quantity, stockState: s.state,
        startDate: '', doctorName: '', recorder: '', note: note || '死亡または退院による削除',
        memoIssued: false, memoIssuedAt: '', instructed: false, instructedAt: '',
        removedAt: stamp, createdAt: new Date().toISOString(),
      });
    });
    db.stocks = db.stocks.filter((s) => !ids.includes(s.id));
    save();
    render();
    return targets.length;
  }
  // まとめ画面の「退院・死亡などのまとめて処理」用（確認はまとめ画面で行う）
  const orphanKey = (s) => String(s.patientId || '').trim() + '|' + String(s.patientName || '').trim();
  window.PortalDischarge = {
    action: 'お守り薬を削除（使用記録に「死亡による削除」と残す）',
    list() {
      const m = new Map();
      orphanStocks().forEach((s) => {
        const k = orphanKey(s);
        if (!m.has(k)) m.set(k, { key: k, pid: String(s.patientId || '').trim(), name: s.patientName, items: [] });
        m.get(k).items.push(s.drugName + (s.quantity ? ' ' + s.quantity + (s.unit || '') : ''));
      });
      return [...m.values()].map((o) => ({ key: o.key, pid: o.pid, name: o.name, detail: 'お守り薬 ' + o.items.length + '件（' + o.items.join('、') + '）' }));
    },
    apply(keys, kind) {
      if (kind === 'leave') return '退院のため、お守り薬はそのまま残しました';
      const n = removeOrphansNow(orphanStocks().filter((s) => keys.includes(orphanKey(s))).map((s) => s.id), '死亡による削除');
      return 'お守り薬 ' + n + '件を削除しました';
    },
  };

  $('#orphan-delete-selected').addEventListener('click', () => removeOrphans(orphanChecks().filter((c) => c.checked).map((c) => c.dataset.stock)));
  $('#orphan-delete-all').addEventListener('click', () => removeOrphans(orphanChecks().map((c) => c.dataset.stock)));
  $('#patient-orphans').addEventListener('click', () => {
    if (!db.patients.length) { alert('患者マスタが取り込まれていないため、確認できません。'); return; }
    openOrphans();
  });

  $('#patient-template').addEventListener('click', () => {
    const ws = XLSX.utils.aoa_to_sheet([['患者ID', '患者名', 'カナ'], ['0001', '山田 太郎', 'ヤマダ タロウ']]);
    ws['!cols'] = [{ wch: 12 }, { wch: 20 }, { wch: 24 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '患者マスタ');
    XLSX.writeFile(wb, '患者マスタ_ひな形.xlsx');
  });

  $('#patient-clear').addEventListener('click', () => {
    if (db.patients.length && confirm('患者マスタ ' + db.patients.length + ' 名を削除します。お守り薬のデータには影響しません。よろしいですか？')) {
      db.patients = []; save(); render();
    }
  });

  $('#patient-search').addEventListener('input', renderPatients);

  function renderPatients() {
    const q = $('#patient-search').value.trim();
    const hits = db.patients.filter((p) => !q || (p.id + ' ' + p.name + ' ' + p.kana).includes(q));
    const LIMIT = 200;
    $('#patient-summary').textContent = '患者マスタ ' + db.patients.length + ' 名' + (hits.length > LIMIT ? '（' + hits.length + ' 名該当、先頭' + LIMIT + '名を表示）' : '');
    $('#patient-table tbody').innerHTML = hits.slice(0, LIMIT).map((p) =>
      '<tr><td>' + esc(p.id) + '</td><td>' + esc(p.name) + '</td><td>' + esc(p.kana) + '</td></tr>'
    ).join('') || '<tr><td colspan="3" class="empty">患者マスタが未登録です。Excelファイルを読み込んでください。</td></tr>';
  }

  // ---------- 設定・バックアップ ----------
  const settingsForm = $('#settings-form');

  function renderDoctors() {
    $('#doctor-list').innerHTML = db.settings.doctors.map((n, i) =>
      '<li><span>' + esc(n) + '</span><button type="button" class="small danger" data-i="' + i + '">削除</button></li>'
    ).join('') || '<li class="empty">登録されていません</li>';
  }

  function addDoctor() {
    const input = $('#doctor-input');
    const name = input.value.trim();
    if (!name) return;
    if (!db.settings.doctors.includes(name)) {
      db.settings.doctors.push(name);
      save();
    }
    input.value = '';
    render();
    input.focus();
  }

  $('#doctor-add').addEventListener('click', addDoctor);
  $('#doctor-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addDoctor(); }
  });
  $('#doctor-list').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    const name = db.settings.doctors[Number(b.dataset.i)];
    if (confirm('処方医「' + name + '」を削除しますか？（登録済みのお守り薬の処方医は変わりません）')) {
      db.settings.doctors.splice(Number(b.dataset.i), 1);
      save();
      render();
    }
  });

  function renderSettings() {
    fillForm(settingsForm, db.settings);
    renderDoctors();
  }

  settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData(settingsForm);
    db.settings = {
      memoTitle: f.memoTitle || DEFAULT_SETTINGS.memoTitle,
      doctors: db.settings.doctors,
    };
    save();
    render();
    alert('設定を保存しました。');
  });

  $('#backup-export').addEventListener('click', () => {
    downloadBlob(new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' }),
      '在庫管理バックアップ_' + L.toISO(today()) + '.json');
    if (window.BackupCore) window.BackupCore.mark(['stock']);   // まとめ版: バックアップの知らせ用の記録
  });

  $('#backup-import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.stocks) || !Array.isArray(data.usages)) throw new Error('バックアップファイルの形式が違います。');
      if (!confirm('現在のデータをバックアップの内容で置き換えます。よろしいですか？')) return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      db = load();
      render();
      alert('復元しました。');
    } catch (err) {
      alert('復元できませんでした。\n' + err.message);
    }
  });

  // ---------- 描画 ----------
  // ---------- 処方の書き方をまとめて入力 ----------
  const rxbulk = { sel: new Set() };
  const RXK = ['qty', 'usage', 'timing', 'days', 'times'];
  function rxbulkInput() {
    const o = {};
    RXK.forEach((k) => { o[k] = $('#rxbulk-' + k).value.normalize('NFKC').trim(); });
    return o;
  }
  function rxbulkRows() {
    const q = $('#rxbulk-q').value.trim(), showDone = $('#rxbulk-done').checked, closed = $('#rxbulk-closed').checked;
    return db.stocks.filter((s) => (closed || s.state === '在庫') && (showDone || !L.hasRx(s)) &&
      (!q || L.matchesQuery([s.drugName, s.patientName, patientKana(s), s.patientId], q)))
      .sort((a, b) => String(a.drugName).localeCompare(String(b.drugName), 'ja') || String(b.prescribedDate).localeCompare(String(a.prescribedDate)));
  }
  function rxbulkCheck(s, inp) {
    const it = Object.assign({}, inp, { quantity: s.quantity, unit: s.unit });
    const c = L.calcQuantity(it);
    if (!c) return '<span class="hint">－</span>';
    const how = inp.qty + '×' + (inp.days ? inp.days + '日' : inp.times + '回分') + '＝' + c.n + L.abbrUnit(c.unit);
    const chk = L.quantityCheck(it);
    return chk === 'ok' ? '<span class="ok-text">' + esc(how) + ' ✓</span>' : chk === 'diff' ? '<span class="warn-text">⚠ ' + esc(how) + '（数量と違う）</span>' : esc(how);
  }
  function renderRxbulk() {
    const rows = rxbulkRows(), inp = rxbulkInput();
    $('#rxbulk-table tbody').innerHTML = rows.map((s) =>
      '<tr><td class="chk"><input type="checkbox" data-id="' + esc(s.id) + '"' + (rxbulk.sel.has(s.id) ? ' checked' : '') + '></td>' +
      '<td>' + esc(s.patientName) + (s.patientId ? '<br><small>' + esc(s.patientId) + '</small>' : '') + '</td><td>' + esc(s.drugName) + '</td>' +
      '<td class="num">' + esc((s.quantity || '') + (s.quantity ? s.unit || '' : '')) + '</td><td>' + esc(L.formatDate(L.parseDate(s.prescribedDate))) + '</td>' +
      '<td>' + esc(s.state || '') + '</td><td><small>' + esc(L.hasRx(s) ? L.rxText(s) : [s.usage, s.note].filter(Boolean).join(' ／ ')) + '</small></td>' +
      '<td>' + (rxbulk.sel.has(s.id) ? rxbulkCheck(s, inp) : '') + '</td></tr>').join('') ||
      '<tr><td colspan="8" class="empty">該当するお守り薬はありません</td></tr>';
    const n = db.stocks.filter((s) => rxbulk.sel.has(s.id)).length;
    $('#rxbulk-count').textContent = '表示 ' + rows.length + '件・選択 ' + n + '件';
    $('#rxbulk-apply').textContent = '選んだお守り薬に入れる（' + n + '件）';
  }
  $('#rxbulk-open').addEventListener('click', () => {
    rxbulk.sel.clear();
    $('#rxbulk-dialog').showModal();
    renderRxbulk();
  });
  $('#rxbulk-close').addEventListener('click', () => $('#rxbulk-dialog').close());
  $('#rxbulk-paste').addEventListener('input', () => {
    const v = $('#rxbulk-paste').value;
    if (!/\t|\s{2,}|日間|日分|回分|×/.test(v)) return;
    const r = L.parseRxLine(v);
    RXK.forEach((k) => { $('#rxbulk-' + k).value = r[k]; });
    // 薬剤名があれば、その薬剤で絞り込み、表示中を選ぶ
    if (r.name) {
      $('#rxbulk-q').value = r.name;
      rxbulk.sel.clear();
      rxbulkRows().forEach((s) => rxbulk.sel.add(s.id));
    }
    $('#rxbulk-paste').value = '';
    renderRxbulk();
  });
  ['#rxbulk-q', '#rxbulk-done', '#rxbulk-closed'].concat(RXK.map((k) => '#rxbulk-' + k)).forEach((sel) =>
    $(sel).addEventListener('input', renderRxbulk));
  $('#rxbulk-all').addEventListener('click', () => { rxbulkRows().forEach((s) => rxbulk.sel.add(s.id)); renderRxbulk(); });
  $('#rxbulk-none').addEventListener('click', () => { rxbulk.sel.clear(); renderRxbulk(); });
  $('#rxbulk-table').addEventListener('change', (e) => {
    const c = e.target.closest('input[data-id]');
    if (!c) return;
    if (c.checked) rxbulk.sel.add(c.dataset.id); else rxbulk.sel.delete(c.dataset.id);
    renderRxbulk();
  });
  $('#rxbulk-apply').addEventListener('click', () => {
    const inp = rxbulkInput();
    const targets = db.stocks.filter((s) => rxbulk.sel.has(s.id));
    if (!targets.length) { alert('お守り薬を選んでください。'); return; }
    if (!inp.qty && !inp.timing) { alert('量か服用時点・使い方を入れてください（1行の処方を貼り付けると振り分けます）。'); return; }
    for (const k of ['days', 'times']) {
      if (inp[k] && !/^\d+$/.test(inp[k])) { alert((k === 'days' ? '日数' : '回分') + 'は数字で入れてください。'); return; }
    }
    const diff = targets.filter((s) => L.quantityCheck(Object.assign({}, inp, { quantity: s.quantity, unit: s.unit })) === 'diff');
    const done = targets.filter((s) => L.hasRx(s));
    const lines = [targets.length + '件のお守り薬に、次の内容をまとめて変更します。よろしいですか？', '', L.rxText(inp), '', '（数量＝在庫の数は変えません）'];
    if (diff.length) lines.push('', '⚠ ' + diff.length + '件は、数量が 量×日数（回分）の計算と合いません:', ...diff.slice(0, 8).map((s) => '・' + s.patientName + '　' + s.drugName + '　' + (s.quantity || '') + (s.unit || '')), diff.length > 8 ? '　ほか ' + (diff.length - 8) + '件' : '');
    if (done.length) lines.push('', '※ ' + done.length + '件は、すでに入っている内容を置き換えます。');
    if (!confirm(lines.filter((x) => x !== undefined).join('\n'))) return;
    targets.forEach((s) => { RXK.forEach((k) => { s[k] = inp[k]; }); });
    save();
    rxbulk.sel.clear();
    render();
    renderRxbulk();
  });

  function render() {
    $('#today-label').textContent = L.formatDate(today());
    renderDatalists();
    renderStock();
    renderUsage();
    renderMaster();
    $$('.drug-row', rowsBox).forEach(updateRowWarn);
    renderPatients();
    renderSettings();
    renderFavButtons();
    renderFavList();
  }

  // 日付が変わったら色を更新する
  let lastDay = L.toISO(today());
  setInterval(() => {
    if (L.toISO(today()) !== lastDay) { lastDay = L.toISO(today()); render(); }
  }, 60000);

  resetStockForm();
  render();
})();
