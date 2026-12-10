// 腎機能管理の計算のテスト: node --test apps/renal/tests/renal-logic.test.js
// 期待値は、これまで使っていた Excel の計算表（CCr,eGFR計算表・eGFR計算表（シスタチン））で
// Cr 0.85・シスタチンC 1.2・体重 55kg・78歳・身長 152cm を入れて計算した値。
const test = require('node:test');
const assert = require('node:assert');
const L = require('../renal-logic.js');

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, a + ' ≒ ' + b);

test('計算式は Excel と同じ値になる', () => {
  near(L.ccr(78, 55, 0.85, 'M'), 55.718954248366);
  near(L.ccr(78, 55, 0.85, 'F'), 47.3611111111111);
  near(L.egfrCre(78, 0.85, 'M'), 66.3722093292181);
  near(L.egfrCre(78, 0.85, 'F'), 49.0490626942921);
  near(L.egfrCys(78, 1.2, 'M'), 55.1794799287911);
  near(L.egfrCys(78, 1.2, 'F'), 50.6937368538469);
  near(L.bsa(55, 152), 1.50611130350281);
  near(L.individual(L.egfrCre(78, 0.85, 'M'), L.bsa(55, 152)), 57.7826212191851);
  near(L.individual(L.egfrCre(78, 0.85, 'F'), L.bsa(55, 152)), 42.7013570809778);
  near(L.individual(L.egfrCys(78, 1.2, 'M'), L.bsa(55, 152)), 48.0384037237913);
  near(L.individual(L.egfrCys(78, 1.2, 'F'), L.bsa(55, 152)), 44.1331850244949);
});

test('値が足りないときは計算しない', () => {
  assert.strictEqual(L.ccr(78, null, 0.85, 'M'), null);
  assert.strictEqual(L.egfrCre(null, 0.85, 'M'), null);
  assert.strictEqual(L.egfrCys(78, 0, 'M'), null);
  assert.strictEqual(L.bsa(55, null), null);
});

test('GFR 区分', () => {
  assert.strictEqual(L.grade(90).g, 'G1');
  assert.strictEqual(L.grade(89.9).g, 'G2');
  assert.strictEqual(L.grade(59.99).g, 'G3a');
  assert.strictEqual(L.grade(44).g, 'G3b');
  assert.strictEqual(L.grade(15).g, 'G4');
  assert.strictEqual(L.grade(14.9).g, 'G5');
  assert.strictEqual(L.grade(null), null);
});

test('生年月日（西暦・和暦・Excel の日付の数値）と満年齢', () => {
  assert.strictEqual(L.parseBirth('1940/1/2'), '1940-01-02');
  assert.strictEqual(L.parseBirth('昭和15年1月2日'), '1940-01-02');
  assert.strictEqual(L.parseBirth('S15.1.2'), '1940-01-02');
  assert.strictEqual(L.parseBirth('s150102'), '1940-01-02');
  assert.strictEqual(L.parseBirth('平成元年2月1日'), '1989-02-01');
  assert.strictEqual(L.parseBirth('昭和65年1月1日'), null);   // 昭和は64年まで
  assert.strictEqual(L.parseBirth(14613), '1940-01-03');      // Excel の日付の数値
  assert.strictEqual(L.parseBirth('19400102'), '1940-01-02');
  assert.strictEqual(L.parseBirth(''), null);
  assert.strictEqual(L.dateFromInput('S15.1.2'), '1940-01-02');
  assert.strictEqual(L.dateFromInput('2026/12/4'), '2026-12-04');
  assert.strictEqual(L.dateFromInput('12/4', new Date(2026, 0, 1).getTime()), '2026-12-04');
  assert.strictEqual(L.ageAt('1940-01-02', '2026-01-01'), 85);
  assert.strictEqual(L.ageAt('1940-01-02', '2026-01-02'), 86);
  assert.strictEqual(L.ageAt('1940-02-29', '2026-02-28'), 85);
});

