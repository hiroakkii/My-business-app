// 血液製剤管理の計算のテスト（node --test apps/blood/tests/blood-logic.test.js）
const test = require('node:test');
const assert = require('node:assert');
const L = require('../blood-logic.js');

const tx = (date, product, units, extra) => Object.assign({ id: date + product + units, date, product, bags: 1, units }, extra);

test('本数から単位数・量の目安', () => {
  assert.deepStrictEqual(L.defaults('Ir-RBC-LR-2', 2), { units: 4, ml: 560 });
  assert.deepStrictEqual(L.defaults('Ir-PC-LR-10', 1), { units: 10, ml: 200 });
  assert.deepStrictEqual(L.defaults('FFP-LR240', '３'), { units: 6, ml: 720 });
  assert.deepStrictEqual(L.defaults('other', 1), { units: null, ml: null });
  assert.strictEqual(L.catOf({ product: 'FFP-LR120' }), 'ffp');
  assert.strictEqual(L.productName({ product: 'other', name: 'アルブミン 25%' }), 'アルブミン 25%');
});

test('赤血球製剤だけを累積する（数え始めの日より前は数えない）', () => {
  const txs = [tx('2026-01-10', 'Ir-RBC-LR-2', 2), tx('2026-01-05', 'Ir-RBC-LR-2', 2), tx('2026-01-07', 'Ir-PC-LR-10', 10), tx('2026-01-20', 'other-rbc', 3)];
  const c = L.rbcCumulative(txs);
  assert.deepStrictEqual(c.map((x) => [x.date, x.cum]), [['2026-01-05', 2], ['2026-01-10', 4], ['2026-01-20', 7]]);
  assert.deepStrictEqual(L.rbcCumulative(txs, '2026-01-06').map((x) => x.cum), [2, 5]);
});

test('40単位を超えたらフェリチンの確認を促し、超えた日以降のフェリチンで消える', () => {
  const txs = [];
  for (let i = 0; i < 20; i++) txs.push(tx('2026-02-' + String(i + 1).padStart(2, '0'), 'Ir-RBC-LR-2', 2));   // 40単位ちょうど
  const p = { txs, labs: [], acks: [] };
  let s = L.ferritinStatus(p);
  assert.strictEqual(s.total, 40);
  assert.strictEqual(s.level, 0);           // 40 ちょうどはまだ超えていない
  assert.strictEqual(s.warn, false);
  assert.strictEqual(s.soon, true);         // あと1単位でも入れば 40 を超える
  assert.strictEqual(s.next, 40);
  txs.push(tx('2026-03-01', 'Ir-RBC-LR-1', 1));
  s = L.ferritinStatus(p);
  assert.strictEqual(s.total, 41);
  assert.strictEqual(s.level, 1);
  assert.strictEqual(s.crossDate, '2026-03-01');
  assert.strictEqual(s.warn, true);
  // 超える前のフェリチンでは消えない
  p.labs.push({ id: 'a', date: '2026-02-15', hb: 7.0, ferritin: 800 });
  assert.strictEqual(L.ferritinStatus(p).warn, true);
  // 同じ日（投与前の採血）なら消える
  p.labs.push({ id: 'b', date: '2026-03-01', hb: 7.2, ferritin: 1200 });
  s = L.ferritinStatus(p);
  assert.strictEqual(s.warn, false);
  assert.strictEqual(s.confirmed, true);
  assert.strictEqual(s.confirmDate, '2026-03-01');
  assert.strictEqual(s.next, 80);
  assert.strictEqual(s.toNext, 39);
});

test('80単位を超えたら、また促す。「確認した」の記録でも消える', () => {
  const p = { txs: [tx('2026-01-01', 'other-rbc', 41), tx('2026-02-01', 'other-rbc', 38)], labs: [{ id: 'f', date: '2026-01-02', ferritin: 900 }], acks: [] };
  let s = L.ferritinStatus(p);
  assert.strictEqual(s.total, 79);
  assert.strictEqual(s.warn, false);
  assert.strictEqual(s.soon, true);         // あと 1 単位で 80
  p.txs.push(tx('2026-03-01', 'Ir-RBC-LR-2', 2));
  s = L.ferritinStatus(p);
  assert.strictEqual(s.level, 2);
  assert.strictEqual(s.limit, 80);
  assert.strictEqual(s.crossDate, '2026-03-01');
  assert.strictEqual(s.warn, true);
  p.acks.push({ id: 'k', date: '2026-03-05', memo: '他院で確認' });
  s = L.ferritinStatus(p);
  assert.strictEqual(s.warn, false);
  assert.strictEqual(s.confirmBy.kind, 'ack');
});

