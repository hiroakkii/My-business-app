// 処方管理の計算のテスト（node --test apps/shoho/tests/shoho-logic.test.js）
// 期待値は Excel（処方管理台帳）の式・マクロと同じ手順で手計算したもの。患者は架空。
const test = require('node:test');
const assert = require('node:assert');
const L = require('../shoho-logic.js');

const serial = (iso) => (L.parseISO(iso) - Date.UTC(1899, 11, 30)) / L.DAY;   // Excel の日付の数値
const P = (o) => L.newPatient(Object.assign({ id: 'T001', name: '試験 太郎' }, o));

test('往診間隔: 14→14、28・30→28、それ以外はその日数', () => {
  assert.strictEqual(L.visitInterval(14), 14);
  assert.strictEqual(L.visitInterval(28), 28);
  assert.strictEqual(L.visitInterval(30), 28);
  assert.strictEqual(L.visitInterval(7), 7);
  assert.strictEqual(L.visitInterval(''), null);
});

test('次回往診予定日・現時点残薬・次回処方時の残薬（処方管理シートの式）', () => {
  let c = L.calc(P({ last: '2026-12-01', days: 28, zanEnd: '2026-11-20' }));
  assert.deepStrictEqual(c, { interval: 28, intervalManual: false, next: '2026-12-29', zanNow: '2026-12-18', zanNext: '2027-01-15' });
  // 実績の日数と残薬調整の日数を使う
  c = L.calc(P({ last: '2026-12-01', days: 28, zanEnd: '2026-11-20', actDays: 21, spDays: 35 }));
  assert.strictEqual(c.zanNow, '2026-12-11');
  assert.strictEqual(c.zanNext, '2027-01-15');
  // 30日処方でも往診は28日ごと
  assert.strictEqual(L.calc(P({ last: '2026-12-01', days: 30 })).next, '2026-12-29');
  // 次回往診日（手動）があればそちら
  assert.strictEqual(L.calc(P({ last: '2026-12-01', days: 28, manual: ['2026-12-20', '', ''] })).next, '2026-12-20');
  // 前回往診日が無ければ、現時点残薬＝前回処方時点残薬
  c = L.calc(P({ days: 28, zanEnd: '2026-12-08' }));
  assert.strictEqual(c.next, '');
  assert.strictEqual(c.zanNow, '2026-12-08');
  assert.strictEqual(c.zanNext, '2027-01-05');
  // 処方日数が無ければ計算しない
  assert.deepStrictEqual(L.calc(P({ last: '2026-12-01', zanEnd: '2026-11-20' })), { interval: null, intervalManual: false, next: '', zanNow: '', zanNext: '' });
});

test('処方日を更新: 往診日を過ぎた分だけ繰り上げ、履歴に残す', () => {
  const p = P({ last: '2026-11-01', days: 14, zanEnd: '2026-10-25', spDays: 21 });
  const r = L.rollForward(p, '2026-12-10', '2026-12-10T09:00');
  assert.strictEqual(r.logs.length, 2);
  assert.deepStrictEqual(r.logs[0], { at: '2026-12-10T09:00', id: 'T001', name: '試験 太郎', presc: '2026-11-15', days: 21, zanEnd: '2026-11-08', next: '2026-12-06', kind: '自動繰り上げ', cum: 21 });
  assert.deepStrictEqual([r.logs[1].presc, r.logs[1].days, r.logs[1].zanEnd], ['2026-11-29', 14, '2026-11-29']);
  assert.strictEqual(r.patient.last, '2026-11-29');
  assert.strictEqual(r.patient.zanEnd, '2026-11-29');
  assert.strictEqual(r.patient.actDays, 14);
  assert.deepStrictEqual(r.patient.mdays, ['', '', '']);
  assert.strictEqual(L.calc(r.patient).next, '2026-12-13');
  assert.strictEqual(p.last, '2026-11-01', '元のデータは書き換えない');
  // 今日が次回往診日ならまだ繰り上げない
  assert.strictEqual(L.rollForward(P({ last: '2026-11-26', days: 14 }), '2026-12-10', 'x').logs.length, 0);
  // 休止・終了は繰り上げない
  assert.strictEqual(L.rollForward(P({ last: '2026-11-01', days: 14, status: '休止' }), '2026-12-10', 'x').logs.length, 0);
});

test('手動の往診日は 次回←次々回←3回先 の順に送られる', () => {
  const p = P({ last: '2026-11-01', days: 14, manual: ['2026-11-20', '2026-12-04', '2026-12-20'] });
  const r = L.rollForward(p, '2026-12-10', 'x');
  assert.deepStrictEqual(r.logs.map((l) => l.presc), ['2026-11-20', '2026-12-04']);
  assert.strictEqual(r.patient.last, '2026-12-04');
  assert.deepStrictEqual(r.patient.manual, ['2026-12-20', '', '']);
  assert.deepStrictEqual(L.shiftManual(['2026-12-01', '', '2026-12-30']), ['', '2026-12-30', '']);
});

test('初診: 前回往診日が空欄で次回往診日（手動）を過ぎたら、その日を前回往診日にする', () => {
  const p = P({ days: 28, zanEnd: '2026-12-08', manual: ['2026-12-05', '', ''] });
  const r = L.rollForward(p, '2026-12-10', 'x');
  assert.strictEqual(r.logs.length, 1);
  assert.strictEqual(r.logs[0].kind, '初診');
  assert.strictEqual(r.logs[0].zanEnd, '2026-12-08');
  assert.strictEqual(r.patient.last, '2026-12-05');
  assert.strictEqual(r.patient.zanEnd, '2026-12-08', '初診時点の残薬はそのまま');
  assert.strictEqual(L.calc(r.patient).zanNow, '2027-01-05');
});

test('本日処方を記録', () => {
  const r = L.recordToday(P({ last: '2026-11-26', days: 14, zanEnd: '2026-11-20', manual: ['2026-12-12', '', ''] }), '2026-12-10', 'x');
  assert.strictEqual(r.log.kind, '手動記録');
  assert.strictEqual(r.log.zanEnd, '2026-12-04');
  assert.strictEqual(r.patient.last, '2026-12-10');
  assert.strictEqual(r.patient.zanEnd, '2026-12-04');
  assert.deepStrictEqual(r.patient.manual, ['', '', '']);
  assert.strictEqual(r.next, '2026-12-24');
  assert.ok(L.recordToday(P({ last: '2026-11-26' }), '2026-12-10', 'x').error);
  const f = L.recordToday(P({ days: 28, zanEnd: '2026-12-08' }), '2026-12-10', 'x');
  assert.strictEqual(f.log.kind, '初診');
  assert.strictEqual(f.patient.zanEnd, '2026-12-08');
});

test('色分け', () => {
  const t = '2026-12-10';
  let f = L.flags(P({ last: '2026-11-01', days: 28, zanEnd: '2026-11-10' }), t);
  assert.ok(f.overdue);          // 次回 11/29 が過ぎている
  assert.ok(f.zanPast);          // 現時点残薬 12/8 は過ぎている
  f = L.flags(P({ last: '2026-11-20', days: 28, zanEnd: '2026-11-15' }), t);
  assert.ok(f.zanSoon);          // 12/13 は3日以内
  assert.ok(!f.overdue);
  assert.ok(L.flags(P({ last: '2026-11-01', days: 28, zanEnd: '2026-11-01' }), t).zanPast);
  assert.ok(L.flags(P({ days: 28 }), t).needBasic);
  assert.ok(L.flags(P({ last: '2026-12-01', days: 28, manual: ['2026-12-20', '2026-12-15', ''] }), t).manualOrder);
  assert.ok(L.flags(P({ last: '2026-12-01', days: 28, zanEnd: '2026-11-20', manual: ['2026-12-31', '', ''] }), t).manualAfterZan);
});

