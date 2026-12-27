import * as React from 'react';
import type { ChatSession } from '../api/types';
import type { GatewayStreamClient } from '../api/GatewayStreamClient';
import type { MessageProps } from '../components/MessageBubble/MessageBubble';
import { isSessionUnderWay, sessionCallsOf } from '../common/sessionCard';
import { useRefreshEvery } from './useRefreshEvery';

/** How often the cards are read again while a session works. */
export const SESSIONS_REFRESH_SECONDS = 3;

const NONE: ChatSession[] = [];

interface UseSessionsOptions {
    gateway: GatewayStreamClient | null;
    conversationId: string | null;
    messages: MessageProps[];
    /** The chat is on screen: one that is closed asks for nothing. */
    isOpen: boolean;
    /** A turn runs on this page, so a call without a session yet is about to have one. */
    isBusy: boolean;
}

/**
 * What the sessions started in the open conversation are doing (platform ADR-026 §5).
 *
 * Read when a call to one appears or settles, and every {@link SESSIONS_REFRESH_SECONDS}
 * while one works. Read, not streamed: it costs no connection per session, and shows
 * the same after a reload and in another tab.
 */
export function useSessions({ gateway, conversationId, messages, isOpen, isBusy }: UseSessionsOptions): {
    sessions: ChatSession[];
    refreshSessions: () => Promise<void>;
} {
    const [read, setRead] = React.useState<{ conversationId: string | null; sessions: ChatSession[] }>(
        { conversationId: null, sessions: NONE }
    );
    const sessions = read.conversationId === conversationId ? read.sessions : NONE;

    const calls = React.useMemo(() => messages.flatMap(message => sessionCallsOf(message.steps)), [messages]);
    const canRead = calls.length > 0 && Boolean(gateway?.getSessions && conversationId);

    const refreshSessions = React.useCallback(async () => {
        if (!gateway?.getSessions || !conversationId) return;
        const next = await gateway.getSessions(conversationId);
        setRead(previous =>
            // The same cards again: whatever draws them has nothing to do.
            previous.conversationId === conversationId && JSON.stringify(previous.sessions) === JSON.stringify(next)
                ? previous
                : { conversationId, sessions: next }
        );
    }, [gateway, conversationId]);

    const callsKey = calls.map(call => `${call.id}:${call.toolStatus}`).join(',');
    React.useEffect(() => {
        if (!canRead) return;
        refreshSessions().catch(error => console.warn('[useSessions] could not read the sessions', error));
    }, [canRead, callsKey, refreshSessions]);

    const isOneAtWork = sessions.some(isSessionUnderWay)
        || (isBusy && calls.some(call => call.toolStatus === 'running'));
    useRefreshEvery(SESSIONS_REFRESH_SECONDS, isOpen && canRead && isOneAtWork, refreshSessions);

    return { sessions, refreshSessions };
}
