# 業務アプリ（まとめ版）引き継ぎメモ

このリポジトリで作業する Claude Code 向けの引き継ぎです。最初に読んでください。
利用者は薬局の実務担当者で、プログラミングの専門家ではありません。**説明は日本語で、専門用語を避けて**行ってください。

## 絶対に守ること

- **実在の患者・医師の名前やID、画像に写った情報を、テストデータ・コード・コミット・PR に入れない。** リポジトリは公開です。
  テストには「試験 太郎」「しけん たろう」のような架空の名前だけを使う。
- 利用者のメールアドレスなどの個人情報もリポジトリに入れない。
- 各アプリは `index.html` をブラウザ（Edge / Chrome）で**パソコン内のファイルとして開いて**使う（`file://`）。サーバーは使わない。
  動作確認も `file://` で行う（http で開くと保存領域の共有や同一オリジンの扱いが変わり、結果が違う）。

## 構成

- `index.html` … まとめ画面。上部タブで各アプリを iframe で切り替える。
  - タブの一番左の「アプリ一覧」: 全アプリを開く・「タブに表示」の切り替え（`businessApp.portal.hiddenTabs`。保存が無いときは
    `DEFAULT_HIDDEN`＝画像編集だけ隠す）・「別のタブで開く」。隠したアプリを開いている間は点線のタブで一時表示
  - タブのドラッグ並べ替え（`businessApp.portal.tabOrder` に保存）、最後に開いたタブの記憶
  - **患者マスタ一括取込**: 1つの Excel を各アプリの取込欄に渡し、確認画面の OK まで自動で進める
  - **バックアップ・データ削除**: 全アプリのブラウザ内データ（localStorage・IndexedDB）を1ファイルに一括バックアップ
    （パスワード指定時は PBKDF2 + AES-GCM で暗号化）、一括復元、一括削除
  - ワクチン接種管理の「保存先フォルダ」選択の代行（`FS_CFG` で ワクチン接種管理だけ許可）
- `apps/<名前>/` … 各アプリ。元のリポジトリのファイルをほぼそのまま置いている。

| タブ | フォルダ | 元のリポジトリ（ベースのブランチ） |
|---|---|---|
| 薬剤在庫管理 | `apps/stock` | hiroakkii/Antibiotic-stock-control（`claude/inspiring-cerf-qjr1iu`） |
| 在宅移行初期管理料 指示書 | `apps/order` | hiroakkii/Visit-Request（`claude/elegant-fermat-4t97b5`） |
| 訪問リスト印刷 | `apps/visit-list` | hiroakkii/X-ray-management（`claude/confident-hypatia-9p17kr`） |
| ワクチン接種管理 | `apps/vaccine` | **なし（このリポジトリが原本）** |
| 持参薬管理 | `apps/jisan` | hiroakkii/Medication-Reconciliation（`main`） |
| 腹膜透析管理 | `apps/pd` | **なし（このリポジトリが原本）** |
| 腎機能管理 | `apps/renal` | **なし（このリポジトリが原本）** |
| 相互作用チェック | `apps/kegg` | **なし（このリポジトリが原本）** |
| 画像編集 | `apps/image-edit` | hiroakkii/image-editing（`claude/keen-gauss-596ymk`。既定ブランチ） |

- `apps/common/portal-import.js` … 一括取込・一括バックアップの記録用。各アプリの最後で読み込む（単独で開いたときは何もしない）。
- `apps/vaccine/portal-fs-bridge.js` … タブの中でワクチン接種管理の保存先フォルダを使うための補助。
- `tools/sync_app.py` … `apps/<名前>` の内容を元のリポジトリのチェックアウトへ反映（まとめ版専用の読み込み行は除く）。
- `tools/update_yakka.py` … 厚労省の「薬価基準収載品目リスト」（.xlsx）から薬価データをまとめて更新する
  （`python3 tools/update_yakka.py <xlsx> --stock-master`）。持参薬管理の埋め込みデータ・相互作用チェック・腹膜透析管理の透析液・
  薬剤在庫管理の `master/医薬品マスタ_内用外用.xlsx`（LibreOffice で計算し直す）。現在のデータは 2026/12/04 版。
- `tools/apply_keep_eol.py` … 元ファイルの行末（CRLF/LF 混在）を保ったまま変更行だけ反映する。
  **持参薬管理の `index.html` は行末が混在しているので、反映にはこちらを使う**（そのままコピーすると全行が差分になる）。

## しくみの要点

- `file://` で開くと、まとめ画面と6アプリは**同じブラウザ内保存領域**を共有する（タブの中でも単独で開いても同じデータ）。
  ただし iframe 同士は別オリジン扱いなので、まとめ画面⇔アプリは `postMessage` でやり取りする。
