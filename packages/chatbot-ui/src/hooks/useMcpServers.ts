import * as React from 'react';
import { listedMcpServers, withMcpServerEnabled, type ChatMcpServer } from '../common/mcpServers';
import type { McpServersAdapter } from '../store/types';
import { useHostList, type HostList } from './useHostList';

const { useCallback, useRef } = React;

/** A switch on its way to the host's backend: what the user asked for last, and the request behind it. */
interface SwitchInFlight {
    enabled: boolean;
    request: Promise<void>;
}

export interface McpServersState extends Pick<HostList<ChatMcpServer>, 'status' | 'refresh'> {
    servers: ChatMcpServer[];
    /** Flips the switch at once, and back if the host refuses. Resolves once it settled; never rejects. */
    setEnabled: (uuid: string, enabled: boolean) => Promise<void>;
}

/**
 * The user's MCP servers and their switches, through the host's adapter.
 *
 * A server's switches go out one after another, so the last one pressed is
 * the one that stands; until it settles, a list read meanwhile does not undo
 * it. `onSwitched` runs once a change is kept.
 */
export function useMcpServers(
    adapter: McpServersAdapter | undefined,
    owner: unknown,
    onSwitched: () => void,
): McpServersState {
    const latest = useRef({ adapter, onSwitched });
    latest.current = { adapter, onSwitched };
    const inFlight = useRef(new Map<string, SwitchInFlight>());

    const { items, status, refresh, change } = useHostList<ChatMcpServer>({
        list: adapter ? () => adapter.list() : null,
        keep: listed => listedMcpServers(listed).map(server => {
            const pending = inFlight.current.get(server.uuid);
            return pending ? { ...server, enabled: pending.enabled } : server;
        }),
        owner,
        what: 'mcpServers',
    });

    const setEnabled = useCallback((uuid: string, enabled: boolean): Promise<void> => {
        const host = latest.current.adapter;
        if (!host) return Promise.resolve();
        change(servers => withMcpServerEnabled(servers, uuid, enabled));

        const isLast = () => inFlight.current.get(uuid)?.request === request;
        const request: Promise<void> = (inFlight.current.get(uuid)?.request ?? Promise.resolve())
            .then(() => host.setEnabled(uuid, enabled))
            .then(
                () => {
                    if (!isLast()) return;
                    inFlight.current.delete(uuid);
                    change(servers => servers, { dropRead: true });
                    latest.current.onSwitched();
                },
                error => {
                    console.error('[chatbot-ui] switching an MCP server failed', error);
                    if (!isLast()) return;
                    inFlight.current.delete(uuid);
                    change(servers => withMcpServerEnabled(servers, uuid, !enabled), { dropRead: true });
                }
            );
        inFlight.current.set(uuid, { enabled, request });
        return request;
    }, [change]);

    return { servers: items, status, refresh, setEnabled };
}
