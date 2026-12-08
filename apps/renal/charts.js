/* 折れ線グラフ（外部のライブラリを使わず SVG で描く）
 * RenalCharts.line(要素, {
 *   series: [{ name, color, points: [{ t: 時刻値, v: 数値 }] }],   // 2本まで
 *   refs:   [{ name, color, segments: [{ t0, t1, v }] }],          // 基準線（初期体重など）
 *   unit: 'mL', decimals: 0, zero: true（0 の線を必ず入れる）, from, to（横軸の範囲。省略時はデータから）
 * })
 * 横軸は日付、縦軸は1つだけ。点に近づけると、その日の値を吹き出しで表示する（腹膜透析管理の charts.js と同じもの）。
 */
(function () {
  'use strict';
  const P = window.RenalLogic;
  const NS = 'http://www.w3.org/2000/svg';
  const H = 230, M = { top: 12, right: 18, bottom: 28, left: 52 };

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    Object.keys(attrs || {}).forEach((k) => e.setAttribute(k, attrs[k]));
    if (parent) parent.appendChild(e);
    return e;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function fmt(v, decimals) {
    return v == null ? '' : Number(v).toLocaleString('ja-JP', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }

  function dateLabel(t, prev) {
    const d = new Date(t);
    const md = (d.getMonth() + 1) + '/' + d.getDate();
    return !prev || new Date(prev).getFullYear() !== d.getFullYear() ? d.getFullYear() + '/' + md : md;
  }

  function line(box, opt) {
    box.innerHTML = '';
    const tip = document.getElementById('tip');
    const series = opt.series.map((s) => Object.assign({}, s, { points: s.points.filter((p) => p.v != null).sort((a, b) => a.t - b.t) }));
    const all = series.flatMap((s) => s.points);
    const offDays = (opt.offDays || []).slice().sort((a, b) => a - b);   // 透析休みの日（線を切り、「休」を表示）
    if (!all.length) {
      box.innerHTML = '<div class="nodata">' + (offDays.length ? 'この期間は透析休みの日だけです。' : 'この期間の記録はありません。') + '</div>';
      return;
    }
    const refs = (opt.refs || []).filter((r) => r.segments.length);

    // 凡例（2本以上のときと、基準線があるとき）
    if (series.length + refs.length > 1) {
      const lg = document.createElement('div');
      lg.className = 'legend';
      lg.innerHTML = series.map((s) => '<span><i style="border-color:' + s.color + '"></i>' + esc(s.name) + '</span>').join('') +
        refs.map((r) => '<span><i class="dash" style="border-color:' + r.color + '"></i>' + esc(r.name) + '</span>').join('');
      box.appendChild(lg);
    }

    const W = Math.max(320, box.clientWidth || 640);
    const iw = W - M.left - M.right, ih = H - M.top - M.bottom;
    let t0 = opt.from != null && isFinite(opt.from) ? opt.from : Math.min(...all.map((p) => p.t));
    let t1 = opt.to != null && isFinite(opt.to) ? opt.to : Math.max(...all.map((p) => p.t));
    if (t1 - t0 < P.DAY * 2) { t0 -= P.DAY * 3; t1 += P.DAY * 3; }   // 記録が1日分だけでも幅を持たせる
    const vals = all.map((p) => p.v).concat(refs.flatMap((r) => r.segments.filter((g) => g.t1 >= t0 && g.t0 <= t1).map((g) => g.v)));
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (opt.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
    const yt = P.niceTicks(opt.zero && lo >= 0 ? lo : lo - pad, hi + pad, 5, Math.pow(10, -(opt.decimals || 0)));
    // 目盛りの数字の桁: 間隔に合わせる（変動が小さいときは 0.05 刻みで小数第2位まで、大きいときは 0.2 刻みで第1位まで など）
    const tickDec = Math.min(opt.decimals || 0, Math.max(0, -Math.floor(Math.log10(yt.step) + 1e-9)));
    const x = (t) => M.left + (t - t0) / (t1 - t0) * iw;
    const y = (v) => M.top + (1 - (v - yt.min) / (yt.max - yt.min)) * ih;

    const svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': opt.label || '' }, box);
    // 目盛り（横線は薄い実線）
    const g = el('g', {}, svg);
    yt.ticks.forEach((v) => {
      el('line', { x1: M.left, x2: W - M.right, y1: y(v), y2: y(v), stroke: v === 0 && opt.zero ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1 }, g);
      el('text', { x: M.left - 6, y: y(v) + 4, 'text-anchor': 'end' }, g).textContent = fmt(v, tickDec);
    });
    let prev = null;
    P.timeTicks(t0, t1, Math.max(3, Math.floor(iw / 90))).forEach((t) => {
      el('line', { x1: x(t), x2: x(t), y1: H - M.bottom, y2: H - M.bottom + 4, stroke: 'var(--axis)' }, g);
      el('text', { x: x(t), y: H - M.bottom + 16, 'text-anchor': 'middle' }, g).textContent = dateLabel(t, prev);
      prev = t;
    });
    el('line', { x1: M.left, x2: W - M.right, y1: H - M.bottom, y2: H - M.bottom, stroke: 'var(--axis)' }, g);

    // 基準線（初期体重。変更があれば段になる）
    refs.forEach((r) => {
      r.segments.forEach((sg, i) => {
        const a = Math.max(sg.t0, t0), b = Math.min(sg.t1, t1);
        if (b < a) return;
        el('line', { x1: x(a), x2: x(b), y1: y(sg.v), y2: y(sg.v), stroke: r.color, 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }, svg);
        if (i + 1 < r.segments.length) {
          const nx = r.segments[i + 1];
          if (nx.t0 <= t1) el('line', { x1: x(b), x2: x(b), y1: y(sg.v), y2: y(nx.v), stroke: r.color, 'stroke-width': 1, 'stroke-dasharray': '2 3' }, svg);
        }
        // 名前は線のすぐ下に（体重の点は初期体重より上にあることが多いので重なりにくい）
        const below = y(sg.v) + 14 <= H - M.bottom - 2;
        const lbl = el('text', { x: x(a) + (i > 0 ? 8 : 4), y: below ? y(sg.v) + 13 : y(sg.v) - 5, class: 'ref-label' }, svg);
        lbl.textContent = r.name + ' ' + fmt(sg.v, opt.decimals);
      });
    });

    // 折れ線と点（点は背景色の縁取りで重なっても見えるように）。記録のない日・透析休みの日は前後の点をそのまま結ぶ
    series.forEach((s) => {
      if (s.points.length > 1) {
        el('polyline', { points: s.points.map((p) => x(p.t) + ',' + y(p.v)).join(' '), fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
      }
      s.points.forEach((p) => el('circle', { cx: x(p.t), cy: y(p.v), r: 4, fill: s.color, stroke: 'var(--surface-1)', 'stroke-width': 2 }, svg));
    });

    // 透析休みの日: 線がその日を通る所に白抜きの印と「休」。前後に点が無い（線が通らない）ときは横軸の上に「休」
    offDays.forEach((t) => {
      if (t < t0 || t > t1) return;
      const s = series[0];
      const i = s.points.findIndex((p) => p.t > t);
      const a = i > 0 ? s.points[i - 1] : null, b = i >= 0 ? s.points[i] : null;
      if (a && b) {
        const v = a.v + (b.v - a.v) * (t - a.t) / (b.t - a.t);
        const cx = x(t), cy = y(v);
        el('circle', { cx, cy, r: 6, fill: 'var(--surface-1)', stroke: 'var(--ref)', 'stroke-width': 2, 'stroke-dasharray': '3 2' }, svg);
        const up = cy - 16 >= M.top;
        el('text', { x: cx, y: up ? cy - 11 : cy + 20, 'text-anchor': 'middle', class: 'off-label' }, svg).textContent = '休';
      } else {
        el('text', { x: x(t), y: H - M.bottom - 4, 'text-anchor': 'middle', class: 'off-label' }, svg).textContent = '休';
      }
    });

    // 吹き出し（縦線＋その日の値）
    const hover = el('g', { visibility: 'hidden' }, svg);
    const vline = el('line', { y1: M.top, y2: H - M.bottom, stroke: 'var(--axis)', 'stroke-width': 1 }, hover);
    const dots = series.map((s) => el('circle', { r: 6, fill: s.color, stroke: 'var(--surface-1)', 'stroke-width': 2 }, hover));
    const days = Array.from(new Set(all.map((p) => p.t).concat(offDays.filter((t) => t >= t0 && t <= t1)))).sort((a, b) => a - b);
    const hit = el('rect', { x: M.left, y: M.top, width: iw, height: ih, fill: 'transparent' }, svg);
    function show(ev) {
      const r = svg.getBoundingClientRect();
      const px = (ev.clientX - r.left) * (W / r.width);
      let best = days[0];
      days.forEach((t) => { if (Math.abs(x(t) - px) < Math.abs(x(best) - px)) best = t; });
      hover.setAttribute('visibility', 'visible');
      vline.setAttribute('x1', x(best)); vline.setAttribute('x2', x(best));
      const rows = [];
      series.forEach((s, i) => {
        const p = s.points.find((q) => q.t === best);
        dots[i].setAttribute('visibility', p ? 'visible' : 'hidden');
        if (p) { dots[i].setAttribute('cx', x(p.t)); dots[i].setAttribute('cy', y(p.v)); }
        const off = !p && offDays.includes(best);
        rows.push('<div><i style="background:' + s.color + '"></i>' + esc(s.name) + '　' + (p ? fmt(p.v, s.decimals != null ? s.decimals : opt.decimals) + ' ' + esc(opt.unit) : off ? '透析休み' : '－') + '</div>');
      });
      refs.forEach((rf) => {
        const sg = rf.segments.filter((q) => q.t0 <= best).pop();
        if (sg) rows.push('<div><i style="background:' + rf.color + '"></i>' + esc(rf.name) + '　' + fmt(sg.v, opt.decimals) + ' ' + esc(opt.unit) + '</div>');
      });
      if (opt.extra) { const ex = opt.extra(best); if (ex) rows.push('<div>' + esc(ex) + '</div>'); }
      tip.innerHTML = '<div class="d">' + esc(P.fmtDate(best)) + '</div>' + rows.join('');
      tip.hidden = false;
      const tw = tip.offsetWidth;
      const left = ev.clientX + 14 + tw > window.innerWidth ? ev.clientX - tw - 14 : ev.clientX + 14;
      tip.style.left = left + 'px';
      tip.style.top = Math.max(4, ev.clientY - 20) + 'px';
    }
    function hide() { hover.setAttribute('visibility', 'hidden'); tip.hidden = true; }
    hit.addEventListener('mousemove', show);
    hit.addEventListener('mouseleave', hide);
  }

  window.RenalCharts = { line };
})();
