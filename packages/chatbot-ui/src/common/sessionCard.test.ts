import { describe, expect, it } from 'vitest';
import type { ChatSession, SessionWaiting } from '../api/types';
import type { MessageStep } from '../components/MessageBubble/MessageBubble';
import {
    awaitsItsSession,
    isSessionUnderWay,
    sessionAnswerOf,
    sessionFilesOf,
    sessionIdOf,
    sessionStateOf,
    sessionTaskOf,
    sessionTitleOf,
    waitsOnSessionsForUser,
} from './sessionCard';

/** What a session's card says, from the session's state and from the call's own result. */

const call = (overrides: Partial<MessageStep> = {}): MessageStep => ({
    id: 'step-1', type: 'session', toolSlug: 'start_session', toolArgs: { title: 'Research' }, toolStatus: 'running', ...overrides,
});

const session = (overrides: Partial<ChatSession> = {}): ChatSession => ({
    step_uuid: 'step-1', session_id: 's-1', title: 'Supplier research', hidden: true, agent: null, job_uuid: 'job-s',
    status: 'processing', error_code: null, started_at: '2026-12-27T10:00:00Z', ended_at: null,
    tools: [], current_tool: null, credits_charged: 0, files: [], waiting: [],
    ...overrides,
});

const approval: SessionWaiting = {
    approval_uuid: 'ap-1', tool_slug: 'apply', tool_input: {}, dispatch_mode: 'mcp',
    job_uuid: 'job-s', session_id: 's-1', session_title: 'Supplier research',
};

const file = { file_id: 'f-1', job_uuid: 'job-s', filename: 'chart.png', content_type: 'image/png', size_bytes: 10 };
const urlOf = (job: string, id: string) => `${job}/${id}`;

const answered = (status: string, more: object = {}) =>
    call({ toolStatus: status === 'completed' ? 'completed' : 'failed', toolResult: { session_id: 's-1', title: 'Research', status, files: [], ...more } });

describe('sessionStateOf', () => {
    it.each([
        ['queued', { status: 'queued', started_at: null }],
        ['starting', { status: 'accepted', started_at: null }],
        ['working', {}],
        ['waiting', { waiting: [approval] }],
        ['done', { status: 'completed' }],
        ['stopped', { status: 'cancelled' }],
        ['failed', { status: 'failed' }],
        ['failed', { status: 'expired' }],
    ] as const)('is %s for %j', (state, overrides) => {
        expect(sessionStateOf(call(), session(overrides as Partial<ChatSession>), false)).toBe(state);
    });

    it("follows the call's answer, which arrives before the next read does", () => {
        expect(sessionStateOf(answered('completed'), session({ waiting: [approval] }), false)).toBe('done');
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

describe('what the card names', () => {
    it('is the session as it is called now, else as the call named it', () => {
        expect(sessionTitleOf(call(), session())).toBe('Supplier research');
        expect(sessionTitleOf(call(), null)).toBe('Research');
        expect(sessionTitleOf(call({ toolArgs: '{"title":"As text"}' }), session({ title: null }))).toBe('As text');
        expect(sessionTitleOf(call({ toolArgs: undefined }), null)).toBeNull();
        expect([sessionIdOf(call(), session()), sessionIdOf(answered('completed'), null), sessionIdOf(call(), null)])
            .toEqual(['s-1', 's-1', null]);
    });

    it('is its answer and files, from the result alone once the session is not read any more', () => {
        const step = answered('completed', { answer: ' Three suppliers. ', files: [file] });
        expect(sessionAnswerOf(step)).toBe('Three suppliers.');
        expect(sessionFilesOf(step, null, urlOf)).toMatchObject([{ attachment_uuid: 'f-1', download_url: 'job-s/f-1' }]);
        // The read before the answer knew of none yet.
        expect(sessionFilesOf(step, session(), urlOf)).toHaveLength(1);
        // Those of the sessions under it are in the state only.
        const both = [file, { ...file, file_id: 'f-2' }];
        expect(sessionFilesOf(step, session({ files: both }), urlOf)).toHaveLength(2);
        expect(sessionAnswerOf(call())).toBe('');
        expect(sessionFilesOf(call(), null, urlOf)).toEqual([]);
    });

    it('is the task of one that is only suggested', () => {
        expect(sessionTaskOf(call({ toolArgs: { title: 'Research', prompt: ' Find three. ' } }))).toBe('Find three.');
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
        const waiting = session({ waiting: [approval] });
        const other = call({ id: 'step-2' });
        expect(waitsOnSessionsForUser([call()], [waiting])).toBe(true);
        expect(waitsOnSessionsForUser([call(), other], [waiting])).toBe(false);
        expect(waitsOnSessionsForUser([call(), other], [waiting, { ...waiting, step_uuid: 'step-2' }])).toBe(true);
        expect(waitsOnSessionsForUser([call({ toolStatus: 'completed' })], [waiting])).toBe(false);
        expect(waitsOnSessionsForUser(undefined, [])).toBe(false);
    });
});
