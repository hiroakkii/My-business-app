// 実行: node --test apps/kegg/tests/kegg-logic.test.js
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const K = require('../kegg-logic.js');

// 薬価データ（drug-data.js は window.DRUG_DATA に入れる形なので、ここで読み込む）
global.window = {};
require(path.join(__dirname, '..', 'drug-data.js'));
K.init(global.window.DRUG_DATA);

test('薬剤名だけを取り出す', () => {
  assert.strictEqual(K.extractName('リンラキサー錠１２５ｍｇ\t3T\t3×1\t毎食後'), 'リンラキサー錠125mg');
  assert.strictEqual(K.extractName('(2) リオレサール錠５ｍｇ\t3T\t3×1\t毎食後'), 'リオレサール錠5mg');
  assert.strictEqual(K.extractName('(3) ２ｍｇセルシン錠\t3T\t3×1\t毎食後'), '2mgセルシン錠');
  assert.strictEqual(K.extractName('    \t\t\t14日間'), null);
  assert.strictEqual(K.extractName('1) アムロジピン錠5mg「サワイ」　1回1錠　1日1回　朝食後　28日分'), 'アムロジピン錠5mg「サワイ」');
  assert.strictEqual(K.extractName('マグミット錠330mg 3錠 分3 毎食後'), 'マグミット錠330mg');
  assert.strictEqual(K.extractName('カロナール錠200 3T 3×1 毎食後'), 'カロナール錠200');
  assert.strictEqual(K.extractName('【般】ロキソプロフェンNa錠60mg 3錠 毎食後'), 'ロキソプロフェンNa錠60mg');
  assert.strictEqual(K.extractName('28日分'), null);
  assert.strictEqual(K.extractName('Rp1'), null);
  assert.strictEqual(K.extractName(''), null);
});

test('含量が前にある名前（後ろに移して探す）', () => {
  assert.ok(K.variants('2mgセルシン錠').includes('セルシン錠2mg'));
});

test('薬価基準収載医薬品コードを探す（いただいた例）', () => {
  const text = 'リンラキサー錠１２５ｍｇ\t3T\t3×1\t毎食後\n(2) リオレサール錠５ｍｇ\t3T\t3×1\t毎食後\n(3) ２ｍｇセルシン錠\t3T\t3×1\t毎食後\n    \t\t\t14日間';
  const rows = K.analyze(text);
  assert.strictEqual(rows.length, 3);   // 「14日間」だけの行は読み飛ばす
  assert.strictEqual(rows[0].item.name, 'リンラキサー錠125mg');
  assert.strictEqual(rows[2].item.name, '2mgセルシン錠');          // 薬価データでもこの名前
  assert.match(rows[0].item.code, /^[0-9A-Z]{12}$/);
  // リオレサール錠は薬価データに商品名が無い（一般名「バクロフェン錠」で収載）→ 見つからない。一般名で探し直せば候補が出る
  assert.strictEqual(rows[1].item, null);
  const c = K.candidates('バクロフェン 5mg');
  assert.strictEqual(c[0].name, 'バクロフェン錠');
  assert.strictEqual(c[0].spec, '5mg1錠');
  // 「バクロフェン 5mg」なら1つに決まる（含量は規格の欄にだけある）
  const m = K.matchDrug('バクロフェン 5mg');
  assert.strictEqual(m && m.name + ' ' + m.spec, 'バクロフェン錠 5mg1錠');
});

test('決まらないときは候補を当たりそうな順に', () => {
  assert.strictEqual(K.matchDrug('アムロジピン錠5mg「サワイ」'), null);
  const c = K.candidates('アムロジピン錠5mg「サワイ」');
  assert.ok(c.length > 1);
  assert.ok(/アムロジピン/.test(c[0].name) && /5mg/.test(c[0].name + c[0].spec) && !c[0].maker);   // 一般名収載の 5mg 錠が先頭
  assert.ok(!/2\.5mg/.test(c[0].name));
  assert.deepStrictEqual(K.candidates('存在しない名前xyz'), []);
});