test('入力日を翌年へ補正（今年の日付で90日以上前なら翌年）', () => {
  assert.strictEqual(L.bumpYear('2026-01-05', '2026-12-10'), '2027-01-05');
  assert.strictEqual(L.bumpYear('2026-10-01', '2026-12-10'), '2026-10-01');
  assert.strictEqual(L.bumpYear('2025-01-05', '2026-12-10'), '2025-01-05');
});

test('施設: 人数がいちばん多い日（同数なら遠い日）と締切日・FAX日', () => {
  assert.strictEqual(L.majorityDate(['2026-12-01', '2026-12-05', '2026-12-01', '2026-12-05', '']), '2026-12-05');
  assert.strictEqual(L.majorityDate(['2026-12-01', '2026-12-01', '2026-12-05']), '2026-12-01');
  assert.strictEqual(L.weekday('2026-12-14'), '月');
  assert.strictEqual(L.prevWorkday('2026-12-14', []), '2026-12-11');                  // 月 → 金
  assert.strictEqual(L.prevWorkday('2026-12-14', ['2026-12-11']), '2026-12-10');      // 金が休み → 木
  const ps = [
    P({ id: 'A', gh: 'テストホーム', last: '2026-12-01', days: 14, zanEnd: '2026-11-30' }),
    P({ id: 'B', gh: 'テストホーム', last: '2026-12-01', days: 14, zanEnd: '2026-11-30' }),
    P({ id: 'C', gh: 'テストホーム', last: '2026-12-02', days: 14, zanEnd: '2026-12-01' }),
    P({ id: 'D', gh: 'テストホーム', last: '2026-12-02', days: 14, zanEnd: '2026-12-01', status: '休止' }),
    P({ id: 'E', gh: '別のホーム', last: '2026-12-02', days: 14 }),
  ];
  const r = L.facilityCalc(L.newFacility({ gh: 'テストホーム' }), ps, '2026-12-10', [{ date: 'x' }].map(() => '2026-12-11'));
  assert.strictEqual(r.count, 3);
  assert.strictEqual(r.zan, '2026-12-14');       // 11/30+14
  assert.strictEqual(r.zanNext, '2026-12-28');
  assert.strictEqual(r.visit, '2026-12-15');     // 12/1+14（2人）
  assert.strictEqual(r.shime, '2026-12-14');     // 12/15(火) の前の営業日
  assert.strictEqual(r.faxDay, '2026-12-10');    // 12/13(日) の前の営業日。12/11 は休み
  assert.strictEqual(r.nextReg, '2027-01-12');
  // 手動の全体往診日が優先
  assert.strictEqual(L.facilityCalc(L.newFacility({ gh: 'テストホーム', visitManual: '2026-12-22' }), ps, '2026-12-10', []).visit, '2026-12-22');
});

test('患者マスタ: 担当薬局を読む・WA／[亘]／設定の除外ID・住所から施設名', () => {
  const rows = [
    ['ID', '名前', 'ふりがな', '生年月日', '住所', 'グループホーム', '住民票住所', '性別', '担当薬局'],
    ['T001', '試験 太郎', 'しけん たろう', serial('1940-01-02'), 'テスト市1-2', '', '', '男', 'テスト薬局'],
    ['T002', '試験 花子', 'しけん はなこ', '', 'テスト市テストの家3', '○', '', '女', ''],
    ['WA01', '試験 次郎', '', '', '', '', '', '', ''],
    ['T003', '試験 三郎[亘]', '', '', '', '', '', '', ''],
    ['XX04', '試験 四郎', '', '', '', '', '', '', ''],
  ];
  const r = L.parseMasterRows(rows, { extraIds: ['xx'], addrRules: [{ text: 'テストの家', gh: 'テストの家ホーム' }] });
  assert.strictEqual(r.excluded, 3);
  assert.strictEqual(r.hasPharmacy, true);
  assert.deepStrictEqual(r.list[0], { id: 'T001', name: '試験 太郎', kana: 'しけん たろう', birth: '1940-01-02', addr: 'テスト市1-2', gh: '', pharmacy: 'テスト薬局' });
  assert.strictEqual(r.list[1].gh, 'テストの家ホーム');
  assert.strictEqual(L.parseMasterRows([['ID', '名前'], ['T1', '試験']]).hasPharmacy, false);
  assert.ok(L.parseMasterRows([['氏名'], ['試験']]).error);
});

test('患者マスタの反映（患者を同期）', () => {
  const pats = [P({ id: 'T001', name: '旧い名前', pharmacy: 'A薬局', last: '2026-12-01' }), P({ id: 'T009', name: '試験 九郎' })];
  const master = [{ id: 'T001', name: '試験 太郎', kana: 'しけん', gh: 'ホーム', pharmacy: '' }, { id: 'T002', name: '試験 花子', kana: '', gh: '', pharmacy: 'B薬局' }];
  let r = L.syncWithMaster(pats, master, false);
  assert.strictEqual(r.added, 1);
  assert.strictEqual(r.missing, 1);
  assert.strictEqual(r.patients[0].name, '試験 太郎');
  assert.strictEqual(r.patients[0].pharmacy, 'A薬局', '担当薬局の列が無いマスタなら変えない');
  assert.strictEqual(r.patients[0].last, '2026-12-01');
  assert.strictEqual(r.patients[2].status, '在籍');
  r = L.syncWithMaster(pats, master, true);
  assert.strictEqual(r.patients[0].pharmacy, '');
});

