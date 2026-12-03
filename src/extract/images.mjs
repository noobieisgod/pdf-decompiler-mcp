import {
    DEBUG_RENDER,
    JPEG_OUTPUT_QUALITY,
    MIN_ENCODED_BYTES_FOR_CROP,
    MIN_ENCODED_BYTES_FOR_PAGE,
    MIN_OPAQUE_PIXEL_RATIO,
    MIN_VISIBLE_PIXEL_RATIO,
    debugRender,
} from '../config/constants.mjs';
import { AnnotationMode, NodeCanvasFactory, OPS } from '../pdf/pdfjs-runtime.mjs';
import { createCanvas, fillCanvasWhite, scaleCanvas } from '../pdf/canvas.mjs';
import { bboxFromPoints, multiplyTransform, normalizeBBox, transformPoint, transformUnitRect, unionBBoxes } from '../model/geometry.mjs';

const KNOWN_RENDER_ENVIRONMENT_PATTERNS = [
    "Cannot read properties of undefined (reading 'createElement')",
    "Cannot read properties of null (reading 'createElement')",
    'document is not defined',
    'createElement is not a function',
];

export function isKnownRenderEnvironmentError(err) {
    const message = err?.message ?? String(err ?? '');
    return KNOWN_RENDER_ENVIRONMENT_PATTERNS.some(pattern => message.includes(pattern));
}
export function classifyRenderFailure(err) {
    const message = err?.message ?? String(err ?? 'Unknown render error');
    if (isKnownRenderEnvironmentError(err)) {
        return {
            knownRuntimeIssue: true,
            message,
            userMessage: 'Image rendering is unavailable in the current runtime',
        };
    }
    return {
        knownRuntimeIssue: false,
        message,
        userMessage: 'Image rendering failed',
    };
}

const JPEG_ENCODE_OPTIONS = { quality: JPEG_OUTPUT_QUALITY };

export async function canvasToBase64Png(canvas) {
    const png = await canvas.encode('png');
    return Buffer.from(png).toString('base64');
}

async function encodeCanvas(canvas, format) {
    if (format === 'jpeg') {
        return canvas.encode('jpeg', JPEG_ENCODE_OPTIONS);
    }
    return canvas.encode('png');
}

function summarizeCanvasPixels(canvas, encodedBytes = 0) {
    const ctx = canvas.getContext('2d');
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const totalPixels = Math.max(1, canvas.width * canvas.height);
    let opaquePixels = 0;
    let nearWhitePixels = 0;
    let visiblePixels = 0;
    let darkPixels = 0;
    for (let idx = 0; idx < data.length; idx += 4) {
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a >= 8) {
            opaquePixels += 1;
        }
        if (a >= 8 && r >= 248 && g >= 248 && b >= 248) {
            nearWhitePixels += 1;
        }
        if (a >= 8 && (r <= 245 || g <= 245 || b <= 245)) {
            visiblePixels += 1;
        }
        if (a >= 8 && (r <= 235 || g <= 235 || b <= 235)) {
            darkPixels += 1;
        }
    }
    return {
        width: canvas.width,
        height: canvas.height,
        totalPixels,
        encodedBytes,
        pngBytes: encodedBytes,
        opaqueRatio: opaquePixels / totalPixels,
        nearWhiteRatio: nearWhitePixels / totalPixels,
        visibleRatio: visiblePixels / totalPixels,
        darkRatio: darkPixels / totalPixels,
    };
}

function isCanvasSuspicious(metrics, kind) {
    const minBytes = kind === 'page' ? MIN_ENCODED_BYTES_FOR_PAGE : MIN_ENCODED_BYTES_FOR_CROP;
    if (metrics.opaqueRatio < MIN_OPAQUE_PIXEL_RATIO) {
        return true;
    }
    if (metrics.visibleRatio < MIN_VISIBLE_PIXEL_RATIO) {
        return true;
    }
    if (metrics.encodedBytes < minBytes) {
        return true;
    }
    return false;
}

function buildDirectPlacementContext(placement, plan = {}, viewport = null) {
    const pageHeight = viewport?.height ?? 0;
    const pageWidth = viewport?.width ?? 0;
    const placementAreaRatio = pageWidth && pageHeight
        ? (Math.max(1, placement.w) * Math.max(1, placement.h)) / Math.max(1, pageWidth * pageHeight)
        : null;
    const footerBandRatio = pageHeight ? (placement.yTop + Math.max(1, placement.h)) / Math.max(1, pageHeight) : null;
    return {
        regionKind: plan?.regionKind ?? null,
        captionLength: plan?.caption?.length ?? 0,
        placementAreaRatio,
        footerBandRatio,
    };
}

