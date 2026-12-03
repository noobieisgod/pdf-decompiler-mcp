import { z } from 'zod/v4';
import { CANONICAL_FORMAT_VERSION, EXTRACTION_REVISION } from '../model/canonical.mjs';

export const DocumentIdSchema = z.string().regex(/^doc_[a-f0-9]{64}$/);
export const ExtractionFingerprintSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const SourceIdSchema = z.string().uuid();
const ResourceUriSchema = z.string().regex(/^pdf-decompiler:\/\//);
const PageInterval = z.object({ start: z.number().int().min(1).optional(), end: z.number().int().min(1).optional() });
export const BoundingBoxSchema = z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().positive(),
    height: z.number().finite().positive(),
});
const LegacyBoundingBoxSchema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()])
    .refine(([, , w, h]) => w > 0 && h > 0, 'Bounding box width and height must be positive');
const NullableBoundingBoxSchema = BoundingBoxSchema.nullable();

export const DocumentReference = {
    documentId: DocumentIdSchema.describe('Identifier derived from the exact PDF bytes.'),
    extractionFingerprint: ExtractionFingerprintSchema.describe('Exact extraction generation to resolve.'),
};

export const DocumentOrSourceReference = {
    documentId: DocumentIdSchema.optional().describe('Identifier derived from the exact PDF bytes. Optional when source is provided.'),
    extractionFingerprint: ExtractionFingerprintSchema.optional().describe('Exact extraction generation to resolve. Optional when source is provided.'),
    source: z.string().min(1).optional().describe('One-shot local path or HTTPS URL. Opens and reuses a session handle automatically when documentId is omitted.'),
};

const CitationRefSchema = z.object({
    pageId: z.string().regex(/^page:\d+$/),
    elementId: z.string().min(1),
    bbox: NullableBoundingBoxSchema,
});
export const CitationSchema = z.object({
    documentId: DocumentIdSchema,
    extractionFingerprint: ExtractionFingerprintSchema,
    ...CitationRefSchema.shape,
});

export const LinkDestinationSchema = z.object({
    kind: z.enum(['named', 'explicit', 'unresolved']),
    name: z.string().max(256).nullable(),
    page: z.number().int().positive().nullable(),
    x: z.number().finite().nullable(),
    y: z.number().finite().nullable(),
    zoom: z.number().finite().nonnegative().nullable(),
});

const Fingerprints = {
    contentFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    locationFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
};
const ElementBase = {
    id: z.string().min(1),
    page: z.number().int().positive(),
    readingOrder: z.number().int().nonnegative(),
    bbox: NullableBoundingBoxSchema,
    citation: CitationSchema,
    ...Fingerprints,
};

export const OcrSourceSchema = z.discriminatedUnion('scope', [
    z.object({ scope: z.literal('page'), figureId: z.null(), regionId: z.string().nullable(), bbox: NullableBoundingBoxSchema }),
    z.object({ scope: z.literal('image'), figureId: z.string().nullable(), regionId: z.string().nullable(), bbox: NullableBoundingBoxSchema }),
]);

export const BlockElementSchema = z.object({
    ...ElementBase,
    type: z.literal('block'),
    role: z.enum(['heading', 'text', 'list', 'code']),
    text: z.string(),
    textSource: z.enum(['native', 'ocr']),
    headingLevel: z.number().int().min(1).max(6).nullable(),
    roleConfidence: z.number().finite().min(0).max(1),
    listKind: z.enum(['ordered', 'unordered']).nullable(),
    listLevel: z.number().int().min(0).max(32).nullable(),
    listStart: z.number().int().min(1).max(1_000_000).nullable(),
    listOrdinal: z.number().int().min(1).max(1_000_000).nullable(),
    listItemId: z.string().nullable(),
    listContinuation: z.boolean(),
    codeLanguage: z.string().regex(/^[a-z0-9_+-]{1,32}$/).nullable(),
    ocrSource: OcrSourceSchema.nullable(),
    extractionMethod: z.enum(['native', 'ocr']),
    confidence: z.number().min(0).max(1),
}).superRefine((block, context) => {
    if ((block.role === 'heading') !== (block.headingLevel !== null)) context.addIssue({ code: 'custom', message: 'headingLevel must be set only for headings' });
    const listFields = [block.listKind, block.listLevel, block.listStart, block.listOrdinal, block.listItemId];
    if (block.role !== 'list' && (listFields.some(value => value !== null) || block.listContinuation)) context.addIssue({ code: 'custom', message: 'List metadata is valid only for list blocks' });
    if (block.role === 'list' && (block.listKind === null || block.listLevel === null || block.listItemId === null)) context.addIssue({ code: 'custom', message: 'List blocks require kind, level, and item identity' });
    if ((block.role === 'code') !== (block.codeLanguage !== null) && block.role !== 'code') context.addIssue({ code: 'custom', message: 'Code metadata is valid only for code blocks' });
    if ((block.textSource === 'ocr') !== (block.ocrSource !== null)) context.addIssue({ code: 'custom', message: 'OCR source must match textSource' });
});

