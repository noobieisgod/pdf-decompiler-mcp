import { PDFiumLibrary } from '@hyzyla/pdfium';
import { createCanvas } from '../pdf/canvas.mjs';

function rgbaToCanvas(width, height, rgba) {
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    const imageData = ctx.createImageData(width, height);
    imageData.data.set(rgba);
    ctx.putImageData(imageData, 0, 0);
    return canvas;
}

const FPDF_BITMAP_BGRA = 4;
const FPDF_ANNOT = 0x01;
const FPDF_LCD_TEXT = 0x02;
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
            const page = doc.getPage(pageNumber - 1);
            const size = page.getSize({ scale: 1 });
            return {
                width: Math.max(1, size.originalWidth || size.width || 612),
                height: Math.max(1, size.originalHeight || size.height || 792),
            };
        },
        destroy() {
            doc.destroy();
        },
    };
}

function renderBitmapRegion(page, fullWidth, fullHeight, startX, startY, outWidth, outHeight) {
    const module = page.module;
    const pageIdx = page.pageIdx;
    const buffSize = outWidth * outHeight * 4;
    const ptr = module.wasmExports.malloc(buffSize);
    if (ptr === 0) throw new Error('PDFium failed to allocate memory for bitmap.');
    let bitmap = null;
    try {
        bitmap = module._FPDFBitmap_CreateEx(outWidth, outHeight, FPDF_BITMAP_BGRA, ptr, outWidth * 4);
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
        const rgba = new Uint8ClampedArray(module.HEAPU8.slice(ptr, ptr + buffSize));
        return rgbaToCanvas(outWidth, outHeight, rgba);
    } finally {
        if (bitmap !== null) module._FPDFBitmap_Destroy(bitmap);
        module.wasmExports.free(ptr);
    }
}

export async function renderPdfiumPageToCanvas(documentWrapper, pageNumber, viewport = null, clip = null) {
    const doc = documentWrapper.doc || documentWrapper;
    const page = doc.getPage(pageNumber - 1);
    const size = page.getSize({ scale: 1 });
    const baseWidth = Math.max(1, size.originalWidth || size.width || 612);
    const baseHeight = Math.max(1, size.originalHeight || size.height || 792);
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
}