function shouldAcceptDirectObject(details) {
    const reasons = [];
    const directAspect = details.width / Math.max(1, details.height);
    const placementAspect = Math.max(1, details.placement.w) / Math.max(1, details.placement.h);
    const aspectDelta = Math.abs(directAspect - placementAspect);
    if (aspectDelta > 0.35) {
        reasons.push('aspect_mismatch');
    }
    if (details.kind === 1) {
        reasons.push('bitonal_object');
    }
    if (details.metrics.visibleRatio < 0.18) {
        reasons.push('low_visible_ratio');
    }
    if ((details.context.regionKind === 'photo' || details.context.placementAreaRatio >= 0.04) && details.metrics.visibleRatio < 0.35) {
        reasons.push('too_sparse_for_large_or_photo_region');
    }
    if (details.context.footerBandRatio != null
        && details.context.footerBandRatio >= 0.88
        && details.metrics.visibleRatio < 0.3
        && details.context.captionLength >= 80) {
        reasons.push('footer_text_snippet_like');
    }
    if (details.metrics.encodedBytes < 12000 && details.metrics.visibleRatio < 0.22 && details.context.captionLength >= 40) {
        reasons.push('tiny_text_like_payload');
    }
    return {
        accepted: reasons.length === 0,
        reasons,
    };
}

function isSnippetLikeDirectRejection(reasons = []) {
    return reasons.some(reason => [
        'low_visible_ratio',
        'tiny_text_like_payload',
        'footer_text_snippet_like',
        'too_sparse_for_large_or_photo_region',
        'bitonal_object',
    ].includes(reason));
}

async function encodeCanvasWithDiagnostics(canvas, kind, context = {}, format = 'png') {
    const encoded = await encodeCanvas(canvas, format);
    const encodedBytes = Buffer.byteLength(encoded);
    const metrics = summarizeCanvasPixels(canvas, encodedBytes);
    const suspicious = isCanvasSuspicious(metrics, kind);
    if (DEBUG_RENDER || suspicious) {
        debugRender('canvas-summary', JSON.stringify({
            kind,
            ...context,
            ...metrics,
            suspicious,
            format,
        }));
    }
    return {
        ok: !suspicious,
        data: Buffer.from(encoded).toString('base64'),
        mimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
        metrics,
        reason: suspicious ? 'Rendered canvas looked blank or too small to trust' : null,
    };
}

async function renderPageCanvasAttempt(pdfjsPage, viewport, useCanvasFactory) {
    if (!createCanvas) {
        throw new Error('Canvas unavailable; install @napi-rs/canvas-win32-x64-msvc@0.1.97');
    }
    debugRender('render-attempt-start', JSON.stringify({
        stage: 'renderPageCanvas',
        strategy: useCanvasFactory ? 'node_canvas_factory' : 'direct_canvas_context',
        width: Math.ceil(viewport.width),
        height: Math.ceil(viewport.height),
    }));
    const fullCanvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const fullCtx = fillCanvasWhite(fullCanvas);
    const renderOptions = {
        canvasContext: fullCtx,
        viewport,
        annotationMode: AnnotationMode?.DISABLE ?? 0,
    };
    if (useCanvasFactory) {
        renderOptions.canvasFactory = new NodeCanvasFactory();
    }
    await pdfjsPage.render(renderOptions).promise;
    return fullCanvas;
}

function canvasVisibleRatioFast(canvas) {
    const w = canvas?.width || 0;
    const h = canvas?.height || 0;
    if (!w || !h) return 0;
    const ctx = canvas.getContext('2d');
    const { data } = ctx.getImageData(0, 0, w, h);
    const stride = Math.max(1, Math.floor(Math.min(w, h) / 64));
    let sampled = 0;
    let visible = 0;
    for (let y = 0; y < h; y += stride) {
        for (let x = 0; x < w; x += stride) {
            const idx = ((y * w) + x) * 4;
            sampled += 1;
            if (data[idx + 3] > 8 && (data[idx] < 248 || data[idx + 1] < 248 || data[idx + 2] < 248)) visible += 1;
        }
    }
    return sampled > 0 ? visible / sampled : 0;
}

export async function renderPageCanvas(pdfjsPage, viewport) {
    let best = null;
    let lastError = null;
    for (const useCanvasFactory of [false, true]) {
        try {
            const canvas = await renderPageCanvasAttempt(pdfjsPage, viewport, useCanvasFactory);
            const visibleRatio = canvasVisibleRatioFast(canvas);
            if (!best || visibleRatio > best.visibleRatio) {
                best = { canvas, visibleRatio, useCanvasFactory };
            }
            if (visibleRatio >= 0.002) {
                return canvas;
            }
        } catch (err) {
            lastError = err;
            const classified = classifyRenderFailure(err);
            debugRender('render-attempt-error', JSON.stringify({
                stage: 'renderPageCanvas',
                strategy: useCanvasFactory ? 'node_canvas_factory' : 'direct_canvas_context',
                error: classified.message,
                knownRuntimeIssue: classified.knownRuntimeIssue,
            }));
        }
    }
    if (best?.canvas) {
        return best.canvas;
    }
    throw lastError ?? new Error('Unable to render page canvas');
}

