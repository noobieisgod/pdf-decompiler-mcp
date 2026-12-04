"""Independent PyMuPDF page and caption-linked crop selectors for SciEGQA."""

from collections import Counter
import importlib.util
import math
from pathlib import Path
import re

import pymupdf


_spec = importlib.util.spec_from_file_location(
    "benchmark_native_bm25", Path(__file__).with_name("benchmark-native-bm25.py")
)
_bm25 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_bm25)

_CAPTION = re.compile(r"^\s*(?:fig(?:ure)?\.?|table)\s+[a-z]?\d+[a-z]?(?:[.-]\d+)*\b", re.I)


def _captions(page):
    flags = pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES
    for block in page.get_text("dict", flags=flags)["blocks"]:
        text, box = [], pymupdf.Rect()
        for line in block.get("lines", []):
            value = "".join(span["text"] for span in line["spans"]).strip()
            if _CAPTION.match(value):
                if text:
                    yield " ".join(text), box
                text, box = [], pymupdf.Rect()
            elif not text:
                continue
            text.append(value)
            box |= pymupdf.Rect(line["bbox"])
        if text:
            yield " ".join(text), box


def _association(graphic, caption):
    overlap = min(graphic.x1, caption.x1) - max(graphic.x0, caption.x0)
    gap = max(caption.y0 - graphic.y1, graphic.y0 - caption.y1, 0)
    if overlap < 0.25 * min(graphic.width, caption.width) or gap > 72:
        return math.inf
    center_distance = abs(graphic.x0 + graphic.x1 - caption.x0 - caption.x1) / 2
    return gap + 0.15 * center_distance


def _regions(page):
    captions = list(_captions(page))
    if not captions:
        return
    bounds = page.rect * page.derotation_matrix
    graphics = [pymupdf.Rect(image["bbox"]) for image in page.get_image_info()]
    graphics.extend(page.cluster_drawings(x_tolerance=8, y_tolerance=8))
    matches = [[] for _ in captions]
    for graphic in graphics:
        graphic &= bounds
        if min(graphic.width, graphic.height) < 12 or graphic.width * graphic.height > 0.9 * bounds.width * bounds.height:
            continue
        distance, index = min((_association(graphic, box), index) for index, (_, box) in enumerate(captions))
        if math.isfinite(distance):
            matches[index].append((distance, graphic))

    for (text, caption), candidates in zip(captions, matches):
        if not candidates:
            continue
        distance, anchor = min(candidates, key=lambda entry: (entry[0], -entry[1].width * entry[1].height))
        figure = pymupdf.Rect(anchor)
        for _, neighbor in candidates:
            # A shared caption can cover several side-by-side panels.
            if min(anchor.y1, neighbor.y1) > max(anchor.y0, neighbor.y0):
                figure |= neighbor
        padded = pymupdf.Rect(figure.x0 - 8, figure.y0 - 8, figure.x1 + 8, figure.y1 + 8)
        displayed = ((padded | caption) & bounds) * page.rotation_matrix
        yield text, list(displayed), distance


def _caption_scores(captions, question):
    # The repo helper returns five pages without scores. Keep its BM25 formula for all captions.
    terms = sorted(set(_bm25.tokens(question)))
    counts = [Counter(_bm25.tokens(text)) for text in captions]
    lengths = [sum(count.values()) for count in counts]
    average = sum(lengths) / len(lengths) or 1
    weights = {}
    for term in terms:
        frequency = sum(term in count for count in counts)
        weights[term] = math.log1p((len(counts) - frequency + 0.5) / (frequency + 0.5))
    for count, length in zip(counts, lengths):
        normalization = 1.2 * (0.25 + 0.75 * length / average)
        yield sum(weights[term] * count[term] * 2.2 / (count[term] + normalization)
                  for term in terms if count[term])


def compare(doc, question):
    """Return top-1 evidence and top-5 page ranks for both selectors."""
    text = [page.get_text("text") for page in doc]
    ranked_pages = [hit["page"] for hit in _bm25.search(text, question)] if text else []
    result = {
        "pymupdf-page": {"page": ranked_pages[0], "bbox": None, "pages": ranked_pages} if ranked_pages else None,
        "pymupdf-crop": None,
    }
    regions = [(page.number + 1, caption, box, distance) for page in doc for caption, box, distance in _regions(page)]
    if not regions:
        return result

    page_ranks = {page: rank for rank, page in enumerate(ranked_pages)}
    scores = _caption_scores([text for _, text, _, _ in regions], question)
    scored = [(score, page, box, distance) for score, (page, _, box, distance) in zip(scores, regions) if score > 0]
    ordered = sorted(scored, key=lambda hit: (-hit[0], page_ranks.get(hit[1], len(page_ranks)), hit[3], hit[1]))
    if ordered:
        _, page, bbox, _ = ordered[0]
        pages = list(dict.fromkeys(hit[1] for hit in ordered))[:5]
        result["pymupdf-crop"] = {"page": page, "bbox": bbox, "pages": pages}
    return result