test('性別の読み取り', () => {
  assert.strictEqual(L.normSex('男'), 'M');
  assert.strictEqual(L.normSex('女性'), 'F');
  assert.strictEqual(L.normSex('Ｆ'), 'F');
  assert.strictEqual(L.normSex(''), '');
});

test('採血日に使う身長・体重（採血日以前で最新、無ければ後で最も近いもの。身長と体重は別々）', () => {
  const bodies = [
    { date: '2026-01-10', height: 152, weight: 50 },
    { date: '2026-06-01', weight: 48 },
    { date: '2026-09-01', weight: 46 },
  ];
  assert.deepStrictEqual(L.bodyAt(bodies, '2026-07-15'), { weight: 48, weightDate: '2026-06-01', height: 152, heightDate: '2026-01-10' });
  assert.deepStrictEqual(L.bodyAt(bodies, '2026-09-01'), { weight: 46, weightDate: '2026-09-01', height: 152, heightDate: '2026-01-10' });
  assert.deepStrictEqual(L.bodyAt(bodies, '2025-12-01'), { weight: 50, weightDate: '2026-01-10', height: 152, heightDate: '2026-01-10' });
  assert.deepStrictEqual(L.bodyAt([], '2026-01-01'), { weight: null, weightDate: '', height: null, heightDate: '' });
});

test('1回分の計算（年齢は生年月日から。入力した年齢があればそちら）', () => {
  const p = { sex: 'F', birth: '1948-03-10' };
  const bodies = [{ date: '2026-11-20', height: 152, weight: 55 }];
  const r = L.calc({ date: '2026-12-01', cr: 0.85, cys: 1.2 }, p, bodies);
  assert.strictEqual(r.age, 78);
  near(r.ccr, 47.3611111111111);
  near(r.egfrCre, 49.0490626942921);
  near(r.egfrCys, 50.6937368538469);
  near(r.indCre, 42.7013570809778);
  assert.strictEqual(r.weightDate, '2026-11-20');
  assert.strictEqual(r.roundUp, false);
  assert.strictEqual(r.gradeDiffer, false);
  assert.deepStrictEqual(r.warnings, []);
  const r2 = L.calc({ date: '2026-12-01', age: 80, cr: 0.5 }, { sex: '' }, []);
  assert.strictEqual(r2.age, 80);
  assert.strictEqual(r2.roundUp, true);
  near(r2.egfrCreR, L.egfrCre(80, 0.6, 'M'));
  assert.strictEqual(r2.ccr, null);   // 体重なし
  assert.ok(r2.warnings.some((w) => /性別/.test(w)));
});

test('区分が違うときの印', () => {
  const r = L.calc({ date: '2026-12-01', age: 80, cr: 0.7, cys: 1.8 }, { sex: 'M' }, []);
  assert.strictEqual(r.gradeCre.g, 'G2');
  assert.strictEqual(r.gradeCys.g, 'G3b');
  assert.strictEqual(r.gradeDiffer, true);
});

test('患者マスタ（生年月日・性別も読む。WA／[亘] は除外）', () => {
  const rows = [
    ['ID', '名前', 'ふりがな', '生年月日', '住所', 'グループホーム', '住民票住所', '性別'],
    ['1001', '試験 太郎', 'しけん たろう', 14613, '', '', '', '男'],
    ['1002', '試験 花子', 'しけん はなこ', 'S20.5.5', '', '', '', '女'],
    ['WA01', '試験 次郎', '', '', '', '', '', '男'],
    ['1003', '試験 三郎[亘]', '', '', '', '', '', '男'],
    ['1004', '試験 四郎', '', '', '', '', '', ''],
  ];
  const r = L.parseMasterRows(rows);
  assert.strictEqual(r.excluded, 2);
  assert.strictEqual(r.noBirth, 1);
  assert.deepStrictEqual(r.list[0], { id: '1001', name: '試験 太郎', kana: 'しけん たろう', birth: '1940-01-03', sex: 'M' });
  assert.deepStrictEqual(r.list[1], { id: '1002', name: '試験 花子', kana: 'しけん はなこ', birth: '1945-05-05', sex: 'F' });
  assert.strictEqual(r.list.length, 3);
  assert.ok(L.parseMasterRows([['a', 'b']]).error);
  assert.strictEqual(L.findInMaster({ pid: '1002', name: '' }, r.list).name, '試験 花子');
  assert.strictEqual(L.findInMaster({ pid: '', name: '試験　四郎' }, r.list).id, '1004');
  assert.ok(L.matches({ name: '試験 太郎', pid: '1001', kana: 'しけん たろう' }, 'シケン'));
});