test('数え始めの日を変えると累積も変わる', () => {
  const p = { txs: [tx('2026-01-01', 'other-rbc', 30), tx('2026-06-01', 'other-rbc', 20)], labs: [], acks: [] };
  assert.strictEqual(L.ferritinStatus(p).warn, true);
  p.cumSince = '2026-05-01';
  const s = L.ferritinStatus(p);
  assert.strictEqual(s.total, 20);
  assert.strictEqual(s.warn, false);
});

test('投与前の採血（同じ日を含む7日以内）', () => {
  const labs = [{ id: 1, date: '2026-04-01', hb: 6.5 }, { id: 2, date: '2026-04-10', hb: 7.1 }, { id: 3, date: '2026-04-12', hb: 9.0 }];
  assert.strictEqual(L.labBefore(labs, '2026-04-10').id, 2);
  assert.strictEqual(L.labBefore(labs, '2026-04-08').id, 1);
  assert.strictEqual(L.labBefore(labs, '2026-04-20'), null);
  assert.strictEqual(L.latestLab(labs, 'hb').id, 3);
});

test('期間の合計', () => {
  const s = L.summary([tx('2026-01-01', 'Ir-RBC-LR-2', 2, { bags: 1, ml: 280 }), tx('2026-01-03', 'Ir-PC-LR-10', 10, { ml: 200 }), tx('2025-12-01', 'Ir-RBC-LR-2', 2)], '2026-01-01');
  assert.deepStrictEqual(s.rbc, { count: 1, bags: 1, units: 2, ml: 280 });
  assert.strictEqual(s.pc.units, 10);
});

test('患者マスタ（腎機能管理と同じ形式。WA・[亘] は除外）', () => {
  const r = L.parseMasterRows([['ID', '名前', 'ふりがな', '生年月日', '性別'], ['T001', '試験 太郎', 'しけん たろう', 'S15.1.2', '男'], ['WA01', '試験 花子', '', '', ''], ['T003', '試験 次郎[亘]', '', '', '']]);
  assert.strictEqual(r.list.length, 1);
  assert.strictEqual(r.excluded, 2);
  assert.strictEqual(r.list[0].birth, '1940-01-02');
});

test('患者マスタの住所（住民票住所とは別）', () => {
  const r = L.parseMasterRows([['ID', '名前', '住所', '住民票住所'], ['T001', '試験 太郎', '架空県架空市1-2-3', '架空県別市9']]);
  assert.strictEqual(r.list[0].address, '架空県架空市1-2-3');
});

test('管理簿: ロット番号の区切り・住所の扱い・足りない項目・並び順', () => {
  assert.deepStrictEqual(L.splitLots('AB123、CD456,EF789\nGH000'), ['AB123', 'CD456', 'EF789', 'GH000']);
  assert.deepStrictEqual(L.splitLots(''), []);
  const p1 = { id: 'a', name: '試験 太郎', kana: 'しけん たろう', pid: 'T001', address: '架空県架空市1',
    txs: [tx('2026-02-01', 'Ir-RBC-LR-2', 2, { lot: 'X1' }), tx('2026-01-10', 'Ir-PC-LR-10', 10, { lot: '', addr: '架空県旧住所2' })] };
  const p2 = { id: 'b', name: '試験 花子', kana: 'しけん はなこ', pid: 'T002', address: '',
    txs: [tx('2026-01-10', 'FFP-LR240', 2, { lot: 'Y1 Y2' })] };
  assert.strictEqual(L.txAddress(p1.txs[1], p1), '架空県旧住所2');   // 投与したときの住所を優先
  assert.strictEqual(L.txAddress(p1.txs[0], p1), '架空県架空市1');
  const rows = L.ledgerRows([p1, p2]);
  assert.deepStrictEqual(rows.map((r) => r.date + r.pid), ['2026-01-10T001', '2026-01-10T002', '2026-02-01T001']);
  assert.deepStrictEqual(rows[0].missing, ['ロット番号']);
  assert.deepStrictEqual(rows[1].missing, ['住所']);
  assert.deepStrictEqual(rows[1].lots, ['Y1', 'Y2']);
  assert.deepStrictEqual(rows[2].missing, []);
  assert.strictEqual(L.ledgerRows([p1, p2], { from: '2026-01-11' }).length, 1);
  assert.strictEqual(L.ledgerRows([p1, p2], { to: '2026-01-10', patientId: 'a' }).length, 1);
  assert.strictEqual(L.ledgerRows([p1, p2], { onlyMissing: true }).length, 2);
});
