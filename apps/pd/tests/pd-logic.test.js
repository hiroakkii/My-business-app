// 実行: node --test apps/pd/tests/pd-logic.test.js
const test = require('node:test');
const assert = require('node:assert');
const P = require('../pd-logic.js');

test('日付・数値', () => {
  assert.strictEqual(P.fmtDate('2026-11-05'), '2026/11/05');
  assert.strictEqual(P.parseISO('2026-02-30'), null);
  assert.strictEqual(P.toISO(P.parseISO('2026-12-01')), '2026-12-01');
  assert.strictEqual(P.num('１，２００'), 1200);
  assert.strictEqual(P.num('-150'), -150);
  assert.strictEqual(P.num(''), null);
  assert.strictEqual(P.num('abc'), null);
});

test('その日に使う初期体重（変更後は新しい値）', () => {
  const h = [
    { date: '2026-04-01', kg: 60.0 },
    { date: '2026-09-15', kg: 57.5, note: '入院後に再介入' },
  ];
  assert.strictEqual(P.initialWeightAt(h, '2026-03-31'), null);
  assert.strictEqual(P.initialWeightAt(h, '2026-04-01').kg, 60.0);
  assert.strictEqual(P.initialWeightAt(h, '2026-09-14').kg, 60.0);
  assert.strictEqual(P.initialWeightAt(h, '2026-09-15').kg, 57.5);
  // 順番がばらばらでも日付順に扱う
  assert.strictEqual(P.initialWeightAt([h[1], h[0]], '2026-10-01').kg, 57.5);
});

test('グラフの初期体重の線（変更があれば段になる）', () => {
  const h = [{ date: '2026-04-01', kg: 60 }, { date: '2026-09-15', kg: 57.5 }];
  const from = P.parseISO('2026-03-01'), to = P.parseISO('2026-12-01');
  const segs = P.weightSegments(h, from, to);
  assert.strictEqual(segs.length, 2);
  assert.strictEqual(segs[0].t0, P.parseISO('2026-04-01'));
  assert.strictEqual(segs[0].t1, P.parseISO('2026-09-15'));
  assert.strictEqual(segs[0].kg, 60);
  assert.strictEqual(segs[1].t1, to);
  // 期間を絞ると、その中だけ
  const s2 = P.weightSegments(h, P.parseISO('2026-10-01'), to);
  assert.deepStrictEqual(s2.map((s) => s.kg), [57.5]);
});

test('きりのよい目盛り', () => {
  const t = P.niceTicks(1234, 1876, 5);
  assert.ok(t.min <= 1234 && t.max >= 1876);
  assert.ok([100, 200, 250].includes(t.step));
  assert.strictEqual(t.ticks[0], t.min);
  const w = P.niceTicks(57.2, 61.8, 5);
  assert.strictEqual(w.step, 1);
  const one = P.niceTicks(60, 60, 5); // 値が1つでも幅を持たせる
  assert.ok(one.max > one.min);
  const neg = P.niceTicks(-300, 800, 5);
  assert.ok(neg.ticks.includes(0));
});

test('日付の目盛り', () => {
  const a = P.parseISO('2026-11-01'), b = P.parseISO('2026-11-08');
  const days = P.timeTicks(a, b, 8);
  assert.strictEqual(days.length, 8); // 1日ごと
  const m = P.timeTicks(P.parseISO('2026-01-10'), P.parseISO('2026-12-20'), 6);
  m.forEach((t) => assert.strictEqual(new Date(t).getDate(), 1)); // 月の初め
  assert.ok(m.length >= 4 && m.length <= 12);
});

test('期間の絞り込み', () => {
  const latest = P.parseISO('2026-12-01');
  assert.strictEqual(P.rangeStart('all', latest), -Infinity);
  assert.strictEqual(P.toISO(P.rangeStart('3m', latest)), '2026-09-01');
  assert.strictEqual(P.toISO(P.rangeStart('7d', latest)), '2026-11-25');   // 12/1 を含めて7日
  assert.strictEqual(P.toISO(P.rangeStart('14d', latest)), '2026-11-18');
});

test('PMDA のリンク', () => {
  assert.strictEqual(P.pmdaUrl('3420409A2051'), 'https://www.pmda.go.jp/PmdaSearch/rdSearch/02/3420409A2051?user=1');
  assert.strictEqual(P.pmdaUrl(''), '');
  assert.strictEqual(P.safeLink('javascript:alert(1)'), '');
  assert.strictEqual(P.safeLink(' https://www.pmda.go.jp/xxx '), 'https://www.pmda.go.jp/xxx');
});