test('Excel（処方管理台帳）の読み込み', () => {
  const H = ['患者ID', '名前', 'ふりがな', 'グループホーム', '前回往診日', '前回処方日数\n(基本)', '往診間隔', '次回処方日数\n(残薬調整)', '前回処方時点\n残薬',
    '次回往診日\n(手動)', '次々回往診日(手動)', '3回先往診日(手動)', '次回往診予定日', '現時点\n残薬', '次回処方時の\n残薬', '状態', '備考', '照合', '前回処方日数(実績)',
    '往診日人数（作業用）', '残薬日人数（作業用）', '次回残薬目安人数（作業用）', '週間予定の付記'];
  const mgr = [['処方管理'], ['ふりがな検索'], H,
    ['T001', '試験 太郎', 'しけん たろう', 'テストホーム', serial('2026-12-01'), 28, 28, '', serial('2026-11-20'), '', '', '', serial('2026-12-29'), serial('2026-12-18'), serial('2027-01-15'), '在籍', 'メモ', '', '', 0, 0, 0, '昼'],
    [1002, '試験 花子', '', '', serial('2026-12-03'), 14, 14, 21, serial('2026-12-01'), serial('2026-12-16'), serial('2026-12-30'), '', serial('2026-12-16'), serial('2026-12-15'), serial('2027-01-05'), '休止', '', '', '', 0, 0, 0, ''],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 0, 0, 0, ''],
  ];
  const sheets = {
    '処方管理': mgr,
    '患者マスタ': [['患者マスタ（貼り付け専用）'], ['説明'], ['ID', '名前', 'ふりがな', '生年月日', '住所', 'グループホーム', '担当薬局'], ['T001', '試験 太郎', 'しけん たろう', '', '', 'テストホーム', 'テスト薬局']],
    '設定': [['設定'], ['説明'], ['No', 'グループホーム名（この順で印刷）', '略称（印刷用・省略可）', '', '状態リスト', '', '除外するID（部分一致）', '', '住所に含まれる文字', 'グループホーム欄に入れる名前'],
      [1, 'テストホーム', 'テスト', '', '在籍', '', 'WA', '', 'テストの家', 'テストの家ホーム'], ['', '', '', '', '休止']],
    '施設残薬・FAX': [['施設残薬・FAX日 一覧'], ['凡例'],
      ['No', '施設名', '残薬日', '次回残薬目安', 'グループホーム名（設定）', 'FAX', 'FAX宛名', 'TEL', 'FAX番号', '全体往診日', '締切日', 'FAX日', '次回定期予定', '備考', '全体往診日（手動）\n※空欄なら自動', '', '休日', '内容（祝日名・管理者休み など）', '', 'FAX用紙の差出人'],
      [1, 'テスト', '', '', 'テストホーム', '○', 'テストホーム 御中', '000-0000', '000-0001', '', '', '', '', '', serial('2026-12-22'), '', serial('2027-01-01'), '元日', '', '名称', 'テスト差出人'],
      ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', serial('2027-01-02'), '', '', 'TEL', '000-1111'],
      ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'FAX', '000-2222']],
    '月間カレンダー': [['年月'], [''], [''], ['まとめて作成する薬局'], ['', '', 1, 'テスト薬局'], ['', '', 2, '']],
    '処方履歴': [['処方履歴'], [], ['記録日時', '患者ID', '名前', '処方日', '処方日数', '残薬最終日', '次回処方日', '種別'],
      [serial('2026-12-01') + 0.5, 'T001', '試験 太郎', serial('2026-12-01'), 28, serial('2026-11-20'), serial('2026-12-29'), '自動繰り上げ']],
  };
  const r = L.parseWorkbook(sheets, '2026-12-10');
  assert.ok(!r.error, r.error);
  assert.strictEqual(r.patients.length, 2);
  assert.deepStrictEqual(r.patients[0], L.newPatient({ id: 'T001', name: '試験 太郎', kana: 'しけん たろう', gh: 'テストホーム', last: '2026-12-01', days: 28, zanEnd: '2026-11-20', memo: 'メモ', note: '昼' }));
  assert.strictEqual(r.patients[1].id, '1002');
  assert.deepStrictEqual(r.patients[1].manual, ['2026-12-16', '2026-12-30', '']);
  assert.strictEqual(r.patients[1].status, '休止');
  assert.deepStrictEqual(r.patients[1].mdays, [21, '', '']);
  assert.deepStrictEqual(r.mismatch, [], 'Excel の計算と同じ');
  assert.strictEqual(r.master.list[0].pharmacy, 'テスト薬局');
  assert.deepStrictEqual(r.facilities, [L.newFacility({ gh: 'テストホーム', abbr: 'テスト', name: 'テスト', fax: true, atena: 'テストホーム 御中', tel: '000-0000', faxNo: '000-0001', visitManual: '2026-12-22' })]);
  assert.deepStrictEqual(r.holidays, [{ date: '2027-01-01', label: '元日' }, { date: '2027-01-02', label: '' }]);
  assert.deepStrictEqual(r.sender, { name: 'テスト差出人', tel: '000-1111', fax: '000-2222' });
  assert.deepStrictEqual(r.extraIds, ['WA']);
  assert.deepStrictEqual(r.addrRules, [{ text: 'テストの家', gh: 'テストの家ホーム' }]);
  assert.deepStrictEqual(r.pharmacies, ['テスト薬局']);
  assert.deepStrictEqual(r.log, [{ at: '2026-12-01T12:00', id: 'T001', name: '試験 太郎', presc: '2026-12-01', days: 28, zanEnd: '2026-11-20', next: '2026-12-29', kind: '自動繰り上げ' }]);
  // 往診間隔を手で入れていた行（60日処方・56日ごと）
  mgr.push(['T003', '見本 一郎', '', '', serial('2026-11-10'), 60, 56, '', '', '', '', '', serial('2027-01-05'), '', '', '在籍', '', '', '', 0, 0, 0, '']);
  const r2 = L.parseWorkbook(sheets, '2026-12-10');
  assert.strictEqual(r2.patients[2].interval, 56);
  assert.strictEqual(r2.patients[0].interval, '');
  assert.deepStrictEqual(r2.mismatch, []);
  mgr.pop();
  // 計算が違う行は知らせる
  mgr[3][12] = serial('2026-12-30');
  assert.strictEqual(L.parseWorkbook(sheets, '2026-12-10').mismatch.length, 1);
  assert.ok(L.parseWorkbook({}, '2026-12-10').error);
});

test('往診間隔の手入力（表示も繰り上げも同じ間隔）', () => {
  const p = P({ last: '2026-11-10', days: 60, interval: 56, zanEnd: '2026-11-09' });
  assert.strictEqual(L.calc(P({ last: '2026-11-10', days: 60 })).next, '2027-01-09');
  const c = L.calc(p);
  assert.strictEqual(c.next, '2027-01-05');
  assert.strictEqual(c.intervalManual, true);
  const r = L.rollForward(P({ last: '2026-10-01', days: 60, interval: 56 }), '2026-12-10', 'x');
  assert.deepStrictEqual(r.logs.map((l) => l.presc), ['2026-11-26']);
  assert.strictEqual(L.calc(r.patient).next, '2027-01-21');
});

test('その回だけの日数（次回・次々回・3回先）と残薬の見通し', () => {
  const p = P({ last: '2026-12-10', days: 28, zanEnd: '2026-12-17', actDays: 28, mdays: ['', 42, ''], manual: ['', '', '2027-03-18'] });
  const r = L.plan(p);
  assert.deepStrictEqual(r.map((x) => [x.date, x.days, x.zanBefore, x.zanAfter, x.short]), [
    ['2027-01-07', 28, '2027-01-14', '2027-02-11', false],
    ['2027-02-04', 42, '2027-02-11', '2027-03-25', false],   // 往診日はずらさない
    ['2027-03-18', 28, '2027-03-25', '2027-04-22', false],
  ]);
  // 残薬が往診日より前に切れる回
  const q = P({ last: '2026-12-10', days: 28, zanEnd: '2026-12-10', actDays: 28, mdays: [14, '', ''] });
  assert.deepStrictEqual(L.plan(q).map((x) => x.short), [false, true, true]);
  assert.deepStrictEqual(L.flags(q, '2026-12-11').short, [false, true, true]);
  // 繰り上げで次々回の日数が次回へ
  const s = L.rollForward(p, '2027-01-08', 'x');
  assert.strictEqual(s.logs[0].days, 28);
  assert.deepStrictEqual(s.patient.mdays, [42, '', '']);
  assert.deepStrictEqual(s.patient.manual, ['', '2027-03-18', '']);
  const s2 = L.rollForward(s.patient, '2027-02-05', 'x');
  assert.strictEqual(s2.logs[0].days, 42);
  assert.strictEqual(s2.patient.actDays, 42);
  // 以前の形式（spDays）も次回の日数として読む
  assert.deepStrictEqual(L.mdaysOf({ spDays: 21 }), [21, '', '']);
});

