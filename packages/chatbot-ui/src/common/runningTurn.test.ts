import { describe, expect, it } from 'vitest';
import type { ConversationJob, ConversationStep } from '../api/types';
import { TURN_SILENCE_LIMIT_MS, findTurnToFollow, isFirstTurn, turnStateOf } from './runningTurn';

/** Which turn a tab that did not send it takes for running, from the history alone. */

const NOW = Date.parse('2026-12-26T07:47:18Z');
const STARTED = '2026-12-26T07:46:00Z';

function job(uuid: string, overrides: Partial<ConversationJob> = {}): ConversationJob {
    return {
        uuid,
        user_prompt: 'question',
        status: 'processing',
        total_steps: null,
        total_input_tokens: null,
        total_output_tokens: null,
        total_credits_charged: null,
        created_at: STARTED,
        updated_at: STARTED,
        attachments: [],
        steps: [],
        ...overrides,
    };
}

const step = (started_at: string, completed_at: string | null = null) =>
    ({ uuid: 's', step_type: 'tool_call', status: 'running', started_at, completed_at }) as ConversationStep;

const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

describe('findTurnToFollow', () => {
    it('is the last turn while it runs', () => {
        const jobs = [job('done', { status: 'completed' }), job('running')];
        expect(findTurnToFollow(jobs, NOW)).toEqual({
            jobUuid: 'running', startedAt: STARTED, lastActivityAt: Date.parse(STARTED), questionnaires: [],
        });
    });

    it.each(['completed', 'failed', 'cancelled', 'expired'])('is nothing once the last turn is %s', status => {
        // The earlier turn never ended: abandoned, and the user moved on.
        expect(findTurnToFollow([job('abandoned'), job('last', { status })], NOW)).toBeNull();
        expect(findTurnToFollow([], NOW)).toBeNull();
    });

    it('does not believe a status alone: a turn silent for longer than a run may be is not running', () => {
        const longAgo = minutesAgo(TURN_SILENCE_LIMIT_MS / 60_000 + 1);
        const silent = { created_at: longAgo, updated_at: longAgo };
        expect(findTurnToFollow([job('abandoned', silent)], NOW)).toBeNull();
        // The same row with a step from a minute ago, its own or a sub-agent's.
        expect(findTurnToFollow([job('alive', { ...silent, steps: [step(minutesAgo(1))] })], NOW)).not.toBeNull();
        const child = job('child', { ...silent, steps: [step(longAgo, minutesAgo(1))] });
        expect(findTurnToFollow([job('alive', { ...silent, sub_agent_jobs: [child] })], NOW)).not.toBeNull();
    });

    it('is a turn waiting on the user however long that takes', () => {
        const longAgo = minutesAgo(60 * 48);
        const pending_approvals = [{ approval_uuid: 'a', tool_slug: 't', tool_input: {}, dispatch_mode: 'kafka' }];
        const waiting = job('waiting', { created_at: longAgo, updated_at: longAgo, pending_approvals });
        expect(findTurnToFollow([waiting], NOW)?.jobUuid).toBe('waiting');
    });

    it('is a turn waiting on a questionnaire however long that takes, and names it', () => {
        const longAgo = minutesAgo(60 * 48);
        const silent = { created_at: longAgo, updated_at: longAgo };
        const asked = (overrides: Partial<ConversationStep> = {}) => ({
            ...step(longAgo),
            status: 'waiting',
            waiting_for: 'client_tool',
            dispatch_mode: 'client',
            tool_slug: 'ask_user_questions',
            tool_input: { questions: [] },
            ...overrides,
        }) as ConversationStep;

        const questionnaire = { stepUuid: 's', toolSlug: 'ask_user_questions', toolInput: { questions: [] } };
        expect(findTurnToFollow([job('asks', { ...silent, steps: [asked()] })], NOW)?.questionnaires)
            .toEqual([{ jobUuid: 'asks', ...questionnaire }]);
        const child = job('child', { ...silent, steps: [asked()] });
        expect(findTurnToFollow([job('parent', { ...silent, sub_agent_jobs: [child] })], NOW)?.questionnaires)
            .toEqual([{ jobUuid: 'child', ...questionnaire }]);

        // Nobody here can answer a tool of the host's, a call recorded as
        // `running` had an hour, and a turn that is over asks nothing.
        for (const turn of [
            { steps: [asked({ tool_slug: 'apply_change' })] },
            { steps: [asked({ status: 'running', waiting_for: null })] },
            { steps: [asked()], status: 'cancelled' },
        ]) {
            expect(findTurnToFollow([job('silent', { ...silent, ...turn })], NOW)).toBeNull();
        }
    });

    it('is the child that took the turn over, never one that was only delegated to', () => {
        const parent = job('parent', { status: 'completed' });
        const heir = job('heir', { triggered_by_job_uuid: 'parent', handoff: true });
        expect(findTurnToFollow([parent, heir], NOW)?.jobUuid).toBe('heir');
        // Listed at top level because its parent's step is not stored yet.
        const delegated = job('delegated', { triggered_by_job_uuid: 'root' });
        expect(findTurnToFollow([job('root'), delegated], NOW)?.jobUuid).toBe('root');
    });
});

describe('isFirstTurn', () => {
    it("counts the user's messages, not the agents they started", () => {
        const child = job('child', { triggered_by_job_uuid: 'one', handoff: true });
        expect(isFirstTurn([job('one'), child])).toBe(true);
        expect(isFirstTurn([job('one'), job('two')])).toBe(false);
        expect(isFirstTurn([])).toBe(false);
    });
});

describe('turnStateOf', () => {
    it('says nothing of a job the history does not list', () => {
        expect(turnStateOf([job('one')], 'other')).toBeNull();
        expect(turnStateOf([job('one', { status: 'expired' })], 'one')?.isOver).toBe(true);
    });
});
