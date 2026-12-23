import React from 'react';
import { estimateDirection } from '../../common/direction';
import { formatLabel } from '../../common/labels';
import { filterMcpServers } from '../../common/mcpServers';
import { useChatActions, useChatState, useIcons, useLabels } from '../../store/hooks';

export interface McpServerListProps {
    /** Closes the menu, once "Manage connections" opened the host's settings. */
    onLeave: () => void;
}

/**
 * The user's MCP servers, each with its switch (since 5.1): a search field,
 * one line per server, and the host's settings. A switch moves at once and
 * holds from the user's next message.
 */
export const McpServerList: React.FC<McpServerListProps> = ({ onLeave }) => {
    const servers = useChatState(s => s.mcpServers);
    const status = useChatState(s => s.mcpServersStatus);
    const canManage = useChatState(s => s.canManageMcpServers);
    const actions = useChatActions();
    const labels = useLabels();
    const icons = useIcons();
    const [query, setQuery] = React.useState('');

    const shown = filterMcpServers(servers, query);
    const failed = status === 'failed' && servers.length === 0;

    let notice: string | null = null;
    if (failed) notice = labels.mcpServersLoadFailed;
    else if (servers.length === 0) notice = status === 'ready' ? labels.noMcpServers : labels.loadingMcpServers;
    else if (shown.length === 0) notice = formatLabel(labels.noMcpServersMatch, { query: query.trim() });

    return (
        <>
            {servers.length > 0 && (
                <input
                    type="text"
                    role="searchbox"
                    className="cb-menu-search"
                    dir={estimateDirection(query)}
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                    placeholder={labels.searchMcpServers}
                    aria-label={labels.searchMcpServers}
                />
            )}
            <div className="cb-menu-scroll">
                {notice && <div className="cb-menu-notice cb-bidi" dir={estimateDirection(notice)} role="status">{notice}</div>}
                {failed && (
                    <button type="button" className="cb-menu-item" onClick={() => void actions.refreshMcpServers()}>
                        <span className="cb-menu-item-label">{labels.retryMcpServers}</span>
                    </button>
                )}
                {shown.map(({ uuid, name, enabled }) => {
                    const isOn = enabled !== false;
                    return (
                        <button
                            key={uuid}
                            type="button"
                            role="switch"
                            aria-checked={isOn}
                            className="cb-menu-item"
                            onClick={() => void actions.setMcpServerEnabled(uuid, !isOn)}
                        >
                            <span className="cb-mcp-server-initial" aria-hidden>{Array.from(name)[0].toUpperCase()}</span>
                            <span className="cb-menu-item-label cb-bidi" dir="auto" title={name}>{name}</span>
                            <span className="cb-menu-switch" aria-hidden />
                        </button>
                    );
                })}
            </div>
            {canManage && (
                <>
                    <div className="cb-menu-separator" role="presentation" />
                    <button
                        type="button"
                        className="cb-menu-item"
                        onClick={() => {
                            onLeave();
                            actions.manageMcpServers();
                        }}
                    >
                        <span className="cb-menu-item-icon" aria-hidden>{icons.mcpServers}</span>
                        <span className="cb-menu-item-label">{labels.manageMcpServers}</span>
                        <span className="cb-menu-item-icon is-trailing is-directional" aria-hidden>{icons.openSettings}</span>
                    </button>
                </>
            )}
        </>
    );
};
