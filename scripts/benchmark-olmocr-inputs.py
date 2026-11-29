import json
import os
import shutil
import sys
from pathlib import Path

source, target = map(Path, sys.argv[1:])
shutil.copytree(source / 'pdfs', target / 'pdfs', dirs_exist_ok=True)
rules = 0
for file in sorted(source.glob('*.jsonl')):
    records = [json.loads(line) for line in file.read_text(encoding='utf-8').splitlines() if line.strip()]
    if os.name == 'nt':
        for record in records:
            record['pdf'] = os.path.normpath(record['pdf'])
        (target / file.name).write_text(''.join(json.dumps(record, ensure_ascii=False) + '\n' for record in records), encoding='utf-8')
    else:
        shutil.copyfile(file, target / file.name)
    rules += len(records)
    print(file.name, len(records))
print('PDFs', len(list((target / 'pdfs').rglob('*.pdf'))), 'rules', rules)
