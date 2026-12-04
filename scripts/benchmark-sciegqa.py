"""Stage the frozen SciEGQA slice and evaluate top-1 evidence selection."""

from collections import defaultdict
from hashlib import sha256
from math import comb, sqrt
from pathlib import Path
from statistics import mean, median
import argparse
import json
import re
import tarfile

import pymupdf as fitz


ANNOTATIONS = '338b701830495b984acca753e5b5065b35a7566c308f2d5c81f76b8401a3053f'
PDF_ARCHIVE = 'd15569aefec7339ebd360a19d946b384b5ced07b8ffda941f0dfa3494b9f7a16'
EXCLUDED = {'2405.09360', '2411.15797', '2411.19857'}
PIXELS = 520_000


def write_json(filename, value):
    filename.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf8')


def read_json(filename):
    return json.loads(filename.read_text(encoding='utf8'))


def stable_order(kind, key):
    return sha256(f'sciegqa-impact-v1:{kind}:{key}'.encode()).hexdigest()


def stage(annotations, archive, root):
    raw = annotations.read_bytes()
    assert sha256(raw).hexdigest() == ANNOTATIONS
    assert sha256(archive.read_bytes()).hexdigest() == PDF_ARCHIVE
    labels = [json.loads(line) for line in raw.splitlines()]
    rows = defaultdict(list)
    for index, row in enumerate(labels):
        doc = row['doc_name']
        if (doc not in EXCLUDED and row['subimg_type'] == [['image']]
                and len(row['evidence_page']) == len(row['rel_bbox']) == len(row['rel_bbox'][0]) == 1):
            rows[doc].append(index)
    picked = [min(rows[doc], key=lambda i: stable_order('row', i))
              for doc in sorted(rows, key=lambda doc: stable_order('paper', doc))]
    mortgage, = (i for i, row in enumerate(labels)
                 if row['doc_name'] == '2405.09360' and 'Mortgage example' in row['query'])
    assert len(picked) >= 28
    pdfs = root / 'pdfs'
    pdfs.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive) as tar:
        members = defaultdict(list)
        for member in tar:
            match = re.fullmatch(r'(\d{4}\.\d{5})_.+\.pdf', Path(member.name).name)
            if member.isfile() and match:
                members[match[1]].append(member)
        for split, indices in [('dev', [mortgage, *picked[:4]]), ('validation', picked[4:28])]:
            inputs = []
            for index in indices:
                row = labels[index]
                doc = row['doc_name']
                member, = members[doc]
                with tar.extractfile(member) as stream:
                    pdf = stream.read()
                assert pdf.startswith(b'%PDF-')
                (pdfs / f'{doc}.pdf').write_bytes(pdf)
                inputs.append(dict(id=str(index), doc=doc, query=row['query'], sha256=sha256(pdf).hexdigest()))
            write_json(root / f'{split}.json', inputs)
    print(f'{len(rows)} papers eligible after exclusions. Staged 5 development and 24 validation cases.')


def area(rect):
    return rect.width * rect.height


def render(page, bounds, filename, pixels=PIXELS):
    scale = sqrt(pixels / area(bounds))
    # PyMuPDF rounds the scaled rectangle outward to integer pixels.
    while area((bounds * fitz.Matrix(scale, scale)).irect) > pixels:
        scale *= 0.998
    image = page.get_pixmap(matrix=fitz.Matrix(scale, scale), clip=bounds, annots=False)
    assert image.width * image.height <= pixels
    image.save(filename)
    return {'pixels': image.width * image.height, 'png_bytes': filename.stat().st_size}


def geometry(page, crop, reference):
    intersection = area(reference & crop)
    union = area(crop) + area(reference) - intersection
    return {'coverage': intersection / area(reference), 'iou': intersection / union,
            'page_fraction': area(crop) / area(page)}


def reference_box(page, label):
    x0, y0, x1, y1 = label['rel_bbox'][0][0]
    bounds = page.rect
    return fitz.Rect(x0 * bounds.width / 1000, y0 * bounds.height / 1000,
                     x1 * bounds.width / 1000, y1 * bounds.height / 1000) & bounds


def audit_sources(annotations, root, split):
    labels = [json.loads(line) for line in annotations.read_bytes().splitlines()]
    output = root / f'{split}-source-audit'
    output.mkdir(exist_ok=True)
    questions = []
    for case in read_json(root / f'{split}.json')[:6]:
        label = labels[int(case['id'])]
        with fitz.open(root / 'pdfs' / f"{case['doc']}.pdf") as doc:
            page = doc[label['evidence_page'][0] - 1]
            gold = reference_box(page, label)
            render(page, gold, output / f"{case['id']}-region.png", 1_600_000)
            render(page, page.rect, output / f"{case['id']}-page.png", 2_000_000)
        questions.append(dict(id=case['id'], query=case['query']))
    write_json(output / 'questions.json', questions)


