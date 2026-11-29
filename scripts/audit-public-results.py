"""Verify supplied benchmark bundles and aggregate scoring evidence without exposing page text."""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
from zipfile import ZipFile


def jsonlines(data):
    return [json.loads(line) for line in data.splitlines() if line.strip()]


def verify_predictions(bundle, suite, prefix, prediction_name):
    environment = json.loads(bundle.read(f'{suite}/environment.json'))
    status = json.loads(bundle.read('status.json'))
    rows = jsonlines(bundle.read(f'{suite}/pages.jsonl'))
    declared = json.loads(bundle.read(f'{suite}/complete.json'))
    predictions = {prediction_name(row): row for row in rows}
    actual = {entry for entry in bundle.namelist() if entry.startswith(prefix) and entry.endswith('.md')}
    if (status['candidate'] != environment['candidate'] or status['suites'][suite] != 'completed'
            or len(rows) != len(predictions) or len(rows) != environment['count'] or predictions.keys() != actual):
        raise ValueError(f'Inconsistent {suite} manifest or prediction inventory')
    inputs = {row['pdf'] for row in rows}
    if inputs != environment['input_sha256'].keys():
        raise ValueError(f'Inconsistent {suite} input inventory')
    for filename, row in predictions.items():
        data = bundle.read(filename)
        if row['bytes'] != len(data) or row['prediction_sha256'] != hashlib.sha256(data).hexdigest():
            raise ValueError(f'Mismatched prediction content: {filename}')
    complete = dict(predictions=len(rows), empty_predictions=sum(row['bytes'] == 0 for row in rows),
                    parser_errors=sum(bool(row.get('errorCode')) for row in rows))
    if declared != complete:
        raise ValueError(f'Inconsistent {suite} completion counts')
    summary = {key: environment[key] for key in ('candidate', 'dataset', 'evaluator', 'node', 'cache', 'semantic')}
    summary.update(complete, errors=dict(Counter(row['errorCode'] for row in rows if row.get('errorCode'))),
                   ocr_languages=environment['ocr']['languages'])
    return summary, {row['pdf']: row for row in rows}


def classify_failure(message):
    for label, pattern in {
        'order_anchor_missing': r"^'(before|after)' text .*not found",
        'order_incorrect': r'^.*(?:wrong order|incorrect order|order is incorrect)',
        'required_text_missing': r"^Expected '",
        'unexpected_text_present': r'^Expected absence of',
        'table_not_found': r'^No tables? found',
        'formula_not_found': r'^No match found for',
    }.items():
        if re.search(pattern, message, re.IGNORECASE):
            return label
    return 'unclassified'


def audit_olmocr(path):
    with ZipFile(path) as bundle:
        suite = 'olmocr'
        prefix = 'olmocr/score/decompiler/'

        def prediction_name(row):
            stem = PurePosixPath(row['pdf']).with_suffix('')
            return f"{prefix}{stem}_pg{row['page']}_repeat1.md"

        summary, pages = verify_predictions(bundle, suite, prefix, prediction_name)
        failures = jsonlines(bundle.read('olmocr/failed.jsonl'))
        log = bundle.read('olmocr/official-score.log').decode('utf-8', errors='replace')
        official = log.rsplit('Final Summary', 1)[1]
        summary['official_summary'] = [line.strip() for line in official.splitlines() if re.match(r'(?:decompiler|\s{4}\S).*%', line)]
        summary['failure_records'] = len(failures)
        summary['failure_types'] = dict(Counter(rule['type'] for rule in failures))
        summary['failures_on_known_empty_pages'] = dict(Counter(
            rule['type'] for rule in failures if pages.get(rule['pdf'].replace('\\', '/'), {}).get('bytes') == 0))
        summary['failure_explanations'] = dict(Counter(
            classify_failure(line.partition(' Ex: ')[2]) for line in log.splitlines() if ' [FAIL] Test ' in line))
        groups = defaultdict(Counter)
        for name, row in pages.items():
            count = groups[name.split('/')[0]]
            count['pages'] += 1
            count['empty'] += row['bytes'] == 0
        summary['by_directory'] = groups
        return summary


def audit_omni(path, ground_truth_path):
    with ZipFile(path) as bundle:
        suite = 'omni-full'
        prefix = 'omni-full/predictions/'
        summary, pages = verify_predictions(bundle, suite, prefix,
            lambda row: prefix + str(PurePosixPath(row['pdf']).with_suffix('.md')))
        base = 'omni-full/official-result/predictions_quick_match_'
        result = json.loads(bundle.read(base + 'run_summary.json'))
        summary['official_summary'] = result['notebook_metric_summary']
        stages = result['stage_execution']
        if stages['page_match']['page_count'] != len(pages):
            raise ValueError('OmniDocBench score page count differs from the prediction count')
        summary['official_stage_execution'] = stages
        labels = json.loads(ground_truth_path.read_bytes())
        files = [PurePosixPath(entry['page_info']['image_path']).with_suffix('.pdf').name for entry in labels]
        if len(files) != len(set(files)) or set(files) != pages.keys():
            raise ValueError('OmniDocBench label and prediction inventories differ')
        if 'omni-full/exporter-resume-policy.json' in bundle.namelist():
            summary['resume_policy'] = json.loads(bundle.read('omni-full/exporter-resume-policy.json'))
        groups = defaultdict(lambda: defaultdict(Counter))
        for entry in labels:
            info = entry['page_info']
            name = PurePosixPath(info['image_path']).with_suffix('.pdf').name
            empty = pages[name]['bytes'] == 0
            attrs = info['page_attribute']
            by_size = 'large' if info['width'] * info['height'] >= 3_000_000 else 'smaller'
            for key, value in [('data_source', attrs['data_source']), ('language', attrs['language']),
                               ('layout', attrs['layout']), ('size_3mp', by_size),
                               ('subset', attrs.get('subset', 'standard'))]:
                count = groups[key][value]
                count['pages'] += 1
                count['empty'] += empty
        summary['empty_pages_by_attribute'] = groups
        matches = {}
        for category in ('text_block', 'display_formula', 'table'):
            cluster = defaultdict(Counter)
            for sample in json.loads(bundle.read(base + f'{category}_result.json')):
                if not any(str(i) for i in sample['gt_idx']):
                    continue
                name = PurePosixPath(sample['image_name']).with_suffix('.pdf').name
                data = cluster['empty' if pages[name]['bytes'] == 0 else 'nonempty']
                data['ground_truth_matches'] += 1
                data['missing_prediction'] += not any(str(i) for i in sample['pred_idx'])
            matches[category] = cluster
        summary['unmatched_segments'] = matches
        return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kit', type=Path)
    args = parser.parse_args()
    olm = audit_olmocr(args.kit / 'results/olmOCR Results.zip')
    omni = audit_omni(args.kit / 'results/OmniDocBench Results.zip', args.kit / 'work/omni-data/OmniDocBench.json')
    if olm['candidate'] != omni['candidate']:
        raise ValueError('The benchmark candidates differ')
    print(json.dumps({'olmocr': olm, 'omni': omni}, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
