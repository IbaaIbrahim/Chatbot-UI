/**
 * Another chat the user names in a message with `@` (since 6.0; platform ADR-026 §6).
 *
 * In the composer it is `@its title`. It is sent as `[@its title](#session_<id>)`, the
 * link the agent itself writes: the agent has the id and can read that chat without
 * looking for it, and the sent message shows a link that opens it. So a message says
 * all of it in its own text, and nothing travels beside it. Pure and free of I/O.
 */
import type { ConversationSummary } from '../api/types';
import { tokenAt, type TextEdit, type TextRange, type TypedToken } from './typedToken';

export interface ChatMention {
    /** The conversation's id. */
    id: string;
    title: string;
}

/** An `@title` in a text, from the `@` to the title's end, and the chat it names. */
export interface MentionMark extends TextRange {
    chat: ChatMention;
}

/** The menu's longest list. An older chat is found by typing. */
const MOST_OFFERED = 20;

/** The `@` token the caret is at the end of, or `null`. */
export function mentionTokenAt(text: string, caret: number): TypedToken | null {
    return tokenAt(text, caret, '@');
}

export interface ChatsToOffer {
    /** The chats the list has already, in any order. */
    atHand: readonly ConversationSummary[];
    /** What the server found for the query, the latest first. */
    found: readonly ConversationSummary[];
    /** What is typed after the `@`. */
    query: string;
    /** The open chat, which is not offered. */
    openId: string | null;
    /** The project it is in, `null` for none. A chat reaches those in the same project, or in none like itself. */
    projectId: string | null;
    /** What a chat without a title is called. */
    untitled: string;
}

/**
 * The chats the open one reaches whose title holds the query, case ignored: the latest of
 * those at hand, then what the server found besides, so that no row moves when its answer
 * comes.
 */
export function chatsToOffer({ atHand, found, query, openId, projectId, untitled }: ChatsToOffer): ChatMention[] {
    const latestFirst = [...atHand].sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at));
    const needle = query.toLowerCase();
    const offered = new Map<string, ChatMention>();
    [...latestFirst, ...found].forEach(({ uuid, title, project }) => {
        const name = title || untitled;
        if (uuid === openId || offered.has(uuid) || !name.toLowerCase().includes(needle)) return;
        if ((project?.uuid ?? null) !== projectId) return;
        offered.set(uuid, { id: uuid, title: name });
    });
    return [...offered.values()].slice(0, MOST_OFFERED);
}

/** The text with `@title` in place of the token, and the caret after the space that follows it. */
export function insertMention(text: string, token: TypedToken, title: string): TextEdit {
    const before = text.slice(0, token.start);
    const after = text.slice(token.end);
    return {
        text: `${before}@${title}${after.startsWith(' ') ? '' : ' '}${after}`,
        caret: before.length + title.length + 2,
    };
}

/** A letter or digit right after a title makes it another word: `@Budget 2027` is not in `@Budget 20270`. */
const GOES_ON = /^[\p{L}\p{N}]/u;

/**
 * Where the text names the chats in `named`, in the text's order: each once, so two of one
 * title are told apart by their order. Where two titles fit, it is the longer.
 */
export function mentionsIn(text: string, named: readonly ChatMention[]): MentionMark[] {
    const left = [...named].sort((one, other) => other.title.length - one.title.length);
    const marks: MentionMark[] = [];
    for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
        const start = at;
        if (start > 0 && !/\s/.test(text.charAt(start - 1))) continue;
        const index = left.findIndex(({ title }) => (
            text.startsWith(title, start + 1) && !GOES_ON.test(text.slice(start + 1 + title.length))
        ));
        if (index === -1) continue;
        const [chat] = left.splice(index, 1);
        marks.push({ chat, start, end: start + 1 + chat.title.length });
        at = start + chat.title.length;
    }
    return marks;
}

/** `named` once `chat` is picked at `start`: what the text still names, in the text's order. */
export function withMention(
    text: string,
    named: readonly ChatMention[],
    start: number,
    chat: ChatMention,
): ChatMention[] {
    const marks = mentionsIn(text, named);
    return [
        ...marks.filter(mark => mark.end <= start).map(mark => mark.chat),
        chat,
        ...marks.filter(mark => mark.start > start).map(mark => mark.chat),
    ];
}

/** What markdown would read as its own inside a link's text. */
const MARKDOWN_SIGNS = /[\\`*_[\]<>&~]/g;

/** The message as it is sent: each `@title` a link to its chat. */
export function withMentionLinks(text: string, named: readonly ChatMention[]): string {
    let sent = '';
    let from = 0;
    mentionsIn(text, named).forEach(({ chat, start, end }) => {
        const title = chat.title.replace(MARKDOWN_SIGNS, sign => `\\${sign}`);
        sent += `${text.slice(from, start)}[@${title}](#session_${chat.id})`;
        from = end;
    });
    return sent + text.slice(from);
}
