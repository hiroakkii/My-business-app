// 実行: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/logic.js');

const d = (s) => L.parseDate(s);
const fmt = (x) => L.formatDate(x);

test('検索: ひらがな・カタカナ・半角カナ・全角英数・空白の違いを無視する', () => {
  // 架空の患者（実在の方の名前は使わない）
  const f = ['試験 太郎', 'しけん たろう', 'P001', 'アモキシシリンカプセル250mg'];
  assert.ok(L.matchesQuery(f, 'しけん'));            // ふりがな（ひらがな）
  assert.ok(L.matchesQuery(f, 'シケン'));            // ふりがなをカタカナで
  assert.ok(L.matchesQuery(f, 'ｼｹﾝﾀﾛｳ'));          // 半角カナ
  assert.ok(L.matchesQuery(f, 'しけんたろう'));        // 空白なし
  assert.ok(L.matchesQuery(f, 'あもき'));            // 薬剤名をひらがなで
  assert.ok(L.matchesQuery(f, 'ＡＭＯ') === false);   // 英字の薬剤名ではない
  assert.ok(L.matchesQuery(f, '２５０ＭＧ'));          // 全角英数
  assert.ok(L.matchesQuery(f, 'p001'));
  assert.ok(L.matchesQuery(f, '試験'));              // 漢字のまま
  assert.ok(!L.matchesQuery(f, 'すずき'));
});

test('お気に入りセット: ボタンの名前と中身の表示', () => {
  const s = { name: '', drugName: 'アモキシシリンカプセル250mg', quantity: '12', unit: 'C' };
  assert.equal(L.favSetDetail(s), 'アモキシシリンカプセル250mg 12C');
  assert.equal(L.favSetLabel(s), 'アモキシシリンカプセル250mg 12C');
  assert.equal(L.favSetLabel(Object.assign({}, s, { name: ' 抗菌薬 3日分 ' })), '抗菌薬 3日分');
  assert.equal(L.favSetDetail({ drugName: 'カロナール錠200', quantity: '', unit: 'T' }), 'カロナール錠200');
  assert.equal(L.favSetLabel(null), '');
});

test('検索: 空白で区切ると、すべての語を含むものだけが一致する', () => {
  const f = ['試験 太郎', 'しけん たろう', '', 'アモキシシリン'];
  assert.ok(L.matchesQuery(f, 'しけん あもき'));
  assert.ok(!L.matchesQuery(f, 'しけん せふ'));
  assert.ok(L.matchesQuery(f, '   '));
  assert.ok(L.matchesQuery(f, ''));
});

test('処方メモの状態: 未発行 / 指示未記載 / 記載済み', () => {
  assert.equal(L.memoState({ memoIssued: false }), 'unissued');
  assert.equal(L.memoState({ memoIssued: false, instructed: true }), 'unissued');
  assert.equal(L.memoState({ memoIssued: true }), 'waiting');
  assert.equal(L.memoState({ memoIssued: true, instructed: false }), 'waiting');
  assert.equal(L.memoState({ memoIssued: true, instructed: true }), 'written');
});

test('医師名は空白・全角半角の違いを同じ医師として扱う', () => {
  assert.equal(L.doctorKey('山田 太郎'), L.doctorKey('山田　太郎'));
  assert.equal(L.doctorKey(' 山田太郎 '), L.doctorKey('山田太郎'));
  assert.equal(L.doctorKey('Ｄｒ．Ａ'), L.doctorKey('Dr.A'));
  assert.notEqual(L.doctorKey('山田太郎'), L.doctorKey('山田次郎'));
});

test('メモ発行からの経過日数', () => {
  assert.equal(L.waitingDays({ memoIssuedAt: '2026-11-01T09:00:00' }, d('2026/11/10')), 9);
  assert.equal(L.waitingDays({ memoIssuedAt: '2026-11-10T09:00:00' }, d('2026/11/10')), 0);
  assert.equal(L.waitingDays({ memoIssuedAt: '' }, d('2026/11/10')), null);
});

test('医師ごとにまとめ、待たせている（発行が古い）順に並べる', () => {
  const g = L.groupByDoctor([
    { no: 3, doctorName: '鈴木 一郎', memoIssuedAt: '2026-11-05T10:00:00' },
    { no: 1, doctorName: '山田 太郎', memoIssuedAt: '2026-11-03T10:00:00' },
    { no: 2, doctorName: '山田　太郎', memoIssuedAt: '2026-11-01T10:00:00' },
  ]);
  assert.equal(g.length, 2);
  const yamada = g.find((x) => x.key === L.doctorKey('山田太郎'));
  assert.deepEqual(yamada.items.map((u) => u.no), [2, 1]);
});

