"""Rank native pypdf pages with a standard, independent BM25 baseline."""

from collections import Counter
import json
import math
import re
import sys
import unicodedata

import pypdf


def tokens(text):
    return re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", text).casefold())


def search(pages, query):
    terms = set(tokens(query))
    counts = [Counter(tokens(page)) for page in pages]
    lengths = [sum(count.values()) for count in counts]
    mean_length = sum(lengths) / len(pages) or 1
    document_frequencies = {term: sum(term in count for count in counts) for term in terms}
    weights = {term: math.log1p((len(pages) - frequency + 0.5) / (frequency + 0.5))
               for term, frequency in document_frequencies.items()}
    ranked = []
    for index, (count, length) in enumerate(zip(counts, lengths), start=1):
        normalization = 1.2 * (0.25 + 0.75 * length / mean_length)
        score = sum(weights[term] * count[term] * 2.2 / (count[term] + normalization)
                    for term in sorted(terms) if count[term])
        if score:
            ranked.append((score, index))

    evidence = []
    for _, page in sorted(ranked, key=lambda hit: (-hit[0], hit[1]))[:5]:
        text = " ".join(pages[page - 1].split())
        matches = [(weights[term], match.start()) for match in re.finditer(r"[^\W_]+", text)
                   for term in tokens(match[0]) if term in weights]
        start = 0
        if matches:
            _, anchor = max(matches, key=lambda match: match[0])
            start = max(0, anchor - 200)
        evidence.append({"page": page, "snippet": text[start:start + 500]})
    return evidence


if __name__ == "__main__":
    pdf, query = sys.argv[1:]
    pages = [page.extract_text() or "" for page in pypdf.PdfReader(pdf).pages]
    print(json.dumps({"version": pypdf.__version__, "pageCount": len(pages), "hits": search(pages, query)}))