def score(annotations, root, split, mcp):
    from benchmark_sciegqa_peer import compare

    labels = [json.loads(line) for line in annotations.read_bytes().splitlines()]
    output = root / f'{split}-renders'
    output.mkdir(exist_ok=True)
    rows = []
    for case in read_json(root / f'{split}.json'):
        case_id = case['id']
        label = labels[int(case_id)]
        assert (label['doc_name'], label['query']) == (case['doc'], case['query'])
        with fitz.open(root / 'pdfs' / f"{case['doc']}.pdf") as doc:
            gold_page, = label['evidence_page']
            gold = reference_box(doc[gold_page - 1], label)
            decompiler = read_json(mcp / f'{case_id}.json')
            mcp_page = decompiler.get('page')
            bbox = decompiler.get('citation', {}).get('bbox')
            arms = compare(doc, case['query'])
            if mcp_page and bbox:
                x, y, width, height = (bbox[key] for key in ('x', 'y', 'width', 'height'))
                arms['decompiler-crop'] = dict(page=mcp_page, bbox=[x, y, x + width, y + height], pages=decompiler['pages'])
            else:
                arms['decompiler-crop'] = dict(page=mcp_page, pages=decompiler['pages'])
            arms['decompiler-page'] = dict(page=mcp_page, bbox=None, pages=decompiler['pages'])
            results = {}
            for arm, hit in sorted(arms.items()):
                hit = hit or {}
                page_number = hit.get('page')
                result = {'page': page_number, 'correct_page': page_number == gold_page,
                          'page_hit_at_5': gold_page in hit.get('pages', []), 'iou': 0., 'coverage': 0., 'compact': False}
                if page_number and 'bbox' in hit:
                    page = doc[page_number - 1]
                    crop = fitz.Rect(hit['bbox']) & page.rect if hit['bbox'] is not None else page.rect
                    if not crop.is_empty and crop.is_valid:
                        result['page_fraction'] = area(crop) / area(page.rect)
                        result['bbox'] = list(crop)
                        if page_number == gold_page:
                            result.update(geometry(page.rect, crop, gold))
                        result['compact'] = result['coverage'] >= 0.8 and result['page_fraction'] <= 0.5
                        result.update(render(page, crop, output / f'{case_id}-{arm}.png'))
                results[arm] = result
        rows.append({'id': case_id, 'doc': case['doc'], 'gold_page': gold_page, 'gold_bbox': list(gold),
                     'arms': results, 'mcp': decompiler})

    summaries = {}
    for arm in rows[0]['arms']:
        values = [row['arms'][arm] for row in rows]
        summaries[arm] = {key: sum(v[key] for v in values) for key in ('compact', 'correct_page', 'page_hit_at_5')}
        summaries[arm].update(mean_iou=mean(v['iou'] for v in values), median_coverage=median(v['coverage'] for v in values),
                              rendered=sum('pixels' in v for v in values))
        if any('pixels' in v for v in values):
            for key in ('pixels', 'png_bytes', 'page_fraction'):
                summaries[arm][f'median_{key}'] = median(v[key] for v in values if key in v)
    paired = [(r['arms']['decompiler-crop']['compact'], r['arms']['pymupdf-crop']['compact']) for r in rows]
    wins = paired.count((True, False))
    losses = paired.count((False, True))
    discordant = wins + losses
    p = min(1, sum(comb(discordant, i) for i in range(min(wins, losses) + 1)) * 2 / 2**discordant)
    summary = {'pymupdf': fitz.__version__, 'n': len(rows), 'arms': summaries, 'compact_wins': wins,
               'compact_losses': losses, 'compact_both': paired.count((True, True)), 'exact_mcnemar_p': p,
               'mcp_errors': sum('error' in r['mcp'] for r in rows),
               'mcp_render_errors': sum('renderError' in r['mcp'] for r in rows)}
    write_json(root / f'{split}-results.json', rows)
    write_json(root / f'{split}-summary.json', summary)
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['stage', 'audit-sources', 'score'])
    parser.add_argument('annotations', type=Path)
    parser.add_argument('root', type=Path)
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--split', choices=['dev', 'validation'], default='dev')
    parser.add_argument('--mcp', type=Path)
    args = parser.parse_args()
    if args.action == 'stage':
        stage(args.annotations, args.archive, args.root)
    elif args.action == 'audit-sources':
        audit_sources(args.annotations, args.root, args.split)
    else:
        score(args.annotations, args.root, args.split, args.mcp)
