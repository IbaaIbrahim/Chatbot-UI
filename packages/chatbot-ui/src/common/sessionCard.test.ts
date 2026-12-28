import { describe, expect, it } from 'vitest';
import type { ChatSession } from '../api/types';
import type { MessageStep } from '../components/MessageBubble/MessageBubble';
import {
    awaitsItsSession,
    isSessionUnderWay,
    sessionIdOf,
    sessionStateOf,
    sessionTaskOf,
    sessionTitleOf,
    waitsOnSessionsForUser,
} from './sessionCard';

/** What a session's row says, from the session's state and from the call's own result. */

const call = (overrides: Partial<MessageStep> = {}): MessageStep => ({
    id: 'step-1', type: 'session', toolSlug: 'start_session', toolArgs: { title: 'Research' }, toolStatus: 'running', ...overrides,
});

const session = (overrides: Partial<ChatSession> = {}): ChatSession => ({
    step_uuid: 'step-1', session_id: 's-1', title: 'Supplier research', job_uuid: 'job-s',
    status: 'processing', started_at: '2026-12-27T10:00:00Z', waiting: false, credits_charged: 0,
    ...overrides,
});

const answered = (status: string, more: object = {}) =>
    call({ toolStatus: status === 'completed' ? 'completed' : 'failed', toolResult: { session_id: 's-1', title: 'Research', status, files: [], ...more } });

describe('sessionStateOf', () => {
    it.each([
        ['queued', { status: 'queued', started_at: null }],
        ['starting', { status: 'accepted', started_at: null }],
        ['working', {}],
        ['waiting', { waiting: true }],
        ['done', { status: 'completed' }],
        ['stopped', { status: 'cancelled' }],
        ['failed', { status: 'failed' }],
        ['failed', { status: 'expired' }],
    ] as const)('is %s for %j', (state, overrides) => {
        expect(sessionStateOf(call(), session(overrides as Partial<ChatSession>), false)).toBe(state);
    });

    it("follows the call's answer, which arrives before the next read does", () => {
        expect(sessionStateOf(answered('completed'), session({ waiting: true }), false)).toBe('done');
        expect(sessionStateOf(answered('cancelled'), session(), false)).toBe('stopped');
        // An answer that says the session has only begun is no end.
        expect(sessionStateOf(call({ toolStatus: 'completed', toolResult: { session_id: 's-1', status: 'started' } }), session(), true))
            .toBe('working');
    });

    it('goes by the call alone when nothing was read', () => {
        expect(sessionStateOf(call(), null, false)).toBe('starting');
        expect(sessionStateOf(answered('completed'), null, true)).toBe('done');
        // It did not wait: nothing has started, a message went out, or a session works.
        const said = (status: string) => call({ toolStatus: 'completed', toolResult: { title: 'Research', status } });
        expect(sessionStateOf(said('suggested'), null, true)).toBe('suggested');
        expect(sessionStateOf(said('sent'), null, true)).toBe('sent');
        expect([false, true].map(isTurnOver => sessionStateOf(said('started'), null, isTurnOver))).toEqual(['starting', 'unknown']);
        // Refused before there was a session, and never sent before the turn was stopped.
        expect(sessionStateOf(call({ toolStatus: 'failed', toolResult: { error_code: 'x' } }), null, false)).toBe('failed');
        expect(sessionStateOf(call(), null, true)).toBe('stopped');
    });
});

describe('what the row names', () => {
    it('is the session as it is called now, else as the call named it', () => {
        expect(sessionTitleOf(call(), session())).toBe('Supplier research');
        expect(sessionTitleOf(call(), null)).toBe('Research');
        expect(sessionTitleOf(call({ toolArgs: '{"title":"As text"}' }), session({ title: null }))).toBe('As text');
        expect(sessionTitleOf(call({ toolArgs: undefined }), null)).toBeNull();
        expect([sessionIdOf(call(), session()), sessionIdOf(answered('completed'), null), sessionIdOf(call(), null)])
            .toEqual(['s-1', 's-1', null]);
    });

    it('is what the task of a suggested one opens with', () => {
        const task = (prompt: string) => sessionTaskOf(call({ toolArgs: { title: 'Research', prompt } }));
        expect(task(' Find three. ')).toBe('Find three.');
        expect(task('Find three suppliers\nin Germany.\n \nContext: the plan is in the file.')).toBe('Find three suppliers\nin Germany.');
        expect(sessionTaskOf(call())).toBe('');
    });
});

describe('what the chat does meanwhile', () => {
    it('asks again while a session has a turn to end', () => {
        expect(['accepted', 'queued', 'processing', 'completed', 'cancelled', 'failed', 'expired']
            .filter(status => isSessionUnderWay(session({ status })))).toEqual(['accepted', 'queued', 'processing']);
    });

    it('and for one it started that was not there yet when it asked', () => {
        const started = call({ toolStatus: 'completed', toolResult: { session_id: 's-1', status: 'started' } });
        expect(awaitsItsSession(started, [])).toBe(true);
        expect(awaitsItsSession(call({ toolResult: { session_id: 's-1', status: 'sent' } }), [])).toBe(true);
        expect(awaitsItsSession(started, [session()])).toBe(false);
        expect(awaitsItsSession(answered('completed'), [])).toBe(false);
    });

    it('works on nothing only when every call still out is a session that waits for the user', () => {
        const waiting = session({ waiting: true });
        const other = call({ id: 'step-2' });
        expect(waitsOnSessionsForUser([call()], [waiting])).toBe(true);
        expect(waitsOnSessionsForUser([call(), other], [waiting])).toBe(false);
        expect(waitsOnSessionsForUser([call(), other], [waiting, { ...waiting, step_uuid: 'step-2' }])).toBe(true);
        expect(waitsOnSessionsForUser([call({ toolStatus: 'completed' })], [waiting])).toBe(false);
        expect(waitsOnSessionsForUser(undefined, [])).toBe(false);
    });
});
