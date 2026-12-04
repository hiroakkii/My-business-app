"""厚生労働省の「薬価基準収載品目リスト」（Excel）から、業務アプリの薬価データをまとめて作り直す。

使い方（リポジトリの直下で）:
    python3 tools/update_yakka.py <薬価基準収載品目リストの .xlsx> [--stock-master]

作り直すもの:
  1. 持参薬管理 apps/jisan/index.html に埋め込んだ薬価データ（window.DRUG_DATA の1行）
  2. 相互作用チェック apps/kegg/drug-data.js（tools/build_drug_data.py と同じ）
  3. 腹膜透析管理 apps/pd/dialysate-data.js（tools/build_pd_dialysate.py と同じ）
  4. --stock-master を付けたとき: 薬剤在庫管理の apps/stock/master/医薬品マスタ_内用外用.xlsx の「医薬品マスタ」シート
     （内用薬・外用薬の行を入れ替え、式の範囲を合わせ、LibreOffice で計算し直して保存する。他のシートの設定はそのまま）

必要なもの: Python の openpyxl。--stock-master には LibreOffice（soffice）。
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata

import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JISAN = os.path.join(ROOT, 'apps', 'jisan', 'index.html')
STOCK_MASTER = os.path.join(ROOT, 'apps', 'stock', 'master', '医薬品マスタ_内用外用.xlsx')
SHEETS = ['内用薬', '外用薬', '注射薬', '歯科用薬剤']   # 埋め込みデータの並び（これまでと同じ）
KBN = {'内用薬': '内服薬'}                           # 持参薬管理では「内服薬」と表示している


def nfkc(v):
    return unicodedata.normalize('NFKC', str(v)).strip() if v not in (None, '') else ''


def read_list(path):
    """シートごとの行（見出しを除く）。列: 区分・コード・成分名・規格・…・品名・メーカー・後発・先発・…・薬価・経過措置"""
    wb = openpyxl.load_workbook(path, read_only=True)
    out = {}
    for ws in wb.worksheets:
        rows = []
        head = None
        for r in ws.iter_rows(values_only=True):
            if head is None:
                head = [str(h or '') for h in r]
                need = ['薬価基準収載医薬品コード', '成分名', '規格', '品名', 'メーカー名', '薬価']
                if not all(any(n in h for h in head) for n in need):
                    raise SystemExit('シート「%s」の見出しが想定と違います: %s' % (ws.title, head))
                col = lambda name: next(i for i, h in enumerate(head) if name in h)
                ci = dict(kbn=0, code=col('薬価基準収載医薬品コード'), ing=col('成分名'), spec=col('規格'), name=col('品名'),
                          maker=col('メーカー名'), kou=col('後発医薬品'), sen=next(i for i, h in enumerate(head) if h == '先発医薬品'),
                          price=next(i for i, h in enumerate(head) if h == '薬価'), trans=col('経過措置'))
                continue
            if not r[ci['code']]:
                continue
            rows.append({k: r[i] for k, i in ci.items()})
        out[ws.title] = rows
    return out


def build_drug_data(lists):
    ings, idx, rows = [], {}, []
    for sheet in SHEETS:
        for x in lists.get(sheet, []):
            ing = nfkc(x['ing'])
            if ing not in idx:
                idx[ing] = len(ings)
                ings.append(ing)
            sen, kou = nfkc(x['sen']), nfkc(x['kou'])
            typ = 1 if sen in ('先発品', '準先発品') else 2 if kou in ('後発品', '★') else 0
            price = x['price']
            if isinstance(price, float) and price.is_integer():
                price = int(price)
            rows.append([KBN.get(sheet, sheet), nfkc(x['code']), idx[ing], nfkc(x['spec']), nfkc(x['name']), nfkc(x['maker']),
                         typ, price, nfkc(x['trans'])])
    return {'r': rows, 'i': ings}


def write_jisan(data):
    text = open(JISAN, encoding='utf-8', newline='').read()
    line = 'window.DRUG_DATA=' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';'
    new, n = re.subn(r'^window\.DRUG_DATA=\{.*?\};?(?=\r?$)', lambda m: line, text, count=1, flags=re.M)
    if n != 1:
        raise SystemExit('持参薬管理の薬価データの行が見つかりません')
    open(JISAN, 'w', encoding='utf-8', newline='').write(new)


def update_stock_master(lists):
    """医薬品マスタ シートの行を入れ替える。式は1行目の下（2行目）の式を行番号だけ変えて使う"""
    if not shutil.which('soffice'):
        raise SystemExit('LibreOffice（soffice）が見つかりません')
    wb = openpyxl.load_workbook(STOCK_MASTER)
    ws = wb['医薬品マスタ']
    old_last = ws.max_row
    tmpl = [c.value for c in ws[2]]          # 2行目の式を見本にする
    styles = [c._style for c in ws[2]]
    rows = [x for s in ('内用薬', '外用薬') for x in lists.get(s, [])]
    new_last = len(rows) + 1
    ws.delete_rows(2, old_last)

    def shift(formula, r):
        # 見本（2行目）の式の行番号を r 行目に。P列の「1つ上の行」(P1) も合わせる
        f = re.sub(r'(\$?[A-Z]{1,2})2(?!\d)', lambda m: m.group(1) + str(r), formula)
        return f.replace('P1)', 'P%d)' % (r - 1)) if r > 2 else f

    for i, x in enumerate(rows):
        r = i + 2
        code = str(x['code'])
        vals = [x['kbn'], code, int(code[:3]) if code[:3].isdigit() else code[:3], None, x['ing'], x['spec'], x['name'], x['maker'],
                x['price'], x['sen'] or x['kou'] or None, None, None, None, None, None, None]
        for c, (v, t) in enumerate(zip(vals, tmpl)):
            cell = ws.cell(row=r, column=c + 1)
            cell.value = shift(t, r) if isinstance(t, str) and t.startswith('=') else v
            cell._style = styles[c]
    # ほかのシートの「医薬品マスタ!…$8936」の範囲を新しい最終行に
    pat = re.compile(r'(医薬品マスタ!\$?[A-Z]{1,2}\$?\d+:\$?[A-Z]{1,2}\$?)' + str(old_last) + r'(?!\d)')
    for sh in wb.worksheets:
        for row in sh.iter_rows():
            for cell in row:
                if isinstance(cell.value, str) and cell.value.startswith('=') and str(old_last) in cell.value:
                    cell.value = pat.sub(lambda m: m.group(1) + str(new_last), cell.value)
    tmpdir = tempfile.mkdtemp()
    raw = os.path.join(tmpdir, 'raw.xlsx')
    wb.save(raw)
    # LibreOffice で開き直して計算結果を入れて保存（アプリは計算結果を読むため）
    # 出力先は別のフォルダにする（同じ場所だと元のファイルが計算されないまま残る）
    outdir = os.path.join(tmpdir, 'out')
    os.mkdir(outdir)
    subprocess.run(['soffice', '--headless', '--calc', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', outdir, raw],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=600)
    done = os.path.join(outdir, 'raw.xlsx')
    if openpyxl.load_workbook(done, read_only=True, data_only=True)['医薬品マスタ']['D2'].value is None:
        raise SystemExit('医薬品マスタの計算結果が入っていません（LibreOffice の変換に失敗）')
    shutil.copyfile(done, STOCK_MASTER)
    return old_last - 1, len(rows)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) != 1:
        raise SystemExit(__doc__)
    lists = read_list(args[0])
    data = build_drug_data(lists)
    write_jisan(data)
    print('持参薬管理: %d 品目 / 成分 %d 種' % (len(data['r']), len(data['i'])))
    for tool in ('build_drug_data.py', 'build_pd_dialysate.py'):
        subprocess.run([sys.executable, os.path.join(ROOT, 'tools', tool)], check=True)
    if '--stock-master' in sys.argv:
        old, new = update_stock_master(lists)
        print('薬剤在庫管理の医薬品マスタ: %d 行 → %d 行' % (old, new))


if __name__ == '__main__':
    main()
