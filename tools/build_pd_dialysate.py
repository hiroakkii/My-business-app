"""持参薬管理（apps/jisan/index.html）の薬価基準データから、腹膜透析液（薬価基準コードの先頭3桁が 342 = 腹膜透析用剤）
だけを取り出して apps/pd/dialysate-data.js を作る。薬価データを更新したら、このスクリプトを実行し直す。

使い方: python3 tools/build_pd_dialysate.py
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(ROOT, 'apps', 'jisan', 'index.html')
dst = os.path.join(ROOT, 'apps', 'pd', 'dialysate-data.js')

text = open(src, encoding='utf-8').read()
m = re.search(r'window\.DRUG_DATA=(\{.*?\});?\s*$', text, re.M)
if not m:
    raise SystemExit('薬価データ(window.DRUG_DATA)が見つかりません')
data = json.loads(m.group(1))
ings = data['i']
rows = []
for r in data['r']:
    kbn, code, ing, spec, name, maker, typ, price, trans = r[:9]
    if not str(code).startswith('342'):
        continue
    rows.append({'code': code, 'name': name, 'spec': spec, 'maker': maker, 'ing': ings[ing], 'price': price, 'trans': trans})
rows.sort(key=lambda x: (x['name'], x['code']))
with open(dst, 'w', encoding='utf-8', newline='\n') as f:
    f.write('/* 腹膜透析液（薬価基準収載医薬品のうち、薬価基準コードの先頭3桁が 342 のもの）。\n')
    f.write(' * tools/build_pd_dialysate.py で apps/jisan の薬価データから作成。手で編集しない。 */\n')
    f.write('window.PD_DIALYSATES=' + json.dumps(rows, ensure_ascii=False, separators=(',', ':')) + ';\n')
print(len(rows), '品目 →', dst)