- 各アプリの保存先（一括バックアップ・削除の対象。他のツールのデータを消さないよう名前で限定）:
  - 在庫: localStorage `abx-stock-control-*`
  - 指示書: localStorage `homeTransitionOrder.*`、IndexedDB `homeTransitionOrder`（郵便番号データ。バックアップ対象外）
  - 訪問リスト: localStorage `visitPatientList.*`
  - ワクチン: localStorage `vaccineKanri.*`、IndexedDB `vaccineKanri.fs`（保存先フォルダの記録。バックアップ対象外）
  - 持参薬: localStorage `jisan-yaku-*`、IndexedDB `jisan-yaku-db`
  - 腹膜透析: localStorage `pdKanri.v1`（患者・記録）、`pdKanri.master`（患者マスタ。追加時の候補）
  - 腎機能: localStorage `renalKanri.v1`（患者・血液検査・身長体重）、`renalKanri.master`（患者マスタ。検索して登録）
  - 画像編集: localStorage `mosaic-*`（設定・吹き出しの登録）、IndexedDB `image-edit`（フォルダの記録。バックアップ対象外）
- 一括復元・削除は IndexedDB を**削除せず中身だけ入れ替える**（アプリが開いたままでも待たされないように）。
  持参薬管理・ワクチン接種管理は `onversionchange` で接続を閉じて譲る。
- 全アプリに Content-Security-Policy あり。外部通信は訪問リスト印刷の国土地理院
  （`cyberjapandata.gsi.go.jp`・`msearch.gsi.go.jp`）だけ許可。変更後は CSP 違反が出ないか確認する。

## 運用ルール（利用者の職場に合わせたもの）

- **患者マスタ取込時の自動除外**（訪問リスト印刷**以外**の5アプリ）: ID に「WA」を含む、または名前に「[亘]」を含む患者。
  全角 ＷＡ／［亘］、【亘】、(亘) も対象。かっこ無しの「亘理」は対象外。各アプリの `isExcludedPatient`。
- **住所からグループホーム判定**（訪問リスト印刷・ワクチン接種管理）: 住所に「おひさまの家」を含めば、
  グループホーム欄が空や「○」でも「おひさまの家」とする。`GH_NAMES_IN_ADDRESS` に追加すれば増やせる。
- 患者マスタの Excel 形式: 見出し **ID・名前・ふりがな・生年月日・住所・グループホーム・住民票住所・性別**。

## これまでに追加した主な機能（アプリ別）

- 薬剤在庫管理: 処方メモの状態を 未発行（黄）／指示未記載（赤）／指示記載済 で管理、「指示記載を確認」、
  絞り込み・並び順、医師別 未記載一覧（医師ごとに1ページ印刷。医師名に「先生」は付けない、No.・記載・ID列なし、
  患者名・日付は収まらないときだけ文字を縮小）、お守り薬一覧の見出しクリックで並べ替え、ふりがな・ひらがなでの検索。
  処方メモは A5 横で印刷（開いている間だけ `#memo-page-style` で `@page` を A5 横に切り替え。医師別一覧などは A4 のまま）。
  患者マスタ取込後、マスタにない患者のお守り薬を警告・一覧（`L.stocksMissingFromMaster`。ID照合、ID無しは氏名）し、
  一括／選択で削除。削除分は使用記録に `kind:'removed'`（`memoState` は 'removed'。処方メモ・医師別集計の対象外）で
  「死亡または退院による削除」と残す。一括取込（まとめ画面）では警告のみで、削除は利用者がボタンを押したときだけ。
  お守り薬登録の「お気に入りセット」（`db.favSets` [{id,name,drugName,quantity,unit,note}]。1セット=1薬剤。ボタンを押すと空いている薬剤欄、
  無ければ新しい欄に入れる＝続けて押すと同時処方。登録は各薬剤の「☆ お気に入りに登録」か設定タブ。編集中は非表示）。
  お守り薬登録で薬剤を選ぶと数量の単位を自動入力（`L.unitOfDrug`: マスタの単位列 → 規格の末尾 → 薬剤名。錠→T、カプセル→C、他はそのまま）。
  ロジックは `apps/stock/js/logic.js`、テストは `apps/stock/tests/`（`npm test`）。