export function cropPlacementFromCanvas(fullCanvas, placement, maxImageDim) {
    const sx = Math.max(0, Math.floor(placement.x));
    const sy = Math.max(0, Math.floor(placement.yTop));
    const sw = Math.max(1, Math.min(fullCanvas.width - sx, Math.ceil(placement.w)));
    const sh = Math.max(1, Math.min(fullCanvas.height - sy, Math.ceil(placement.h)));
    const crop = createCanvas(sw, sh);
    fillCanvasWhite(crop);
    crop.getContext('2d').drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return scaleCanvas(crop, maxImageDim);
}

function imgDataToCanvas(imgData) {
    const { width, height, data, kind } = imgData;
    if (!width || !height || !data) {
        throw new Error('Decoded image object is missing width, height, or pixel data');
    }
    const canvas = createCanvas(width, height);
    const ctx = fillCanvasWhite(canvas);
    const raw = data instanceof Uint8ClampedArray || data instanceof Uint8Array
        ? data
        : new Uint8Array(data.buffer ?? data);
    let rgba;
    if (!kind || kind === 3) {
        if (raw.length !== width * height * 4) {
            throw new Error(`Unexpected RGBA image length ${raw.length} for ${width}x${height}`);
        }
        rgba = raw instanceof Uint8ClampedArray ? raw : new Uint8ClampedArray(raw);
    } else if (kind === 2) {
        if (raw.length !== width * height * 3) {
            throw new Error(`Unexpected RGB image length ${raw.length} for ${width}x${height}`);
        }
        rgba = new Uint8ClampedArray(width * height * 4);
        for (let idx = 0; idx < width * height; idx += 1) {
            rgba[idx * 4] = raw[idx * 3];
            rgba[idx * 4 + 1] = raw[idx * 3 + 1];
            rgba[idx * 4 + 2] = raw[idx * 3 + 2];
            rgba[idx * 4 + 3] = 255;
        }
    } else if (kind === 1) {
        const bytesPerRow = (width + 7) >> 3;
        if (raw.length < bytesPerRow * height) {
            throw new Error(`Unexpected bitonal image length ${raw.length} for ${width}x${height}`);
        }
        rgba = new Uint8ClampedArray(width * height * 4);
        for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
                const byte = raw[y * bytesPerRow + (x >> 3)];
                const v = ((byte >> (7 - (x & 7))) & 1) ? 255 : 0;
                const j = (y * width + x) * 4;
                rgba[j] = rgba[j + 1] = rgba[j + 2] = v;
                rgba[j + 3] = 255;
            }
        }
    } else {
        throw new Error(`Unsupported pdf.js image kind: ${kind}`);
    }
    ctx.putImageData(new globalThis.ImageData(rgba, width, height), 0, 0);
    return canvas;
}

function resolveObjAsync(objs, name, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (fn, value) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            fn(value);
        };
        const timer = setTimeout(() => finish(reject, new Error(`Timed out resolving image object ${name}`)), timeoutMs);
        try {
            const direct = objs.get?.(name);
            if (direct !== undefined) {
                finish(resolve, direct);
                return;
            }
        } catch {
        }
        try {
            objs.get(name, (value) => finish(resolve, value));
        } catch (err) {
            finish(reject, err);
        }
    });
}

function resolveObjSync(objs, name) {
    try {
        const direct = objs?.get?.(name);
        return direct === undefined ? null : direct;
    } catch {
        return null;
    }
}

function getResolvedImageObject(pdfjsPage, name) {
    return resolveObjSync(pdfjsPage.objs, name) ?? resolveObjSync(pdfjsPage.commonObjs, name);
}

async function renderResolvedObjectImage(imgData, name, targetDim, context = {}, extractionMethod = 'direct_object_fallback') {
    if (!(imgData?.data instanceof Uint8ClampedArray || imgData?.data instanceof Uint8Array)) {
        throw new Error(`Direct image object ${name} did not expose raw pixel data`);
    }
    const canvas = scaleCanvas(imgDataToCanvas(imgData), targetDim);
    const encoded = await encodeCanvasWithDiagnostics(canvas, 'crop', {
        stage: extractionMethod,
        imageName: name,
        ...context,
    }, 'png');
    if (!encoded.ok) {
        throw new Error(encoded.reason ?? 'Direct image extraction produced a blank canvas');
    }
    return {
        data: encoded.data,
        mimeType: encoded.mimeType,
        hashBits: imageHashBits(canvas),
        error: null,
        extractionMethod,
    };
}