test('往診した日を記録・まとめて入力', () => {
  const p = P({ last: '2026-11-26', days: 14, zanEnd: '2026-11-20' });
  const r = L.recordVisit(p, '2026-12-08', 'x', 'まとめて記録');
  assert.strictEqual(r.log.kind, 'まとめて記録');
  assert.strictEqual(r.patient.last, '2026-12-08');
  assert.strictEqual(r.next, '2026-12-22');
  assert.ok(L.recordVisit(p, '2026-11-26', 'x').error);
  let b = L.applyBulk(p, { days: 28, visit: '2026-12-08', m1: '2027-01-04', d1: 35 }, 'x');
  assert.strictEqual(b.log.days, 28);
  assert.strictEqual(b.patient.days, 28);
  assert.deepStrictEqual(b.patient.manual, ['2027-01-04', '', '']);
  assert.deepStrictEqual(b.patient.mdays, [35, '', '']);
  assert.strictEqual(L.calc(b.patient).next, '2027-01-04');
  b = L.applyBulk(p, { status: '休止', zanEnd: '2026-11-22' }, 'x');
  assert.strictEqual(b.log, null);
  assert.strictEqual(b.patient.status, '休止');
  assert.strictEqual(b.patient.last, '2026-11-26');
  assert.ok(L.applyBulk(P({}), { visit: '2026-12-08' }, 'x').error);
});

// ---------- 印刷用 ----------
test('印刷: 往診予定の見込み（3回目より先は往診間隔ごと）', () => {
  const p = L.newPatient({ id: 'T1', name: '試験 太郎', last: '2026-12-01', days: 28, zanEnd: '2026-12-05', mdays: ['35', '', ''] });
  const v = L.projectVisits(p, '2027-03-31');
  assert.deepStrictEqual(v.map((x) => x.date), ['2026-12-29', '2027-01-26', '2027-02-23', '2027-03-23']);
  assert.deepStrictEqual(v.map((x) => x.days), [35, 28, 28, 28]);
  assert.deepStrictEqual(v.map((x) => x.zanBefore), ['2027-01-02', '2027-02-06', '2027-03-06', '2027-04-03']);
  assert.strictEqual(v[1].prev, '2026-12-29');
  // 休止・処方日数なしは載せない
  assert.deepStrictEqual(L.projectVisits(Object.assign({}, p, { status: '休止' }), '2027-03-31'), []);
  assert.deepStrictEqual(L.projectVisits(Object.assign({}, p, { days: '' }), '2027-03-31'), []);
  // 初診（前回往診日なし・次回の手動の日付あり）
  const q = L.newPatient({ id: 'T2', name: '試験 次郎', days: 14, manual: ['2026-12-20', '', ''] });
  assert.deepStrictEqual(L.projectVisits(q, '2027-01-10').map((x) => x.date), ['2026-12-20', '2027-01-03']);
});

test('印刷: 日ごとの往診予定（個人宅ふりがな順 → 施設は設定の順）', () => {
  const fac = [L.newFacility({ gh: 'サンプル荘', abbr: 'サ荘' }), L.newFacility({ gh: 'テストホーム' })];
  const mk = (id, name, kana, gh, note) => L.newPatient({ id, name, kana, gh, note, last: '2026-12-01', days: 14, zanEnd: '2026-12-01' });
  const ps = [
    mk('T1', '試験 太郎', 'しけん たろう', 'テストホーム'),
    mk('T2', '見本 花子', 'みほん はなこ', ''),
    mk('T3', '架空 一郎', 'かくう いちろう', ''),
    mk('T4', '例題 次郎', 'れいだい じろう', 'サンプル荘', '(午後)'),
    mk('T5', '仮名 三郎', 'かめい さぶろう', '未登録の家'),
  ];
  const d = L.visitsByDay(ps, fac, '2026-12-15', '2026-12-16');
  const day = d['2026-12-15'];
  assert.strictEqual(day.count, 5);
  assert.deepStrictEqual(day.groups.map((g) => g.label), ['', 'サ荘', 'テストホーム', '未登録の家']);
  assert.deepStrictEqual(day.groups[0].items.map((e) => e.name), ['架空 一郎', '見本 花子']);
  assert.strictEqual(day.groups[0].items[0].prev, '2026-12-01');
  assert.strictEqual(d['2026-12-16'].count, 0);
  assert.strictEqual(L.withNote('例題 次郎', '(午後)'), '例題 次郎(午後)');
  assert.strictEqual(L.withNote('例題 次郎', '午後'), '例題 次郎（午後）');
});

test('印刷: 月間カレンダー（薬局ごと・施設は1行・古い履歴を除く）', () => {
  const fac = [L.newFacility({ gh: 'サンプル荘', abbr: 'サ荘' })];
  const ps = [
    L.newPatient({ id: 'T1', name: '試験 太郎', kana: 'しけん たろう', pharmacy: 'A薬局', last: '2026-12-10', days: 28, zanEnd: '2026-12-10' }),
    L.newPatient({ id: 'T2', name: '見本 花子', kana: 'みほん はなこ', pharmacy: 'A薬局', gh: 'サンプル荘', last: '2026-12-03', days: 14, zanEnd: '2026-12-03' }),
    L.newPatient({ id: 'T3', name: '架空 一郎', kana: 'かくう いちろう', pharmacy: 'A薬局', gh: 'サンプル荘', last: '2026-12-03', days: 14, zanEnd: '2026-12-03' }),
    L.newPatient({ id: 'T4', name: '例題 次郎', kana: 'れいだい じろう', last: '2026-11-20', days: 30, zanEnd: '2026-11-20', status: '終了' }),
  ];
  const log = [
    { id: 'T1', presc: '2026-11-12' },  // 28日前：載せる（12月外なので出ない）
    { id: 'T1', presc: '2026-12-08' },  // 前回往診日と2日ずれ：古い予定日として除く
    { id: 'T2', presc: '2026-12-03' },
  ];
  const c = L.calendarData(ps, log, fac, '2026-12');
  assert.strictEqual(c.start, '2026-12-01');
  assert.strictEqual(c.end, '2026-12-31');
  assert.strictEqual(c.weeks[0][0], '2026-11-30'); // 月曜始まり
  assert.strictEqual(c.weeks.length, 5);
  const A = c.pharmacies['A薬局'];
  assert.ok(!A.days['2026-12-08']);
  assert.deepStrictEqual(A.days['2026-12-10'].map((x) => x.text), ['試験 太郎']);
  assert.deepStrictEqual(A.days['2026-12-03'].map((x) => x.text), ['＜サ荘＞']);
  assert.deepStrictEqual(A.days['2026-12-17'].map((x) => x.text), ['＜サ荘＞']);
  assert.deepStrictEqual(A.days['2026-12-31'].map((x) => x.text), ['＜サ荘＞']);
  // 終了の患者はこの先の予定を載せない（前回往診日は11月なので12月には出ない）
  assert.ok(!c.pharmacies[L.NO_PHARM]);
  assert.strictEqual(L.dayRows([{ fac: false }, { fac: false }, { fac: false }, { fac: true }]), 3);
  // 同じ日の履歴があれば何も除かない
  const c2 = L.calendarData(ps, log.concat([{ id: 'T1', presc: '2026-12-10' }]), fac, '2026-12');
  assert.ok(c2.pharmacies['A薬局'].days['2026-12-08']);
});