test('eGFRcys と同じ eGFRcre になる SCr（式を SCr について解く）', () => {
  for (const [age, sex, egfr] of [[82, 'M', 45.9], [78, 'F', 50.69], [60, 'M', 12]]) {
    const cr = L.creForEgfr(egfr, age, sex);
    near(L.egfrCre(age, cr, sex), egfr, 1e-9);
  }
  assert.strictEqual(L.creForEgfr(-3, 80, 'M'), null);
  assert.strictEqual(L.creForEgfr(40, null, 'M'), null);
});

test('差の大きさが 15 以上で赤', () => {
  const big = L.calc({ date: '2026-12-01', age: 80, cr: 0.7, cys: 1.8 }, { sex: 'M' }, []);
  assert.ok(big.diff > 15 && big.diffBig);
  const small = L.calc({ date: '2026-12-01', age: 78, cr: 0.85, cys: 1.2 }, { sex: 'M' }, []);
  assert.ok(Math.abs(small.diff) < 15 && !small.diffBig);
});

test('グラフの目盛り（変動が小さいと細かく、大きいと粗く。値の桁より細かくしない）', () => {
  const small = L.niceTicks(0.66, 0.84, 5, 0.01);
  assert.strictEqual(small.step, 0.05);
  assert.deepStrictEqual(small.ticks.map((v) => v.toFixed(2)), ['0.65', '0.70', '0.75', '0.80', '0.85']);
  assert.strictEqual(L.niceTicks(0.6, 2.4, 5, 0.01).step, 0.5);
  assert.strictEqual(L.niceTicks(0.80, 0.82, 5, 0.01).step, 0.01); // 0.005 刻みにはしない
  assert.strictEqual(L.niceTicks(0.70, 0.79, 5, 0.01).step, 0.02);
  assert.strictEqual(L.niceTicks(0.70, 0.81, 5, 0.01).step, 0.05);  // 0.025 刻みにはしない
});

test('コピー用の文章（値の無い行は出さない。区分が違うときだけ最後の2行）', () => {
  const bodies = [{ date: '2026-11-20', height: 152, weight: 55 }];
  const same = L.calc({ date: '2026-12-01', age: 78, cr: 0.85, cys: 1.2 }, { sex: 'F' }, bodies);
  assert.strictEqual(L.copyText(same), [
    'SCr：0.85', '身長：152.0cm', '体重：55.0kg', '年齢：78歳', 'CCr：47.4mL/min',
    'eGFRcre：49.0mL/min/1.73m2（G3a：軽度～中等度低下）', '個別化eGFRcre：42.7mL/min',
    'シスタチンC：1.20', 'eGFRcys：50.7mL/min/1.73m2（G3a：軽度～中等度低下）', '個別化eGFRcys：44.1mL/min',
  ].join('\n'));
  const r = L.calc({ date: '2026-12-01', age: 80, cr: 0.7, cys: 1.8 }, { sex: 'M' }, [{ date: '2026-10-01', weight: 50 }]);
  const lines = L.copyText(r).split('\n');
  assert.ok(!lines.some((l) => l.startsWith('身長')));
  const eq = L.creForEgfr(r.egfrCys, 80, 'M');
  assert.strictEqual(lines[lines.length - 2], 'eGFRcysと同等のeGFRcreとなるSCrは' + eq.toFixed(2));
  assert.strictEqual(lines[lines.length - 1], 'その場合のCCrは' + L.ccr(80, 50, eq, 'M').toFixed(1) + 'mL/min');
  // 体重が無いと CCr の行は出さない
  const noW = L.calc({ date: '2026-12-01', age: 80, cr: 0.7, cys: 1.8 }, { sex: 'M' }, []);
  const t = L.copyText(noW);
  assert.ok(!/CCr/.test(t) && /同等のeGFRcreとなるSCrは/.test(t));
  // シスタチンCだけ
  assert.strictEqual(L.copyText(L.calc({ date: '2026-12-01', age: 70, cys: 1.0 }, { sex: 'M' }, [])), '年齢：70歳\nシスタチンC：1.00\neGFRcys：' + L.egfrCys(70, 1.0, 'M').toFixed(1) + 'mL/min/1.73m2（' + L.calc({ date: '2026-12-01', age: 70, cys: 1.0 }, { sex: 'M' }, []).gradeCys.g + '：' + L.calc({ date: '2026-12-01', age: 70, cys: 1.0 }, { sex: 'M' }, []).gradeCys.text + '）');
  // 区分が付く（例の値: 15.4 は G4）
  const g4 = L.copyText({ egfrCre: 15.4, gradeCre: L.grade(15.4) });
  assert.strictEqual(g4, 'eGFRcre：15.4mL/min/1.73m2（G4：高度低下）');
});

