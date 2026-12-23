import * as React from 'react';
import type { HostListStatus } from '../store/types';

const { useCallback, useEffect, useRef, useState } = React;

export interface HostListOptions<Item> {
    /**
     * Reads the list through the host's adapter, or `null` without one. Read
     * through a ref and keyed on whether there is one, not on its identity: a
     * host writing its adapter inline must not re-read the list on every render.
     */
    list: (() => Promise<Item[]>) | null;
    /** What of the answer is kept. */
    keep: (listed: Item[]) => Item[];
    /** Whose list it is: another value (another client, so perhaps another user) empties it. */
    owner: unknown;
    /** The provider's prop it comes from, for the console when a read fails. */
    what: string;
}

export interface HostList<Item> {
    items: Item[];
    status: HostListStatus;
    /** Reads the list again, one read at a time; resolves once the read settled. */
    refresh: () => Promise<void>;
    /**
     * Changes the items in place. A read on its way is dropped with
     * `dropRead`: it may have been answered before the change was made.
     */
    change: (update: (items: Item[]) => Item[], options?: { dropRead?: boolean }) => void;
}

/**
 * A list the host reads through its own backend for the composer (since 5.1):
 * the skills of the `/` menu and the MCP servers of the `+` menu.
 */
export function useHostList<Item>({ list, keep, owner, what }: HostListOptions<Item>): HostList<Item> {
    const latest = useRef({ list, keep, what });
    latest.current = { list, keep, what };
    const hasList = list !== null;

    const [items, setItems] = useState<Item[]>([]);
    const [status, setStatus] = useState<HostListStatus>('idle');
    const readRef = useRef<Promise<void> | null>(null);
    // A read of an earlier generation is dropped when it lands.
    const generationRef = useRef(0);

    useEffect(() => {
        generationRef.current += 1;
        readRef.current = null;
        setItems([]);
        setStatus('idle');
    }, [owner, hasList]);

    const refresh = useCallback((): Promise<void> => {
        const readList = latest.current.list;
        if (!readList) return Promise.resolve();
        if (readRef.current) return readRef.current;
        const generation = generationRef.current;
        setStatus('loading');
        const read = Promise.resolve()
            .then(readList)
            .then(
                listed => {
                    if (generation !== generationRef.current) return;
                    setItems(latest.current.keep(listed));
                    setStatus('ready');
                },
                error => {
                    if (generation !== generationRef.current) return;
                    console.error(`[chatbot-ui] listing ${latest.current.what} failed`, error);
                    setStatus('failed');
                }
            )
            .finally(() => {
                if (readRef.current === read) readRef.current = null;
            });
        readRef.current = read;
        return read;
    }, []);

    const change = useCallback<HostList<Item>['change']>((update, { dropRead = false } = {}) => {
        if (dropRead && readRef.current) {
            generationRef.current += 1;
            readRef.current = null;
            setStatus('ready');
        }
        setItems(update);
    }, []);

    return { items, status, refresh, change };
}