test('印刷: FAX用紙・施設残薬一覧・往診日程', () => {
  const fac = [
    L.newFacility({ gh: 'サンプル荘', name: 'サンプル荘', fax: true, atena: 'サンプル荘 職員', tel: '000-0000', faxNo: '000-0001' }),
    L.newFacility({ gh: 'テストホーム', name: 'テストホーム', fax: true }),
  ];
  const ps = [L.newPatient({ id: 'T1', name: '試験 太郎', gh: 'サンプル荘', last: '2026-12-01', days: 56, zanEnd: '2026-12-01' })];
  const f = L.faxSheets(fac, ps, '2026-12-11', ['2027-01-25']);
  assert.deepStrictEqual(f.skipped, ['テストホーム']);
  assert.strictEqual(f.sheets.length, 1);
  const s = f.sheets[0];
  assert.strictEqual(s.atena, 'サンプル荘 職員');
  assert.strictEqual(s.from, '2027-02-01');
  // 次回往診 2027-01-26（火）→ 締切は前の平日（1/25 は休日）= 1/22（金）、FAX日 = 締切の前日のさらに前の平日 1/20（Excel と同じ）
  assert.strictEqual(s.shime, '2027-01-22');
  assert.strictEqual(s.faxDay, '2027-01-20');
  // 次回処方時の残薬 2027-03-23 → 「から」の月の末日 2027-02-28 まで
  assert.strictEqual(s.to, '2027-02-28');
  const z = L.facilityZanList(fac, ps, '2026-12-11', []);
  assert.deepStrictEqual(z.rows, [{ name: 'サンプル荘', zan: '2027-01-26' }]);
  assert.strictEqual(z.skipped, 1);
  const v = L.visitSchedule(fac, ps, '2026-12-11', []);
  assert.strictEqual(v.length, 2);
  assert.strictEqual(v[0].visit, '2027-01-26');
  assert.strictEqual(v[1].visit, '');
});

// ---------- 累積処方日数 ----------
test('累積処方日数: 残薬を初めて入れた日から数える（前回往診日の処方を含める）', () => {
  // 前回往診日 12/1・28日分で登録し、12/12 に残薬を入力 → 28日から
  const p = P({ last: '2026-12-01', days: 28, zanEnd: '2026-12-03' });
  const s = L.startCum(p, '2026-12-12');
  assert.deepStrictEqual([s.cumSince, s.cumDays], ['2026-12-12', 28]);
  assert.strictEqual(L.startCum(s, '2027-01-01'), s, '一度始めたら変えない');
  // 実績の日数があればそちら
  assert.strictEqual(L.startCum(P({ last: '2026-12-01', days: 28, actDays: 35, zanEnd: '2026-12-03' }), '2026-12-12').cumDays, 35);
  // 残薬が空欄ならまだ数えない
  assert.strictEqual(L.cumStarted(L.startCum(P({ last: '2026-12-01', days: 28 }), '2026-12-12')), false);
  // 前回往診日が無ければ 0日（初診の処方で足す）
  assert.strictEqual(L.startCum(P({ days: 14, zanEnd: '2026-12-03' }), '2026-12-12').cumDays, 0);
  // 以前からいる患者は 0日から
  assert.deepStrictEqual([L.startCumZero(p, '2026-12-12').cumDays, L.startCumZero(P({ last: '2026-12-01', days: 28 }), '2026-12-12').cumSince], [0, '']);
});

test('累積処方日数: 繰り上げ・本日処方・まとめて入力・初診で足す', () => {
  const base = P({ last: '2026-11-01', days: 14, zanEnd: '2026-11-01', cumSince: '2026-11-01', cumDays: 100, mdays: ['21', '', ''] });
  const r = L.rollForward(base, '2026-12-10', 'x');
  assert.deepStrictEqual(r.logs.map((l) => l.cum), [21, 14]);
  assert.strictEqual(r.patient.cumDays, 135);
  const t = L.recordToday(r.patient, '2026-12-10', '2026-12-10T09:00');
  assert.strictEqual(t.patient.cumDays, 149);
  assert.strictEqual(t.log.cum, 14);
  const b = L.applyBulk(r.patient, { visit: '2026-12-08', days: '28' }, '2026-12-10T09:00');
  assert.strictEqual(b.patient.cumDays, 163);
  // まだ数えていない患者は足さない（残薬が空欄）
  const n = L.rollForward(P({ last: '2026-11-01', days: 14 }), '2026-12-10', 'x');
  assert.strictEqual(n.logs[0].cum, undefined);
  assert.strictEqual(L.cumStarted(n.patient), false);
  // 初診: 残薬あり・前回往診日なし → 0日から始めて初診の処方を足す
  const f = L.rollForward(P({ days: 14, zanEnd: '2026-11-30', manual: ['2026-12-01', '', ''] }), '2026-12-10', '2026-12-10T09:00');
  assert.strictEqual(f.logs[0].kind, '初診');
  assert.deepStrictEqual([f.patient.cumSince, f.patient.cumDays], ['2026-12-10', 14]);
  // 残薬を入れただけ（繰り上げなし）でも数え始める
  const z = L.rollForward(P({ last: '2026-12-05', days: 14, zanEnd: '2026-12-05' }), '2026-12-10', 'x');
  assert.deepStrictEqual([z.logs.length, z.patient.cumDays], [0, 14]);
});

test('累積処方日数: 手入力・履歴の削除で引く', () => {
  const p = L.setCum(P({ last: '2026-12-01', days: 28 }), 300, '2026-12-12');
  assert.deepStrictEqual([p.cumDays, p.cumSince, p.cumEdited], [300, '2026-12-12', '2026-12-12']);
  const q = L.setCum(Object.assign({}, p, { cumSince: '2026-10-01' }), 0, '2026-12-13');
  assert.deepStrictEqual([q.cumDays, q.cumSince], [0, '2026-10-01']);
  assert.strictEqual(L.removeCum(p, { cum: 28 }).cumDays, 272);
  assert.strictEqual(L.removeCum(Object.assign({}, p, { cumDays: 10 }), { cum: 28 }).cumDays, 0);
  assert.strictEqual(L.removeCum(p, { days: 28 }), p, '累積に入っていない履歴は引かない');
});

// ---------- 処方内容 ----------
const RX_SAMPLE = [
  '(1) アレジオン錠２０　２０ｍｇ\t1T\t1×1\t夕食後',
  '(2) ベオーバ錠５０ｍｇ\t1T\t1×1\t夕食後',
  '    \t\t\t30日間',
  '(3) メトグルコ錠２５０ｍｇ\t6T\t3×1\t毎食後',
  '     \t\t\t14日間',
  '(4) ヘパリン類似物質外用泡状スプレー０．３％「ＰＰ」 (200g）\t8本\t\t週2回の入浴時　全身に塗布',
  '(5) プロペト\t500g\t\t1日20回　肛門部、臀部に塗布',
].join('\r\n');

test('処方内容: カルテから貼り付けた処方を読む（日数の行はまとまりの薬に当てる）', () => {
  const r = L.parseRx(RX_SAMPLE);
  assert.deepStrictEqual(r.skipped, []);
  assert.strictEqual(r.items.length, 5);
  assert.deepStrictEqual(r.items[0], { name: 'アレジオン錠20 20mg', qty: '1T', usage: '1×1', timing: '夕食後', days: 30, times: '' });
  assert.strictEqual(r.items[1].days, 30);
  assert.deepStrictEqual([r.items[2].name, r.items[2].days], ['メトグルコ錠250mg', 14]);
  assert.deepStrictEqual(r.items[3], { name: 'ヘパリン類似物質外用泡状スプレー0.3%「PP」 (200g)', qty: '8本', usage: '', timing: '週2回の入浴時 全身に塗布', days: '', times: '' });
  assert.strictEqual(r.items[4].days, '');
  assert.strictEqual(L.rxLine(r.items[0]), '1T 1×1 夕食後 30日間');
  // 頓用（回分）・同じ行の日数・空白区切り・読めない行
  const t = L.parseRx('(1) カロナール錠２００ ２００ｍｇ\t1T\t\t疼痛時\n\t\t\t10回分\n2) ムコダイン錠500mg  3T  3×1  毎食後  7日分\n処方医: 架空\n');
  assert.deepStrictEqual([t.items[0].times, t.items[0].days], [10, '']);
  assert.deepStrictEqual([t.items[1].name, t.items[1].qty, t.items[1].usage, t.items[1].days], ['ムコダイン錠500mg', '3T', '3×1', 7]);
  assert.deepStrictEqual(t.skipped, ['処方医: 架空']);
});

