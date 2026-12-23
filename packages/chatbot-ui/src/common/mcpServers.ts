/**
 * The MCP servers the composer's `+` menu lists, each with the user's own
 * switch (since 5.1).
 *
 * A server switched off gives the user's next messages none of its tools (the
 * platform's `core.user_capability_switches`); its skills have switches of
 * their own and stay (as of 2026-12-23). A switch only narrows what the
 * organisation and its plan allow. As with the skills, the library lists and
 * switches nothing itself: the host's `mcpServers` adapter does, through its
 * own backend. Pure and free of I/O.
 */

/**
 * One MCP server that reaches the user, as the host's backend lists it: the
 * fields of the platform's capabilities listing, which may be passed through
 * unchanged.
 */
export interface ChatMcpServer {
    uuid: string;
    name: string;
    /** `false` when the user switched it off; anything else reads as on. */
    enabled?: boolean | null;
}

/** The servers to list: one of each uuid, sorted by name. A server without a uuid or a name is dropped. */
export function listedMcpServers(servers: readonly ChatMcpServer[] | null | undefined): ChatMcpServer[] {
    const byUuid = new Map<string, ChatMcpServer>();
    for (const server of servers ?? []) {
        if (server?.uuid && server.name && !byUuid.has(server.uuid)) byUuid.set(server.uuid, server);
    }
    return [...byUuid.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** The servers whose name holds the query, case ignored. An empty query matches every server. */
export function filterMcpServers(servers: readonly ChatMcpServer[], query: string): ChatMcpServer[] {
    const needle = query.trim().toLowerCase();
    return servers.filter(server => server.name.toLowerCase().includes(needle));
}

/** The servers with `uuid`'s switch set. */
export function withMcpServerEnabled(
    servers: readonly ChatMcpServer[],
    uuid: string,
    enabled: boolean,
): ChatMcpServer[] {
    return servers.map(server => (server.uuid === uuid ? { ...server, enabled } : server));
}
