import { estimatedTokensForBytes, resolveBudget } from './budget.mjs';
import { PdfDecompilerError } from '../core/errors.mjs';

function normalizeSelection(table, requested = {}) {
    const selection = {
        rowStart: requested.rowStart ?? 1,
        rowEnd: requested.rowEnd ?? table.totalRows,
        columnStart: requested.columnStart ?? 1,
        columnEnd: requested.columnEnd ?? table.totalColumns,
        includeHeaders: requested.includeHeaders ?? true,
    };
    if (selection.rowStart < 1 || selection.columnStart < 1
        || selection.rowStart > selection.rowEnd || selection.columnStart > selection.columnEnd
        || selection.rowEnd > table.totalRows || selection.columnEnd > table.totalColumns) {
        throw new PdfDecompilerError('INVALID_TABLE_SELECTION', 'The table selection is reversed or outside the canonical table bounds.');
    }
    return selection;
}

function sliceElement(table, selection, selectedRows, contextRows, tableDetail = 'full') {
    const outputRows = [...contextRows, ...selectedRows];
    const cells = [];
    if (tableDetail !== 'compact' && outputRows.length) {
        const firstSelected = selectedRows[0] ?? Infinity;
        const lastSelected = selectedRows.at(-1) ?? -Infinity;
        const firstVisible = outputRows[0];
        const lastVisible = outputRows.at(-1);
        const contextEnd = contextRows.at(-1) ?? 0;
        for (const cell of table.cells) {
            const cellColumnEnd = cell.column + cell.columnSpan - 1;
            if (cell.column > selection.columnEnd || cellColumnEnd < selection.columnStart) continue;
            const cellRowEnd = cell.row + cell.rowSpan - 1;
            const inContext = cell.row <= contextEnd && cellRowEnd >= 1;
            const firstSelectedIntersection = Math.max(cell.row, selection.rowStart);
            if (!inContext && (firstSelectedIntersection < firstSelected || firstSelectedIntersection > lastSelected
                || firstSelectedIntersection > cellRowEnd)) continue;
            cells.push({
                ...cell,
                contextRow: inContext,
                visibleIntersection: {
                    rowStart: Math.max(cell.row, firstVisible),
                    rowEnd: Math.min(cellRowEnd, lastVisible),
                    columnStart: Math.max(cell.column, selection.columnStart),
                    columnEnd: Math.min(cellColumnEnd, selection.columnEnd),
                },
            });
        }
    }
    const rows = outputRows.map(row => (table.rows[row - 1] || []).slice(selection.columnStart - 1, selection.columnEnd));
    return {
        ...table,
        rows,
        cells,
        text: rows.map(row => row.join(' | ')).join('\n'),
    };
}

function encodedUsage(value) {
    const responseBytes = Buffer.byteLength(JSON.stringify(value));
    return { responseBytes, estimatedTokens: estimatedTokensForBytes(responseBytes) };
}

export function selectTable(table, requested, requestedBudget, offset = 0, { tableDetail = 'full' } = {}) {
    const selection = normalizeSelection(table, requested);
    const budget = resolveBudget(requestedBudget);
    if (budget.tables < 1) throw new PdfDecompilerError('budget_exhausted', 'The table budget does not permit a table result.');
    const totalSelectedRows = selection.rowEnd - selection.rowStart + 1;
    const headerRows = selection.includeHeaders && selection.rowStart > table.headerRows
        ? Array.from({ length: table.headerRows }, (_, index) => index + 1) : [];
    const selectedRows = [];
    const omissions = [];
    let contextRows = headerRows;
    let nextOffset = offset;
    let result = sliceElement(table, selection, [], [], tableDetail);
    let resultUsage;
    while (nextOffset < totalSelectedRows) {
        const row = selection.rowStart + nextOffset;
        let candidate = sliceElement(table, selection, [...selectedRows, row], contextRows, tableDetail);
        let usage = encodedUsage(candidate);
        if (usage.responseBytes > budget.responseBytes || usage.estimatedTokens > budget.estimatedTokens) {
            if (!selectedRows.length && contextRows.length) {
                const withoutContext = sliceElement(table, selection, [row], [], tableDetail);
                const withoutContextUsage = encodedUsage(withoutContext);
                if (withoutContextUsage.responseBytes <= budget.responseBytes && withoutContextUsage.estimatedTokens <= budget.estimatedTokens) {
                    contextRows = [];
                    omissions.push({ id: `${table.id}:header-context`, reason: 'header_context_exceeds_budget' });
                    candidate = withoutContext;
                    usage = withoutContextUsage;
                }
            }
            if (usage.responseBytes > budget.responseBytes || usage.estimatedTokens > budget.estimatedTokens) {
                if (!selectedRows.length) {
                    omissions.push({ id: `${table.id}:row:${row}`, reason: 'table_row_exceeds_budget' });
                    nextOffset += 1;
                    continue;
                }
                break;
            }
        }
        selectedRows.push(row);
        nextOffset += 1;
        result = candidate;
        resultUsage = usage;
    }
    if (!selectedRows.length) contextRows = [];
    resultUsage ??= encodedUsage(result);
    return {
        element: result,
        tableSelection: {
            rowStart: selectedRows[0] ?? selection.rowStart,
            rowEnd: selectedRows.at(-1) ?? selection.rowStart,
            columnStart: selection.columnStart,
            columnEnd: selection.columnEnd,
            contextRows,
            partial: nextOffset < totalSelectedRows,
            totalRows: table.totalRows,
            totalColumns: table.totalColumns,
        },
        omissions,
        budget: {
            configured: budget,
            usage: { ...resultUsage, pages: 1, tables: 1, tableRows: selectedRows.length + contextRows.length, tableCells: result.cells.length },
            estimators: { text: 'utf8_bytes_divided_by_4', table: 'exact_serialized_json' },
        },
        nextOffset: nextOffset < totalSelectedRows ? nextOffset : null,
        selectedRows,
    };
}