test('処方内容: 空白1つで区切った1行の処方（カルテ以外の形式）', () => {
  const r = L.parseRx('・レボセチリジン塩酸塩錠5mg「試験」 1錠 1×1 就寝前 91日分\nアムロジピン錠 5mg 1錠 1×1 朝食後 30日分\n- 試験軟膏 2本 1日2回 塗布\n(3) 試験錠60mg 1T 頓用 10回分');
  assert.deepStrictEqual(r.skipped, []);
  assert.deepStrictEqual(r.items.map((it) => [it.name, it.qty, it.usage, it.timing, it.days, it.times]), [
    ['レボセチリジン塩酸塩錠5mg「試験」', '1錠', '1×1', '就寝前', 91, ''],
    ['アムロジピン錠 5mg', '1錠', '1×1', '朝食後', 30, ''],   // 名前の中の 5mg は量にしない
    ['試験軟膏', '2本', '', '1日2回 塗布', '', ''],
    ['試験錠60mg', '1T', '', '頓用', '', 10],
  ]);
});

test('処方内容: 臨時処方のいつまで・状態、定期処方の日数の違い', () => {
  assert.strictEqual(L.rxEnd('2026-12-10', { days: 7 }), '2026-12-16');   // 開始日を1日目
  assert.strictEqual(L.rxEnd('2026-12-10', { days: '' }), '');
  const t = { start: '2026-12-10', items: [{ days: 7 }, { days: 3 }, { days: '' }] };
  assert.deepStrictEqual(L.tempState(t, '2026-12-11'), { end: '2026-12-16', state: 'active', left: 6, omamori: false });
  assert.deepStrictEqual(L.tempState(t, '2026-12-14'), { end: '2026-12-16', state: 'soon', left: 3, omamori: false });
  assert.deepStrictEqual(L.tempState(t, '2026-12-16'), { end: '2026-12-16', state: 'soon', left: 1, omamori: false });
  assert.deepStrictEqual(L.tempState(t, '2026-12-17'), { end: '2026-12-16', state: 'ended', left: 0, omamori: false });
  assert.strictEqual(L.tempState(Object.assign({}, t, { done: true }), '2026-12-11').state, 'ended');
  assert.strictEqual(L.tempState({ start: '2026-12-10', items: [{ times: 10 }] }, '2026-12-11').state, 'open');
  assert.deepStrictEqual(L.regularDaysDiff([{ days: 30 }, { days: 28 }, { days: '' }], 28), [30]);
  assert.deepStrictEqual(L.regularDaysDiff([{ days: 28 }], 28), []);
  const p = { rx: { temp: [t, { start: '2026-12-01', items: [{ days: 3 }] }] } };
  assert.deepStrictEqual(L.activeTempEnd(p, '2026-12-11'), { end: '2026-12-16', temp: true, omamori: false });
  assert.strictEqual(L.activeTempEnd(p, '2026-12-20'), null);
  assert.deepStrictEqual(L.rxOf({}), { regular: null, regHistory: [], temp: [], other: [], otc: [] });
});

test('他院処方・OTC: rxOf の既定と safeUrl', () => {
  const e = L.rxOf({});
  assert.deepEqual(e.other, []);
  assert.deepEqual(e.otc, []);
  const r = L.rxOf({ rx: { other: [{ id: 'o1', clinic: '試験クリニック', items: [{ name: '試験錠' }] }, null, { id: 'x' }], otc: [{ id: 'c1', name: '試験サプリ' }, { id: 'c2' }] } });
  assert.equal(r.other.length, 1);
  assert.equal(r.otc.length, 1);
  assert.equal(L.safeUrl(''), '');
  assert.equal(L.safeUrl(' https://example.com/a?b=1 '), 'https://example.com/a?b=1');
  assert.equal(L.safeUrl('ｈｔｔｐｓ：／／example.com'), 'https://example.com');
  assert.equal(L.safeUrl('javascript:alert(1)'), null);
  assert.equal(L.safeUrl('example.com'), null);
});

test('薬ごとの使用開始日・お守り', () => {
  // 使用開始日があれば、その日を1日目に数える
  assert.equal(L.rxEnd('2026-12-01', { days: 7 }), '2026-12-07');
  assert.equal(L.rxEnd('2026-12-01', { days: 7, start: '2026-12-10' }), '2026-12-16');
  assert.equal(L.rxEnd('2026-12-01', { days: 7, omamori: true }), '');
  // お守りを含む臨時処方は、ほかの薬が終わっても終わった処方にしない
  const t = { start: '2026-12-01', items: [{ name: '試験錠', days: 5 }, { name: '試験頓用', times: 5, omamori: true }] };
  assert.equal(L.tempState(t, '2026-12-03').state, 'soon');
  assert.equal(L.tempState(t, '2026-12-03').omamori, true);
  assert.equal(L.tempState(t, '2026-12-20').state, 'omamori');
  assert.equal(L.tempState(Object.assign({}, t, { done: true }), '2026-12-20').state, 'ended');
  // お守りだけの処方
  const o = { start: '2026-12-01', items: [{ name: '試験頓用', days: 3, omamori: true }] };
  assert.equal(L.tempState(o, '2027-01-01').state, 'omamori');
  assert.deepEqual(L.activeTempEnd({ rx: { temp: [o] } }, '2027-01-01'), { end: '', temp: false, omamori: true });
  assert.deepEqual(L.activeTempEnd({ rx: { temp: [t] } }, '2026-12-03'), { end: '2026-12-05', temp: true, omamori: true });
  // 使用開始日が後なら、終わりも後ろへ
  const w = { start: '2026-12-01', items: [{ name: '試験錠', days: 5, start: '2026-12-20' }] };
  assert.equal(L.tempState(w, '2026-12-10').state, 'active');
  assert.equal(L.tempState(w, '2026-12-10').end, '2026-12-24');
  // 定期処方の日数の違いにお守りは含めない
  assert.deepEqual(L.regularDaysDiff([{ days: 14 }, { days: 30, omamori: true }], 14), []);
});

