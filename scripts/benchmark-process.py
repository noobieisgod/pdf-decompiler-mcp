import json
import subprocess
import sys
import time
from pathlib import Path

import psutil

log, *command = sys.argv[1:]
started = time.monotonic()
peak = 0
with Path(log).open('wb') as out:
    process = subprocess.Popen(command, stdout=out, stderr=subprocess.STDOUT)
    root = psutil.Process(process.pid)
    while process.poll() is None:
        total = 0
        try:
            for item in [root, *root.children(recursive=True)]:
                try:
                    total += item.memory_info().rss
                except psutil.NoSuchProcess:
                    pass
        except psutil.NoSuchProcess:
            pass
        peak = max(peak, total)
        time.sleep(.05)
result = dict(exitCode=process.returncode, elapsedSec=time.monotonic() - started, sampledPeakTreeRssBytes=peak, sampleMs=50)
Path(f'{log}.profile.json').write_text(json.dumps(result) + '\n', encoding='utf-8')
print(json.dumps(result))
sys.exit(process.returncode)