const TableCellSchema = z.object({
    id: z.string().min(1),
    row: z.number().int().positive(),
    column: z.number().int().positive(),
    rowSpan: z.number().int().positive(),
    columnSpan: z.number().int().positive(),
    text: z.string(),
    bbox: NullableBoundingBoxSchema,
    contextRow: z.boolean().optional(),
    visibleIntersection: z.object({ rowStart: z.number().int().positive(), rowEnd: z.number().int().positive(), columnStart: z.number().int().positive(), columnEnd: z.number().int().positive() }).optional(),
});

export const TableElementSchema = z.object({
    ...ElementBase,
    type: z.literal('table'),
    rows: z.array(z.array(z.string())),
    cells: z.array(TableCellSchema),
    text: z.string(),
    totalRows: z.number().int().nonnegative(),
    totalColumns: z.number().int().nonnegative(),
    headerRows: z.number().int().nonnegative(),
    preview: z.object({ rowStart: z.number().int().positive(), rowEnd: z.number().int().nonnegative(), columnStart: z.number().int().positive(), columnEnd: z.number().int().nonnegative(), partial: z.boolean() }).optional(),
});

export const AssetSchema = z.object({
    id: z.string().min(1),
    kind: z.string().min(1),
    documentId: DocumentIdSchema,
    extractionFingerprint: ExtractionFingerprintSchema,
    mimeType: z.string().min(1),
    width: z.number().nonnegative(),
    height: z.number().nonnegative(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
    deferredRender: z.object({ page: z.number().int().positive(), format: z.enum(['png', 'jpeg']), maxDimension: z.number().int().positive(),
        bbox: BoundingBoxSchema.optional() }).nullable().optional(),
    uri: ResourceUriSchema,
});

export const FigureElementSchema = z.object({
    ...ElementBase,
    type: z.literal('figure'),
    figureKind: z.enum(['embedded_image', 'page_visual', 'vector_region']),
    caption: z.string().nullable(),
    text: z.string().nullable(),
    asset: AssetSchema,
});

export const AnnotationElementSchema = z.object({
    ...ElementBase,
    type: z.literal('annotation'),
    subtype: z.string().min(1),
    text: z.string().nullable(),
    author: z.string().nullable(),
    createdAt: z.string().datetime().nullable(),
    modifiedAt: z.string().datetime().nullable(),
    color: z.tuple([z.number().int().min(0).max(255), z.number().int().min(0).max(255), z.number().int().min(0).max(255)]).nullable(),
    flags: z.object({ raw: z.number().int().nonnegative(), names: z.array(z.string()) }).nullable(),
    parentSourceId: z.string().nullable(),
    replyToSourceId: z.string().nullable(),
    supported: z.boolean(),
    provenance: z.object({ backend: z.literal('pdfjs'), sourceId: z.string().nullable(), sourceSubtype: z.string() }),
});

export const LinkElementSchema = z.object({
    ...ElementBase,
    type: z.literal('link'),
    text: z.string().nullable(),
    url: z.string().nullable(),
    destination: LinkDestinationSchema.nullable(),
    targetKind: z.enum(['external_url', 'internal_destination', 'unknown']),
    anchored: z.boolean(),
    annotationText: z.string().nullable(),
    anchorSource: z.enum(['overlaid_text', 'geometry_overlap', 'none']),
    provenance: z.object({ backend: z.literal('pdfjs'), source: z.literal('link_annotation'), sourceId: z.string().nullable(), subtype: z.string() }),
});

export const ElementSchema = z.discriminatedUnion('type', [BlockElementSchema, TableElementSchema, FigureElementSchema, AnnotationElementSchema, LinkElementSchema]);

export const VisualMeasurementSchema = z.object({ value: z.number().min(0).max(1).nullable(), precision: z.enum(['exact', 'approximate', 'unknown']) });
export const PageVisualSignalsSchema = z.object({
    hasText: z.boolean(),
    rasterCount: z.number().int().nonnegative(),
    rasterCoverage: VisualMeasurementSchema,
    vectorPaintCount: z.number().int().nonnegative().nullable(),
    vectorCoverage: VisualMeasurementSchema,
    annotationCount: z.number().int().nonnegative(),
    warnings: z.array(z.string()),
});

export const SourceDescriptorSchema = z.object({
    sourceId: SourceIdSchema,
    sourceKind: z.enum(['local', 'https']),
    sourceLabel: z.string().max(128),
    basename: z.string().nullable(),
    host: z.string().nullable(),
    callerProvidedLabel: z.boolean(),
});

export const ParserErrorCodeSchema = z.enum([
    'PDF_INVALID_SIGNATURE', 'PDF_TRUNCATED', 'PDF_INVALID_XREF', 'PDF_INVALID_STARTXREF',
    'PDF_UNSUPPORTED_ENCRYPTION', 'PDF_PASSWORD_REQUIRED', 'PDF_DECOMPRESSION_LIMIT', 'PDF_PAGE_LIMIT',
    'PDF_PARSER_TIMEOUT', 'PDF_PARSER_CRASH', 'PDF_UNSUPPORTED_FEATURE', 'PDF_MALFORMED_UNKNOWN',
]);
const ParserCategorySchema = z.enum([
    'invalid_pdf_signature', 'truncated_document', 'invalid_cross_reference', 'invalid_startxref',
    'unsupported_encryption', 'password_required', 'decompression_limit_exceeded', 'page_limit_exceeded',
    'parser_timeout', 'parser_crash', 'unsupported_pdf_feature', 'unknown_malformed_structure',
]);
export const PublicParserErrorSchema = z.object({
    code: ParserErrorCodeSchema,
    category: ParserCategorySchema,
    message: z.string(),
    retryable: z.boolean(),
    requiresPassword: z.boolean(),
    requiresConfigurationChange: z.boolean(),
    diagnosticId: z.string().optional(),
});
export const MarkdownErrorCodeSchema = z.enum([
    'MARKDOWN_EXPORT_TOO_LARGE', 'MARKDOWN_SERIALIZATION_TIMEOUT', 'MARKDOWN_SERIALIZATION_MEMORY_LIMIT',
    'MARKDOWN_CACHE_WRITE_FAILED', 'MARKDOWN_CHECKSUM_FAILED', 'MARKDOWN_SERIALIZATION_FAILED',
]);
const MarkdownErrorSchema = z.object({ code: MarkdownErrorCodeSchema, message: z.string(), details: z.record(z.string(), z.unknown()).optional() });
const GeneralErrorSchema = z.object({ code: z.string().min(1).refine(code => !code.startsWith('PDF_') && !code.startsWith('MARKDOWN_'), 'Namespaced codes must be enumerated'), message: z.string(), details: z.record(z.string(), z.unknown()).optional() });
export const PublicErrorSchema = z.union([PublicParserErrorSchema, MarkdownErrorSchema, GeneralErrorSchema]);
export const WarningSchema = z.object({
    code: z.string().min(1), message: z.string().optional(), page: z.number().int().positive().optional(),
    elementId: z.string().optional(), sourceId: z.string().nullable().optional(), subtype: z.string().optional(),
});
export const OmissionSchema = z.object({ id: z.string(), reason: z.string() });
export const DiagnosticSchema = z.object({ enforcement: z.record(z.string(), z.string()).optional(), operationId: z.string().optional(), timing: z.record(z.string(), z.number()).optional() });

export const BudgetSchema = z.object({
    estimatedTokens: z.number().int().min(0).optional(), responseBytes: z.number().int().min(0).optional(),
    pages: z.number().int().min(0).optional(), textBlocks: z.number().int().min(0).optional(),
    tables: z.number().int().min(0).optional(), figures: z.number().int().min(0).optional(),
    renderedPages: z.number().int().min(0).optional(), imageDimension: z.number().int().min(0).optional(),
}).optional();

export const OpenSchema = z.object({
    source: z.string().min(1).optional(),
    sourceLabel: z.string().max(128).optional(),
    sourceId: SourceIdSchema.optional(),
    pages: z.array(PageInterval).min(1).optional(),
    maxImageDimension: z.number().int().min(64).max(4096).optional(),
    refresh: z.boolean().optional(),
    ocrPolicy: z.enum(['auto', 'off', 'required']).optional(),
    cursor: z.string().min(1).optional(),
    documentId: DocumentIdSchema.optional(),
    extractionFingerprint: ExtractionFingerprintSchema.optional(),
});
export const DocumentInfoSchema = z.object(DocumentOrSourceReference);
export const SearchSchema = z.object({
    ...DocumentOrSourceReference, query: z.string().min(1), strategy: z.enum(['full_text', 'semantic', 'hybrid', 'phrase']).optional(),
    granularity: z.enum(['element', 'page']).optional().describe('Page results require full_text or phrase and return one cited match per page.'),
    citationDetail: z.enum(['compact', 'full']).optional().describe('Defaults to compact in v4.0 (inherits documentId and extractionFingerprint from the envelope).'),
    pages: z.array(z.number().int().min(1)).optional(),
    elementTypes: z.array(z.enum(['block', 'table', 'figure', 'annotation', 'link'])).optional(), cursor: z.string().min(1).optional(), budget: BudgetSchema,
});
export const SearchDocumentsSchema = z.object({
    documents: z.array(z.object(DocumentReference)).min(2).max(8),
    query: z.string().trim().min(1).max(512),
    strategy: z.enum(['full_text', 'phrase']).optional(),
    granularity: z.enum(['element', 'page']).optional(),
    citationDetail: z.enum(['compact', 'full']).optional(),
    elementTypes: SearchSchema.shape.elementTypes,
    cursor: z.string().min(1).optional(),
    budget: BudgetSchema,
});
export const SearchFolderSchema = z.object({
    folder: z.string().min(1).describe('Allowed local directory containing PDF files to search.'),
    query: z.string().trim().min(1).max(512),
    strategy: z.enum(['full_text', 'phrase']).optional(),
    granularity: z.enum(['element', 'page']).optional(),
    citationDetail: z.enum(['compact', 'full']).optional(),
    maxFiles: z.number().int().min(1).max(32).optional(),
    recursive: z.boolean().optional(),
    elementTypes: SearchSchema.shape.elementTypes,
    budget: BudgetSchema,
});
export const GetPagesSchema = z.object({
    ...DocumentOrSourceReference, pages: z.array(z.number().int().min(1)).min(1).optional(), pageRanges: z.array(PageInterval).min(1).optional(),
    mode: z.enum(['text', 'balanced', 'fidelity']).optional(), includeElementTypes: z.array(z.enum(['block', 'table', 'figure', 'annotation', 'link'])).optional(),
    excludeElementTypes: z.array(z.enum(['block', 'table', 'figure', 'annotation', 'link'])).optional(),
    outputFormat: z.enum(['structured', 'markdown']).optional(), tableDetail: z.enum(['compact', 'full']).optional(),
    detail: z.enum(['compact', 'full']).optional().describe('For structured output: compact strips null/default fields to save ~50% tokens.'),
    citationDetail: z.enum(['compact', 'full']).optional().describe('For Markdown only. Compact references inherit documentId and extractionFingerprint from the response envelope.'),
    cursor: z.string().min(1).optional(), budget: BudgetSchema,
});
export const TableSelectionSchema = z.object({
    rowStart: z.number().int().min(1).optional(), rowEnd: z.number().int().min(1).optional(),
    columnStart: z.number().int().min(1).optional(), columnEnd: z.number().int().min(1).optional(), includeHeaders: z.boolean().optional(),
});
export const GetElementSchema = z.object({ ...DocumentOrSourceReference, elementId: z.string().min(1), tableSelection: TableSelectionSchema.optional(), tableDetail: z.enum(['compact', 'full']).optional(), cursor: z.string().min(1).optional(), budget: BudgetSchema });
export const RenderPageSchema = z.object({
    ...DocumentOrSourceReference, page: z.number().int().min(1), bbox: z.union([BoundingBoxSchema, LegacyBoundingBoxSchema]).optional(),
    format: z.enum(['auto', 'png', 'jpeg']).optional(), maxDimension: z.number().int().min(64).max(4096).optional(),
    imageDelivery: z.enum(['auto', 'resource', 'inline']).optional(), budget: BudgetSchema,
});
export const VerifyClaimSchema = z.object({
    ...DocumentOrSourceReference,
    claim: z.string().trim().min(1).max(2000).describe('The factual statement or quantitative claim to verify against the cited PDF elements.'),
    elementIds: z.array(z.string().min(1)).min(1).max(12).describe('Canonical element IDs cited as evidence for the claim.'),
    provider: z.enum(['auto', 'deterministic', 'jev', 'gemini-decisions', 'openai-compat']).optional(),
    threshold: z.number().min(0.5).max(0.99).optional(),
});
export const CloseSchema = z.object({
    documentId: DocumentIdSchema.optional(),
    extractionFingerprint: ExtractionFingerprintSchema.optional(),
    sourceId: SourceIdSchema.optional(),
    deleteCache: z.boolean().optional(),
});

const ErrorDataSchema = z.object({ error: PublicErrorSchema });
const CacheStatusSchema = z.object({
    mode: z.enum(['persistent', 'ephemeral', 'none']), location: z.string(), permissionStatus: z.string(),
    retentionDays: z.number().nonnegative(), maxBytes: z.number().positive(), stores: z.array(z.string()),
    processLocal: z.boolean(), activeLeases: z.number().int().nonnegative().optional(),
});
const BudgetResultSchema = z.object({ configured: z.record(z.string(), z.number()), usage: z.record(z.string(), z.number()), estimators: z.record(z.string(), z.string()) });
const TableContextSchema = z.object({
    title: z.string().nullable(),
    units: z.string().nullable(),
    headers: z.array(z.array(z.string())),
    matchedRows: z.array(z.object({ rowNumber: z.number().int().positive(), cells: z.array(z.string()) })).optional(),
    contextElementIds: z.array(z.string()),
    sourceBbox: NullableBoundingBoxSchema,
});
const SearchResultSchema = z.object({
    id: z.string(), page: z.number().int().positive(), type: z.string(), readingOrder: z.number().int(), score: z.number(),
    pageScore: z.number().optional(),
    elementScore: z.number().optional(),
    componentScores: z.array(z.number()).optional(),
    matchedTerms: z.array(z.string()), snippet: z.string(), citation: CitationSchema, citations: z.array(CitationSchema).optional(), contributingElementIds: z.array(z.string()).optional(),
    tableContext: TableContextSchema.optional(),
});
const RenderAssetSchema = z.object({
    id: z.string(), kind: z.string(), documentId: DocumentIdSchema, extractionFingerprint: ExtractionFingerprintSchema,
    mimeType: z.string(), width: z.number().nonnegative(), height: z.number().nonnegative(), data: z.string().optional(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/), uri: ResourceUriSchema,
    enforcement: z.record(z.string(), z.string()),
});

const MetadataSchema = z.object({
    title: z.string().optional(), author: z.string().optional(), subject: z.string().optional(), keywords: z.string().optional(),
    creator: z.string().optional(), creationDate: z.string().optional(), modDate: z.string().optional(),
});
const OutlineItemSchema = z.object({ title: z.string(), page: z.number().int().positive().optional(), items: z.lazy(() => z.array(OutlineItemSchema)).optional() });
const PartialSchema = z.object({
    timedOut: z.boolean(), selectionIncomplete: z.boolean().optional(), nextPage: z.number().int().positive(),
    processedPages: z.number().int().nonnegative(), remainingPages: z.number().int().nonnegative(),
});
const PageSchema = z.object({
    id: z.string().regex(/^page:\d+$/), number: z.number().int().positive(), width: z.number().nonnegative(), height: z.number().nonnegative(),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    extractionMode: z.enum(['native', 'filtered', 'visual_fallback', 'ocr', 'error']),
    routingMode: z.enum(['native_text', 'native_table_heavy', 'native_visual_regions', 'filtered', 'page_visual_fallback', 'page_visual_unknown', 'page_ocr', 'page_error']),
    contentClass: z.enum(['text', 'structured_text', 'dense_text', 'table', 'visual', 'scan_like', 'ocr_text', 'blank', 'error']),
    visualType: z.enum(['none', 'raster', 'vector', 'mixed', 'unknown']), visualSignals: PageVisualSignalsSchema,
    ocr: z.object({
        attempted: z.boolean(), accepted: z.boolean(), status: z.enum(['not_attempted', 'accepted', 'partial', 'rejected']),
        attemptedRegions: z.number().int().nonnegative(), acceptedRegions: z.number().int().nonnegative(), rejectedRegions: z.number().int().nonnegative(),
        reason: z.string().nullable(),
    }),
    diagnostics: z.object({
        annotationWidgetCount: z.number().int().nonnegative(),
        ocr: z.array(z.object({ code: z.literal('ocr_low_sample_count'), sampleCount: z.number().int().min(1).max(2) })).max(32),
    }), warnings: z.array(WarningSchema), elementIds: z.array(z.string()),
});

const OpenDataSchema = z.object({
    documentId: DocumentIdSchema, extractionFingerprint: ExtractionFingerprintSchema, sourceId: SourceIdSchema,
    sourceDescriptor: SourceDescriptorSchema, totalPages: z.number().int().positive(), processedPages: z.number().int().nonnegative(),
    cacheHit: z.boolean(), cache: CacheStatusSchema,
});
const DocumentInfoDataSchema = z.object({
    schemaVersion: z.literal('4.0.0'), canonicalFormatVersion: z.literal(CANONICAL_FORMAT_VERSION), extractionRevision: z.literal(EXTRACTION_REVISION),
    documentId: DocumentIdSchema, pdfSha256: z.string().regex(/^[a-f0-9]{64}$/), extractionFingerprint: ExtractionFingerprintSchema,
    dependencyFingerprint: z.string().regex(/^[a-f0-9]{64}$/), metadata: MetadataSchema, outline: z.array(OutlineItemSchema),
    totalPages: z.number().int().positive(), processedPages: z.number().int().nonnegative(), partial: PartialSchema.nullable(),
    pages: z.array(PageSchema), createdAt: z.string().datetime(), activeSources: z.array(SourceDescriptorSchema),
    counts: z.object({ block: z.number().int().nonnegative(), table: z.number().int().nonnegative(), figure: z.number().int().nonnegative(), annotation: z.number().int().nonnegative(), link: z.number().int().nonnegative() }),
    cache: CacheStatusSchema, resourceLifetime: z.enum(['until_generation_deleted_or_evicted', 'owning_process_and_document_lifetime', 'active_document_lifetime']),
    exports: z.object({ markdown: z.object({ status: z.enum(['ready', 'generatable', 'partial_generation', 'unavailable_limit']), resourceUri: ResourceUriSchema.nullable() }) }),
});
const TextCoverageSchema = z.object({ unprocessedPages: z.number().int().nonnegative(), uncertainPages: z.number().int().nonnegative() });
const FullSearchDataSchema = z.object({
    query: z.string(), strategy: z.enum(['full_text', 'semantic', 'hybrid', 'phrase']), results: z.array(SearchResultSchema),
    granularity: z.literal('page').optional(),
    textCoverage: TextCoverageSchema,
});
const CompactSearchResultSchema = SearchResultSchema.extend({ citation: CitationRefSchema, citations: z.array(CitationRefSchema).optional() });
const CompactSearchDataSchema = FullSearchDataSchema.extend({ citationDetail: z.literal('compact'), results: z.array(CompactSearchResultSchema) });
const SearchDataSchema = z.union([CompactSearchDataSchema, FullSearchDataSchema]);
const SearchDocumentsDataSchema = z.object({
    query: z.string(), strategy: z.enum(['full_text', 'phrase']),
    granularity: z.literal('page').optional(),
    citationDetail: z.literal('compact').optional(),
    results: z.array(z.union([SearchResultSchema, CompactSearchResultSchema])),
    documents: z.array(z.object({ ...DocumentReference, ...TextCoverageSchema.shape })),
});
const SearchFolderDataSchema = z.object({
    folder: z.string(),
    query: z.string(),
    strategy: z.enum(['full_text', 'phrase']),
    granularity: z.literal('page').optional(),
    citationDetail: z.literal('compact').optional(),
    searchedFiles: z.array(z.string()),
    skippedFiles: z.array(z.object({ file: z.string(), reason: z.string() })),
    results: z.array(z.union([SearchResultSchema, CompactSearchResultSchema])),
    documents: z.array(z.object({ ...DocumentReference, sourceLabel: z.string(), ...TextCoverageSchema.shape })),
});
const AttestationSchema = z.object({
    version: z.literal(1),
    algorithm: z.literal('HMAC-SHA256'),
    keyId: z.string().min(1),
    issuedAt: z.string().datetime(),
    claimSha256: z.string().regex(/^[a-f0-9]{64}$/),
    verdict: z.enum(['supported', 'unsubstantiated', 'contradicted']),
    confidence: z.number().min(0).max(1),
    provider: z.string().min(1),
    documentId: DocumentIdSchema,
    extractionFingerprint: ExtractionFingerprintSchema,
    elementIds: z.array(z.string().min(1)),
    sourceDigests: z.array(z.string().min(1)),
    signature: z.string().min(1),
});
const VerifyFindingSchema = z.object({
    code: z.string().min(1),
    severity: z.enum(['info', 'warning', 'contradiction']),
    message: z.string(),
    claimValue: z.unknown().optional(),
    sourceValues: z.array(z.unknown()).optional(),
});
const VerifyClaimDataSchema = z.object({
    claim: z.string(),
    verdict: z.enum(['supported', 'unsubstantiated', 'contradicted']),
    confidence: z.number().min(0).max(1),
    stage: z.enum(['deterministic', 'semantic']),
    provider: z.string().min(1),
    model: z.string().min(1),
    rationale: z.string(),
    findings: z.array(VerifyFindingSchema),
    verifiedElementIds: z.array(z.string().min(1)),
    sourceDigests: z.array(z.string().min(1)),
    probabilities: z.record(z.string(), z.number()).optional(),
    usage: z.record(z.string(), z.unknown()).optional(),
    attestation: AttestationSchema.nullable().optional(),
});
export const CompactElementSchema = z.object({
    id: z.string().min(1),
    page: z.number().int().positive(),
    type: z.enum(['block', 'table', 'figure', 'annotation', 'link']),
    readingOrder: z.number().int().nonnegative(),
    citation: z.union([CitationSchema, CitationRefSchema]),
    bbox: NullableBoundingBoxSchema.optional(),
    contentFingerprint: Fingerprints.contentFingerprint.optional(),
    locationFingerprint: Fingerprints.locationFingerprint.optional(),
    role: BlockElementSchema.shape.role.optional(),
    text: z.string().nullable().optional(),
    textSource: BlockElementSchema.shape.textSource.optional(),
    headingLevel: BlockElementSchema.shape.headingLevel.optional(),
    roleConfidence: BlockElementSchema.shape.roleConfidence.optional(),
    listKind: BlockElementSchema.shape.listKind.optional(),
    listLevel: BlockElementSchema.shape.listLevel.optional(),
    listStart: BlockElementSchema.shape.listStart.optional(),
    listOrdinal: BlockElementSchema.shape.listOrdinal.optional(),
    listItemId: BlockElementSchema.shape.listItemId.optional(),
    listContinuation: BlockElementSchema.shape.listContinuation.optional(),
    codeLanguage: BlockElementSchema.shape.codeLanguage.optional(),
    ocrSource: BlockElementSchema.shape.ocrSource.optional(),
    extractionMethod: BlockElementSchema.shape.extractionMethod.optional(),
    confidence: BlockElementSchema.shape.confidence.optional(),
    rows: TableElementSchema.shape.rows.optional(),
    cells: TableElementSchema.shape.cells.optional(),
    totalRows: TableElementSchema.shape.totalRows.optional(),
    totalColumns: TableElementSchema.shape.totalColumns.optional(),
    headerRows: TableElementSchema.shape.headerRows.optional(),
    preview: TableElementSchema.shape.preview,
    figureKind: FigureElementSchema.shape.figureKind.optional(),
    caption: FigureElementSchema.shape.caption.optional(),
    asset: FigureElementSchema.shape.asset.optional(),
    subtype: AnnotationElementSchema.shape.subtype.optional(),
    author: AnnotationElementSchema.shape.author.optional(),
    createdAt: AnnotationElementSchema.shape.createdAt.optional(),
    modifiedAt: AnnotationElementSchema.shape.modifiedAt.optional(),
    color: AnnotationElementSchema.shape.color.optional(),
    flags: AnnotationElementSchema.shape.flags.optional(),
    parentSourceId: AnnotationElementSchema.shape.parentSourceId.optional(),
    replyToSourceId: AnnotationElementSchema.shape.replyToSourceId.optional(),
    supported: AnnotationElementSchema.shape.supported.optional(),
    provenance: z.union([AnnotationElementSchema.shape.provenance, LinkElementSchema.shape.provenance]).optional(),
    url: LinkElementSchema.shape.url.optional(),
    destination: LinkElementSchema.shape.destination.optional(),
    targetKind: LinkElementSchema.shape.targetKind.optional(),
    anchored: LinkElementSchema.shape.anchored.optional(),
    annotationText: LinkElementSchema.shape.annotationText.optional(),
    anchorSource: LinkElementSchema.shape.anchorSource.optional(),
});
const StructuredPagesDataSchema = z.object({
    outputFormat: z.literal('structured'), mode: z.enum(['text', 'balanced', 'fidelity']),
    detail: z.enum(['compact', 'full']).optional(),
    pages: z.array(z.number().int().positive()), elements: z.array(z.union([ElementSchema, CompactElementSchema])),
});
const MarkdownPagesDataSchema = z.object({
    outputFormat: z.literal('markdown'), markdownFormatVersion: z.literal(1), pages: z.array(z.number().int().positive()), markdown: z.string(), resourceUris: z.array(ResourceUriSchema),
    citationRefs: z.array(CitationRefSchema).optional(),
});
const PagesDataSchema = z.discriminatedUnion('outputFormat', [StructuredPagesDataSchema, MarkdownPagesDataSchema]);
const TableSelectionResultSchema = z.object({
    rowStart: z.number().int().positive(), rowEnd: z.number().int().positive(), columnStart: z.number().int().positive(), columnEnd: z.number().int().positive(),
    contextRows: z.array(z.number().int().positive()), partial: z.boolean(), totalRows: z.number().int().nonnegative(), totalColumns: z.number().int().nonnegative(),
});
const ElementDataSchema = z.object({ element: ElementSchema, tableSelection: TableSelectionResultSchema.nullable(), tableContext: TableContextSchema.nullable().optional() });
const CloseDataSchema = z.object({
    closed: z.boolean(), sourceId: SourceIdSchema, remainingHandles: z.number().int().nonnegative(), cacheDeleted: z.boolean(), deletionVerified: z.boolean(),
});

function envelope(operation, dataSchema) {
    return z.object({
        schemaVersion: z.literal('4.0.0'), operation: z.literal(operation), documentId: DocumentIdSchema.nullable(),
        extractionFingerprint: ExtractionFingerprintSchema.nullable(), data: z.union([dataSchema, ErrorDataSchema]),
        citations: z.array(CitationSchema), warnings: z.array(WarningSchema), diagnostics: DiagnosticSchema.nullable(),
        omissions: z.array(OmissionSchema), budget: BudgetResultSchema.nullable(), nextCursor: z.string().nullable(),
        completion: z.object({ documentComplete: z.boolean(), requestedScopeComplete: z.boolean(), resultComplete: z.boolean() }),
    });
}

export const OutputSchemas = {
    pdf_open: envelope('pdf_open', OpenDataSchema),
    pdf_document_info: envelope('pdf_document_info', DocumentInfoDataSchema),
    pdf_search: envelope('pdf_search', SearchDataSchema),
    pdf_search_documents: envelope('pdf_search_documents', SearchDocumentsDataSchema),
    pdf_search_folder: envelope('pdf_search_folder', SearchFolderDataSchema),
    pdf_get_pages: envelope('pdf_get_pages', PagesDataSchema),
    pdf_get_element: envelope('pdf_get_element', ElementDataSchema),
    pdf_render_page: envelope('pdf_render_page', RenderAssetSchema),
    pdf_verify_claim: envelope('pdf_verify_claim', VerifyClaimDataSchema),
    pdf_close: envelope('pdf_close', CloseDataSchema),
};

export const EnvelopeSchema = z.union(Object.values(OutputSchemas));
