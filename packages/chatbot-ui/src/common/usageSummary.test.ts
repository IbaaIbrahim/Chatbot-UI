import { describe, expect, it } from 'vitest';
import type { ChatSession, UsageFigures } from '../api/types';
import type { MessageProps } from '../components/MessageBubble/MessageBubble';
import { summarizeUsage } from './usageSummary';

/** What a turn cost: the chat's own run, and the sessions it started. */

const figures = (credits_charged: number): UsageFigures =>
    ({ steps: 2, input_tokens: 100, output_tokens: 10, credits_charged, credits_waived: 0 });

const answer = (id: string, credits: number, ...calls: string[]): MessageProps => ({
    id, role: 'assistant', usage: figures(credits),
    steps: calls.map(step => ({ id: step, type: 'session', toolStatus: 'completed' })),
});

const session = (step_uuid: string, credits_charged: number) => ({ step_uuid, credits_charged }) as ChatSession;

describe('summarizeUsage', () => {
    it("adds a turn's sessions to it, each to the turn that started it", () => {
        const messages = [answer('a', 3, 's-1'), answer('b', 2, 's-2', 's-3')];
        const summary = summarizeUsage(messages, false, [session('s-1', 5), session('s-2', 1.5), session('s-3', 0.5)])!;
        expect(summary.turn.credits_charged).toBe(4);
        expect(summary.ownCredits).toBe(2);
        expect(summary.sessions).toEqual({ count: 2, credits: 2 });
        expect(summary.conversationCredits).toBe(12);
    });

    it("takes the platform's count of the whole message when that is more, as before a card is read", () => {
        const live = { ...answer('a', 1, 's-1'), tree: { credits_spent: 6, max_tree_credits: 50 } };
        expect(summarizeUsage([live], true)).toMatchObject({ turn: { credits_charged: 6 }, ownCredits: 1, sessions: null });
        expect(summarizeUsage([live], true, [session('s-1', 7)])!.turn.credits_charged).toBe(8);
    });

    it('is a plain turn without sessions, and nothing before a turn has cost anything', () => {
        expect(summarizeUsage([answer('a', 3)], false)).toMatchObject({ turn: figures(3), ownCredits: 3, sessions: null });
        expect(summarizeUsage([{ id: 'u', role: 'user', content: 'hi' }], false)).toBeNull();
    });
});
