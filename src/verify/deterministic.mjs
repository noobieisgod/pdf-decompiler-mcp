import { tokenize } from '../search/bm25.mjs';

const ci = word => word.split('').map(ch => `[${ch.toLowerCase()}${ch.toUpperCase()}]`).join('');

const MAGNITUDE_SCALE = Object.freeze({
    thousand: 1e3,
    thousands: 1e3,
    million: 1e6,
    millions: 1e6,
    mn: 1e6,
    mm: 1e6,
    billion: 1e9,
    billions: 1e9,
    bn: 1e9,
    trillion: 1e12,
    trillions: 1e12,
    tn: 1e12,
});

const UPPER_SHORT_SCALE = Object.freeze({
    K: 1e3,
    M: 1e6,
    B: 1e9,
    T: 1e12,
});

function resolveMagnitudeScale(rawUnit) {
    const trimmed = String(rawUnit || '').trim();
    if (!trimmed) return null;
    if (Object.hasOwn(UPPER_SHORT_SCALE, trimmed)) return UPPER_SHORT_SCALE[trimmed];
    return MAGNITUDE_SCALE[trimmed.toLowerCase()] || null;
}

const YEAR_PATTERN = /\b(?:FY\s*['’]?|Q[1-4]\s+)?((?:19|20)\d{2})\b/gi;
const YEAR_CURRENCY_PREFIX_PATTERN = /(?:[$€£¥]|US\$|\b(?:USD|EUR|GBP|JPY))\s*[+-]?\s*\(?$/i;
const YEAR_NON_YEAR_SUFFIX_PATTERN = /^\s*(?:\.\d|%|(?:employees|units|shares|tons|meters|metres|feet|dollars|km|miles|stores|customers|patients|mw|gw|thousands?|millions?|billions?|trillions?|mn|bn|tn|mm)\b)/i;

const UNIT_NOTE_SCALE_PATTERN = /\b(?:in|expressed\s+in|amounts?\s+in)\s+(thousands|millions|billions|trillions)\b/i;
const PER_SHARE_OR_RATIO_ROW_PATTERN = /\b(?:per\s+share|eps|diluted|basic|ratio|margin|percent|%)\b/i;

const CURRENCY_TOKEN = '(?:US\\$|USD|EUR|GBP|JPY|[$€£¥])';
const NUMBER_TOKEN = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
const UNIT_TOKEN = [
    '%',
    `${ci('percentage')}\\s+${ci('point')}s?`,
    ci('percent'),
    ci('bps'),
    `${ci('basis')}\\s+${ci('point')}s?`,
    `${ci('thousand')}s?`,
    `${ci('million')}s?`,
    `${ci('billion')}s?`,
    `${ci('trillion')}s?`,
    ci('mn'),
    ci('bn'),
    ci('tn'),
    ci('mm'),
    '[KMBT]\\b',
].join('|');

// Branch 1: parenthesized accounting negatives e.g. ($42.5 million), (15%), $(15.0), ($42.5) million
// Branch 2: signed/currency numbers e.g. $-15.0, -$42.5 million, USD 42.5M, 50 m (does not match lowercase m)
const QUANTITY_PATTERN = new RegExp(
    `(?<![A-Za-z0-9.])(?:`
    + `(?:(${CURRENCY_TOKEN})\\s*)?\\(\\s*([+-])?\\s*(?:(${CURRENCY_TOKEN})\\s*)?(${NUMBER_TOKEN})(?:\\s*(${UNIT_TOKEN})(?![A-Za-z]))?\\s*\\)(?:\\s*(${UNIT_TOKEN})(?![A-Za-z]))?`
    + `|`
    + `(?:([+-])\\s*(?:(${CURRENCY_TOKEN})\\s*)?|(?:(${CURRENCY_TOKEN})\\s*)(?:([+-])\\s*)?)?(${NUMBER_TOKEN})(?:\\s*(${UNIT_TOKEN})(?![A-Za-z]))?`
    + `)(?![0-9])`,
    'g',
);

const STOPWORDS = new Set([
    'the', 'and', 'for', 'that', 'with', 'from', 'this', 'were', 'was', 'are', 'has', 'have', 'had',
    'its', 'their', 'our', 'but', 'all', 'any', 'can', 'may', 'will', 'per', 'than', 'into',
    'over', 'under', 'about', 'between', 'during', 'through', 'total', 'based', 'according', 'report',
]);

const NEGATION_TOKENS = new Set([
    'not', 'no', 'never', 'neither', 'nor', 'without', 'none', 'zero',
    'cannot', 'cant', 'wont', 'dont', 'doesnt', 'didnt', 'isnt', 'arent',
    'wasnt', 'werent', 'hasnt', 'havent', 'hadnt', 'wouldnt', 'couldnt', 'shouldnt',
]);
const NEGATION_CUES_PATTERN = /\b(?:not|no(?!\.\s*\d)|never|neither|nor|without|none|zero|cannot|(?:can|won|don|doesn|didn|isn|aren|wasn|weren|hasn|haven|hadn|wouldn|couldn|shouldn)['’]t)\b/i;
const ZERO_ONLY_NEGATION_PATTERN = /\b(?:no(?!\.\s*\d)|none|zero)\b/i;

const LOSS_CUE_PATTERN = /\b(?:loss|losses|deficit|deficits|negative|outflow|outflows|decrease|decreased|declined|decline|fell|fall|drop|dropped|expense|expenses|impairment|shortfall|write-?down|write-?off)\b/i;

function normalizeCurrency(rawCurrency) {
    if (!rawCurrency) return null;
    const upper = rawCurrency.trim().toUpperCase();
    if (upper === '$' || upper === 'US$' || upper === 'USD') return 'USD';
    if (upper === '€' || upper === 'EUR') return 'EUR';
    if (upper === '£' || upper === 'GBP') return 'GBP';
    if (upper === '¥' || upper === 'JPY') return 'JPY';
    return null;
}

function detectSourceScale(source) {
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
    return { scale: 1, label: null };
}

function isNonYearContext(str, numStart, numEnd) {
    const beforeNum = str.slice(Math.max(0, numStart - 16), numStart);
    if (YEAR_CURRENCY_PREFIX_PATTERN.test(beforeNum)) return true;
    const afterNum = str.slice(numEnd, numEnd + 32);
    return YEAR_NON_YEAR_SUFFIX_PATTERN.test(afterNum);
}

export function extractYears(text) {
    const years = new Set();
    const str = String(text || '');
    for (const match of str.matchAll(YEAR_PATTERN)) {
        const numEnd = match.index + match[0].length;
        const numStart = numEnd - match[1].length;
        if (isNonYearContext(str, numStart, numEnd)) continue;
        years.add(Number(match[1]));
    }
    return [...years].sort((a, b) => a - b);
}

function lineAtIndex(str, index) {
    const start = str.lastIndexOf('\n', index) + 1;
    const end = str.indexOf('\n', index);
    return str.slice(start, end === -1 ? str.length : end);
}

export function extractQuantities(text, { defaultScale = 1, ignoreYears = null } = {}) {
    const str = String(text || '');
    const results = [];
    for (const match of str.matchAll(QUANTITY_PATTERN)) {
        const isParen = match[4] !== undefined;
        let currencyRaw;
        let sign;
        let numStr;
        let rawUnit;
        if (isParen) {
            currencyRaw = match[1] || match[3] || '';
            sign = match[2] || '';
            numStr = match[4];
            rawUnit = (match[5] || match[6] || '').trim();
        } else {
            sign = match[7] || match[10] || '';
            currencyRaw = match[8] || match[9] || '';
            numStr = match[11];
            rawUnit = (match[12] || '').trim();
        }

        const cleaned = numStr.replace(/,/g, '');
        if (!cleaned || !/\d/.test(cleaned)) continue;
        let baseValue = Number(cleaned);
        if (!Number.isFinite(baseValue)) continue;

        if (isParen || sign === '-') {
            baseValue = -Math.abs(baseValue);
        }

        const currency = normalizeCurrency(currencyRaw);
        const hasCurrency = Boolean(currency);

        // Skip standalone 4-digit years (e.g. 2024) unless accompanied by currency, unit, accounting parens, or non-year context
        if (!hasCurrency && !rawUnit && !isParen && !sign && Number.isInteger(baseValue)
            && baseValue >= 1900 && baseValue <= 2099 && !numStr.includes(',') && !numStr.includes('.')) {
            const numStart = match.index + match[0].indexOf(numStr);
            const numEnd = numStart + numStr.length;
            const nonYear = isNonYearContext(str, numStart, numEnd);
            if (!nonYear && (!ignoreYears || ignoreYears.has(baseValue))) continue;
        }

        const unitLower = rawUnit.toLowerCase();
        const isPercent = unitLower === '%' || unitLower === 'percent' || unitLower.startsWith('percentage');
        const isBps = unitLower === 'bps' || unitLower.startsWith('basis');
        const explicitScale = resolveMagnitudeScale(rawUnit);

        let rowDefaultScale = defaultScale;
        if (rowDefaultScale > 1) {
            const line = lineAtIndex(str, match.index);
            if (PER_SHARE_OR_RATIO_ROW_PATTERN.test(line)) {
                rowDefaultScale = 1;
            }
        }

        const effectiveScale = isPercent || isBps
            ? 1
            : (explicitScale || (hasCurrency || rowDefaultScale > 1 ? rowDefaultScale : 1));
        const scaledValue = baseValue * effectiveScale;

        results.push({
            raw: match[0].trim(),
            index: match.index,
            baseValue,
            scaledValue,
            value: scaledValue,
            isNegative: baseValue < 0,
            explicitScale,
            effectiveScale,
            hasCurrency,
            currency,
            isPercent,
            isBps,
            unit: unitLower || (hasCurrency ? 'currency' : null),
        });
    }
    return results;
}

function approxEqual(actual, expected, relTol = 0.005, absTol = 0.02) {
    const diff = Math.abs(actual - expected);
    const effAbsTol = Math.min(absTol, Math.max(1e-6, Math.abs(expected) * 0.01));
    if (diff <= effAbsTol) return true;
    const denom = Math.max(Math.abs(actual), Math.abs(expected), 1e-9);
    return (diff / denom) <= relTol;
}

function currenciesCompatible(cq, sq) {
    return !cq.currency || !sq.currency || cq.currency === sq.currency;
}

function currenciesConflict(cq, sq) {
    return Boolean(cq.currency && sq.currency && cq.currency !== sq.currency);
}

function clauseAroundIndex(text, index) {
    const str = String(text || '');
    let start = 0;
    let end = str.length;
    const separators = /[,;\n]|(?:\b(?:and|but|while|whereas|despite)\b)/gi;
    for (const m of str.matchAll(separators)) {
        if (m.index < index) start = Math.max(start, m.index + m[0].length);
        else if (m.index > index) {
            end = Math.min(end, m.index);
            break;
        }
    }
    return str.slice(start, end);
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

function hasNegationCue(text) {
    return NEGATION_CUES_PATTERN.test(String(text || ''));
}

function checkNegationPolarity(claim, sources) {
    const claimNegated = hasNegationCue(claim);
    const claimEntities = [...new Set(
        tokenize(claim).filter(tok => tok.length >= 3 && !STOPWORDS.has(tok) && !NEGATION_TOKENS.has(tok) && !/^\d+$/.test(tok)),
    )];
    if (!claimEntities.length) return null;

    const minShared = Math.min(2, claimEntities.length);
    const segments = [];
    for (const source of sources) {
        const rawSegments = String(source.text || '').split(/[\r\n]+|(?<=[.!?])\s+/);
        for (const seg of rawSegments) {
            const trimmed = seg.trim();
            if (!trimmed) continue;
            const tokSet = new Set(tokenize(trimmed));
            const shared = claimEntities.filter(tok => tokSet.has(tok));
            if (shared.length >= minShared) {
                segments.push({ text: trimmed, sharedCount: shared.length, shared, negated: hasNegationCue(trimmed) });
            }
        }
    }
    if (!segments.length) return null;

    const maxShared = Math.max(...segments.map(s => s.sharedCount));
    const bestSegments = segments.filter(s => s.sharedCount === maxShared);
    // If any best-matching source segment has the same negation polarity as the claim, no contradiction.
    if (bestSegments.some(s => s.negated === claimNegated)) return null;

    // Allow "no/none/zero X" to match explicit numeric zero when no nonzero quantities exist in segment
    if (claimNegated && ZERO_ONLY_NEGATION_PATTERN.test(claim)) {
        const segQuantities = bestSegments.flatMap(s => extractQuantities(s.text));
        if (segQuantities.length > 0 && segQuantities.every(q => q.baseValue === 0)) return null;
    }

    return {
        code: 'negation_mismatch',
        severity: 'contradiction',
        message: claimNegated
            ? `Claim asserts a negation around [${bestSegments[0].shared.join(', ')}] whereas cited source states the affirmative.`
            : `Claim asserts an affirmative around [${bestSegments[0].shared.join(', ')}] whereas cited source states a negation.`,
        claimValue: claimNegated ? 'negated' : 'affirmative',
        sourceValues: bestSegments.slice(0, 3).map(s => s.text.slice(0, 160)),
    };
}

export function runDeterministicVerification(claim, sources) {
    const findings = [];
    const combinedSourceText = sources.map(source => [
        source.tableContext?.title,
        source.tableContext?.units,
        ...(source.tableContext?.headers?.flat() || []),
        source.text,
    ].filter(Boolean).join('\n')).join('\n\n');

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

    // 2. Quantitative & unit/scale/currency grounding check (per-source unit scale!)
    const claimQuantities = extractQuantities(claim, { defaultScale: 1, ignoreYears: claimYearSet });
    const sourceQuantities = [];
    const sourceScaleLabels = [];
    for (const source of sources) {
        const { scale: sourceScale, label: sourceScaleLabel } = detectSourceScale(source);
        if (sourceScaleLabel) sourceScaleLabels.push(sourceScaleLabel);
        const sourceTextForQuantities = [
            source.tableContext?.title,
            source.tableContext?.units,
            ...(source.tableContext?.headers?.flat() || []),
            source.text,
        ].filter(Boolean).join('\n');
        const extracted = extractQuantities(sourceTextForQuantities, {
            defaultScale: sourceScale,
            ignoreYears: sourceYearSet,
        });
        for (const q of extracted) {
            sourceQuantities.push({
                ...q,
                sourceDefaultScale: sourceScale,
                sourceScaleLabel,
            });
        }
    }

    const defaultScaleLabel = sourceScaleLabels[0] || null;
    const sourceScaledValues = sourceQuantities.map(q => q.scaledValue);
    const sourceBaseValues = sourceQuantities.map(q => q.baseValue);
    const claimHasGlobalLossCue = LOSS_CUE_PATTERN.test(claim);

    let groundedQuantities = 0;
    for (const cq of claimQuantities) {
        const clause = clauseAroundIndex(claim, cq.index);
        const cqHasLossCue = LOSS_CUE_PATTERN.test(clause) || claimHasGlobalLossCue;

        // Direct scaled match (e.g., claim "$42.5 million" vs table "(in millions)" cell "42.5")
        const scaledMatches = sourceQuantities.filter(sq =>
            cq.isPercent === sq.isPercent && approxEqual(cq.scaledValue, sq.scaledValue, 0.005, 0.02));
        if (scaledMatches.length > 0) {
            const compat = scaledMatches.find(sq => currenciesCompatible(cq, sq));
            if (compat) {
                groundedQuantities += 1;
                continue;
            }
            const conflict = scaledMatches.find(sq => currenciesConflict(cq, sq));
            if (conflict) {
                findings.push({
                    code: 'currency_mismatch',
                    severity: 'contradiction',
                    message: `Claim quantity "${cq.raw}" specifies currency ${cq.currency}, conflicting with source "${conflict.raw}" (${conflict.currency}).`,
                    claimValue: cq.raw,
                    sourceValues: [conflict.raw],
                });
                continue;
            }
        }

        // Loss/deficit/decline cue match: e.g. "Operating loss was $15.0 million" vs "(15.0)"
        if (cq.scaledValue > 0 && cqHasLossCue) {
            const lossMatches = sourceQuantities.filter(sq =>
                cq.isPercent === sq.isPercent && approxEqual(-cq.scaledValue, sq.scaledValue, 0.005, 0.02));
            if (lossMatches.length > 0) {
                const compatLoss = lossMatches.find(sq => currenciesCompatible(cq, sq));
                if (compatLoss) {
                    groundedQuantities += 1;
                    continue;
                }
                const conflictLoss = lossMatches.find(sq => currenciesConflict(cq, sq));
                if (conflictLoss) {
                    findings.push({
                        code: 'currency_mismatch',
                        severity: 'contradiction',
                        message: `Claim quantity "${cq.raw}" specifies currency ${cq.currency}, conflicting with source "${conflictLoss.raw}" (${conflictLoss.currency}).`,
                        claimValue: cq.raw,
                        sourceValues: [conflictLoss.raw],
                    });
                    continue;
                }
            }
        }

        // Check for magnitude/unit mismatch: same base digits, different magnitude scale!
        const sameDigitsWrongScale = sourceQuantities.find(sq =>
            !cq.isPercent && !sq.isPercent
            && (approxEqual(cq.baseValue, sq.baseValue, 0.005, 0.02)
                || (cqHasLossCue && cq.baseValue > 0 && approxEqual(cq.baseValue, -sq.baseValue, 0.005, 0.02)))
            && cq.effectiveScale !== sq.effectiveScale
            && (cq.explicitScale || sq.explicitScale || sq.sourceDefaultScale > 1));
        if (sameDigitsWrongScale) {
            findings.push({
                code: 'unit_mismatch',
                severity: 'contradiction',
                message: `Claim quantity "${cq.raw}" has the same digits as source "${sameDigitsWrongScale.raw}" but a different unit/magnitude scale (source default scale: ${sameDigitsWrongScale.sourceScaleLabel || 'units'}).`,
                claimValue: cq.raw,
                sourceValues: [sameDigitsWrongScale.raw],
            });
            continue;
        }

        // Check for sign contradiction (e.g., claim "+15.0 million" vs source "(15.0)" without loss cue)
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
        const baseMatches = !cq.explicitScale
            ? sourceQuantities.filter(sq =>
                sq.sourceDefaultScale === 1
                && cq.isPercent === sq.isPercent
                && approxEqual(cq.baseValue, sq.baseValue, 0.005, 0.02))
            : [];
        if (baseMatches.length > 0) {
            const compatBase = baseMatches.find(sq => currenciesCompatible(cq, sq));
            if (compatBase) {
                groundedQuantities += 1;
                continue;
            }
            const conflictBase = baseMatches.find(sq => currenciesConflict(cq, sq));
            if (conflictBase) {
                findings.push({
                    code: 'currency_mismatch',
                    severity: 'contradiction',
                    message: `Claim quantity "${cq.raw}" specifies currency ${cq.currency}, conflicting with source "${conflictBase.raw}" (${conflictBase.currency}).`,
                    claimValue: cq.raw,
                    sourceValues: [conflictBase.raw],
                });
                continue;
            }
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

    // 3. Negation polarity check around shared entities
    const negationFinding = checkNegationPolarity(claim, sources);
    if (negationFinding) {
        findings.push(negationFinding);
    }

    // 4. Lexical content-token overlap (negation tokens are NOT in STOPWORDS)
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
