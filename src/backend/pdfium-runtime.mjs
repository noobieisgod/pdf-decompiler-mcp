import { PDFiumLibrary } from '@hyzyla/pdfium';
import { createCanvas } from '../pdf/canvas.mjs';

const FPDF_BITMAP_BGRA = 4;
const FPDF_ANNOT = 0x01;
const FPDF_REVERSE_BYTE_ORDER = 0x10;
const WHITE_RGBA = 0xFFFFFFFF;

let libraryPromise = null;

async function getPdfiumLibrary() {
    if (!libraryPromise) {
        libraryPromise = PDFiumLibrary.init().catch(error => {
            libraryPromise = null;
            throw error;
        });
    }
    return libraryPromise;
}

function readPageOriginalSize(page) {
    const size = typeof page.getOriginalSize === 'function'
        ? page.getOriginalSize()
        : page.getSize({ scale: 1 });
    return {
        width: Math.max(1, Number(size?.originalWidth ?? size?.width ?? 612)),
        height: Math.max(1, Number(size?.originalHeight ?? size?.height ?? 792)),
    };
}

export async function openPdfiumDocument(pdfBytes) {
    const lib = await getPdfiumLibrary();
    const bytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
    const doc = await lib.loadDocument(bytes);
    return {
        doc,
        getPageCount() {
            return doc.getPageCount();
        },
        getPageSize(pageNumber) {
            const count = doc.getPageCount();
            if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > count) {
                throw new Error(`Invalid PDF page number ${pageNumber} (1..${count}).`);
            }
            const page = doc.getPage(pageNumber - 1);
            try {
                if (!page?.pageIdx) throw new Error(`Failed to load PDFium page ${pageNumber}.`);
                return readPageOriginalSize(page);
            } finally {
                page.close?.();
            }
        },
        destroy() {
            doc.destroy();
        },
    };
}

function renderBitmapRegion(page, fullWidth, fullHeight, startX, startY, outWidth, outHeight) {
    if (typeof createCanvas !== 'function') {
        throw new Error('@napi-rs/canvas is required for page rasterization.');
    }
    const module = page.module;
    const pageIdx = page.pageIdx;
    const buffSize = outWidth * outHeight * 4;
    const ptr = module.wasmExports.malloc(buffSize);
    if (!ptr) throw new Error('PDFium failed to allocate memory for bitmap.');
    let bitmap = 0;
    try {
        bitmap = module._FPDFBitmap_CreateEx(outWidth, outHeight, FPDF_BITMAP_BGRA, ptr, outWidth * 4);
        if (!bitmap) throw new Error('PDFium failed to create bitmap handle.');
        module._FPDFBitmap_FillRect(bitmap, 0, 0, outWidth, outHeight, WHITE_RGBA);
        // Omit LCD_TEXT subpixel fringing so OCR and text crops get crisp neutral antialiasing.
        const flags = FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER;
        module._FPDF_RenderPageBitmap(
            bitmap,
            pageIdx,
            startX,
            startY,
            fullWidth,
            fullHeight,
            0,
            flags,
        );
        const canvas = createCanvas(outWidth, outHeight);
        const ctx = canvas.getContext('2d');
        const imageData = ctx.createImageData(outWidth, outHeight);
        imageData.data.set(module.HEAPU8.subarray(ptr, ptr + buffSize));
        ctx.putImageData(imageData, 0, 0);
        return canvas;
    } finally {
        if (bitmap) module._FPDFBitmap_Destroy(bitmap);
        module.wasmExports.free(ptr);
    }
}

export async function renderPdfiumPageToCanvas(documentWrapper, pageNumber, viewport = null, clip = null) {
    const doc = documentWrapper.doc || documentWrapper;
    const count = doc.getPageCount();
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > count) {
        throw new Error(`Invalid PDF page number ${pageNumber} (1..${count}).`);
    }
    const page = doc.getPage(pageNumber - 1);
    try {
        if (!page?.pageIdx) throw new Error(`Failed to load PDFium page ${pageNumber}.`);
        const { width: baseWidth, height: baseHeight } = readPageOriginalSize(page);
        const targetWidth = Math.max(1, Math.round(viewport?.width ?? baseWidth));
        const targetHeight = Math.max(1, Math.round(viewport?.height ?? baseHeight));
        const scaleX = targetWidth / baseWidth;
        const scaleY = targetHeight / baseHeight;

        if (clip && Number.isFinite(clip.width) && Number.isFinite(clip.height)) {
            const cx = Math.max(0, Math.min(baseWidth, Number(clip.x || 0)));
            const cy = Math.max(0, Math.min(baseHeight, Number(clip.y || 0)));
            const cw = Math.max(1, Math.min(baseWidth - cx, Number(clip.width)));
            const ch = Math.max(1, Math.min(baseHeight - cy, Number(clip.height)));
            const outW = Math.max(1, Math.round(cw * scaleX));
            const outH = Math.max(1, Math.round(ch * scaleY));
            return renderBitmapRegion(page, targetWidth, targetHeight, -Math.round(cx * scaleX), -Math.round(cy * scaleY), outW, outH);
        }

        return renderBitmapRegion(page, targetWidth, targetHeight, 0, 0, targetWidth, targetHeight);
    } finally {
        page.close?.();
    }
}