test('透析液の検索', () => {
  const list = [
    { name: 'ダイアニール-N PD-2 1.5腹膜透析液', spec: '2L1袋', maker: 'ヴァンティブ', ing: '腹膜透析液' },
    { name: 'ミッドペリック135腹膜透析液', spec: '2L1袋', maker: 'テルモ', ing: '腹膜透析液' },
  ];
  assert.strictEqual(P.searchDialysates(list, 'だいあにーる').length, 1);
  assert.strictEqual(P.searchDialysates(list, 'ﾐｯﾄﾞ').length, 1);
  assert.strictEqual(P.searchDialysates(list, '2L テルモ').length, 1);
  assert.strictEqual(P.searchDialysates(list, '').length, 2);
});

test('患者マスタの取込（見出しの行・除外・重複）', () => {
  const rows = [
    ['患者マスタ（架空）'],
    [],
    ['ID', '名前', 'ふりがな', '生年月日', '住所'],
    ['T001', '試験 太郎', 'しけん たろう', '1950/01/01', '試験県'],
    ['T002', '試験 花子', 'しけん はなこ'],
    ['WA003', '見本 次郎', 'みほん じろう'],          // ID に WA → 除外
    ['T004', '見本 三郎[亘]', 'みほん さぶろう'],       // 名前に [亘] → 除外
    ['T005', '亘理 四郎', 'わたり しろう'],            // かっこ無しの亘理は対象外
    ['T001', '試験 太郎', 'しけん たろう'],            // 重複
    ['', ''],
  ];
  const r = P.parseMasterRows(rows);
  assert.strictEqual(r.headerRow, 2);
  assert.deepStrictEqual(r.list.map((x) => x.id), ['T001', 'T002', 'T005']);
  assert.strictEqual(r.excluded, 2);
  assert.strictEqual(r.list[0].kana, 'しけん たろう');
  assert.ok(P.parseMasterRows([['番号', '住所']]).error);
  // 患者番号・氏名・フリガナ の言い方でも読める
  const r2 = P.parseMasterRows([['患者番号', '氏名', 'フリガナ'], ['T010', '架空 五郎', 'カクウ ゴロウ']]);
  assert.deepStrictEqual(r2.list[0], { id: 'T010', name: '架空 五郎', kana: 'カクウ ゴロウ' });
});

test('登録した患者がマスタにいるか', () => {
  const m = [{ id: 'T001', name: '試験 太郎' }, { id: '', name: '試験 花子' }];
  assert.strictEqual(P.inMaster({ pid: 'Ｔ００１', name: '別名' }, m), true);
  assert.strictEqual(P.inMaster({ pid: '', name: '試験　花子' }, m), true);
  assert.strictEqual(P.inMaster({ pid: 'T009', name: '試験 太郎' }, m), false);
});

test('透析液の1日の使用量', () => {
  assert.strictEqual(P.bagLiters('2L1袋'), 2);
  assert.strictEqual(P.bagLiters('1.5L1袋(排液用バッグ付)'), 1.5);
  assert.strictEqual(P.bagLiters('２Ｌ１袋'), 2);
  assert.strictEqual(P.bagLiters('1キット'), null);
  assert.strictEqual(P.dailyText({ spec: '2L1袋', dailyQty: '4', dailyUnit: '袋' }), '1日 4袋（8L）');
  assert.strictEqual(P.dailyText({ spec: '1.5L1袋', dailyQty: '3' }), '1日 3袋（4.5L）');   // 単位の初期値は袋
  assert.strictEqual(P.dailyText({ spec: '2L1袋', dailyQty: '1', dailyUnit: '回' }), '1日 1回');
  assert.strictEqual(P.dailyText({ spec: '1キット', dailyQty: '1', dailyUnit: '袋' }), '1日 1袋');
  assert.strictEqual(P.dailyText({ spec: '2L1袋', dailyQty: '' }), '');
});

test('日付の入力欄（年/月/日）', () => {
  const now = P.parseISO('2026-12-01');
  assert.strictEqual(P.dateFromInput('2026/12/01', now), '2026-12-01');
  assert.strictEqual(P.dateFromInput('2026/1/5', now), '2026-01-05');
  assert.strictEqual(P.dateFromInput('2026-01-05', now), '2026-01-05');
  assert.strictEqual(P.dateFromInput('２０２６／１２／１', now), '2026-12-01');
  assert.strictEqual(P.dateFromInput('20261201', now), '2026-12-01');
  assert.strictEqual(P.dateFromInput('2026年12月1日', now), '2026-12-01');
  assert.strictEqual(P.dateFromInput('11/20', now), '2026-11-20');   // 年を省くと今年
  assert.strictEqual(P.dateFromInput('2026/02/30', now), null);      // ない日付
  assert.strictEqual(P.dateFromInput('12/01/2026', now), null);      // 月/日/年 は受け付けない
  assert.strictEqual(P.dateFromInput('', now), null);
});

