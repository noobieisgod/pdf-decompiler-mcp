import { openPdfjsDocumentBackend } from './pdfjs-backend.mjs';
import { getMupdfDocMetadata, getMupdfDocOutline, inspectMupdfPageTextEncoding, readMupdfTableEvidence, withMupdfPageVectors } from './mupdf-page-data.mjs';
import { openMupdfDocument, renderMupdfPageToCanvas } from './mupdf-runtime.mjs';

export async function openHybridDocumentBackend(pdfBytes) {
    const [pdfjsBackend, mupdfDoc] = await Promise.all([
        openPdfjsDocumentBackend(pdfBytes),
        Promise.resolve(openMupdfDocument(pdfBytes)),
    ]);
    return {
        name: 'hybrid',
        capabilities: {
            ...pdfjsBackend.capabilities,
            metadataBackend: 'mupdf',
            outlineBackend: 'mupdf',
            pageRasterBackend: 'mupdf',
        },
        getTotalPages() {
            return mupdfDoc.countPages();
        },
        async getMetadata() {
            return getMupdfDocMetadata(mupdfDoc) ?? pdfjsBackend.getMetadata();
        },
        async getOutline() {
            return getMupdfDocOutline(mupdfDoc) ?? pdfjsBackend.getOutline();
        },
        async loadPageData(pageNum) {
            const pageData = await pdfjsBackend.loadPageData(pageNum);
            let rasterPromise = null;
            return {
                ...pageData,
                textEncoding: inspectMupdfPageTextEncoding(mupdfDoc, pageNum),
                readTableEvidence: selectBands => readMupdfTableEvidence(mupdfDoc, pageNum, pageData.viewport, selectBands),
                withPageVectors: handler => withMupdfPageVectors(mupdfDoc, pageNum, pageData.viewport, handler),
                renderPageCanvas: async (scale = 1, clip = null) => {
                    if (scale !== 1 || clip) {
                        const { width, height } = pageData.viewport;
                        return renderMupdfPageToCanvas(mupdfDoc, pageNum, { width: width * scale, height: height * scale }, clip);
                    }
                    if (!rasterPromise) {
                        rasterPromise = Promise.resolve(renderMupdfPageToCanvas(mupdfDoc, pageNum, pageData.viewport));
                    }
                    return rasterPromise;
                },
                pageRasterBackend: 'mupdf',
            };
        },
        async destroy() {
            await pdfjsBackend.destroy();
            mupdfDoc.destroy?.();
        },
    };
}