- 訪問リスト印刷: 当日リストの住所の下に「時間メモ」（患者キーごとに `visitPatientList.v1` の `memos` に保存）、
  訪問ルート欄の「地図を印刷」（A4横。左に番号付き地図、右に番号・患者名・住所・時間メモ。印刷用に別の Leaflet 地図を
  画面外で作り、タイル読込を待ってから印刷。印刷中は body に `printing-map`）。反映後に↑↓で直した順番も地図の番号に反映。
  時間の条件（患者ごとに複数行。訪問できる／できない × 何時から・何時まで。`memos` と同じく `rules` に保存）を登録すると、
  ②の計算で条件を守り帰着が最も早い順番にする（`apps/visit-list/schedule.js`。8か所以下は全通り、それ以上は近似。
  テストは `node --test apps/visit-list/tests/schedule.test.js`）。出発 9:30・1件15分・時速20km が初期値（利用者の指定）。
  「経路の相談文をコピー」: 事業所住所を開始・終了地点にした相談文＋「住所　12-16時可」形式の行を作りコピー
  （氏名・IDは入れない。事業所住所は利用者が画面で入力。コードに実在の住所を書かない）。
  確認環境からは地理院タイルに接続できないので、Playwright の `route` で代わりの画像を返して確認した。
- 持参薬管理: 「残日数」列（残薬数より優先。服用時点ごとに N 回分として数える `simulateSlots`）、
  「一包化」チェック＋患者ごとの「一包化の残り 朝・昼・夕・就寝前 ○日分」（`state.packDays`）、
  ツールバーの「残日数を一括 ○日分」（一包化の薬が使う時点の「一包化の残り」にも入れる。個別入力済みの値を置き換えるときは確認。
  残薬数入力済み・頓用・週1回などは除く）。患者の「一包化」を「あり」にすると一包化できる薬に自動でチェック
  （頓用・週1回・調剤指示が一包化不可/別包/ヒートのままは除く。「なし」で全て外す）。取込の「残14日分」は残日数へ。
- 腹膜透析管理（新規）: 患者ごとに初期体重（最初の1回＋再介入時の変更履歴。記録日に有効な値と比較）、
  透析液（`dialysate-data.js` = 薬価基準コード 342 の132品目。`tools/build_pd_dialysate.py` で持参薬の薬価データから生成。
  PMDA リンク `rdSearch/02/コード?user=1`、貼り付けたリンクを優先。透析液ごとに1日の使用量 `dailyQty`/`dailyUnit`、
  欄の下に種類と1日量のまとめ（袋なら `PdLogic.bagLiters` で規格の「2L1袋」から液量も表示。合計は出さない）。
  メニューの履歴: `menuSince`（今のメニューの開始日）と `menuHistory`（[{from,to,items}]）。「メニューを変更」で変更前を写し、
  「変更を確定」で from〜変更日の前日として記録（`PdLogic.menuItems`/`sameMenu`/`dayBefore`）。ボタン外の編集は訂正扱い。過去分はボタンで開閉）、
  日付欄は年/月/日の文字入力（`PdLogic.dateFromInput`）＋透明に重ねたブラウザの日付欄でカレンダー
  （タブの中は別オリジンで `showPicker()` が使えないため）、報告の記録（初期排液・APD総除水量 mL、体重 kg、血圧 mmHg。`off:true` は透析休み＝排液・除水量なし。
  グラフは記録のない日・透析休みとも前後の点を結び、透析休みの日は線との交点に白抜きの印と「休」）、
  記録の抜け（`PdLogic.missingDates`。最初〜最新の記録日の間。1行の注意→押すと日付一覧→押すとその日の入力欄）、
  一覧の曜日表示・見出しで並べ替え（`PdLogic.sortRecords`）・絞り込み（`PdLogic.filterRecords`: 曜日／各項目の範囲／透析休み。
  画面を開いている間だけ・グラフには影響しない）、
  SVG のグラフ4つ（`charts.js`。初期排液／APD総除水量（桁が違うので分けた）／体重＋初期体重の段の線／血圧の上下。横軸はそろえる。期間は すべて／1年／6か月／3か月／1か月／14日／7日）。
  患者マスタ取込（`PdLogic.parseMasterRows`。全患者を候補として保存し、追加時に氏名・IDから自動入力。WA/[亘] 除外。
  マスタにいない登録患者に「マスタにない」表示。一括取込の対象）。テスト `node --test apps/pd/tests/pd-logic.test.js`。