async function renderResolvedObjectImageWithTrust(imgData, name, targetDim, placement, plan, viewport, context = {}, extractionMethod = 'direct_object_primary') {
    if (!(imgData?.data instanceof Uint8ClampedArray || imgData?.data instanceof Uint8Array)) {
        throw new Error(`Direct image object ${name} did not expose raw pixel data`);
    }
    const canvas = scaleCanvas(imgDataToCanvas(imgData), targetDim);
    const encoded = await encodeCanvasWithDiagnostics(canvas, 'crop', {
        stage: extractionMethod,
        imageName: name,
        ...context,
    });
    const directMetrics = encoded.metrics;
    const trustContext = buildDirectPlacementContext(placement, plan, viewport);
    const trust = shouldAcceptDirectObject({
        kind: imgData.kind ?? null,
        width: directMetrics.width || canvas.width || imgData.width || 0,
        height: directMetrics.height || canvas.height || imgData.height || 0,
        metrics: directMetrics,
        placement,
        context: trustContext,
    });
    return {
        data: encoded.data,
        mimeType: encoded.mimeType,
        hashBits: imageHashBits(canvas),
        error: null,
        extractionMethod,
        renderDebug: {
            attemptedDirectPrimary: extractionMethod === 'direct_object_primary',
            directPrimaryAccepted: trust.accepted,
            directPrimaryRejectedReasons: trust.reasons,
            directPrimaryMetrics: {
                width: directMetrics.width,
                height: directMetrics.height,
                encodedBytes: directMetrics.encodedBytes,
                pngBytes: directMetrics.pngBytes,
                visibleRatio: directMetrics.visibleRatio,
                opaqueRatio: directMetrics.opaqueRatio,
                kind: imgData.kind ?? null,
                regionKind: trustContext.regionKind,
                captionLength: trustContext.captionLength,
                placementAreaRatio: trustContext.placementAreaRatio,
                footerBandRatio: trustContext.footerBandRatio,
            },
        },
    };
}

function isSyntheticInlineName(name) {
    return typeof name === 'string' && /^(?:inline|repeat)-\d+$/.test(name);
}

async function renderDirectObjectImage(pdfjsPage, name, targetDim, context = {}) {
    if (isSyntheticInlineName(name)) {
        throw new Error(`Synthetic inline image ${name} is not stored in page objs`);
    }
    let directError = null;
    let imgData = null;
    try {
        imgData = await resolveObjAsync(pdfjsPage.objs, name);
    } catch (err) {
        directError = err;
    }
    if (!imgData) {
        try {
            imgData = await resolveObjAsync(pdfjsPage.commonObjs, name);
        } catch (err) {
            if (!directError) {
                directError = err;
            }
        }
    }
    if (!imgData) {
        throw directError ?? new Error(`Direct image object ${name} did not expose raw pixel data`);
    }
    return renderResolvedObjectImage(imgData, name, targetDim, context, 'direct_object_fallback');
}

async function renderDirectObjectImagePrimary(pdfjsPage, name, targetDim, placement, plan, viewport, context = {}) {
    debugRender('direct-object-primary-start', JSON.stringify({
        stage: 'direct-object-primary',
        imageName: name,
        ...context,
    }));
    const resolved = getResolvedImageObject(pdfjsPage, name);
    if (!resolved) {
        throw new Error(`Direct image object ${name} was not pre-resolved`);
    }
    return renderResolvedObjectImageWithTrust(resolved, name, targetDim, placement, plan, viewport, context, 'direct_object_primary');
}

async function renderDirectObjectImageAfterRender(pdfjsPage, name, targetDim, placement, plan, viewport, context = {}) {
    if (isSyntheticInlineName(name)) {
        throw new Error(`Synthetic inline image ${name} is not stored in page objs`);
    }
    debugRender('direct-object-after-render-start', JSON.stringify({
        stage: 'direct-object-after-render',
        imageName: name,
        ...context,
    }));
    let resolved = getResolvedImageObject(pdfjsPage, name);
    if (!resolved) {
        try {
            resolved = await resolveObjAsync(pdfjsPage.objs, name, 250);
        } catch {
        }
    }
    if (!resolved) {
        try {
            resolved = await resolveObjAsync(pdfjsPage.commonObjs, name, 250);
        } catch {
        }
    }
    if (!resolved) {
        throw new Error(`Direct image object ${name} was still unavailable after page render`);
    }
    return renderResolvedObjectImageWithTrust(resolved, name, targetDim, placement, plan, viewport, context, 'direct_object_primary');
}

export function imageHashBits(canvas) {
    const sample = scaleCanvas(canvas, 9);
    const ctx = sample.getContext('2d');
    const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
    const gray = [];
    for (let idx = 0; idx < data.length; idx += 4) {
        gray.push((data[idx] * 0.299) + (data[idx + 1] * 0.587) + (data[idx + 2] * 0.114));
    }
    let bits = '';
    for (let y = 0; y < sample.height; y += 1) {
        for (let x = 0; x < sample.width - 1; x += 1) {
            const left = gray[(y * sample.width) + x];
            const right = gray[(y * sample.width) + x + 1];
            bits += left > right ? '1' : '0';
        }
    }
    return bits;
}

export function hashMatchScore(a, b) {
    if (!a || !b || a.length !== b.length) {
        return 0;
    }
    let matches = 0;
    for (let idx = 0; idx < a.length; idx += 1) {
        if (a[idx] === b[idx]) {
            matches += 1;
        }
    }
    return (matches / a.length) * 100;
}

