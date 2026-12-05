"""Freeze the report-distinct FinDVer samples described in the claim binding evaluation."""

import argparse
import hashlib
import json
import re
import sys
from http.client import HTTPException
from pathlib import Path
from urllib.request import urlopen


REPORT_URL = (
    "https://raw.githubusercontent.com/yilunzhao/FinDVer/"
    "e8bb237def4ce555a606a45edba22666e31df248/financial_reports/"
)
ANNOTATION_DIGESTS = {
    "testmini": "09ffb848fec6cc38c7df153500f63388fa5fb7d9bc78300690ddbb83fa4e403a",
    "test": "7cfef6889d0355a0d07c06e66ab46e6fcd4ebf06080c0f908409c7be4c7aa3b7",
}
EXCLUDED_REPORT = "A-2024-03-05_10-Q.json"
MAX_REPORT_BYTES = 32 * 1024 * 1024


def sample_order(row):
    return hashlib.sha256(f"findver-impact-v1:{row['example_id']}".encode()).digest()


def choose(root, split, per_class, seen_reports):
    raw = (root / f"{split}.json").read_bytes()
    if hashlib.sha256(raw).hexdigest() != ANNOTATION_DIGESTS[split]:
        raise ValueError(f"{split} annotation checksum mismatch")

    candidates = sorted(
        (row for row in json.loads(raw) if row["subset"] == "numeric"),
        key=sample_order,
    )
    selected = []
    for label in (True, False):
        count = 0
        for row in candidates:
            if row["entailment_label"] is not label or row["report"] in seen_reports:
                continue
            seen_reports.add(row["report"])
            selected.append(row)
            count += 1
            if count == per_class:
                break
        if count != per_class:
            raise ValueError(f"{split} has too few distinct eligible reports")

    if len({row["example_id"] for row in selected}) != len(selected):
        raise ValueError("Selected example IDs are not unique")
    # Remove selection order so inputs carry no implicit verdict labels.
    return sorted(selected, key=sample_order)


def validate_basename(name):
    if not re.fullmatch(r"[A-Za-z0-9_-]+\.json", name):
        raise ValueError("Invalid report basename")
    if re.fullmatch(r"CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9]", name[:-5], re.IGNORECASE):
        raise ValueError("Reserved report basename")


def write_json(path, records):
    path.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def acquire(report_root, name):
    validate_basename(name)
    target = report_root / name
    if target.is_file():
        return
    with urlopen(REPORT_URL + name, timeout=20) as response:
        raw = response.read(MAX_REPORT_BYTES + 1)
    if len(raw) > MAX_REPORT_BYTES:
        raise ValueError("Author report exceeds the download size limit")
    report = json.loads(raw)
    if not isinstance(report, dict) or not isinstance(report.get("context"), list):
        raise ValueError("Invalid author report")
    temporary = target.with_suffix(".tmp")
    temporary.write_bytes(raw)
    temporary.replace(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="directory containing testmini.json and test.json")
    parser.add_argument("--download", action="store_true", help="download selected author reports")
    args = parser.parse_args()

    seen_reports = {EXCLUDED_REPORT}
    selections = {
        "dev": choose(args.root, "testmini", 2, seen_reports),
        "test": choose(args.root, "test", 12, seen_reports),
    }
    for rows in selections.values():
        for row in rows:
            validate_basename(row["report"])
    for name, rows in selections.items():
        inputs = [
            {
                "id": row["example_id"],
                "claim": row["statement"],
                "report": row["report"],
                "contextIds": row["relevant_context"],
            }
            for row in rows
        ]
        labels = [{"id": row["example_id"], "entailed": row["entailment_label"]} for row in rows]
        write_json(args.root / f"{name}-inputs.json", inputs)
        write_json(args.root / f"{name}-labels.json", labels)

    print(f"Staged {len(selections['dev'])} development and {len(selections['test'])} test cases.")
    if not args.download:
        return 0

    report_root = args.root / "reports"
    report_root.mkdir(exist_ok=True)
    failures = 0
    for rows in selections.values():
        for row in rows:
            try:
                acquire(report_root, row["report"])
            except (OSError, HTTPException, ValueError):
                failures += 1
    print(f"Selected report acquisition failures: {failures}.")
    return int(failures > 0)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError) as error:
        sys.exit(f"Staging failed: {error}")