test('仕様の例: 2026/10/29 処方・有効期限2年', () => {
  const t = L.thresholds(d('2026/10/29'), 24);
  assert.equal(fmt(t.yellow), '2027/10/29');
  assert.equal(fmt(t.red), '2028/10/29');
});

test('色の切り替わりは当日から', () => {
  const p = d('2026/10/29');
  assert.equal(L.statusOf(p, 24, d('2027/10/28')), 'green');
  assert.equal(L.statusOf(p, 24, d('2027/10/29')), 'yellow');
  assert.equal(L.statusOf(p, 24, d('2028/10/28')), 'yellow');
  assert.equal(L.statusOf(p, 24, d('2028/10/29')), 'red');
  assert.equal(L.statusOf(p, 24, d('2030/01/01')), 'red');
});

test('うるう日の処方は月末に丸める', () => {
  const t = L.thresholds(d('2028/02/29'), 24);
  assert.equal(fmt(t.yellow), '2029/02/28');
  assert.equal(fmt(t.red), '2030/02/28');
});

test('奇数月は日数の半分で黄色', () => {
  const t = L.thresholds(d('2026/01/01'), 3); // 赤 2026/04/01, 90日 → 45日後
  assert.equal(fmt(t.red), '2026/04/01');
  assert.equal(fmt(t.yellow), '2026/02/15');
});

test('経過期間の表示', () => {
  assert.equal(L.elapsedText(d('2026/10/29'), d('2026/10/29')), '0日');
  assert.equal(L.elapsedText(d('2026/10/29'), d('2027/10/29')), '1年');
  assert.equal(L.elapsedText(d('2026/10/29'), d('2028/01/02')), '1年2ヶ月4日');
  assert.equal(L.elapsedText(d('2026/01/31'), d('2026/03/01')), '1ヶ月1日');
});

test('不正な日付は null', () => {
  assert.equal(L.parseDate('2026/02/30'), null);
  assert.equal(L.parseDate('abc'), null);
  assert.equal(fmt(L.parseDate('2026-10-29')), '2026/10/29');
});

test('実際の使用期限: 月末まで有効、1年未満で黄色、超過で赤色', () => {
  const t = L.actualThresholds(L.parseYearMonth('2027-10'));
  assert.equal(fmt(t.end), '2027/10/31');
  assert.equal(fmt(t.yellow), '2026/11/01');
  assert.equal(fmt(t.red), '2027/11/01');
  const st = (s) => L.statusByThresholds(t, d(s));
  assert.equal(st('2026/10/31'), 'green'); // 残りちょうど1年
  assert.equal(st('2026/11/01'), 'yellow'); // 1年未満
  assert.equal(st('2027/10/31'), 'yellow'); // 期限当日まで有効
  assert.equal(st('2027/11/01'), 'red');
});

test('年月の解析', () => {
  assert.deepEqual(L.parseYearMonth('2027-01'), { y: 2027, m: 1 });
  assert.equal(L.parseYearMonth('2027-13'), null);
  assert.equal(L.parseYearMonth(''), null);
  const t = L.actualThresholds({ y: 2027, m: 2 });
  assert.equal(fmt(t.end), '2027/02/28');
  assert.equal(fmt(t.yellow), '2026/03/01');
});

test('使用記録: 死亡・退院による削除の記録は処方メモの対象外', () => {
  assert.equal(L.memoState({ kind: 'removed', memoIssued: false }), 'removed');
});

test('患者マスタにない患者のお守り薬', () => {
  const master = [{ id: 'T001', name: '試験 太郎' }, { id: '', name: '見本 花子' }];
  const stocks = [
    { id: 'a', patientId: 'T001', patientName: '試験 太郎' },      // ID で一致
    { id: 'b', patientId: 'Ｔ００１', patientName: '別名' },        // 全角でも ID で一致
    { id: 'c', patientId: 'T002', patientName: '試験 次郎' },      // マスタにない
    { id: 'd', patientId: '', patientName: '試験　太郎' },         // ID 無し → 氏名で一致（空白の違いは無視）
    { id: 'e', patientId: 'T009', patientName: '見本 花子' },      // マスタ側に ID が無い同名の人 → 一致
    { id: 'f', patientId: 'T003', patientName: '試験 太郎' },      // ID が違う同名（マスタ側は ID あり）→ マスタにない
    { id: 'g', patientId: '', patientName: '架空 三郎' },          // マスタにない
  ];
  assert.deepEqual(L.stocksMissingFromMaster(stocks, master).map((s) => s.id), ['c', 'f', 'g']);
  // 患者マスタが空なら判定しない
  assert.deepEqual(L.stocksMissingFromMaster(stocks, []), []);
});

