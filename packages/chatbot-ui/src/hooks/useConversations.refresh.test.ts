import { describe, expect, it } from 'vitest';
import type { ConversationSummary } from '../api/types';
import { withNewestPage } from './useConversations';

/** What the list keeps and drops when its newest page is read again behind the user's back. */

const summary = (uuid: string, minute: number, overrides: Partial<ConversationSummary> = {}): ConversationSummary => ({
    uuid,
    title: uuid,
    created_at: '2026-12-26T08:00:00Z',
    updated_at: `2026-12-26T09:${String(minute).padStart(2, '0')}:00Z`,
    starred_at: null,
    ...overrides,
});
const ids = (list: ConversationSummary[]) => list.map(item => item.uuid);

describe('withNewestPage', () => {
    it('puts what is new first and keeps the older pages', () => {
        const shown = [summary('c', 30), summary('b', 20), summary('a', 10)];
        const page = [summary('d', 40), summary('c', 30)];
        expect(ids(withNewestPage(shown, page, page, false))).toEqual(['d', 'c', 'b', 'a']);
    });

    it('drops one deleted elsewhere, which would be on the page if it still existed', () => {
        const shown = [summary('c', 30), summary('b', 20), summary('a', 10)];
        const page = [summary('c', 30), summary('a', 10)];
        expect(ids(withNewestPage(shown, page, page, false))).toEqual(['c', 'a']);
        expect(ids(withNewestPage(shown, [], [], true))).toEqual([]);
    });

    it('moves one starred elsewhere out of its group', () => {
        const starred = summary('b', 20, { starred_at: '2026-12-26T09:21:00Z' });
        const page = [summary('c', 30), starred, summary('a', 10)];
        const shown = [summary('c', 30), summary('b', 20), summary('a', 10)];
        const isStarred = (item: ConversationSummary) => Boolean(item.starred_at);
        expect(ids(withNewestPage(shown, page.filter(item => !isStarred(item)), page, false))).toEqual(['c', 'a']);
        expect(ids(withNewestPage([], page.filter(isStarred), page, false))).toEqual(['b']);
    });

    it('is the same list when nothing changed, so nothing is drawn again', () => {
        const shown = [summary('b', 20), summary('a', 10)];
        const page = [summary('b', 20)];
        expect(withNewestPage(shown, page, page, false)).toBe(shown);
        const renamed = [summary('b', 20, { title: 'Renamed' })];
        expect(withNewestPage(shown, renamed, renamed, false)[0].title).toBe('Renamed');
    });
});
