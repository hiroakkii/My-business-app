/* 相互作用チェック用コード: 画面（貼り付けた内容は保存しない） */
(function () {
  'use strict';
  const K = window.KeggLogic;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MAX_KEGG = 40;   // KEGG MEDICUS に入れられる医薬品の数

  if (window.DRUG_DATA) {
    $('#db-meta').textContent = '薬価基準収載医薬品 ' + window.DRUG_DATA.r.length.toLocaleString() + '品目（持参薬管理と同じデータ）';
  } else {
    $('#db-meta').textContent = '薬価データを読み込めませんでした（drug-data.js）。';
  }

  // rows: [{ src, name, code, cands, skip, query }]
  let rows = [];

  function drugCell(r, i) {
    const it = r.code ? K.itemByCode(r.code) : null;
    if (it) {
      return '<span class="drug-nm">' + esc(it.name) + '</span><span class="drug-sub">' + esc(it.spec) + (it.maker ? ' / ' + esc(it.maker) : '') + '</span>' +
        (it.maker ? '' : '<span class="tag" title="後発品などを一般名でまとめて収載した品目のコードです。KEGG で見つからないときは、KEGG の検索欄で商品名を入れてください">一般名で収載</span>');
    }
    const sel = r.cands.length
      ? '<select data-pick="' + i + '"><option value="">候補から選んでください（' + r.cands.length + '件）</option>' +
        r.cands.map((c) => '<option value="' + esc(c.code) + '">' + esc(c.name + ' / ' + c.spec + (c.maker ? ' / ' + c.maker : ' / 一般名で収載')) + '</option>').join('') + '</select>'
      : '<span class="none">薬価データに見つかりません（商品名が載っていない場合は、一般名で探してください）</span>';
    return '<div class="pick">' + sel +
      '<div class="re"><input data-q="' + i + '" value="' + esc(r.query || '') + '" placeholder="名前を変えて探す（例: バクロフェン 5mg）"><button type="button" class="small" data-search="' + i + '">探す</button></div></div>';
  }

  function render() {
    $('#result').hidden = !rows.length;
    $('#rows tbody').innerHTML = rows.map((r, i) =>
      '<tr class="' + (r.skip ? 'skip' : !r.code ? 'ng' : '') + '">' +
      '<td class="src" title="' + esc(r.src) + '">' + esc(r.src) + '</td>' +
      '<td>' + drugCell(r, i) + '</td>' +
      '<td class="code">' + esc(r.code) + '</td>' +
      '<td class="ops"><label><input type="checkbox" data-skip="' + i + '"' + (r.skip ? ' checked' : '') + '> 使わない</label>' +
        (r.code && !r.skip ? '<button type="button" class="small" data-redo="' + i + '">選び直す</button>' : '') + '</td></tr>').join('');
    const codes = [...new Set(rows.filter((r) => r.code && !r.skip).map((r) => r.code))];
    const ng = rows.filter((r) => !r.code && !r.skip).length;
    const m = $('#msg');
    m.textContent = ng ? 'コードが決まっていない薬剤が ' + ng + ' 件あります（黄色の行）。' : rows.length ? 'すべての薬剤のコードが決まりました。' : '';
    m.classList.toggle('warn', ng > 0);
    $('#output').hidden = !codes.length;
    $('#out').value = codes.join('\n');
    $('#out-count').textContent = codes.length + '件' + (codes.length > MAX_KEGG ? '（KEGG に入れられるのは最大' + MAX_KEGG + '件です。分けてチェックしてください）' : '');
    $('#copy-msg').textContent = '';
  }

  $('#go').addEventListener('click', () => {
    rows = K.analyze($('#src').value).map((a) => ({ src: a.src, name: a.name, code: a.item ? a.item.code : '', cands: a.cands, skip: false, query: '' }));
    if (!rows.length) {
      $('#result').hidden = false;
      $('#rows tbody').innerHTML = '';
      $('#msg').textContent = '薬剤名を読み取れませんでした。1行に1薬剤ずつ貼り付けてください。';
      $('#msg').classList.add('warn');
      $('#output').hidden = true;
      return;
    }
    render();
  });
  $('#clear').addEventListener('click', () => { $('#src').value = ''; rows = []; render(); $('#src').focus(); });

  $('#rows').addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-pick]');
    if (sel) { rows[+sel.dataset.pick].code = sel.value; render(); return; }
    const sk = e.target.closest('input[data-skip]');
    if (sk) { rows[+sk.dataset.skip].skip = sk.checked; render(); }
  });
  function research(i) {
    const r = rows[i];
    const q = ($('input[data-q="' + i + '"]') || {}).value || '';
    r.query = q;
    r.cands = K.candidates(q.trim() || r.name);
    // 1つに決まる名前ならそのまま決める
    const it = q.trim() ? K.matchDrug(q.trim()) : null;
    r.code = it ? it.code : '';
    render();
  }
  $('#rows').addEventListener('click', (e) => {
    const s = e.target.closest('button[data-search]');
    if (s) { research(+s.dataset.search); return; }
    const b = e.target.closest('button[data-redo]');
    if (b) {
      const r = rows[+b.dataset.redo];
      const cur = K.itemByCode(r.code);
      r.cands = K.candidates(r.name);
      if (cur && !r.cands.some((c) => c.code === cur.code)) r.cands.unshift(cur);
      r.code = '';
      render();
    }
  });
  $('#rows').addEventListener('keydown', (e) => {
    const q = e.target.closest('input[data-q]');
    if (q && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); research(+q.dataset.q); }
  });

  $('#copy').addEventListener('click', async () => {
    const ta = $('#out'), text = ta.value;
    let ok = false;
    try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; } } catch (e) { ok = false; }
    if (!ok) {
      // まとめ画面のタブの中などで使えない場合の代わり
      ta.removeAttribute('readonly'); ta.focus(); ta.select();
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.setAttribute('readonly', '');
    }
    const m = $('#copy-msg');
    m.textContent = ok ? 'コピーしました。KEGG MEDICUS の「アップロード」の欄に貼り付けてください（Ctrl + V）。' : 'コピーできませんでした。コードを選んで Ctrl + C でコピーしてください。';
    m.classList.toggle('warn', !ok);
  });
  // まとめ画面から（処方管理の「相互作用チェックへ送る」）: 薬剤名を貼り付けてコードを作る
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.keggPaste !== 1 || e.source !== window.parent || window.parent === window) return;
    $('#src').value = String(d.text || '');
    $('#go').click();
    try { e.source.postMessage({ keggAck: d.id }, '*'); } catch (err) { /* 無視 */ }
  });
})();