export async function renderPageImages(pdfjsPage, viewport, placements, imagePlans, maxImageDim, context = {}, options = {}) {
    const { renderPageCanvasOverride = null } = options;
    const result = new Map();
    if (placements.size === 0) {
        return result;
    }
    if (!createCanvas) {
        for (const name of placements.keys()) {
            result.set(name, {
                data: null,
                mimeType: null,
                error: 'Canvas unavailable; install @napi-rs/canvas-win32-x64-msvc@0.1.97',
                extractionMethod: 'failed',
            });
        }
        return result;
    }
    const directFallbackCache = new Map();
    let fullCanvas = null;
    let fullCanvasFailure = null;
    for (const [name, placement] of placements) {
        try {
            const plan = imagePlans?.get(name);
            const targetDim = plan?.targetMaxDim ?? maxImageDim;
            const sourceName = placement.sourceName ?? name;
            let directPrimaryError = null;
            try {
                const directPrimary = await renderDirectObjectImagePrimary(
                    pdfjsPage,
                    sourceName,
                    targetDim,
                    placement,
                    plan,
                    viewport,
                    {
                        imageName: name,
                        bbox: placement,
                        ...context,
                    },
                );
                if (directPrimary.renderDebug?.directPrimaryAccepted === false) {
                    throw new Error(`Direct image object ${sourceName} rejected: ${directPrimary.renderDebug.directPrimaryRejectedReasons.join(',')}`);
                }
                debugRender('direct-object-primary-success', JSON.stringify({
                    stage: 'direct-object-primary',
                    imageName: name,
                    sourceName,
                    extractionMethod: directPrimary.extractionMethod,
                    ...context,
                }));
                result.set(name, directPrimary);
                continue;
            } catch (err) {
                directPrimaryError = err;
                const classified = classifyRenderFailure(err);
                debugRender('direct-object-primary-failure', JSON.stringify({
                    stage: 'direct-object-primary',
                    imageName: name,
                    sourceName,
                    error: classified.message,
                    knownRuntimeIssue: classified.knownRuntimeIssue,
                    ...context,
                }));
            }

            if (!fullCanvas && !fullCanvasFailure) {
                try {
                    debugRender('render-page-images-start', JSON.stringify({
                        stage: 'renderPageImages',
                        placements: placements.size,
                        ...context,
                    }));
                    fullCanvas = renderPageCanvasOverride ? await renderPageCanvasOverride() : await renderPageCanvas(pdfjsPage, viewport);
                } catch (err) {
                    fullCanvasFailure = err;
                }
            }

            if (!fullCanvas) {
                const classified = classifyRenderFailure(fullCanvasFailure ?? directPrimaryError);
                result.set(name, {
                    data: null,
                    mimeType: null,
                    error: `Extract error: ${classified.userMessage}`,
                    extractionMethod: 'failed',
                });
                continue;
            }

            if (directPrimaryError) {
                let directAfterRenderRejected = null;
                try {
                    const directAfterRender = await renderDirectObjectImageAfterRender(
                        pdfjsPage,
                        sourceName,
                        targetDim,
                        placement,
                        plan,
                        viewport,
                        {
                            imageName: name,
                            bbox: placement,
                            ...context,
                        },
                    );
                    if (directAfterRender.renderDebug?.directPrimaryAccepted === false) {
                        directAfterRenderRejected = directAfterRender;
                        throw new Error(`Direct image object ${sourceName} rejected after render: ${directAfterRender.renderDebug.directPrimaryRejectedReasons.join(',')}`);
                    }
                    debugRender('direct-object-after-render-success', JSON.stringify({
                        stage: 'direct-object-after-render',
                        imageName: name,
                        sourceName,
                        extractionMethod: directAfterRender.extractionMethod,
                        ...context,
                    }));
                    result.set(name, directAfterRender);
                    continue;
                } catch (err) {
                    const classified = classifyRenderFailure(err);
                    debugRender('direct-object-after-render-failure', JSON.stringify({
                        stage: 'direct-object-after-render',
                        imageName: name,
                        sourceName,
                        error: classified.message,
                        knownRuntimeIssue: classified.knownRuntimeIssue,
                        ...context,
                    }));
                    if (directAfterRenderRejected?.renderDebug?.directPrimaryRejectedReasons
                        && isSnippetLikeDirectRejection(directAfterRenderRejected.renderDebug.directPrimaryRejectedReasons)) {
                        result.set(name, {
                            data: null,
                            mimeType: null,
                            error: 'Extract error: Direct PDF image object did not resemble a standalone image',
                            extractionMethod: 'failed',
                            renderDebug: directAfterRenderRejected.renderDebug,
                        });
                        continue;
                    }
                }
            }

            debugRender('screenshot-fallback-start', JSON.stringify({
                stage: 'screenshot-fallback',
                imageName: name,
                sourceName,
                reason: directPrimaryError?.message ?? 'direct-object-primary-unavailable',
                ...context,
            }));
            const renderedCanvas = cropPlacementFromCanvas(fullCanvas, placement, targetDim);
            const encodedCrop = await encodeCanvasWithDiagnostics(renderedCanvas, 'crop', {
                stage: 'screenshot-crop',
                imageName: name,
                bbox: placement,
                ...context,
            }, 'jpeg');
            if (encodedCrop.ok) {
                result.set(name, {
                    data: encodedCrop.data,
                    mimeType: encodedCrop.mimeType,
                    hashBits: imageHashBits(renderedCanvas),
                    error: null,
                    extractionMethod: 'screenshot_crop',
                    renderDebug: {
                        attemptedDirectPrimary: true,
                        directPrimaryAccepted: false,
                        directPrimaryRejectedReasons: directPrimaryError ? [directPrimaryError.message] : [],
                        directPrimaryMetrics: null,
                    },
                });
                continue;
            }
            debugRender('crop-fallback', JSON.stringify({
                imageName: name,
                bbox: placement,
                reason: encodedCrop.reason,
                ...context,
            }));
            const cacheKey = `${sourceName}:${targetDim ?? 'default'}`;
            let direct = directFallbackCache.get(cacheKey);
            if (!direct) {
                const resolved = getResolvedImageObject(pdfjsPage, sourceName);
                direct = resolved
                    ? await renderResolvedObjectImageWithTrust(resolved, sourceName, targetDim, placement, plan, viewport, {
                        imageName: name,
                        bbox: placement,
                        ...context,
                    }, 'direct_object_fallback')
                    : await renderDirectObjectImage(pdfjsPage, sourceName, targetDim, {
                        imageName: name,
                        bbox: placement,
                        ...context,
                    });
                directFallbackCache.set(cacheKey, direct);
            }
            result.set(name, directPrimaryError
                ? {
                    ...direct,
                    renderDebug: {
                        attemptedDirectPrimary: true,
                        directPrimaryAccepted: false,
                        directPrimaryRejectedReasons: [directPrimaryError.message],
                        directPrimaryMetrics: direct.renderDebug?.directPrimaryMetrics ?? null,
                    },
                }
                : direct);
        } catch (err) {
            const classified = classifyRenderFailure(err);
            result.set(name, {
                data: null,
                mimeType: null,
                error: `Extract error: ${classified.userMessage}`,
                extractionMethod: 'failed',
                renderDebug: {
                    attemptedDirectPrimary: true,
                    directPrimaryAccepted: false,
                    directPrimaryRejectedReasons: [classified.message],
                    directPrimaryMetrics: null,
                },
            });
        }
    }
    return result;
}

