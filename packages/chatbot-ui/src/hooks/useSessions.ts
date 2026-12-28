import * as React from 'react';
import type { ChatSession, ChatSessions } from '../api/types';
import type { GatewayStreamClient } from '../api/GatewayStreamClient';
import type { MessageProps } from '../components/MessageBubble/MessageBubble';
import { awaitsItsSession, isSessionUnderWay, sessionCallsOf } from '../common/sessionCard';
import { useRefreshEvery } from './useRefreshEvery';

/** How often the cards are read again while a session works. */
export const SESSIONS_REFRESH_SECONDS = 3;

const NONE: ChatSessions = { sessions: [], turns: [], turn_expected: false };

interface UseSessionsOptions {
    gateway: GatewayStreamClient | null;
    conversationId: string | null;
    messages: MessageProps[];
    /** The chat is on screen: one that is closed asks for nothing. */
    isOpen: boolean;
    /** A turn runs on this page, so a call without a session is about to have one. */
    isBusy: boolean;
}

/**
 * What the sessions started in the open conversation are doing (platform ADR-026 §5).
 *
 * Read when a call to one appears or settles and when a turn ends, and every
 * {@link SESSIONS_REFRESH_SECONDS} while one works, or while the platform is to start a
 * turn here with what one answered. Read, not streamed: it costs no connection per
 * session, and shows the same after a reload and in another tab.
 */
export function useSessions({ gateway, conversationId, messages, isOpen, isBusy }: UseSessionsOptions): {
    sessions: ChatSession[];
    /** The conversation's newest turns, oldest first, whoever started them. The same array until one is added. */
    turns: string[];
    /** Read them again; resolves to them, or to `null` when they cannot be read. */
    refreshSessions: () => Promise<ChatSession[] | null>;
} {
    const [read, setRead] = React.useState<{ conversationId: string | null; said: ChatSessions }>(
        { conversationId: null, said: NONE }
    );
    const { sessions, turns, turn_expected: isTurnExpected } = read.conversationId === conversationId ? read.said : NONE;

    const calls = React.useMemo(() => messages.flatMap(message => sessionCallsOf(message.steps)), [messages]);
    const canRead = calls.length > 0 && Boolean(gateway?.getSessions && conversationId);

    const refreshSessions = React.useCallback(async () => {
        if (!gateway?.getSessions || !conversationId) return null;
        const next = await gateway.getSessions(conversationId);
        setRead(previous => {
            if (previous.conversationId !== conversationId) return { conversationId, said: next };
            // The same again: whatever draws it has nothing to do.
            const { said } = previous;
            return isSame(said, next)
                ? previous
                : { conversationId, said: { ...next, turns: isSame(said.turns, next.turns) ? said.turns : next.turns } };
        });
        return next.sessions;
    }, [gateway, conversationId]);

    const callsKey = calls.map(call => `${call.id}:${call.toolStatus}`).join(',');
    React.useEffect(() => {
        if (!canRead) return;
        refreshSessions().catch(error => console.warn('[useSessions] could not read the sessions', error));
    }, [canRead, callsKey, isBusy, refreshSessions]);

    const isMoreToCome = isTurnExpected
        || sessions.some(isSessionUnderWay)
        || (isBusy && calls.some(call => call.toolStatus === 'running' || awaitsItsSession(call, sessions)));
    useRefreshEvery(SESSIONS_REFRESH_SECONDS, isOpen && canRead && isMoreToCome, async () => {
        await refreshSessions();
    });

    return { sessions, turns, refreshSessions };
}

const isSame = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);
