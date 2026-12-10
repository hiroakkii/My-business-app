// 実行: node --test apps/patient/tests/patient-logic.test.js
// 架空の患者だけを使う（実在の方の名前は使わない）
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../patient-logic.js');

test('患者の一覧: 同じ ID はまとめ、空の項目を他のアプリの値で補う', () => {
  const list = P.buildPeople([
    { from: 'vaccine', id: 'P001', name: '試験 太郎', kana: 'しけん たろう', birth: '1946-01-01', addr: '架空市1-2-3' },
    { from: 'renal', id: 'ｐ００１', name: '試験太郎', sex: 'M' },
    { from: 'stock', id: '', name: '試験　太郎' },               // ID なし → 同じ氏名の人にまとめる
    { from: 'pd', id: 'P002', name: '見本 花子', kana: 'みほん はなこ' },
    { from: 'stock', id: '', name: '架空 次郎' },                // ID なしで他にいない → 氏名だけの患者
    { from: 'vaccine', id: 'WA003', name: '除外 三郎' },          // ID に WA は除外
    { from: 'vaccine', id: 'P004', name: '除外 四郎[亘]' },       // 名前に [亘] は除外
  ]);
  assert.equal(list.length, 3);
  const t = list.find((p) => p.id === 'P001');
  assert.equal(t.sex, 'M');
  assert.equal(t.addr, '架空市1-2-3');
  assert.deepEqual(t.from.sort(), ['renal', 'stock', 'vaccine']);
  assert.equal(t.key, 'id:P001');
  assert.equal(list.find((p) => !p.id).key, 'name:架空次郎');
});

test('同じ氏名で ID の違う人が2人いると、ID の無い記録はまとめない', () => {
  const list = P.buildPeople([
    { id: 'P010', name: '同名 一郎' }, { id: 'P011', name: '同名 一郎' }, { id: '', name: '同名一郎' },
  ]);
  assert.equal(list.length, 3);
});

test('記録の照合: ID があれば ID だけ、無ければ氏名', () => {
  const p = { id: 'P001', name: '試験 太郎' };
  assert.equal(P.matchKind(p, 'P001', ''), 'id');
  assert.equal(P.matchKind(p, ' p001 ', '別の名前'), 'id');
  assert.equal(P.matchKind(p, 'P009', '試験 太郎'), '');   // ID が違えば同じ氏名でも別人
  assert.equal(P.matchKind(p, '', '試験太郎'), 'name');
  assert.equal(P.matchKind(p, '', '試験 次郎'), '');
  assert.equal(P.matchKind({ id: '', name: '架空 次郎' }, 'P005', '架空 次郎'), '');
});

test('検索: 氏名・ふりがな（カタカナでも）・ID', () => {
  const list = [{ id: 'P001', name: '試験 太郎', kana: 'しけん たろう' }, { id: 'P002', name: '見本 花子', kana: 'みほん はなこ' }];
  assert.equal(P.searchPeople(list, 'シケン').length, 1);
  assert.equal(P.searchPeople(list, 'p002')[0].name, '見本 花子');
  assert.equal(P.searchPeople(list, 'しけん はなこ').length, 0);
  assert.equal(P.searchPeople(list, '').length, 2);
});

test('年齢・日付・性別・ワクチンの状態', () => {
  assert.equal(P.ageAt('1946-12-10', new Date(2026, 11, 9)), 79);
  assert.equal(P.ageAt('1946-12-10', new Date(2026, 11, 10)), 80);
  assert.equal(P.ageAt('', new Date()), null);
  assert.equal(P.fmtDate('2026-12-01'), '2026/12/01');
  assert.equal(P.sexText('F'), '女性');
  const today = '2026-12-10';
  assert.equal(P.vaccineState({ done: '2026-11-01' }, today).key, 'done');
  assert.equal(P.vaccineState({ plan: '2026-12-01' }, today).key, 'over');
  assert.equal(P.vaccineState({ plan: '2026-12-20' }, today).key, 'plan');
  assert.equal(P.vaccineState({ cancel: true, plan: '2026-12-20' }, today).key, 'cancel');
  assert.equal(P.vaccineState({}, today).key, 'none');
});
