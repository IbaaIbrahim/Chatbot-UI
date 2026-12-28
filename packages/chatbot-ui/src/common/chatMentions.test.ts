import { describe, expect, it } from 'vitest';
import type { ConversationSummary } from '../api/types';
import {
    chatsToOffer, insertMention, mentionTokenAt, mentionsIn, withMention, withMentionLinks, type ChatMention,
} from './chatMentions';

/** Another chat named with `@` (6.0): the token, the chats offered, and the link that is sent. */

const BUDGET: ChatMention = { id: '9dfb7c87-bb5d-4bdd-878e-8acd3625b105', title: 'Budget' };
const BUDGET_2027: ChatMention = { id: '0b6cc1a4-49a5-4b1c-9f1c-8a2f0c1d2e3f', title: 'Budget 2027' };

const summary = (uuid: string, title: string, day: number): ConversationSummary => ({
    uuid, title, created_at: `2026-12-${day}T09:00:00Z`, updated_at: `2026-12-${day}T09:00:00Z`, starred_at: null,
});

describe('the @ being typed', () => {
    it.each([
        ['@', { query: '', start: 0, end: 1 }],
        ['as in @bud', { query: 'bud', start: 6, end: 10 }],
        ['line\n@ميز', { query: 'ميز', start: 5, end: 9 }],
    ])('is a token at the start of a word: %j', (text, token) => {
        expect(mentionTokenAt(text, text.length)).toEqual(token);
    });

    it.each(['sam@example.com', 'price@', '@bud ', 'bud', ''])('is text elsewhere: %j', text => {
        expect(mentionTokenAt(text, text.length)).toBeNull();
    });
});

describe('the chats offered', () => {
    const atHand = [summary('a', 'Budget 2026', 10), summary('b', 'Travel', 20), summary('c', '', 15)];
    const offered = (query: string, found: ConversationSummary[] = [], openId: string | null = null) => (
        chatsToOffer({ atHand, found, query, openId, projectId: null, untitled: 'Untitled chat' }).map(chat => chat.title)
    );

    it('are the latest first, the open one left out', () => {
        expect(offered('')).toEqual(['Travel', 'Untitled chat', 'Budget 2026']);
        expect(offered('', [], 'b')).toEqual(['Untitled chat', 'Budget 2026']);
    });

    it('have what is typed in their title, and those the server found come after, once each', () => {
        const found = [summary('d', 'My BUDGET notes', 22), summary('a', 'Budget 2026', 10), summary('e', 'Lunch', 1)];
        expect(offered('budget', found)).toEqual(['Budget 2026', 'My BUDGET notes']);
    });

    it('are at most twenty', () => {
        const many = Array.from({ length: 30 }, (_, index) => summary(`m${index}`, `Chat ${index}`, 10));
        expect(chatsToOffer({
            atHand: many, found: [], query: '', openId: null, projectId: null, untitled: '',
        })).toHaveLength(20);
    });

    it('are those of the open chat\'s project, and of a chat in none the ones in none', () => {
        const steel = { uuid: 'steel', title: 'Steel' };
        const chats = [
            { ...summary('a', 'Offers', 20), project: steel }, { ...summary('b', 'Trip', 21), project: null },
            { ...summary('c', 'Old offers', 22), project: { uuid: 'copper', title: 'Copper' } },
        ];
        const reached = (projectId: string | null) => chatsToOffer({
            atHand: chats.slice(0, 2), found: chats.slice(1), query: '', openId: null, projectId, untitled: '',
        }).map(chat => chat.title);

        expect(reached('steel')).toEqual(['Offers']);
        expect(reached('copper')).toEqual(['Old offers']);
        expect(reached(null)).toEqual(['Trip']);
    });
});

describe('a chat named in a message', () => {
    it('takes the place of what was typed, with a space after it', () => {
        const token = mentionTokenAt('as in @bud, please', 10)!;
        expect(insertMention('as in @bud, please', token, 'Budget 2027')).toEqual({
            text: 'as in @Budget 2027 , please', caret: 19,
        });
        expect(insertMention('@ please', mentionTokenAt('@ please', 1)!, 'Budget')).toEqual({
            text: '@Budget please', caret: 8,
        });
    });

    it('is found by its whole title, the longer of two, and never inside another word', () => {
        const found = (text: string) => mentionsIn(text, [BUDGET, BUDGET_2027]).map(({ chat, start, end }) => [chat.id, start, end]);
        expect(found('@Budget 2027, @Budget.')).toEqual([[BUDGET_2027.id, 0, 12], [BUDGET.id, 14, 21]]);
        expect(found('@Budgets @Bud me@Budget')).toEqual([]);
    });

    it('is sent as a link the chat can open, the rest as written', () => {
        expect(withMentionLinks('Compare @Budget 2027 with *this*.', [BUDGET_2027]))
            .toBe(`Compare [@Budget 2027](#session_${BUDGET_2027.id}) with *this*.`);
        expect(withMentionLinks('@Budget', [])).toBe('@Budget');
    });

    it('keeps a title with the signs of markdown whole', () => {
        const odd = { id: BUDGET.id, title: 'Plan [draft] *v2* a_b' };
        expect(withMentionLinks('@Plan [draft] *v2* a_b', [odd]))
            .toBe(`[@Plan \\[draft\\] \\*v2\\* a\\_b](#session_${BUDGET.id})`);
    });

    it('is told from another of the same title by their order in the text', () => {
        const other = { ...BUDGET, id: BUDGET_2027.id };
        const text = '@Budget and @Bud';
        const named = withMention(text, [BUDGET], 12, other);
        expect(named).toEqual([BUDGET, other]);
        expect(mentionsIn('@Budget and @Budget ', named).map(mark => mark.chat.id)).toEqual([BUDGET.id, other.id]);

        // Named before the first, it comes before it; one no longer in the text is forgotten.
        expect(withMention('@Bud and @Budget', [BUDGET], 0, other)).toEqual([other, BUDGET]);
        expect(withMention('only @Bud', [BUDGET], 5, other)).toEqual([other]);
    });
});