test('薬剤在庫管理のお守り薬: 照合と同じ日の重複', () => {
  const sdb = {
    stocks: [
      { id: 's1', patientId: 'T001', patientName: '試験 太郎', drugName: '試験坐剤', quantity: '5', unit: '個', prescribedDate: '2026-12-01', state: '在庫', usage: '発熱時' },
      { id: 's2', patientId: 'T001', patientName: '試験 太郎', drugName: '試験錠', prescribedDate: '2026-11-01', state: '使用済' },
      { id: 's3', patientId: '', patientName: '試験　太郎', drugName: '試験散', prescribedDate: '2026-12-05', state: '在庫' },
      { id: 's4', patientId: 'T002', patientName: '試験 太郎', drugName: '試験液', prescribedDate: '2026-12-05', state: '在庫' },
    ],
    usages: [{ id: 'u1', stockId: 's1', startDate: '2026-12-10' }, { id: 'u2', stockId: 's1', kind: 'removed', startDate: '' }],
  };
  const list = L.stockOmamori(sdb, { id: 'T001', name: '試験 太郎' });
  assert.deepEqual(list.map((o) => [o.s.id, o.byName]), [['s3', true], ['s1', false]]);   // 処方日の新しい順。使用済・別IDは出さない
  assert.deepEqual(list[1].used, ['2026-12-10']);
  assert.deepEqual(L.stockOmamori(null, { id: 'T001' }), []);
  const d = L.stockDupes(list, [{ name: '試験坐剤' }, { name: '試験散' }, { name: 'ほかの薬' }], '2026-12-01');
  assert.deepEqual(d.map((x) => x.name), ['試験坐剤']);
  assert.deepEqual(L.stockDupes(list, [{ name: ' 試験坐剤 ' }], '2026-12-02'), []);
});

test('初診として入力: 初診では処方せず、手元の薬を確認して、あとで最初の処方をする', () => {
  // 12/17 初診（処方なし）・手元の薬は 12/28 まで・12/23 に最初の処方 30日
  const r = L.firstSetup({ visit: '2026-12-17', stock: 'until', until: '2026-12-28', rxDate: '2026-12-23', days: 30 });
  assert.equal(r.zanEnd, '2026-12-28');
  assert.equal(r.short, false);
  const p = { id: 'T1', name: '試験 太郎', status: '在籍', last: '', zanEnd: r.zanEnd, days: 30, manual: [r.rxDate, '', ''], mdays: ['', '', ''], firstVisit: r.firstVisit };
  let c = L.calc(p);
  assert.equal(c.next, '2026-12-23');
  assert.equal(c.zanNow, '2026-12-28');
  assert.equal(c.zanNext, '2027-01-27');
  const f = L.flags(p, '2026-12-17');
  assert.equal(f.needBasic, false);
  assert.equal(f.beforeFirst, true);
  // 12/23 を過ぎると最初の処方が前回処方日になる。残薬は 12/28＋30日（初診日の分は足さない）
  const rf = L.rollForward(p, '2026-12-24', 'x');
  assert.equal(rf.patient.last, '2026-12-23');
  c = L.calc(rf.patient);
  assert.equal(c.zanNow, '2027-01-27');
  assert.equal(rf.logs[0].kind, '初診');
  // 手元の薬の日数で（初診日の翌日から数える）
  assert.equal(L.firstSetup({ visit: '2026-12-17', stock: 'days', stockDays: 11, rxDate: '2026-12-23', days: 30 }).zanEnd, '2026-12-28');
  // 手元の薬が最初の処方日より前に切れる・薬が無い → 最初の処方日の前日
  const g = L.firstSetup({ visit: '2026-12-17', stock: 'until', until: '2026-12-20', rxDate: '2026-12-23', days: 30 });
  assert.equal(g.zanEnd, '2026-12-22'); assert.equal(g.short, true);
  assert.equal(L.firstSetup({ visit: '2026-12-17', stock: 'none', rxDate: '2026-12-17', days: 14 }).zanEnd, '2026-12-16');
  assert.ok(L.firstSetup({ visit: '2026-12-17', stock: 'none', rxDate: '2026-12-16', days: 14 }).error);
  assert.ok(L.firstSetup({ visit: '2026-12-17', stock: 'until', rxDate: '2026-12-23', days: 14 }).error);
});

test('入力表の補助: 量の単位・用法から服用時点の候補', () => {
  assert.equal(L.qtyUnit('試験錠5mg', ''), 'T');
  assert.equal(L.qtyUnit('試験カプセル250mg', ''), 'C');
  assert.equal(L.qtyUnit('試験顆粒', '1g'), 'g');
  assert.equal(L.qtyUnit('試験エキス顆粒', '1包'), '包');
  assert.equal(L.qtyUnit('試験錠', '5mg1錠'), 'T');
  assert.equal(L.qtyUnit('試験軟膏', ''), '');
  assert.equal(L.withUnit('1', '試験錠5mg'), '1T');
  assert.equal(L.withUnit('０．５', '試験錠5mg'), '0.5T');
  assert.equal(L.withUnit('2包', '試験錠5mg'), '2包');
  assert.equal(L.withUnit('1', '試験軟膏'), '1');
  assert.equal(L.usageTimes('1×1'), 1);
  assert.equal(L.usageTimes('3x1'), 3);
  assert.equal(L.usageTimes('分2'), 2);
  assert.equal(L.usageTimes('頓用'), 0);
  assert.ok(L.timingsFor('3×1').includes('毎食後'));
  assert.ok(!L.timingsFor('3×1').includes('朝食後'));
  assert.ok(L.timingsFor('1×1').includes('就寝前'));
  assert.ok(L.timingsFor('').includes('毎食後'));
});

test('累積処方日数: 残薬調整で数え直す（その次の処方から）・取り消し', () => {
  const p0 = { id: 'T1', name: '試験 太郎', status: '在籍', last: '2026-12-13', zanEnd: '2026-12-20', days: 28, manual: ['2027-01-10', '', ''], mdays: ['', '', ''],
    cumSince: '2026-12-11', cumDays: 56, cumEdited: '' };
  assert.equal(L.zanAfterPresc(p0, '2027-01-10'), '2027-02-14');
  const r = L.resetCum(p0, { date: '2027-01-10', zan: '2027-02-20', memo: '残薬調整' }, '2026-12-18', []);
  const p = r.patient;
  assert.equal(p.cumDays, 0);
  assert.equal(p.cumSince, '2027-01-10');
  assert.equal(p.cumResets.length, 1);
  assert.equal(p.cumResets[0].prevDays, 56);
  assert.equal(p.cumResets[0].zan, '2027-02-20');
  // 1/10 の処方（調整した処方）は数えず、その次から数える
  let rf = L.rollForward(p, '2027-01-11', 'x');
  assert.equal(rf.patient.cumDays, 0);
  assert.equal(rf.logs[0].cum, undefined);
  rf = L.rollForward(rf.patient, '2027-02-08', 'x');
  assert.equal(rf.patient.last, '2027-02-07');
  assert.equal(rf.patient.cumDays, 28);
  // 取り消すと前の累積に戻る
  const u = L.undoCumReset(p);
  assert.equal(u.cumDays, 56); assert.equal(u.cumSince, '2026-12-11'); assert.equal(u.cumResets, undefined); assert.equal(u.cumAfter, undefined);
  // 過去の処方で数え直す: それより後の処方履歴の日数を足す
  const logs = [{ id: 'T1', presc: '2026-11-15', days: 28 }, { id: 'T1', presc: '2026-12-13', days: 28 }, { id: 'T2', presc: '2026-12-13', days: 14 }];
  const r2 = L.resetCum(p0, { date: '2026-11-15' }, '2026-12-18', logs);
  assert.equal(r2.patient.cumDays, 28);
  assert.equal(r2.logs.length, 1);
  assert.ok(L.resetCum(p0, { date: '' }, '2026-12-18', []).error);
});