export async function encodePageImage(canvas, context = {}) {
    return encodeCanvasWithDiagnostics(canvas, 'page', context, 'png');
}

function compoundRowBands(path, matrix, minimumWidth) {
    // PDF.js packs a rectangle as moveTo, three lineTo commands, and closePath.
    const [a, b, c, d] = matrix;
    if (path.length % 13 || path.length > 8192 || (a && b) || (c && d)) return null;
    let count = 0;
    for (let index = 0; index < path.length; index += 13) {
        const [, x0, y0, , x1, y1, , x2, y2, , x3, y3] = path.subarray(index, index + 13);
        if (path[index] !== 0 || path[index + 3] !== 1 || path[index + 6] !== 1 || path[index + 9] !== 1 || path[index + 12] !== 4
            || !((x0 === x1 && y1 === y2 && x2 === x3 && y3 === y0) || (y0 === y1 && x1 === x2 && y2 === y3 && x3 === x0))) return null;
        const width = Math.abs(a * (x2 - x0) + c * (y2 - y0));
        const height = Math.abs(b * (x2 - x0) + d * (y2 - y0));
        if (width >= minimumWidth && height >= 4 && height <= 40 && ++count === 4) break;
    }
    return count;
}

export async function getImagePlacements(pdfjsPage, viewport) {
    const placements = new Map();
    let ops;
    try {
        ops = await pdfjsPage.getOperatorList();
    } catch {
        return {
            placements,
            visualSignals: {
                rasterCount: 0,
                rasterCoverage: { value: 0, precision: 'exact' },
                vectorPaintCount: null,
                vectorCoverage: { value: null, precision: 'unknown' },
                vectorBounds: [],
                uncertain: true,
                warnings: ['operator_list_unavailable'],
            },
        };
    }
    const stack = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    let fillColor = null;
    let pathBounds = null;
    let pathData = null;
    let pathUncertain = false;
    const vectorBounds = [];
    let vectorPaintCount = 0;
    let rowBands = 0;
    let wideCompoundFill = false;
    let uncertain = false;
    const warnings = [];
    const pageArea = Math.max(1, viewport.width * viewport.height);
    const paintOps = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    const fillOps = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    const imageOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
    function currentPlacement(sourceName) {
        const box = normalizeBBox(transformUnitRect(multiplyTransform(viewport.transform, ctm)), viewport.width, viewport.height);
        if (!box) return;
        const drawIndex = placements.size;
        const placementId = `${sourceName}#${drawIndex}`;
        placements.set(placementId, { x: box.x, yTop: box.y, w: box.width, h: box.height, bbox: box, sourceName, placementId });
    }
    function recordVector(op) {
        if (!pathBounds) {
            vectorPaintCount += 1;
            uncertain = true;
            pathUncertain = true;
            return;
        }
        const ratio = (pathBounds.width * pathBounds.height) / pageArea;
        const nearWhite = fillColor && fillColor.every(value => value >= 0.97);
        if (nearWhite && ratio >= 0.95) return;
        vectorPaintCount += 1;
        if (vectorBounds.length < 2048) {
            vectorBounds.push({ ...pathBounds, precision: pathUncertain ? 'unknown' : 'approximate' });
        }
        if (pathBounds.width >= viewport.width / 3 && fillOps.has(op)) {
            if (pathBounds.height >= 4 && pathBounds.height <= 40) rowBands += 1;
            // PDF.js can report one outer box for several filled rectangles.
            if (pathData?.length >= 40 && rowBands < 4 && !wideCompoundFill) {
                const compoundBands = compoundRowBands(pathData, multiplyTransform(viewport.transform, ctm), viewport.width / 3);
                if (compoundBands === null) wideCompoundFill = true;
                else rowBands += compoundBands;
            }
        }
    }
    for (let idx = 0; idx < ops.fnArray.length; idx += 1) {
        const fn = ops.fnArray[idx];
        const args = ops.argsArray[idx];
        if (fn === OPS.save) {
            stack.push({ ctm: [...ctm], fillColor });
        } else if (fn === OPS.restore) {
            if (stack.length) {
                const restored = stack.pop();
                ctm = restored.ctm;
                fillColor = restored.fillColor;
            }
        } else if (fn === OPS.transform) {
            ctm = multiplyTransform(ctm, args);
        } else if (fn === OPS.setFillGray) {
            const g = Number(args?.[0]);
            if (Number.isFinite(g)) fillColor = [g, g, g];
        } else if (fn === OPS.setFillCMYKColor) {
            const c = Number(args?.[0]) || 0;
            const m = Number(args?.[1]) || 0;
            const y = Number(args?.[2]) || 0;
            const k = Number(args?.[3]) || 0;
            fillColor = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
        } else if (fn === OPS.setFillRGBColor) {
            if (typeof args?.[0] === 'string' && /^#[a-f0-9]{6}$/i.test(args[0])) {
                fillColor = [1, 3, 5].map(index => Number.parseInt(args[0].slice(index, index + 2), 16) / 255);
            } else {
                const values = Array.from(args || []).map(Number);
                const scale = Math.max(...values) > 1 ? 255 : 1;
                fillColor = values.slice(0, 3).map(value => value / scale);
            }
        } else if (imageOps.has(fn)) {
            currentPlacement(typeof args?.[0] === 'string' ? args[0] : `inline-${idx}`);
        } else if (fn === OPS.paintImageXObjectRepeat) {
            const sourceName = typeof args?.[0] === 'string' ? args[0] : `repeat-${idx}`;
            const positions = Array.isArray(args?.[3]) || ArrayBuffer.isView(args?.[3]) ? Array.from(args[3]) : [];
            if (!positions.length) {
                currentPlacement(sourceName);
                uncertain = true;
            } else {
                for (let pos = 0; pos + 1 < positions.length; pos += 2) {
                    const saved = ctm;
                    ctm = multiplyTransform(ctm, [args[1] || 1, 0, 0, args[2] || 1, positions[pos], positions[pos + 1]]);
                    currentPlacement(sourceName);
                    ctm = saved;
                }
            }
        } else if (fn === OPS.constructPath) {
            const rawBounds = Array.isArray(args?.[2]) || ArrayBuffer.isView(args?.[2]) ? Array.from(args[2]) : null;
            pathData = ArrayBuffer.isView(args?.[1]?.[0]) ? args[1][0] : null;
            if (rawBounds?.length >= 4 && rawBounds.slice(0, 4).every(Number.isFinite)) {
                const matrix = multiplyTransform(viewport.transform, ctm);
                const minX = rawBounds[0] === rawBounds[2] ? rawBounds[0] - 0.5 : rawBounds[0];
                const maxX = rawBounds[0] === rawBounds[2] ? rawBounds[2] + 0.5 : rawBounds[2];
                const minY = rawBounds[1] === rawBounds[3] ? rawBounds[1] - 0.5 : rawBounds[1];
                const maxY = rawBounds[1] === rawBounds[3] ? rawBounds[3] + 0.5 : rawBounds[3];
                pathBounds = normalizeBBox(bboxFromPoints([
                    transformPoint(matrix, minX, minY),
                    transformPoint(matrix, minX, maxY),
                    transformPoint(matrix, maxX, minY),
                    transformPoint(matrix, maxX, maxY),
                ]), viewport.width, viewport.height);
                pathUncertain = false;
            } else {
                pathBounds = null;
                pathUncertain = true;
            }
            if (paintOps.has(args?.[0])) {
                recordVector(args[0]);
                pathBounds = null;
                pathUncertain = false;
            }
        } else if (paintOps.has(fn)) {
            recordVector(fn);
            pathBounds = null;
            pathUncertain = false;
        } else if (fn === OPS.shadingFill) {
            vectorPaintCount += 1;
            uncertain = true;
            warnings.push('vector_shading_bounds_unknown');
        } else if (fn === OPS.paintFormXObjectBegin || fn === OPS.paintFormXObjectEnd) {
            uncertain = true;
        } else if (fn === OPS.clip || fn === OPS.eoClip || fn === OPS.endPath) {
            pathBounds = null;
            pathUncertain = false;
        }
    }
    const exactUnionCoverage = boxes => {
        if (!boxes.length) return 0;
        const clamped = [];
        const xs = [];
        for (const box of boxes) {
            if (!box) continue;
            const x0 = Math.max(0, Math.min(viewport.width, box.x));
            const x1 = Math.max(0, Math.min(viewport.width, box.x + box.width));
            const y0 = Math.max(0, Math.min(viewport.height, box.y));
            const y1 = Math.max(0, Math.min(viewport.height, box.y + box.height));
            if (x1 <= x0 || y1 <= y0) continue;
            clamped.push({ x0, x1, y0, y1 });
            xs.push(x0, x1);
        }
        if (!clamped.length) return 0;
        xs.sort((a, b) => a - b);
        let unionArea = 0;
        for (let i = 0; i < xs.length - 1; i += 1) {
            const dx = xs[i + 1] - xs[i];
            if (dx <= 1e-6) continue;
            const midX = (xs[i] + xs[i + 1]) / 2;
            const yIntervals = [];
            for (const rect of clamped) {
                if (rect.x0 <= midX && rect.x1 >= midX) yIntervals.push([rect.y0, rect.y1]);
            }
            if (!yIntervals.length) continue;
            yIntervals.sort((a, b) => a[0] - b[0]);
            let curStart = yIntervals[0][0];
            let curEnd = yIntervals[0][1];
            let coveredY = 0;
            for (let j = 1; j < yIntervals.length; j += 1) {
                if (yIntervals[j][0] <= curEnd) {
                    curEnd = Math.max(curEnd, yIntervals[j][1]);
                } else {
                    coveredY += curEnd - curStart;
                    curStart = yIntervals[j][0];
                    curEnd = yIntervals[j][1];
                }
            }
            coveredY += curEnd - curStart;
            unionArea += dx * coveredY;
        }
        return Math.min(1, unionArea / pageArea);
    };
    const gridCoverage = boxes => {
        if (!boxes.length) return 0;
        if (boxes.length <= 128) return exactUnionCoverage(boxes);
        const N = 32;
        const grid = new Uint8Array(N * N);
        let filled = 0;
        for (const box of boxes) {
            if (!box) continue;
            const c0 = Math.max(0, Math.min(N - 1, Math.floor((box.x / viewport.width) * N)));
            const c1 = Math.max(0, Math.min(N - 1, Math.ceil(((box.x + box.width) / viewport.width) * N) - 1));
            const r0 = Math.max(0, Math.min(N - 1, Math.floor((box.y / viewport.height) * N)));
            const r1 = Math.max(0, Math.min(N - 1, Math.ceil(((box.y + box.height) / viewport.height) * N) - 1));
            for (let r = r0; r <= r1; r += 1) {
                for (let c = c0; c <= c1; c += 1) {
                    const idx = r * N + c;
                    if (!grid[idx]) {
                        grid[idx] = 1;
                        filled += 1;
                    }
                }
            }
        }
        return Math.min(1, filled / (N * N));
    };
    const rasterBoxes = [...placements.values()].map(value => value.bbox).filter(Boolean);
    const rasterCov = rasterBoxes.length === 1
        ? Math.min(1, (rasterBoxes[0].width * rasterBoxes[0].height) / pageArea)
        : gridCoverage(rasterBoxes);
    const vectorUnion = unionBBoxes(vectorBounds, viewport.width, viewport.height);
    return {
        placements,
        mayHaveRowBands: rowBands >= 4 || wideCompoundFill,
        visualSignals: {
            rasterCount: placements.size,
            rasterCoverage: { value: rasterCov, precision: 'approximate' },
            vectorPaintCount,
            vectorCoverage: vectorUnion
                ? { value: Math.min(1, vectorUnion.width * vectorUnion.height / pageArea), precision: uncertain ? 'approximate' : 'approximate' }
                : { value: vectorPaintCount > 0 ? null : 0, precision: vectorPaintCount > 0 ? 'unknown' : 'exact' },
            vectorBounds,
            uncertain,
            warnings: [...new Set(warnings)],
        },
    };
}

export async function inspectCanvasForDebug(canvas, kind, context = {}) {
    const encoded = await encodeCanvasWithDiagnostics(canvas, kind, context);
    return {
        ...encoded.metrics,
        suspicious: !encoded.ok,
        reason: encoded.reason,
    };
}