test('記録の抜けている日', () => {
  const recs = [{ date: '2026-11-25' }, { date: '2026-11-27' }, { date: '2026-11-28', off: true }, { date: '2026-12-02' }, { date: '2026-11-27' }];
  assert.deepStrictEqual(P.missingDates(recs), ['2026-11-26', '2026-11-29', '2026-11-30', '2026-12-01']);   // 月をまたいでも
  assert.deepStrictEqual(P.missingDates([{ date: '2026-11-25' }]), []);
  assert.deepStrictEqual(P.missingDates([{ date: '2026-11-25' }, { date: '2026-11-26' }]), []);
});

test('記録の絞り込み', () => {
  const h = [{ date: '2026-11-01', kg: 60 }];
  const recs = [
    { id: 'a', date: '2026-11-23', drain: 1800, uf: 400, weight: 60.5, sbp: 130, dbp: 80 },  // 月
    { id: 'b', date: '2026-11-24', drain: 2000, uf: -100, weight: 61.2, sbp: 150, dbp: 90 }, // 火
    { id: 'c', date: '2026-11-25', off: true, weight: 59.8, sbp: 125, dbp: 75 },               // 水（透析休み）
    { id: 'd', date: '2026-11-30', drain: 1900, uf: 650, weight: 60.0, sbp: 140, dbp: 85 },  // 月
  ];
  const ids = (f) => P.filterRecords(recs, f, h).map((r) => r.id);
  assert.deepStrictEqual(ids({}), ['a', 'b', 'c', 'd']);
  assert.deepStrictEqual(ids({ wd: [1] }), ['a', 'd']);                       // 月曜だけ
  assert.deepStrictEqual(ids({ wd: [1, 3] }), ['a', 'c', 'd']);
  assert.deepStrictEqual(ids({ ranges: { drain: { min: '1850' } } }), ['b', 'd']);  // 休みの日（排液なし）は出ない
  assert.deepStrictEqual(ids({ ranges: { uf: { max: '0' } } }), ['b']);
  assert.deepStrictEqual(ids({ ranges: { sbp: { min: 130, max: 140 } } }), ['a', 'd']);
  assert.deepStrictEqual(ids({ ranges: { diff: { min: '1' } } }), ['b']);         // 初期体重より 1kg 以上増
  assert.deepStrictEqual(ids({ off: 'only' }), ['c']);
  assert.deepStrictEqual(ids({ off: 'exclude', wd: [1, 2, 3] }), ['a', 'b', 'd']);
  assert.strictEqual(P.filterActive({}), false);
  assert.strictEqual(P.filterActive({ ranges: { weight: { min: '', max: '' } } }), false);
  assert.strictEqual(P.filterActive({ ranges: { weight: { max: '61' } } }), true);
});

test('記録の並べ替え', () => {
  const h = [{ date: '2026-11-01', kg: 60 }];
  const recs = [
    { id: 'a', date: '2026-11-23', drain: 1800, weight: 60.5 },
    { id: 'b', date: '2026-11-24', drain: 2000, weight: 61.2 },
    { id: 'c', date: '2026-11-25', off: true, weight: 59.8 },
  ];
  const ids = (k, d) => P.sortRecords(recs, k, d, h).map((r) => r.id);
  assert.deepStrictEqual(ids(''), ['c', 'b', 'a']);            // 初期は新しい日付順
  assert.deepStrictEqual(ids('date', 1), ['a', 'b', 'c']);
  assert.deepStrictEqual(ids('drain', -1), ['b', 'a', 'c']);   // 値の無い休みの日は最後
  assert.deepStrictEqual(ids('drain', 1), ['a', 'b', 'c']);
  assert.deepStrictEqual(ids('diff', 1), ['c', 'a', 'b']);
});

test('透析液のメニューの履歴に使う計算', () => {
  assert.strictEqual(P.dayBefore('2026-12-01'), '2026-11-30');
  assert.strictEqual(P.dayBefore('2026-03-01'), '2026-02-28');
  assert.strictEqual(P.dayBefore(''), '');
  assert.strictEqual(P.spanDays('2026-11-01', '2026-11-30'), 30);
  assert.strictEqual(P.spanDays('', '2026-11-30'), null);
  const a = [{ id: 'x', code: 'C1', name: '透析液A', spec: '2L1袋', dailyQty: '3', dailyUnit: '袋', memo: '', link: 'https://example' }, { code: 'C2', name: '透析液B', spec: '2L1袋', dailyQty: '1' }];
  const items = P.menuItems(a);
  assert.deepStrictEqual(Object.keys(items[0]).sort(), ['code', 'dailyQty', 'dailyUnit', 'memo', 'name', 'spec']);   // リンクなどは写さない
  assert.strictEqual(items[1].dailyUnit, '袋');
  assert.strictEqual(P.sameMenu(a, [a[1], a[0]]), true);                                    // 並び順は問わない
  assert.strictEqual(P.sameMenu(a, [a[0], Object.assign({}, a[1], { dailyQty: '2' })]), false); // 使用量が違う
  assert.strictEqual(P.sameMenu(a, [a[0]]), false);
});
