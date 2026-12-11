/* 処方管理の印刷（週間一覧・詳細一覧・月間カレンダー・FAX用紙・施設残薬一覧・往診日程）
 * 以前の Excel（処方管理台帳）のマクロで作っていた印刷物と同じ内容・配置。
 * どれも { title, paper, margin, pages:[HTML], info, error } を返す。用紙の大きさは mm で決め打ち（.page＝用紙から余白を除いた大きさ）。
 */
(function (root) {
  'use strict';
  const L = root.ShohoLogic;
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const PAPER = {
    'A4 portrait': [210, 297], 'A4 landscape': [297, 210],
    'A5 portrait': [148, 210], 'A5 landscape': [210, 148],
  };
  // m: [上下, 左右] mm
  function pageBox(paper, m) { const p = PAPER[paper]; return { w: p[0] - m[1] * 2, h: p[1] - m[0] * 2 }; }
  function page(box, cls, inner) {
    return '<div class="page ' + cls + '" style="width:' + box.w + 'mm;height:' + box.h + 'mm">' + inner + '</div>';
  }
  const ymd = (iso) => { const d = iso.split('-'); return +d[0] + '/' + +d[1] + '/' + +d[2]; };
  const md = (iso) => { const d = iso.split('-'); return +d[1] + '/' + +d[2]; };
  const jp = (iso) => { const d = iso.split('-'); return +d[0] + '年' + +d[1] + '月' + +d[2] + '日'; };
  const mdw = (iso) => md(iso) + '(' + L.weekday(iso) + ')';
  function footer(out, no, total) {
    return '<div class="pf"><span>出力日 ' + ymd(out) + '</span><span>' + no + ' / ' + total + '</span></div>';
  }

  // ---------- 週間一覧（7日分。A4 縦か横） ----------
  function week(db, start, land, out) {
    const paper = land ? 'A4 landscape' : 'A4 portrait', margin = [10, 10], box = pageBox(paper, margin);
    const end = L.addDays(start, 6);
    const data = L.visitsByDay(db.patients, db.facilities, start, end);
    const days = Object.keys(data).sort();
    const LINE = 4.8;
    const cap = Math.max(5, Math.floor((box.h - 10 - 12 - 6 - 2) / LINE) - 1);   // つづきの施設名の1行分をあける
    let total = 0;
    const cols = days.map((d) => {
      const lines = [];
      data[d].groups.forEach((g) => {
        if (g.label) lines.push({ t: '＜' + g.label + '＞', f: true });
        g.items.forEach((e) => lines.push({ t: L.withNote(e.name, e.note), f: false, in: !!g.label, g: g.label }));
      });
      total += data[d].count;
      return { d, n: data[d].count, lines };
    });
    const nPages = Math.max(1, Math.ceil(Math.max.apply(null, cols.map((c) => c.lines.length)) / cap));
    const pages = [];
    for (let pg = 0; pg < nPages; pg++) {
      const head = cols.map((c) => '<th><div class="fit">' + md(c.d) + '（' + L.weekday(c.d) + '）</div><div class="fit">' + c.n + ' 名' + (pg && c.lines.length > pg * cap ? '（つづき）' : '') + '</div></th>').join('');
      const body = cols.map((c) => {
        const part = c.lines.slice(pg * cap, (pg + 1) * cap);
        if (part.length && part[0].in && part[0].g) part.unshift({ t: '＜' + part[0].g + '＞つづき', f: true });
        if (part.length > cap && part[part.length - 1].f) part.pop();
        const inner = part.length ? part.map((x) => '<div class="ln fit' + (x.f ? ' fac' : '') + (x.in ? ' in' : '') + '">' + esc(x.t) + '</div>').join('')
          : (pg === 0 ? '<div class="ln none">―</div>' : '');
        return '<td>' + inner + '</td>';
      }).join('');
      pages.push(page(box, 'p-week',
        '<div class="pt">週間往診予定表　' + ymd(start) + ' ～ ' + md(end) + '　（計 ' + total + ' 名）</div>' +
        '<table class="wk" style="--ln:' + LINE + 'mm"><thead><tr>' + head + '</tr></thead><tbody><tr>' + body + '</tr></tbody></table>' +
        footer(out, pg + 1, nPages)));
    }
    return { title: '週間一覧', paper, margin, pages, info: ymd(start) + ' ～ ' + md(end) + '・計 ' + total + ' 名・' + nPages + ' ページ' };
  }

  // ---------- 詳細一覧（7日分。1日1ページ・A4 縦） ----------
  function detail(db, start, out) {
    const paper = 'A4 portrait', margin = [10, 10], box = pageBox(paper, margin);
    const end = L.addDays(start, 6);
    const data = L.visitsByDay(db.patients, db.facilities, start, end);
    const ROW = 8, FROW = 6.5, avail = box.h - 11 - 8 - 6 - 2;
    const chunks = [];   // { d, n, rows, cont }
    let total = 0;
    Object.keys(data).sort().forEach((d) => {
      const day = data[d];
      total += day.count;
      const rows = [];
      let no = 0;
      day.groups.forEach((g) => {
        if (g.label) rows.push({ fac: g.label });
        g.items.forEach((e) => rows.push({ no: ++no, e, in: !!g.label, g: g.label }));
      });
      let cur = [], h = 0, cont = false;
      rows.forEach((r) => {
        const rh = r.fac ? FROW : ROW;
        if (h + rh > avail && cur.length) {
          const carry = cur[cur.length - 1].fac ? [cur.pop()] : [];   // 施設名だけがページの最後に残らないように
          chunks.push({ d, n: day.count, rows: cur, cont });
          cur = carry; h = carry.length ? FROW : 0; cont = true;
          if (!carry.length && r.in) { cur.push({ fac: r.g + '＞（つづき）', raw: true }); h += FROW; }
        }
        cur.push(r); h += rh;
      });
      chunks.push({ d, n: day.count, rows: cur, cont });
    });
    const box4 = '<span class="ck"></span>';
    const pages = chunks.map((c, i) => {
      const body = c.rows.length ? c.rows.map((r) => r.fac
        ? '<tr class="fac"><td colspan="9"><div class="fit">＜' + esc(r.fac) + (r.raw ? '' : '＞') + '</div></td></tr>'
        : '<tr><td class="c">' + r.no + '</td><td><div class="fit' + (r.in ? ' in' : '') + '">' + esc(r.e.name) + '</div></td>' +
          '<td class="c">' + (r.e.days ? r.e.days + '日' : '') + '</td><td class="c">' + (r.e.prev ? mdw(r.e.prev) : '') + '</td>' +
          '<td class="c zan">' + (r.e.zanBefore ? mdw(r.e.zanBefore) : '') + '</td>' +
          '<td class="c">' + box4 + '</td><td class="c">' + box4 + '</td><td class="c">' + box4 + '</td>' +
          '<td><div class="fit">' + esc(r.e.memo) + '</div></td></tr>').join('')
        : '<tr><td colspan="9" class="none">往診予定はありません</td></tr>';
      return page(box, 'p-detail',
        '<div class="band">' + jp(c.d) + '（' + L.weekday(c.d) + '）　往診予定　' + c.n + ' 名' + (c.cont ? '（つづき）' : '') + '</div>' +
        '<table class="dt" style="--row:' + ROW + 'mm;--frow:' + FROW + 'mm"><colgroup><col style="width:8mm"><col style="width:46mm"><col style="width:15mm"><col style="width:22mm"><col style="width:22mm">' +
        '<col style="width:11mm"><col style="width:11mm"><col style="width:12mm"><col></colgroup>' +
        '<thead><tr><th>No</th><th>患者名</th><th>処方日数</th><th>前回往診日</th><th>残薬最終日</th><th>調剤</th><th>監査</th><th>お届け</th><th>備考</th></tr></thead>' +
        '<tbody>' + body + '</tbody></table>' + footer(out, i + 1, chunks.length));
    });
    return { title: '詳細一覧', paper, margin, pages, info: ymd(start) + ' ～ ' + md(end) + '・計 ' + total + ' 名・' + pages.length + ' ページ' };
  }

  // ---------- 月間カレンダー（担当薬局ごとに A4 横1枚） ----------
  // pharm: 薬局名か '' （＝設定の「カレンダーの薬局」をまとめて）
  function calendarPharmacies(db, ym) {
    const c = L.calendarData(db.patients, db.log, db.facilities, ym);
    const have = Object.keys(c.pharmacies);
    const inPatients = new Set(db.patients.map((p) => String(p.pharmacy || '').trim()).filter(Boolean));
    return { c, have, inPatients };
  }
  function calendar(db, ym, pharm, out, holidays) {
    const paper = 'A4 landscape', margin = [8, 8], box = pageBox(paper, margin);
    const { c, have, inPatients } = calendarPharmacies(db, ym);
    let list, skipped = [];
    if (pharm) list = [pharm];
    else {
      list = [];
      (db.pharmacies || []).forEach((p) => {
        const n = String(p || '').trim();
        if (!n || list.includes(n)) return;
        if (have.includes(n) || inPatients.has(n)) list.push(n); else skipped.push(n);
      });
      if (!list.length) return { error: '「設定」の「月間カレンダーの薬局」に、担当薬局として使われている薬局がありません。' + (skipped.length ? '（見つからない薬局: ' + skipped.join('、') + '）' : '') };
    }
    const hol = new Set(holidays || []);
    const rowsOf = (ph, d) => L.dayRows((c.pharmacies[ph] && c.pharmacies[ph].days[d]) || []);
    // 週の高さ＝その週でいちばん多い日（まとめて作るときは全薬局で同じ）
    const wkRows = c.weeks.map((w) => Math.max(1, Math.max.apply(null, w.map((d) => Math.max.apply(null, list.map((ph) => rowsOf(ph, d)))))));
    const DATE_H = 5.5, avail = box.h - 12 - 7 - 7;
    const totalRows = wkRows.reduce((a, b) => a + b, 0);
    const lineH = Math.min(4.6, (avail - c.weeks.length * DATE_H) / totalRows);
    const extra = Math.max(0, (avail - c.weeks.length * DATE_H - totalRows * lineH) / c.weeks.length);
    const [y, m] = ym.split('-').map(Number);
    const pages = list.map((ph) => {
      const P = c.pharmacies[ph] || { days: {}, count: 0 };
      const weeks = c.weeks.map((w, wi) => '<div class="cw" style="height:' + (DATE_H + wkRows[wi] * lineH + extra).toFixed(2) + 'mm">' +
        w.map((d, di) => {
          const inM = d >= c.start && d <= c.end;
          const lines = P.days[d] || [];
          const cls = (inM ? '' : ' out') + (di === 5 ? ' sat' : '') + (di === 6 || hol.has(d) ? ' sun' : '');
          return '<div class="cd' + cls + '"><div class="cn">' + (+d.slice(8)) + '</div><div class="cl">' +
            lines.map((x) => '<div class="fit' + (x.fac ? ' fac' : '') + '">' + esc(x.text) + '</div>').join('') + '</div></div>';
        }).join('') + '</div>').join('');
      return page(box, 'p-cal',
        '<div class="ct"><span class="cy">' + y + '年' + m + '月　往診予定</span><span class="cp fit">' + esc(ph) + '</span></div>' +
        '<div class="cwd">' + ['月', '火', '水', '木', '金', '土', '日'].map((x, i) => '<div class="' + (i === 5 ? 'sat' : i === 6 ? 'sun' : '') + '">' + x + '</div>').join('') + '</div>' +
        '<div class="cg" style="--ln:' + lineH.toFixed(2) + 'mm">' + weeks + '</div>' +
        '<div class="pf"><span>※ 施設の患者は＜施設名＞で表示　※ 先の日付は、手動の往診日か往診間隔から計算した見込み</span><span>出力日 ' + ymd(out) + '</span></div>');
    });
    return { title: '月間カレンダー', paper, margin, pages,
      info: y + '年' + m + '月・' + list.length + ' 薬局' + (skipped.length ? '（担当の患者がいないため作らなかった薬局: ' + skipped.join('、') + '）' : '') };
  }

  // ---------- FAX用紙（FAX にチェックのある施設ごとに A4 縦1枚） ----------
  function fax(db, today, holidays, out) {
    const paper = 'A4 portrait', margin = [5, 6], box = pageBox(paper, margin);
    const f = L.faxSheets(db.facilities, db.patients, today, holidays);
    if (!f.sheets.length) {
      return { error: 'FAX用紙を作る施設がありません。「施設残薬・FAX」で FAX にチェックがあり、全体往診日が決まる施設（在籍の患者がいる施設）が対象です。' +
        (f.skipped.length ? '（全体往診日が決まらない施設: ' + f.skipped.join('、') + '）' : '') };
    }
    const s = db.sender || {};
    const rows = Array.from({ length: 18 }, () => '<tr><td></td><td></td></tr>').join('');
    const pages = f.sheets.map((x) => page(box, 'p-fax',
      '<div class="fx-at"><span class="nm fit">' + esc(x.atena) + '</span><span>御中</span></div>' +
      '<div class="fx-tt">必要薬剤について</div>' +
      '<div class="fx-dt"><span class="fit">' + jp(x.faxDay) + '</span></div>' +
      '<div class="fx-ex"><div class="fit">翌月定期処方予定日までに※足りなくなる薬剤　がありましたら記入してください。</div><div class="fit">※下剤、解熱鎮痛剤、外用薬（点眼、湿布、軟膏など）などの薬剤</div></div>' +
      '<div class="fx-sh fit">＜<span class="d">' + jp(x.shime) + '</span>までにFAXにて返信いただけると助かります。＞</div>' +
      '<table class="fx-tb"><thead><tr><th>患者名</th><th>薬剤と必要数</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="fx-nx fit">翌月定期処方予定日：<span class="d">' + jp(x.from) + '</span>から<span class="d">' + (x.to ? jp(x.to) : '') + '</span>の間</div>' +
      '<div class="fx-snd"><div>' + esc(s.name || '') + '</div><div>TEL：' + esc(s.tel || '') + '</div><div>FAX：' + esc(s.fax || '') + '</div></div>'));
    return { title: 'FAX用紙', paper, margin, pages,
      info: f.sheets.length + ' 施設' + (f.skipped.length ? '（全体往診日が決まらないため作らなかった施設: ' + f.skipped.join('、') + '）' : '') +
        (!s.name ? '　※ 差出人が空欄です（「設定」で入力できます）' : '') };
  }

  // ---------- 施設残薬一覧（A5 縦1枚） ----------
  function facilityZan(db, today, holidays, out) {
    const paper = 'A5 portrait', margin = [19, 18], box = pageBox(paper, margin);
    const z = L.facilityZanList(db.facilities, db.patients, today, holidays);
    if (!z.rows.length) return { error: '印刷できる施設がありません。残薬日が入っている施設（在籍の患者がいる施設）が対象です。' };
    const rowH = Math.min(8, (box.h - 16) / (z.rows.length + 1));
    const pages = [page(box, 'p-fz',
      '<div class="a5t"><span class="t1">施設残薬　一覧</span><span class="t2">' + ymd(out) + ' 作成</span></div>' +
      '<table class="a5tb" style="--row:' + rowH.toFixed(2) + 'mm"><colgroup><col><col style="width:32mm"></colgroup>' +
      '<thead><tr><th class="l">施設名</th><th>残薬日</th></tr></thead><tbody>' +
      z.rows.map((r) => '<tr><td><div class="fit">' + esc(r.name) + '</div></td><td class="c">' + ymd(r.zan) + '</td></tr>').join('') +
      '</tbody></table>')];
    return { title: '施設残薬一覧', paper, margin, pages, info: z.rows.length + ' 施設' + (z.skipped ? '（残薬日が空欄のため載せなかった施設: ' + z.skipped + ' 件）' : '') };
  }

  // ---------- 往診日程（FAX にチェックのある施設。A5 横1枚） ----------
  function schedule(db, today, holidays, out) {
    const paper = 'A5 landscape', margin = [19, 6], box = pageBox(paper, margin);
    const v = L.visitSchedule(db.facilities, db.patients, today, holidays);
    if (!v.length) return { error: '「施設残薬・FAX」で FAX にチェックのある施設がありません。' };
    const rowH = Math.min(9, (box.h - 20) / (v.length + 1));
    const dc = (iso) => '<td class="c d">' + (iso ? md(iso) : '') + '</td>';
    const pages = [page(box, 'p-sc',
      '<div class="a5t"><span class="t1 big">往診日程</span><span class="t2">' + ymd(out) + ' 作成</span></div>' +
      '<table class="a5tb" style="--row:' + rowH.toFixed(2) + 'mm"><colgroup><col><col style="width:27mm"><col style="width:27mm">' +
      '<col style="width:23.5mm"><col style="width:23.5mm"><col style="width:23.5mm"><col style="width:23.5mm"></colgroup>' +
      '<thead><tr><th class="l">施設名</th><th class="l">TEL番号</th><th class="l">FAX番号</th><th>全体往診日</th><th>締め切り</th><th>FAX日</th><th>次回定期予定</th></tr></thead><tbody>' +
      v.map((r) => '<tr><td><div class="fit">' + esc(r.name) + '</div></td><td><div class="fit">' + esc(r.tel) + '</div></td><td><div class="fit">' + esc(r.faxNo) + '</div></td>' +
        dc(r.visit) + dc(r.shime) + dc(r.faxDay) + dc(r.nextReg) + '</tr>').join('') +
      '</tbody></table>')];
    return { title: '往診日程', paper, margin, pages, info: v.length + ' 施設' };
  }

  // 枠に収まらない文字を縮める（表示してから呼ぶ）
  function fitText(rootEl) {
    rootEl.querySelectorAll('.fit').forEach((el) => {
      el.style.fontSize = '';
      if (el.scrollWidth <= el.clientWidth + 0.5) return;
      const base = parseFloat(getComputedStyle(el).fontSize);
      let size = base;
      while (el.scrollWidth > el.clientWidth + 0.5 && size > base * 0.45) {
        size *= 0.93;
        el.style.fontSize = size.toFixed(2) + 'px';
      }
    });
  }

  root.ShohoPrint = { PAPER, week, detail, calendar, calendarPharmacies, fax, facilityZan, schedule, fitText };
})(typeof window !== 'undefined' ? window : globalThis);
