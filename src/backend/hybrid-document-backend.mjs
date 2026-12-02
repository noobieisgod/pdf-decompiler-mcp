import { openPdfjsDocumentBackend } from './pdfjs-backend.mjs';
import { getMupdfDocMetadata, getMupdfDocOutline, inspectMupdfPageTextEncoding, readMupdfTableEvidence, withMupdfPageVectors } from './mupdf-page-data.mjs';
import { openMupdfDocument, renderMupdfPageToCanvas } from './mupdf-runtime.mjs';

export async function openHybridDocumentBackend(pdfBytes) {
    const pdfjsBackend = await openPdfjsDocumentBackend(pdfBytes);
    let mupdfDoc = null;
    const getMupdfDoc = () => {
        if (!mupdfDoc) mupdfDoc = openMupdfDocument(pdfBytes);
        return mupdfDoc;
    };
    return {
        name: 'hybrid',
        capabilities: {
            ...pdfjsBackend.capabilities,
            metadataBackend: 'mupdf',
            outlineBackend: 'mupdf',
            pageRasterBackend: 'mupdf',
        },
        getTotalPages() {
            return pdfjsBackend.getTotalPages();
        },
        async getMetadata() {
            const [pdfjsMeta, mupdfMeta] = await Promise.all([
                pdfjsBackend.getMetadata(),
                Promise.resolve(mupdfDoc ? getMupdfDocMetadata(mupdfDoc) : null),
            ]);
            if (pdfjsMeta && mupdfMeta) return { ...pdfjsMeta, ...mupdfMeta };
            return mupdfMeta ?? pdfjsMeta;
        },
        async getOutline() {
            return (await pdfjsBackend.getOutline()) ?? (mupdfDoc ? getMupdfDocOutline(mupdfDoc) : null);
        },
        async loadPageData(pageNum) {
            const pageData = await pdfjsBackend.loadPageData(pageNum);
            let rasterPromise = null;
            return {
                ...pageData,
                textEncoding: inspectMupdfPageTextEncoding(getMupdfDoc(), pageNum),
                readTableEvidence: selectBands => readMupdfTableEvidence(getMupdfDoc(), pageNum, pageData.viewport, selectBands),
                withPageVectors: handler => withMupdfPageVectors(getMupdfDoc(), pageNum, pageData.viewport, handler),
                renderPageCanvas: async (scale = 1, clip = null) => {
                    const doc = getMupdfDoc();
                    if (scale !== 1 || clip) {
                        const { width, height } = pageData.viewport;
                        return renderMupdfPageToCanvas(doc, pageNum, { width: width * scale, height: height * scale }, clip);
                    }
                    if (!rasterPromise) {
                        rasterPromise = Promise.resolve(renderMupdfPageToCanvas(doc, pageNum, pageData.viewport));
                    }
                    return rasterPromise;
                },
                pageRasterBackend: 'mupdf',
            };
        },
        async destroy() {
            await pdfjsBackend.destroy();
            mupdfDoc?.destroy?.();
            mupdfDoc = null;
        },
    };
}