test('まとめて入力: 残薬調整で数え直す', () => {
  const base = { status: '在籍', last: '2026-12-13', zanEnd: '2026-12-20', days: 28, manual: ['2027-01-10', '', ''], mdays: ['', '', ''], cumSince: '2026-12-11', cumDays: 56, cumEdited: '' };
  const a = Object.assign({ id: 'T1', name: '試験 太郎' }, base);
  const b = Object.assign({ id: 'T2', name: '試験 花子' }, base, { zanEnd: '2026-12-25' });
  const r1 = L.applyBulk(a, { cr: { date: '2027-01-10', zan: '', memo: '施設の残薬調整' } }, '2026-12-18 09:00', []);
  const r2 = L.applyBulk(b, { cr: { date: '2027-01-10', zan: '', memo: '施設の残薬調整' } }, '2026-12-18 09:00', []);
  assert.equal(r1.patient.cumDays, 0);
  assert.equal(r1.patient.cumAfter, '2027-01-10');
  assert.equal(r1.patient.cumResets[0].zan, '2027-02-14');   // 患者ごとの計算
  assert.equal(r2.patient.cumResets[0].zan, '2027-02-19');
  assert.equal(r1.patient.cumResets[0].prevDays, 56);
  const r3 = L.applyBulk(a, { cr: { date: '2027-01-10', zan: '2027-02-20', memo: '' } }, '2026-12-18 09:00', []);
  assert.equal(r3.patient.cumResets[0].zan, '2027-02-20');
  // 処方した日を記録＋その処方で数え直す: その処方は数えない。処方履歴を消しても累積から引かない
  const r4 = L.applyBulk(a, { visit: '2026-12-18', cr: { date: '2026-12-18' } }, '2026-12-18 09:00', []);
  assert.equal(r4.patient.cumDays, 0);
  assert.equal(L.cumCounts(r4.patient, r4.log), false);
  assert.equal(L.removeCum(r4.patient, r4.log).cumDays, 0);
  // 入れていなければ数え直さない
  assert.equal(L.applyBulk(a, { status: '在籍' }, '2026-12-18 09:00', []).patient.cumDays, 56);
});

test('まとめて入力: 残薬調整の処方日が空なら患者ごとの次回処方予定日', () => {
  const base = { status: '在籍', last: '2026-12-13', zanEnd: '2026-12-20', days: 28, mdays: ['', '', ''], cumSince: '2026-12-11', cumDays: 56, cumEdited: '' };
  const a = Object.assign({ id: 'T1', name: '試験 太郎', manual: ['2027-01-10', '', ''] }, base);
  const b = Object.assign({ id: 'T2', name: '試験 花子', manual: ['', '', ''] }, base);
  assert.equal(L.applyBulk(a, { cr: { date: '' } }, '2026-12-18 09:00', []).patient.cumAfter, '2027-01-10');
  assert.equal(L.applyBulk(b, { cr: { date: '' } }, '2026-12-18 09:00', []).patient.cumAfter, '2027-01-10');   // 12/13＋28日
  // 次回の処方日（手動）を一緒に入れたら、その日
  assert.equal(L.applyBulk(b, { m1: '2027-01-08', cr: { date: '' } }, '2026-12-18 09:00', []).patient.cumAfter, '2027-01-08');
  assert.ok(L.applyBulk(Object.assign({}, b, { last: '', manual: ['', '', ''] }), { cr: { date: '' } }, '2026-12-18 09:00', []).error);
  assert.equal(L.majorityDate(['2027-01-10', '2027-01-10', '2027-01-08']), '2027-01-10');
});

test('sortRxItems: 用法の順（同じ用法は服用時点の早い順、用法なしは最後）', () => {
  const items = [
    { name: 'A', usage: '', timing: '頓用' },
    { name: 'B', usage: '3×1', timing: '毎食後' },
    { name: 'C', usage: '1×1', timing: '就寝前' },
    { name: 'D', usage: '2×1', timing: '朝夕食後' },
    { name: 'E', usage: '1×1', timing: '朝食後' },
    { name: 'F', usage: '1×1', timing: '夕食後' },
    { name: 'G', usage: '1×1', timing: '朝食後' },
    { name: 'H', usage: '分2', timing: '' },
    { name: 'I', usage: '4×1', timing: '毎食後・就寝前' },
    { name: 'J', usage: '1×1', timing: '起床時' },
  ];
  assert.deepStrictEqual(L.sortRxItems(items).map((x) => x.name).join(''), 'JEGFCDHBIA');
  assert.deepStrictEqual(items.map((x) => x.name).join(''), 'ABCDEFGHIJ'); // 元の配列は変えない
});

test('sortRxItems: 内服 → 頓用 → 外用 の順', () => {
  const items = [
    { name: '試験軟膏', usage: '1日2回', timing: '患部に塗布' },
    { name: '試験頓用錠', usage: '', timing: '疼痛時', times: 5 },
    { name: '試験錠A', usage: '2×1', timing: '朝夕食後' },
    { name: '試験テープ', usage: '1×1', timing: '貼付' },
    { name: '試験錠B', usage: '1×1', timing: '就寝時' },
    { name: '試験散', usage: '', timing: '不眠時' },
    { name: '試験錠C', usage: '1×1', timing: '朝食後' },
  ];
  assert.strictEqual(L.sortRxItems(items).map((x) => x.name).join(','), '試験錠C,試験錠B,試験錠A,試験頓用錠,試験散,試験軟膏,試験テープ');
  assert.strictEqual(L.isPrnItem({ usage: '1×1', timing: '就寝時' }), false);
  assert.strictEqual(L.isExternalItem({ name: '試験点眼液', usage: '1日4回', timing: '' }), true);
});

test('sortRxItems: 逆の順（4×1 → … → 1×1 → 頓用 → 外用）', () => {
  const items = [
    { name: '試験錠C', usage: '1×1', timing: '朝食後' },
    { name: '試験テープ', usage: '1日1回', timing: '' },
    { name: '試験錠A', usage: '2×1', timing: '朝夕食後' },
    { name: '試験錠B', usage: '1×1', timing: '就寝前' },
    { name: '試験頓用錠', usage: '', timing: '疼痛時', times: 5 },
    { name: '試験錠D', usage: '1×1', timing: '朝食後' },
  ];
  assert.strictEqual(L.sortRxItems(items, true).map((x) => x.name).join(','), '試験錠A,試験錠C,試験錠D,試験錠B,試験頓用錠,試験テープ');
  assert.strictEqual(L.sortRxItems(items).map((x) => x.name).join(','), '試験錠C,試験錠D,試験錠B,試験錠A,試験頓用錠,試験テープ');
});

test('sortRxItems: 時刻を指定した内服（10時、13時…）は頓用にしない', () => {
  assert.strictEqual(L.isPrnItem({ usage: '4×1', timing: '10時、13時、16時、19時' }), false);
  assert.strictEqual(L.isPrnItem({ usage: '1×1', timing: '20時' }), false);
  assert.strictEqual(L.isPrnItem({ usage: '', timing: '発熱時' }), true);
  const items = [
    { name: '試験錠A', usage: '3×1', timing: '毎食後(2-2-1)' },
    { name: '試験錠B', usage: '3×1', timing: '毎食後' },
    { name: '試験錠C', usage: '1×1', timing: '起床時' },
    { name: '試験錠D', usage: '1×1', timing: '朝食後' },
    { name: '試験錠E', usage: '4×1', timing: '10時、13時、16時、19時' },
  ];
  assert.strictEqual(L.sortRxItems(items, true).map((x) => x.name).join(','), '試験錠E,試験錠A,試験錠B,試験錠C,試験錠D');
  assert.strictEqual(L.sortRxItems(items).map((x) => x.name).join(','), '試験錠C,試験錠D,試験錠A,試験錠B,試験錠E');
});