test('数量の単位: 錠は T、カプセルは C', () => {
  assert.equal(L.unitFromSpec('500mg1錠'), 'T');
  assert.equal(L.unitFromSpec('５００ｍｇ１錠'), 'T');          // 全角
  assert.equal(L.unitFromSpec('250mg1カプセル'), 'C');
  assert.equal(L.unitFromSpec('250mg1錠(レボフロキサシンとして)'), 'T');
  assert.equal(L.unitFromSpec('１０％１ｇ'), 'g');
  assert.equal(L.unitFromSpec('5mL1瓶'), '瓶');
  assert.equal(L.unitFromSpec('100mg1個'), '個');
  assert.equal(L.unitFromSpec('250mg'), '');                    // 単位の無い規格
  assert.equal(L.unitFromSpec(''), '');
  // 単位の列 → 規格 → 薬剤名 の順
  assert.equal(L.unitOfDrug({ unit: '錠', spec: '' }), 'T');
  assert.equal(L.unitOfDrug({ unit: 'カプセル' }), 'C');
  assert.equal(L.unitOfDrug({ unit: '包', spec: '500mg1錠' }), '包');
  assert.equal(L.unitOfDrug({ unit: '', spec: '500mg1錠' }), 'T');
  assert.equal(L.unitOfDrug({ unit: '', spec: '250mg', name: 'アモキシシリンカプセル250mg' }), 'C');
  assert.equal(L.unitOfDrug({ unit: '', spec: '200mg', name: 'クラリスロマイシン錠200mg' }), 'T');
  assert.equal(L.unitOfDrug({ unit: '', spec: '', name: 'テスト坐剤' }), '');
});

test('処方の書き方: 量×日数・量×回分、1行の読み取り', () => {
  assert.deepEqual(L.parseQty('3C'), { n: 3, unit: 'C' });
  assert.deepEqual(L.parseQty('１．５ｇ'), { n: 1.5, unit: 'g' });
  assert.equal(L.parseQty('適量'), null);
  assert.deepEqual(L.calcQuantity({ qty: '3C', days: '5' }), { n: 15, unit: 'C' });
  assert.deepEqual(L.calcQuantity({ qty: '1T', times: 5 }), { n: 5, unit: 'T' });
  assert.equal(L.calcQuantity({ qty: '1本' }), null);
  assert.equal(L.quantityCheck({ qty: '3C', days: 5, quantity: '15', unit: 'C' }), 'ok');
  assert.equal(L.quantityCheck({ qty: '3C', days: 5, quantity: '12', unit: 'C' }), 'diff');
  assert.equal(L.quantityCheck({ qty: '3C', days: 5, quantity: '15', unit: 'カプセル' }), 'ok');
  assert.equal(L.quantityCheck({ qty: '', days: 5, quantity: '15', unit: 'C' }), '');
  assert.deepEqual(L.parseRxLine('アモキシシリンカプセル\t3C\t3×1\t毎食前\t5日間'),
    { name: 'アモキシシリンカプセル', qty: '3C', usage: '3×1', timing: '毎食前', days: '5', times: '' });
  assert.deepEqual(L.parseRxLine('(1) 試験解熱錠200\t1T\t1回\t発熱時\t5回分'),
    { name: '試験解熱錠200', qty: '1T', usage: '1回', timing: '発熱時', days: '', times: '5' });
  assert.deepEqual(L.parseRxLine('3C　3×1　毎食前　5日分'), { name: '', qty: '3C', usage: '3×1', timing: '毎食前', days: '5', times: '' });
  // 空白1つで区切った1行（カルテ以外から）。先頭の「・」は除き、名前の中の 5mg は量にしない
  assert.deepEqual(L.parseRxLine('・試験セチリジン錠5mg「試験」 1錠 1×1 就寝前 91日分'), { name: '試験セチリジン錠5mg「試験」', qty: '1錠', usage: '1×1', timing: '就寝前', days: '91', times: '' });
  assert.deepEqual(L.parseRxLine('試験ジピン錠 5mg 1錠 1×1 朝食後 30日分'), { name: '試験ジピン錠 5mg', qty: '1錠', usage: '1×1', timing: '朝食後', days: '30', times: '' });
  assert.equal(L.rxText({ qty: '3C', usage: '3×1', timing: '毎食前', days: 5 }), '3C　3×1　毎食前　5日間');
  assert.equal(L.hasRx({ quantity: 15 }), false);
  assert.equal(L.favSetDetail({ drugName: '試験錠', qty: '3T', usage: '3×1', timing: '毎食後', days: 5, quantity: 15, unit: 'T' }), '試験錠 3T　3×1　毎食後　5日間');
});
