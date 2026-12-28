import React from 'react';
import type { ConversationSummary } from '../../api/types';
import {
    chatsToOffer,
    insertMention,
    mentionTokenAt,
    mentionsIn,
    withMention,
    withMentionLinks,
    type ChatMention,
    type MentionMark,
} from '../../common/chatMentions';
import type { TextEdit, TypedToken } from '../../common/typedToken';
import { useChatActions, useChatState, useLabels } from '../../store/hooks';
import { usePickerKeys } from './usePickerKeys';
import { useTypedToken } from './useTypedToken';

const { useCallback, useEffect, useMemo, useState } = React;

/** A pause in the typing, before the server is asked. */
const TYPING_PAUSE_MS = 200;

const NO_SUMMARIES: readonly ConversationSummary[] = [];
const NO_CHATS: readonly ChatMention[] = [];

export interface ChatPickerOptions {
    text: string;
    /** The composer takes input and the host lets a message name other chats. */
    enabled: boolean;
    /** Puts an edited text in the field, with focus and the caret in it. */
    applyEdit: (edit: TextEdit) => void;
}

export interface ChatPickerState {
    /** The `@` the menu is open on. `null` too when no chat has what is typed: it is text then. */
    token: TypedToken | null;
    chats: readonly ChatMention[];
    activeIndex: number;
    setActiveIndex: (index: number) => void;
    /** Names the chat at `index` where the `@` is. */
    activate: (index: number) => void;
    /** Where the text names the chats the user picked. */
    marks: MentionMark[];
    /** The user typed: opens the menu on an `@`, filters it, or closes it. */
    onType: (text: string, caret: number) => void;
    /** The caret is at `caret`: moved off the token without typing, it closes the menu. */
    onCaret: (caret: number) => void;
    /** A key pressed in the field; whether it was the menu's. */
    onKey: (event: React.KeyboardEvent) => boolean;
    close: () => void;
    /** The text as it is sent: each chat named in it a link to that chat. */
    linked: (text: string) => string;
    /** The message went. */
    reset: () => void;
}

/**
 * The composer's `@`, typed at the start of a word (since 6.0): the user's other chats, the
 * latest first, filtered by title as they type, and of a chat in a project that project's
 * alone. The list the sidebar has is there at once; the server finds the older ones.
 */
export function useChatPicker({ text, enabled, applyEdit }: ChatPickerOptions): ChatPickerState {
    const conversations = useChatState(s => s.conversations);
    const starred = useChatState(s => s.starredConversations);
    const openId = useChatState(s => s.activeConversationId);
    const projectId = useChatState(s => s.chatProject?.uuid ?? null);
    const { untitledConversation } = useLabels();
    const actions = useChatActions();

    const { token: typed, onType, onCaret, close, dismiss, reset: resetToken } = useTypedToken({
        text, enabled, sign: '@', tokenAt: mentionTokenAt,
    });
    const query = typed?.query ?? null;
    const [found, setFound] = useState(NO_SUMMARIES);
    const [named, setNamed] = useState(NO_CHATS);

    // The list on screen has the latest of all chats, and may have few of a project's:
    // there the server is asked before anything is typed too.
    const isAsked = Boolean(query) || (query !== null && projectId !== null);
    useEffect(() => {
        if (!isAsked || query === null) {
            setFound(NO_SUMMARIES);
            return undefined;
        }
        let isCurrent = true;
        const timer = window.setTimeout(() => {
            actions.findConversations(query)
                .then(summaries => { if (isCurrent) setFound(summaries); })
                .catch(error => console.error('[Composer] finding a chat by its title failed', error));
        }, TYPING_PAUSE_MS);
        return () => {
            isCurrent = false;
            window.clearTimeout(timer);
        };
    }, [query, isAsked, projectId, actions]);

    const chats = useMemo(() => (query === null ? NO_CHATS : chatsToOffer({
        atHand: [...conversations, ...starred],
        found,
        query,
        openId,
        projectId,
        untitled: untitledConversation,
    })), [query, conversations, starred, found, openId, projectId, untitledConversation]);
    const token = chats.length > 0 ? typed : null;

    const marks = useMemo(() => mentionsIn(text, named), [text, named]);
    const linked = useCallback((sent: string) => withMentionLinks(sent, named), [named]);

    const activate = useCallback((index: number) => {
        const chat = chats[index];
        if (!chat || !token) return;
        close();
        setNamed(withMention(text, named, token.start, chat));
        applyEdit(insertMention(text, token, chat.title));
    }, [chats, token, close, text, named, applyEdit]);

    const { activeIndex, setActiveIndex, onKey } = usePickerKeys({
        token, count: chats.length, offersMatch: true, activate, dismiss,
    });

    const reset = useCallback(() => {
        resetToken();
        setNamed(NO_CHATS);
    }, [resetToken]);

    return { token, chats, activeIndex, setActiveIndex, activate, marks, onType, onCaret, onKey, close, linked, reset };
}
