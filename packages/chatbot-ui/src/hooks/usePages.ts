import { useCallback, useEffect, useState } from 'react';
import type { Pagination } from '../api/types';

export interface PagedList<Row> {
    status: 'loading' | 'failed' | 'ready';
    rows: Row[];
    hasMore: boolean;
    loadMore: () => void;
    /** Reads the page that failed again. */
    retry: () => void;
}

/** The rows shown with the next page's after them. One that moved up the list since is on both, and stays where it is. */
export function withNextPage<Row extends { uuid: string }>(shown: readonly Row[], page: readonly Row[]): Row[] {
    const known = new Set(shown.map(row => row.uuid));
    return [...shown, ...page.filter(row => !known.has(row.uuid))];
}

/**
 * A list the server gives page by page, read afresh by the component that shows it.
 * `read` is a stable function: another one starts the list again.
 */
export function usePages<Row extends { uuid: string }>(
    read: (offset: number, limit: number) => Promise<{ items: Row[]; pagination: Pagination }>,
    pageSize: number,
): PagedList<Row> {
    const [status, setStatus] = useState<PagedList<Row>['status']>('loading');
    const [rows, setRows] = useState<Row[]>([]);
    const [total, setTotal] = useState(0);
    const [offset, setOffset] = useState(0);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let isCurrent = true;
        read(offset, pageSize).then(
            page => {
                if (!isCurrent) return;
                setRows(shown => withNextPage(offset === 0 ? [] : shown, page.items));
                setTotal(page.pagination.total);
                setStatus('ready');
            },
            () => {
                if (isCurrent) setStatus('failed');
            }
        );
        return () => {
            isCurrent = false;
        };
    }, [read, pageSize, offset, attempt]);

    return {
        status,
        rows,
        hasMore: offset + pageSize < total,
        loadMore: useCallback(() => setOffset(before => before + pageSize), [pageSize]),
        retry: useCallback(() => {
            setStatus('loading');
            setAttempt(count => count + 1);
        }, []),
    };
}
