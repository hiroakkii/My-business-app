/* 投与と採血のタイミングのグラフ（外部のライブラリを使わず SVG で描く）
 * BloodCharts.timeline(要素, {
 *   from, to,                                   // 横軸の範囲（時刻値）
 *   lanes: [{ name, color, events: [{ t, text, mark }] }],   // 上の帯（投与・採血の印）
 *   panels: [{ name, unit, decimals, color, points: [{ t, v }], step, refs: [{ v, text }] }],   // 下の折れ線
 *   guides: [{ t, color, dash }],               // 全体を通す縦の線（投与日・採血日）
 *   tip: (t) => html                            // 点に近づけたときの吹き出しの中身
 * })
 * 横軸（日付）は全部の段で共通。印に近づけると、その日の投与と採血を吹き出しで表示する。
 */
(function () {
  'use strict';
  const P = window.BloodLogic;
  const NS = 'http://www.w3.org/2000/svg';
  const M = { top: 6, right: 18, bottom: 26, left: 64 };
  const LANE_H = 24, GAP = 24;

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    Object.keys(attrs || {}).forEach((k) => e.setAttribute(k, attrs[k]));
    if (parent) parent.appendChild(e);
    return e;
  }
  function fmt(v, d) {
    return v == null ? '' : Number(v).toLocaleString('ja-JP', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
  }
  function dateLabel(t, prev) {
    const d = new Date(t);
    const md = (d.getMonth() + 1) + '/' + d.getDate();
    return !prev || new Date(prev).getFullYear() !== d.getFullYear() ? d.getFullYear() + '/' + md : md;
  }

  function timeline(box, opt) {
    box.innerHTML = '';
    const PANEL_H = opt.panelH || 132;   // 折れ線1段の高さ（印刷では低くして1ページに収める）
    const tip = document.getElementById('tip');
    const lanes = (opt.lanes || []).filter((l) => l.events.length || l.always);
    const panels = opt.panels || [];
    const times = lanes.flatMap((l) => l.events.map((e) => e.t)).concat(panels.flatMap((p) => p.points.map((q) => q.t)));
    if (!times.length) { box.innerHTML = '<div class="nodata">この期間の記録はありません。</div>'; return; }
    let t0 = opt.from != null && isFinite(opt.from) ? opt.from : Math.min(...times);
    let t1 = opt.to != null && isFinite(opt.to) ? opt.to : Math.max(...times);
    if (t1 - t0 < P.DAY * 6) { const c = (t0 + t1) / 2; t0 = c - P.DAY * 3.5; t1 = c + P.DAY * 3.5; }   // 短い期間でも幅を持たせる
    const pad = (t1 - t0) * 0.02;
    t0 -= pad; t1 += pad;

    const W = Math.max(360, box.clientWidth || 800);
    const iw = W - M.left - M.right;
    const x = (t) => M.left + (t - t0) / (t1 - t0) * iw;
    const lanesH = lanes.length * LANE_H;
    const H = M.top + lanesH + panels.length * (PANEL_H + GAP) + M.bottom;
    const bottom = H - M.bottom;
    const svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': opt.label || '' }, box);
    const g = el('g', {}, svg);

    // 縦の線（投与日・採血日）を全部の段に通す
    (opt.guides || []).forEach((gd) => {
      if (gd.t < t0 || gd.t > t1) return;
      el('line', { x1: x(gd.t), x2: x(gd.t), y1: M.top, y2: bottom, stroke: gd.color, 'stroke-width': 1, 'stroke-opacity': gd.opacity || 0.35, 'stroke-dasharray': gd.dash || '' }, g);
    });

    // 上の帯: 投与（製剤の種類ごと）と採血の印
    lanes.forEach((ln, i) => {
      const y0 = M.top + i * LANE_H, cy = y0 + LANE_H / 2;
      el('rect', { x: M.left, y: y0 + 1, width: iw, height: LANE_H - 2, fill: i % 2 ? 'var(--lane-2)' : 'var(--lane-1)' }, g);
      el('text', { x: M.left - 6, y: cy + 4, 'text-anchor': 'end', class: 'lane-label', fill: ln.color }, g).textContent = ln.name;
      let lastX = -1e9;
      ln.events.filter((e) => e.t >= t0 && e.t <= t1).sort((a, b) => a.t - b.t).forEach((e) => {
        const cx = x(e.t);
        if (ln.kind === 'lab') {
          el('circle', { cx, cy, r: e.mark ? 6 : 4.5, fill: e.mark ? ln.markColor || ln.color : 'var(--surface-1)', stroke: ln.color, 'stroke-width': 2 }, g);
          if (e.mark) el('text', { x: cx, y: cy + 3.5, 'text-anchor': 'middle', class: 'lane-mark' }, g).textContent = e.mark;
        } else {
          el('rect', { x: cx - 5, y: cy - 7, width: 10, height: 14, rx: 2, fill: ln.color }, g);
          if (e.text && cx - lastX >= 26) {
            el('text', { x: cx + 7, y: cy + 4, class: 'lane-num', fill: ln.color }, g).textContent = e.text;
            lastX = cx;
          }
        }
      });
    });

    // 下の折れ線
    panels.forEach((pn, i) => {
      const top = M.top + lanesH + GAP + i * (PANEL_H + GAP), ih = PANEL_H - 20;
      const pts = pn.points.filter((q) => q.v != null).sort((a, b) => a.t - b.t);
      const vis = pts.filter((q) => q.t >= t0 && q.t <= t1);
      el('text', { x: M.left - 58, y: top - 2, class: 'panel-label', fill: pn.color }, g).textContent = pn.name + (pn.unit ? '（' + pn.unit + '）' : '');
      const y0 = top + 8;
      if (!vis.length && !(pn.step && pts.length)) {
        el('text', { x: M.left + iw / 2, y: y0 + ih / 2, 'text-anchor': 'middle', class: 'panel-empty' }, g).textContent = 'この期間の記録はありません';
        el('line', { x1: M.left, x2: W - M.right, y1: y0 + ih, y2: y0 + ih, stroke: 'var(--axis)' }, g);
        return;
      }
      // 階段（累積）は期間の前の値から始める
      let line = vis;
      if (pn.step) {
        const before = pts.filter((q) => q.t < t0).pop();
        line = (before ? [{ t: t0, v: before.v }] : [{ t: t0, v: 0 }]).concat(vis);
        line.push({ t: t1, v: line[line.length - 1].v });
      }
      const refs = (pn.refs || []);
      const vals = line.map((q) => q.v).concat(refs.map((r) => r.v));
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (pn.zero) lo = Math.min(lo, 0);
      const padv = (hi - lo) * 0.1 || Math.abs(hi) * 0.1 || 1;
      const yt = P.niceTicks(pn.zero && lo >= 0 ? lo : lo - padv, hi + padv, 4, Math.pow(10, -(pn.decimals || 0)));
      const tickDec = Math.min(pn.decimals || 0, Math.max(0, -Math.floor(Math.log10(yt.step) + 1e-9)));
      const y = (v) => y0 + (1 - (v - yt.min) / (yt.max - yt.min)) * ih;
      yt.ticks.forEach((v) => {
        el('line', { x1: M.left, x2: W - M.right, y1: y(v), y2: y(v), stroke: 'var(--grid)' }, g);
        el('text', { x: M.left - 6, y: y(v) + 4, 'text-anchor': 'end' }, g).textContent = fmt(v, tickDec);
      });
      el('line', { x1: M.left, x2: W - M.right, y1: y0 + ih, y2: y0 + ih, stroke: 'var(--axis)' }, g);
      refs.forEach((r) => {
        if (r.v < yt.min || r.v > yt.max) return;
        el('line', { x1: M.left, x2: W - M.right, y1: y(r.v), y2: y(r.v), stroke: r.color || 'var(--danger)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }, g);
        el('text', { x: M.left + 4, y: y(r.v) - 4, class: 'ref-label', fill: r.color || 'var(--danger)' }, g).textContent = r.text;
      });
      if (pn.step) {
        let d = '';
        line.forEach((q, k) => { d += (k ? 'H' + x(q.t) + 'V' + y(q.v) : 'M' + x(q.t) + ',' + y(q.v)); });
        el('path', { d, fill: 'none', stroke: pn.color, 'stroke-width': 2 }, g);
        vis.forEach((q) => el('circle', { cx: x(q.t), cy: y(q.v), r: 3, fill: pn.color }, g));
      } else {
        if (vis.length > 1) el('polyline', { points: vis.map((q) => x(q.t) + ',' + y(q.v)).join(' '), fill: 'none', stroke: pn.color, 'stroke-width': 2, 'stroke-linejoin': 'round' }, g);
        vis.forEach((q) => el('circle', { cx: x(q.t), cy: y(q.v), r: 4, fill: pn.color, stroke: 'var(--surface-1)', 'stroke-width': 2 }, g));
      }
    });

    // 横軸（日付）
    let prev = null;
    P.timeTicks(Math.ceil(t0 / P.DAY) * P.DAY, t1, Math.max(3, Math.floor(iw / 90))).forEach((t) => {
      if (t < t0) return;
      el('line', { x1: x(t), x2: x(t), y1: bottom, y2: bottom + 4, stroke: 'var(--axis)' }, g);
      el('text', { x: x(t), y: bottom + 16, 'text-anchor': 'middle' }, g).textContent = dateLabel(t, prev);
      prev = t;
    });

    // 吹き出し（縦線＋その日の投与・採血）
    if (!opt.tip || !tip) return;
    const days = Array.from(new Set(times.filter((t) => t >= t0 && t <= t1))).sort((a, b) => a - b);
    if (!days.length) return;
    const hover = el('line', { y1: M.top, y2: bottom, stroke: 'var(--ink)', 'stroke-width': 1, visibility: 'hidden' }, svg);
    const hit = el('rect', { x: M.left, y: M.top, width: iw, height: bottom - M.top, fill: 'transparent' }, svg);
    function show(ev) {
      const r = svg.getBoundingClientRect();
      const px = (ev.clientX - r.left) * (W / r.width);
      let best = days[0];
      days.forEach((t) => { if (Math.abs(x(t) - px) < Math.abs(x(best) - px)) best = t; });
      hover.setAttribute('x1', x(best)); hover.setAttribute('x2', x(best)); hover.setAttribute('visibility', 'visible');
      tip.innerHTML = opt.tip(best);
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = (ev.clientX + 14 + tw > window.innerWidth ? ev.clientX - tw - 14 : ev.clientX + 14) + 'px';
      tip.style.top = Math.max(4, ev.clientY - 20) + 'px';
    }
    function hide() { hover.setAttribute('visibility', 'hidden'); tip.hidden = true; }
    hit.addEventListener('mousemove', show);
    hit.addEventListener('mouseleave', hide);
  }

  window.BloodCharts = { timeline };
})();