- 腎機能管理（新規）: 患者ごとに血液検査（採血日・年齢・Cr・シスタチンC）と身長・体重（測定日は別）を記録し、
  eGFRcre・eGFRcys・CCr・体表面積で補正しない eGFR（DuBois）・ラウンドアップ法（Cr<0.6 のとき 0.6）・GFR区分を計算
  （`renal-logic.js` の `calc`。式は利用者の Excel と同じで、テストの期待値はその Excel で計算した値）。体重・身長は採血日以前の最新
  （無ければ後で最も近い）を別々に使う（`bodyAt`）。年齢は生年月日から自動（手入力で上書き可。同じなら保存しない）。
  患者マスタは生年月日（Excel の日付の数値・和暦）と性別も読む（`parseMasterRows`。`raw:true` で読む）。検索するとマスタの患者が出て押すと登録。
  一覧（区分が違う行はオレンジ＋「区分差」）、患者欄の上に区分差の表示（最新で違う／過去に違った）・患者リストに「区分差」、最新の結果、グラフ5つ（eGFR／補正なし eGFR／CCr／Cr／シスタチンC）、A4横印刷。
  コピー用の文章（`RenalLogic.copyText`。採血日を選ぶ・値の無い行は出さない・区分差のときは eGFRcys と同じ eGFRcre になる SCr（`creForEgfr`）と
  その場合の CCr を最後の2行（eGFRcre は書かない）。利用者指定の書式「SCr：」「体重：○kg」…）。
  ヘッダーの「差がある結果（全患者）」: 全患者から差がある採血を一覧（`RenalLogic.diffList`。条件 区分差／|差|≥15／どちらか、
  採血日の期間、同じ患者に複数あるとき すべて／最新のみ／最も古いのみ／採血日を指定、見出しで並べ替え、行を押すとその患者・その採血のコピー文）。一覧・最新の結果に eGFRcre−eGFRcys の差（|差|≥15 は赤。`DIFF_ALERT`）。
  グラフは pd の charts.js を `RenalCharts` として複製。テスト `node --test apps/renal/tests/renal-logic.test.js`。
- 相互作用チェック（新規。保存データ・患者マスタ取込なし。`APPS` の `noImport`）: 貼り付けた処方文から薬剤名だけを取り出し
  （`KeggLogic.extractName`: 番号・3T・3×1・毎食後・14日間などを除く。タブ区切り可。全角は NFKC で半角に）、薬価データで照合して
  薬価基準収載医薬品コードを改行区切りで作る（KEGG MEDICUS のアップロード欄用）。決まらない行は候補（含量・剤形・一般名収載の順）
  から選ぶか、一般名で探し直す（商品名が薬価データに無い統一名収載品があるため）。`drug-data.js` は `tools/build_drug_data.py`
  で持参薬の薬価データから生成。一般名収載のコードは KEGG の YJコードと一致しないことがある旨を表示。KEGG には確認環境から接続できず未確認。
  テスト `node --test apps/kegg/tests/kegg-logic.test.js`。
- 画像編集（hiroakkii/image-editing をそのまま取り込み。患者マスタ取込なし `noImport`）: まとめ版で変えたのは
  CSP の追加と、タブの中（`window.self !== window.top`）ではフォルダの指定・保存先フォルダを使わない（`canPickFolder`）ことだけ。
  Ctrl+V の画像の貼り付け（`paste`。元のリポジトリにも反映）。タブの中では、まとめ画面側で押した Ctrl+V も `image-edit:paste` の postMessage で渡す。
  タブの中では「開く」は通常のファイル選択、保存はダウンロード。フォルダ機能は「アプリ一覧」の「別のタブで開く」で使える。
- ワクチン接種管理: 絞り込みに「チェックマーク患者」（並び: すべて／予定日を過ぎた未接種／未接種（キャンセル除く）／
  接種予定日が未定／チェックマーク患者／接種済／キャンセル。「本日接種予定」は削除）、一括バックアップ後は「未保存」警告を出さない。

## 作業の進め方

- 変更はまず `apps/<名前>` に行い、動作確認してからこのリポジトリにコミット・プッシュする。
- 元のリポジトリにも反映する場合は、元のリポジトリをチェックアウトし、`sync-from-my-business-app` ブランチで
  `python3 tools/sync_app.py apps/<名前> <チェックアウト先>`（持参薬は `tools/apply_keep_eol.py`）で反映してプッシュする。
  元のリポジトリの既定ブランチへ直接プッシュしない。
- 動作確認: Playwright（`require('playwright')`、`chromium.launch()`）で `file:///.../index.html` を開いて操作する。
  架空の患者データで確認し、`securitypolicyviolation`（CSP 違反）とページのエラーが出ないことも見る。
- 利用者のPCの字形（BIZ UDPゴシック など）は確認環境より幅が広いことがある。印刷物の幅は余裕を持たせる。

## 現在の状況（引き継ぎ時点）

- 作業ブランチ: `claude/ecstatic-wozniak-ae0rwm`（PR #1〜#3 は `main` に取込済み）。
- 元のリポジトリへの PR: Antibiotic-stock-control #1・Visit-Request #1・X-ray-management #1（いずれも `sync-from-my-business-app` ブランチ）。
- **持参薬管理（Medication-Reconciliation）は Claude に書き込み権限が無いため未反映。利用者の指示で対応不要。**
- 一度、テストデータに実在の患者名を入れてしまい、該当コミットを書き直して強制プッシュした経緯がある。今後は架空の名前だけを使うこと。
