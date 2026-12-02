import { tokenize } from '../search/bm25.mjs';

const MAGNITUDE_SCALE = Object.freeze({
    thousand: 1e3,
    thousands: 1e3,
    k: 1e3,
    million: 1e6,
    millions: 1e6,
    mm: 1e6,
    m: 1e6,
    billion: 1e9,
    billions: 1e9,
    bn: 1e9,
    b: 1e9,
    trillion: 1e12,
    trillions: 1e12,
    tn: 1e12,
    t: 1e12,
});

const YEAR_PATTERN = /\b(?:FY\s*['’]?|Q[1-4]\s+)?((?:19|20)\d{2})\b/gi;
const UNIT_NOTE_SCALE_PATTERN = /\b(?:in|expressed\s+in|amounts?\s+in)\s+(thousands|millions|billions|trillions)\b/i;
const QUANTITY_PATTERN = /(?<![A-Za-z0-9.])(\(?[+-]?(?:[$€£¥]|US\$|USD\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\)?)(?![0-9.])(?:\s*(%|percent|percentage\s+points?|bps|basis\s+points?|thousand|thousands|million|millions|billion|billions|trillion|trillions|bn|tn|mm|[KMBT]\b))?/gi;

const STOPWORDS = new Set([
    'the', 'and', 'for', 'that', 'with', 'from', 'this', 'were', 'was', 'are', 'has', 'have', 'had',
    'its', 'their', 'our', 'not', 'but', 'all', 'any', 'can', 'may', 'will', 'per', 'than', 'into',
    'over', 'under', 'about', 'between', 'during', 'through', 'total', 'based', 'according', 'report',
]);

function detectDefaultScale(sources) {
    for (const source of sources) {
        const candidates = [
            source.tableContext?.units,
            source.tableContext?.title,
            ...(source.tableContext?.headers?.flat() || []),
            source.text,
        ].filter(Boolean);
        for (const text of candidates) {
            const match = UNIT_NOTE_SCALE_PATTERN.exec(String(text));
            if (match) {
                const key = match[1].toLowerCase();
                return { scale: MAGNITUDE_SCALE[key] || 1, label: key };
            }
        }
    }
    return { scale: 1, label: null };
}

export function extractYears(text) {
    const years = new Set();
    const str = String(text || '');
    for (const match of str.matchAll(YEAR_PATTERN)) {
        years.add(Number(match[1]));
    }
    return [...years].sort((a, b) => a - b);
}

export function extractQuantities(text, { defaultScale = 1, ignoreYears = null } = {}) {
    const str = String(text || '');
    const results = [];
    for (const match of str.matchAll(QUANTITY_PATTERN)) {
        const rawNum = match[1];
        const rawUnit = (match[2] || '').trim();
        const accountingNeg = rawNum.startsWith('(') && rawNum.endsWith(')');
        const hasCurrency = /[$€£¥]|US\$|USD/i.test(rawNum);
        const cleaned = rawNum.replace(/[(),$€£¥\s]|US\$|USD/gi, '');
        if (!cleaned || !/\d/.test(cleaned)) continue;
        let baseValue = Number(cleaned);
        if (!Number.isFinite(baseValue)) continue;
        if (accountingNeg) baseValue = -Math.abs(baseValue);

        // Skip standalone 4-digit years (e.g. 2024) unless accompanied by currency or % or magnitude
        if (!hasCurrency && !rawUnit && !accountingNeg && Number.isInteger(baseValue)
            && baseValue >= 1900 && baseValue <= 2099 && !cleaned.includes(',') && !cleaned.includes('.')) {
            if (!ignoreYears || ignoreYears.has(baseValue)) continue;
        }

        const unitLower = rawUnit.toLowerCase();
        const isPercent = unitLower === '%' || unitLower === 'percent' || unitLower.startsWith('percentage');
        const isBps = unitLower === 'bps' || unitLower.startsWith('basis');
        const explicitScale = MAGNITUDE_SCALE[unitLower] || null;
        const effectiveScale = isPercent || isBps ? 1 : (explicitScale || (hasCurrency || defaultScale > 1 ? defaultScale : 1));
        results.push({
            raw: match[0].trim(),
            baseValue,
            scaledValue: baseValue * effectiveScale,
            explicitScale,
            effectiveScale,
            hasCurrency,
            isPercent,
            isBps,
            unit: unitLower || (hasCurrency ? 'currency' : null),
        });
    }
    return results;
}

function approxEqual(a, b, relTol = 0.005, absTol = 0.02) {
    const diff = Math.abs(a - b);
    if (diff <= absTol) return true;
    const denom = Math.max(Math.abs(a), Math.abs(b), 1e-9);
    return (diff / denom) <= relTol;
}

function matchesDerivedRelation(target, sourceValues) {
    const vals = sourceValues.slice(0, 40);
    for (let i = 0; i < vals.length; i += 1) {
        for (let j = i + 1; j < vals.length; j += 1) {
            const a = vals[i];
            const b = vals[j];
            if (approxEqual(target, a + b)) return { kind: 'sum', operands: [a, b] };
            if (approxEqual(target, Math.abs(a - b)) || approxEqual(target, a - b) || approxEqual(target, b - a)) {
                return { kind: 'difference', operands: [a, b] };
            }
            if (Math.abs(b) > 1e-9) {
                if (approxEqual(target, a / b)) return { kind: 'ratio', operands: [a, b] };
                if (approxEqual(target, (a / b) * 100, 0.01, 0.08)) return { kind: 'share_percent', operands: [a, b] };
                if (approxEqual(target, ((a - b) / Math.abs(b)) * 100, 0.01, 0.08)) return { kind: 'pct_change', operands: [a, b] };
            }
            if (Math.abs(a) > 1e-9) {
                if (approxEqual(target, b / a)) return { kind: 'ratio', operands: [b, a] };
                if (approxEqual(target, (b / a) * 100, 0.01, 0.08)) return { kind: 'share_percent', operands: [b, a] };
                if (approxEqual(target, ((b - a) / Math.abs(a)) * 100, 0.01, 0.08)) return { kind: 'pct_change', operands: [b, a] };
            }
        }
    }
    return null;
}

export function runDeterministicVerification(claim, sources) {
    const findings = [];
    const combinedSourceText = sources.map(source => [
        source.tableContext?.title,
        source.tableContext?.units,
        ...(source.tableContext?.headers?.flat() || []),
        source.text,
    ].filter(Boolean).join('\n')).join('\n\n');

    const { scale: defaultScale, label: defaultScaleLabel } = detectDefaultScale(sources);
    const claimYears = extractYears(claim);
    const sourceYears = extractYears(combinedSourceText);
    const claimYearSet = new Set(claimYears);
    const sourceYearSet = new Set(sourceYears);

    // 1. Temporal / year grounding check
    if (claimYears.length > 0 && sourceYears.length > 0) {
        const missingYears = claimYears.filter(year => !sourceYearSet.has(year));
        if (missingYears.length > 0) {
            findings.push({
                code: 'year_mismatch',
                severity: 'contradiction',
                message: `Claim references year(s) ${missingYears.join(', ')} not present in cited source (source years: ${sourceYears.join(', ')}).`,
                claimValue: missingYears,
                sourceValues: sourceYears,
            });
        }
    }

    // 2. Quantitative & unit/scale grounding check
    const claimQuantities = extractQuantities(claim, { defaultScale: 1, ignoreYears: claimYearSet });
    const sourceQuantities = extractQuantities(combinedSourceText, { defaultScale, ignoreYears: sourceYearSet });
    const sourceScaledValues = sourceQuantities.map(q => q.scaledValue);
    const sourceBaseValues = sourceQuantities.map(q => q.baseValue);

    let groundedQuantities = 0;
    for (const cq of claimQuantities) {
        // Direct scaled match (e.g., claim "$42.5 million" vs table "(in millions)" cell "42.5")
        const exactScaled = sourceQuantities.find(sq =>
            cq.isPercent === sq.isPercent && approxEqual(cq.scaledValue, sq.scaledValue, 0.005, 0.02));
        if (exactScaled) {
            groundedQuantities += 1;
            continue;
        }
        // Check for magnitude/unit mismatch: same base digits, different magnitude scale!
        const sameDigitsWrongScale = sourceQuantities.find(sq =>
            !cq.isPercent && !sq.isPercent
            && approxEqual(cq.baseValue, sq.baseValue, 0.005, 0.02)
            && cq.effectiveScale !== sq.effectiveScale
            && (cq.explicitScale || sq.explicitScale || defaultScale > 1));
        if (sameDigitsWrongScale) {
            findings.push({
                code: 'unit_mismatch',
                severity: 'contradiction',
                message: `Claim quantity "${cq.raw}" has the same digits as source "${sameDigitsWrongScale.raw}" but a different unit/magnitude scale (source default scale: ${defaultScaleLabel || 'units'}).`,
                claimValue: cq.raw,
                sourceValues: [sameDigitsWrongScale.raw],
            });
            continue;
        }
        // Check for sign contradiction (e.g., claim "+42.5" vs source "(42.5)")
        const oppositeSign = sourceQuantities.find(sq =>
            cq.isPercent === sq.isPercent && Math.abs(cq.scaledValue) > 0
            && approxEqual(cq.scaledValue, -sq.scaledValue, 0.005, 0.02));
        if (oppositeSign) {
            findings.push({
                code: 'sign_mismatch',
                severity: 'contradiction',
                message: `Claim quantity "${cq.raw}" has opposite sign to source "${oppositeSign.raw}".`,
                claimValue: cq.raw,
                sourceValues: [oppositeSign.raw],
            });
            continue;
        }
        // Direct unscaled match when neither side specifies scale
        const exactBase = !cq.explicitScale && defaultScale === 1
            ? sourceQuantities.find(sq => cq.isPercent === sq.isPercent && approxEqual(cq.baseValue, sq.baseValue, 0.005, 0.02))
            : null;
        if (exactBase) {
            groundedQuantities += 1;
            continue;
        }
        // Check derived math (sum, difference, ratio, share %, % change)
        const derived = matchesDerivedRelation(cq.scaledValue, sourceScaledValues)
            || (cq.isPercent ? matchesDerivedRelation(cq.baseValue, sourceBaseValues) : null);
        if (derived) {
            groundedQuantities += 1;
            findings.push({
                code: 'derived_math_verified',
                severity: 'info',
                message: `Claim quantity "${cq.raw}" verified as ${derived.kind} of source values.`,
                claimValue: cq.raw,
            });
            continue;
        }
        findings.push({
            code: 'ungrounded_number',
            severity: 'warning',
            message: `Claim quantity "${cq.raw}" was not directly matched or derived from the cited source.`,
            claimValue: cq.raw,
            sourceValues: sourceQuantities.slice(0, 8).map(q => q.raw),
        });
    }

    // 3. Lexical content-token overlap
    const claimTokens = [...new Set(tokenize(claim).filter(tok => tok.length >= 3 && !STOPWORDS.has(tok) && !/^\d+$/.test(tok)))];
    const sourceTokenSet = new Set(tokenize(combinedSourceText));
    const matchedContentTokens = claimTokens.filter(tok => sourceTokenSet.has(tok));
    const lexicalOverlap = claimTokens.length ? matchedContentTokens.length / claimTokens.length : 1;

    const hasContradiction = findings.some(f => f.severity === 'contradiction');
    const ungroundedCount = findings.filter(f => f.code === 'ungrounded_number').length;

    let status = 'needs_semantic';
    let confidence = 0.5;
    if (hasContradiction) {
        status = 'contradicted';
        confidence = 0.92;
    } else if (ungroundedCount > 0) {
        status = 'unsubstantiated';
        confidence = 0.25;
    } else if (claimQuantities.length > 0 && groundedQuantities === claimQuantities.length && lexicalOverlap >= 0.45) {
        status = 'pass';
        confidence = Math.min(0.9, 0.65 + 0.25 * lexicalOverlap);
    } else if (claimQuantities.length === 0 && lexicalOverlap >= 0.7) {
        status = 'pass';
        confidence = Math.min(0.85, 0.55 + 0.3 * lexicalOverlap);
    } else if (lexicalOverlap < 0.2) {
        status = 'unsubstantiated';
        confidence = 0.15;
        findings.push({
            code: 'low_lexical_overlap',
            severity: 'warning',
            message: `Claim shares only ${(lexicalOverlap * 100).toFixed(0)}% of content terms with the cited source.`,
        });
    }

    return {
        status,
        confidence: Number(confidence.toFixed(4)),
        findings,
        extracted: {
            claimYears,
            sourceYears,
            claimQuantities: claimQuantities.map(q => q.raw),
            sourceQuantities: sourceQuantities.slice(0, 20).map(q => q.raw),
            sourceUnitScale: defaultScaleLabel,
            lexicalOverlap: Number(lexicalOverlap.toFixed(4)),
        },
    };
}
