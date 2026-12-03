import { openPdfjsDocumentBackend } from './pdfjs-backend.mjs';
import { openPdfiumDocument, renderPdfiumPageToCanvas } from './pdfium-runtime.mjs';
import { buildPdfjsVectorHelpers, extractPdfjsPageVectors, inspectPdfjsPageTextEncoding } from './pdfjs-vectors.mjs';

export async function openHybridDocumentBackend(pdfBytes) {
    const pdfjsBackend = await openPdfjsDocumentBackend(pdfBytes);
    let pdfiumDocPromise = null;
    const getPdfiumDoc = () => {
        if (!pdfiumDocPromise) pdfiumDocPromise = openPdfiumDocument(pdfBytes);
        return pdfiumDocPromise;
    };
    return {
        name: 'hybrid',
        capabilities: {
            ...pdfjsBackend.capabilities,
            metadataBackend: 'pdfjs',
            outlineBackend: 'pdfjs',
            pageRasterBackend: 'pdfium',
        },
        getTotalPages() {
            return pdfjsBackend.getTotalPages();
        },
        async getMetadata() {
            return pdfjsBackend.getMetadata();
        },
        async getOutline() {
            return pdfjsBackend.getOutline();
        },
        async loadPageData(pageNum) {
            const pageData = await pdfjsBackend.loadPageData(pageNum);
            let vectorsLoaded = false;
            let vectorsPromise = null;
            let helpers = buildPdfjsVectorHelpers(null, pageData.rawItems);
            const ensurePageVectors = async () => {
                if (vectorsLoaded) return helpers;
                if (!vectorsPromise) {
                    vectorsPromise = extractPdfjsPageVectors(pageData.pdfjsPage, pageData.viewport)
                        .then(vectors => {
                            helpers = buildPdfjsVectorHelpers(vectors, pageData.rawItems);
                            vectorsLoaded = true;
                            return helpers;
                        })
                        .catch(() => {
                            vectorsLoaded = true;
                            return helpers;
                        });
                }
                return vectorsPromise;
            };
            const readTableEvidence = selectBands => helpers.readTableEvidence(selectBands);
            const withPageVectors = handler => helpers.withPageVectors(handler);
            let rasterPromise = null;
            return {
                ...pageData,
                textEncoding: inspectPdfjsPageTextEncoding(pageData.rawItems),
                ensurePageVectors,
                readTableEvidence,
                withPageVectors,
                renderPageCanvas: async (scale = 1, clip = null) => {
                    const doc = await getPdfiumDoc();
                    if (scale !== 1 || clip) {
                        const { width, height } = pageData.viewport;
                        return renderPdfiumPageToCanvas(doc, pageNum, { width: width * scale, height: height * scale }, clip);
                    }
                    if (!rasterPromise) {
                        rasterPromise = renderPdfiumPageToCanvas(doc, pageNum, pageData.viewport);
                    }
                    return rasterPromise;
                },
                pageRasterBackend: 'pdfium',
            };
        },
        async destroy() {
            await pdfjsBackend.destroy();
            if (pdfiumDocPromise) {
                const doc = await pdfiumDocPromise.catch(() => null);
                doc?.destroy?.();
                pdfiumDocPromise = null;
            }
        },
    };
}