test('全患者の差がある結果（期間・患者ごとに最新／最も古い／日付指定・並べ替え）', () => {
  const A = { name: '試験 一郎', kana: 'しけん いちろう', sex: 'M', bodies: [], labs: [
    { id: 'a1', date: '2026-01-10', age: 80, cr: 0.7, cys: 1.8 },    // 区分差・差15以上
    { id: 'a2', date: '2026-06-10', age: 80, cr: 0.72, cys: 1.75 },  // 区分差
    { id: 'a3', date: '2026-09-10', age: 80, cr: 0.85, cys: 1.0 },   // 差なし
  ] };
  const B = { name: '試験 二郎', kana: 'しけん じろう', sex: 'M', bodies: [], labs: [
    { id: 'b1', date: '2026-03-01', age: 78, cr: 0.85, cys: 1.0 },
  ] };
  const D = { name: '試験 四郎', kana: 'しけん しろう', sex: 'M', bodies: [], labs: [
    { id: 'd1', date: '2026-06-10', age: 75, cr: 1.4, cys: 0.9 },    // cre が低い側
  ] };
  const ids = (rows) => rows.map((x) => x.r.id);
  const all = L.diffList([A, B, D], { cond: 'either', per: 'all' });
  assert.deepStrictEqual(ids(all), ['a2', 'd1', 'a1']);   // 採血日の新しい順（同じ日は名前順）
  assert.strictEqual(all[0].count, 2);
  assert.ok(all.every((x) => x.r.diff != null));
  assert.deepStrictEqual(ids(L.diffList([A, B, D], { cond: 'either', per: 'latest' })), ['a2', 'd1']);
  assert.deepStrictEqual(ids(L.diffList([A, B, D], { cond: 'either', per: 'oldest' })), ['d1', 'a1']);
  assert.deepStrictEqual(ids(L.diffList([A, B, D], { cond: 'either', per: 'date', date: '2026-06-10' })), ['a2', 'd1']);
  assert.deepStrictEqual(ids(L.diffList([A, B, D], { cond: 'either', per: 'all', from: '2026-02-01', to: '2026-06-30' })), ['a2', 'd1']);
  assert.deepStrictEqual(ids(L.diffList([A, B, D], { cond: 'either', per: 'all', sort: 'name', dir: 1 })), ['a2', 'a1', 'd1']);
  const big = L.diffList([A, B, D], { cond: 'big', per: 'all', sort: 'diff', dir: -1 });
  assert.ok(big.every((x) => Math.abs(x.r.diff) >= 15));
  assert.ok(Math.abs(big[0].r.diff) >= Math.abs(big[big.length - 1].r.diff));
});
