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
    const baseResult = sliceElement(table, selection, [], contextRows, tableDetail);
    const baseUsage = encodedUsage(baseResult);
    const cellsByStartRow = new Map();
    if (tableDetail !== 'compact') {
        const effectiveStartRow = selection.rowStart + offset;
        for (const cell of table.cells) {
            const cellColumnEnd = cell.column + cell.columnSpan - 1;
            if (cell.column > selection.columnEnd || cellColumnEnd < selection.columnStart) continue;
            const cellRowEnd = cell.row + cell.rowSpan - 1;
            if (cellRowEnd < effectiveStartRow) continue;
            const firstKey = Math.max(cell.row, selection.rowStart);
            if (firstKey < effectiveStartRow) continue;
            const list = cellsByStartRow.get(firstKey) || [];
            list.push(cell);
            cellsByStartRow.set(firstKey, list);
        }
    }
    const rowIncrementalBytes = (row, hasPrecedingText) => {
        const sliced = (table.rows[row - 1] || []).slice(selection.columnStart - 1, selection.columnEnd);
        let bytes = Buffer.byteLength(JSON.stringify(sliced)) + (hasPrecedingText ? 1 : 0);
        const textLineBytes = Buffer.byteLength(JSON.stringify(sliced.join(' | '))) - 2;
        bytes += textLineBytes + (hasPrecedingText ? 2 : 0);
        if (tableDetail !== 'compact') {
            for (const cell of cellsByStartRow.get(row) || []) {
                const cellRowEnd = cell.row + cell.rowSpan - 1;
                const cellColumnEnd = cell.column + cell.columnSpan - 1;
                bytes += Buffer.byteLength(JSON.stringify({
                    ...cell,
                    contextRow: false,
                    visibleIntersection: {
                        rowStart: Math.max(cell.row, selection.rowStart + offset),
                        rowEnd: Math.min(cellRowEnd, selection.rowEnd),
                        columnStart: Math.max(cell.column, selection.columnStart),
                        columnEnd: Math.min(cellColumnEnd, selection.columnEnd),
                    },
                })) + 1;
            }
        }
        return bytes;
    };
    const fitsBudget = usage => usage.responseBytes <= budget.responseBytes && usage.estimatedTokens <= budget.estimatedTokens;
    let estimatedBytes = baseUsage.responseBytes;
    while (nextOffset < totalSelectedRows) {
        const row = selection.rowStart + nextOffset;
        const hasPrecedingText = contextRows.length > 0 || selectedRows.length > 0;
        const delta = rowIncrementalBytes(row, hasPrecedingText);
        const projectedBytes = estimatedBytes + delta;
        const projectedTokens = estimatedTokensForBytes(projectedBytes);
        if (!selectedRows.length || projectedBytes > budget.responseBytes || projectedTokens > budget.estimatedTokens) {
            const exactCandidate = sliceElement(table, selection, [...selectedRows, row], contextRows, tableDetail);
            const exactUsage = encodedUsage(exactCandidate);
            if (fitsBudget(exactUsage)) {
                selectedRows.push(row);
                nextOffset += 1;
                estimatedBytes = exactUsage.responseBytes;
                continue;
            }
            if (!selectedRows.length && contextRows.length) {
                const withoutContext = sliceElement(table, selection, [row], [], tableDetail);
                const withoutContextUsage = encodedUsage(withoutContext);
                if (fitsBudget(withoutContextUsage)) {
                    contextRows = [];
                    omissions.push({ id: `${table.id}:header-context`, reason: 'header_context_exceeds_budget' });
                    selectedRows.push(row);
                    nextOffset += 1;
                    estimatedBytes = withoutContextUsage.responseBytes;
                    continue;
                }
            }
            if (!selectedRows.length) {
                omissions.push({ id: `${table.id}:row:${row}`, reason: 'table_row_exceeds_budget' });
                nextOffset += 1;
                continue;
            }
            break;
        }
        selectedRows.push(row);
        nextOffset += 1;
        estimatedBytes = projectedBytes;
    }
    if (!selectedRows.length) contextRows = [];
    let result = sliceElement(table, selection, selectedRows, contextRows, tableDetail);
    let resultUsage = encodedUsage(result);
    while (selectedRows.length > 1 && !fitsBudget(resultUsage)) {
        selectedRows.pop();
        nextOffset -= 1;
        result = sliceElement(table, selection, selectedRows, contextRows, tableDetail);
        resultUsage = encodedUsage(result);
    }
    if (selectedRows.length === 1 && !fitsBudget(resultUsage)) {
        if (contextRows.length) {
            const withoutContext = sliceElement(table, selection, selectedRows, [], tableDetail);
            const withoutContextUsage = encodedUsage(withoutContext);
            contextRows = [];
            omissions.push({ id: `${table.id}:header-context`, reason: 'header_context_exceeds_budget' });
            result = withoutContext;
            resultUsage = withoutContextUsage;
        }
        if (!fitsBudget(resultUsage)) {
            const droppedRow = selectedRows.pop();
            omissions.push({ id: `${table.id}:row:${droppedRow}`, reason: 'table_row_exceeds_budget' });
            result = sliceElement(table, selection, selectedRows, contextRows, tableDetail);
            resultUsage = encodedUsage(result);
        }
    }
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
            usage: { ...resultUsage, pages: 1, tables: selectedRows.length ? 1 : 0, tableRows: selectedRows.length + contextRows.length, tableCells: result.cells.length },
            estimators: { text: 'utf8_bytes_divided_by_4', table: 'exact_serialized_json' },
        },
        nextOffset: nextOffset < totalSelectedRows ? nextOffset : null,
        selectedRows,
    };
}
