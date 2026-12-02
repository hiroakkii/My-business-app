"""持参薬管理（apps/jisan/index.html）に埋め込まれている薬価基準のデータを、
相互作用チェック（apps/kegg/drug-data.js）用に書き出す。薬価データを更新したら、このスクリプトを実行し直す。

使い方: python3 tools/build_drug_data.py
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(ROOT, 'apps', 'jisan', 'index.html')
dst = os.path.join(ROOT, 'apps', 'kegg', 'drug-data.js')

text = open(src, encoding='utf-8').read()
m = re.search(r'^window\.DRUG_DATA=\{.*?\};?\s*$', text, re.M)
if not m:
    raise SystemExit('薬価データ(window.DRUG_DATA)が見つかりません')
line = m.group(0).strip()
if not line.endswith(';'):
    line += ';'
with open(dst, 'w', encoding='utf-8', newline='\n') as f:
    f.write('/* 薬価基準収載医薬品の一覧（tools/build_drug_data.py で apps/jisan の薬価データから作成。手で編集しない） */\n')
    f.write(line + '\n')
print(len(line), 'bytes →', dst)
