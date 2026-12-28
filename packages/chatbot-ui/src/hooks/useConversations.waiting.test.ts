import { describe, expect, it } from 'vitest';
import { jobsToMessageProps } from './useConversations';
import { setConfirmStatus } from './messageSteps';
import { findPendingClientToolCalls } from '../common/pendingCalls';
import type { MessageStep } from '../components/MessageBubble/MessageBubble';
import type { ConversationJob, ConversationStep, PendingApproval } from '../api/types';

/**
 * A call that waits on somebody, read from the history: a step whose status is
 * `waiting`. It has not failed, a held one is drawn once, and only some of them
 * are the application's to answer.
 */

let sequence = 0;

function step(overrides: Partial<ConversationStep> = {}): ConversationStep {
    sequence += 1;
    return {
        uuid: `step-${sequence}`, step_type: 'tool_call', step_sequence: sequence, status: 'completed',
        request_message: null, response_payload: null, tool_slug: 'analyze_file', tool_input: {}, tool_output: null,
        dispatch_mode: 'kafka', input_tokens: 0, output_tokens: 0, credits_charged: 0,
        started_at: '2026-12-26T10:00:00Z', completed_at: null,
        ...overrides,
    };
}

function job(steps: ConversationStep[], overrides: Partial<ConversationJob> = {}): ConversationJob {
    return {
        uuid: 'job-1', user_prompt: 'Look at the file', status: 'processing',
        total_steps: null, total_input_tokens: null, total_output_tokens: null, total_credits_charged: null,
        created_at: '2026-12-26T10:00:00Z', updated_at: '2026-12-26T10:00:00Z', attachments: [], steps,
        ...overrides,
    };
}

const held = (approvalUuid: string, overrides: Partial<ConversationStep> = {}) =>
    step({ status: 'waiting', waiting_for: 'approval', waiting_ref: approvalUuid, ...overrides });

const approval = (uuid: string, toolSlug = 'analyze_file'): PendingApproval =>
    ({ approval_uuid: uuid, tool_slug: toolSlug, tool_input: {}, dispatch_mode: 'kafka' });

const drawn = (...jobs: ConversationJob[]): MessageStep[] =>
    jobsToMessageProps(jobs).find(message => message.role === 'assistant')?.steps ?? [];

const summary = (steps: MessageStep[]) => steps.map(row => [row.type, row.id, row.toolStatus ?? row.confirmStatus]);

describe('jobsToMessageProps — a waiting call', () => {
    it.each(['approval', 'sign_in', 'client_tool', 'input_required', 'server_task', 'operator_action'])(
        'is in progress while it waits for %s', waitingFor => {
            const waiting = step({ status: 'waiting', waiting_for: waitingFor });
            expect(summary(drawn(job([waiting])))).toEqual([['tool-call', waiting.uuid, 'running']]);
        },
    );

    it('has failed once its job ended without an answer', () => {
        const waiting = step({ status: 'waiting', waiting_for: 'client_tool' });
        expect(drawn(job([waiting], { status: 'cancelled' }))[0].toolStatus).toBe('failed');
    });

    it('is the card of a session while it waits for one, and stays its card', () => {
        const asked = step({
            status: 'waiting', waiting_for: 'session', tool_slug: 'start_session', dispatch_mode: 'session',
            tool_input: { title: 'Supplier research' },
        });
        const answer = { session_id: 's-1', title: 'Supplier research', status: 'completed', answer: 'Three.', files: [] };
        expect(drawn(job([asked]))).toMatchObject([{ type: 'session', toolStatus: 'running', toolArgs: { title: 'Supplier research' } }]);
        expect(drawn(job([{ ...asked, status: 'completed', tool_output: answer }])))
            .toMatchObject([{ type: 'session', toolStatus: 'completed', toolResult: answer }]);
    });
});

describe('jobsToMessageProps — a turn another session started', () => {
    const message = {
        kind: 'message' as const, sender: { uuid: 'chat-1', title: 'Quarterly report' }, text: 'Compare the prices.', files: [],
    };

    it("opens with that chat's message, and with no words of the user", () => {
        const [first, answer] = jobsToMessageProps([job([step()], { user_prompt: '', session_messages: [message] })]);
        expect(first).toMatchObject({ role: 'system', content: 'Compare the prices.', sessionMessage: message, jobUuid: 'job-1' });
        expect(answer.role).toBe('assistant');
    });

    it("keeps the user's own words beside it, when they wrote some", () => {
        const messages = jobsToMessageProps([job([], { session_messages: [message] })]);
        expect(messages.map(({ role, content }) => [role, content])).toEqual([
            ['system', 'Compare the prices.'], ['user', 'Look at the file'],
        ]);
    });
});

describe('jobsToMessageProps — a held approval', () => {
    it('is drawn once: as its card, where the call stands', () => {
        const before = step();
        const after = step();
        const steps = drawn(job([before, held('ap-1'), after], { pending_approvals: [approval('ap-1')] }));
        expect(summary(steps)).toEqual([
            ['tool-call', before.uuid, 'completed'],
            ['confirm-request', 'ap-1', 'pending'],
            ['tool-call', after.uuid, 'completed'],
        ]);
    });

    it('is a card each when several are held, and a row for what no card stands for', () => {
        // An operator decides the last one, so the history offers no approval for it.
        const operators = held('ap-3', { waiting_for: 'operator_action' });
        const steps = drawn(job([held('ap-1'), held('ap-2'), operators], {
            pending_approvals: [approval('ap-2'), approval('ap-1')],
        }));
        expect(summary(steps)).toEqual([
            ['confirm-request', 'ap-1', 'pending'],
            ['confirm-request', 'ap-2', 'pending'],
            ['tool-call', operators.uuid, 'running'],
        ]);
    });

    it('comes last when it has no step: a check-in, or a platform that wrote none', () => {
        const steps = drawn(job([step()], { pending_approvals: [approval('check-in', 'continue_working')] }));
        expect(steps.map(row => row.type)).toEqual(['tool-call', 'confirm-request']);
    });

    it('settles in its card', () => {
        const steps = drawn(job([held('ap-1')], { pending_approvals: [approval('ap-1')] }));
        expect(summary(setConfirmStatus(steps, 'ap-1', 'confirmed'))).toEqual([['confirm-request', 'ap-1', 'confirmed']]);
        expect(setConfirmStatus(steps, 'other', 'confirmed')).toBe(steps);
    });
});

describe('findPendingClientToolCalls — a waiting call', () => {
    const waiting = (overrides: Partial<ConversationStep> = {}) => step({
        status: 'waiting', waiting_for: 'client_tool', dispatch_mode: 'client', tool_slug: 'ask_user_questions', ...overrides,
    });

    it("is the application's to answer, under its own job", () => {
        const own = waiting({ tool_slug: 'apply_change' });
        const other = waiting();
        expect(findPendingClientToolCalls([job([own]), job([other], { uuid: 'job-2' })])).toEqual([
            { jobUuid: 'job-1', stepUuid: own.uuid, toolSlug: 'apply_change', toolInput: {} },
            { jobUuid: 'job-2', stepUuid: other.uuid, toolSlug: 'ask_user_questions', toolInput: {} },
        ]);
    });

    it('is not while a client tool is held for the approval, nor when the wait is the server\'s', () => {
        expect(findPendingClientToolCalls([job([
            waiting({ waiting_for: 'approval', waiting_ref: 'ap-1' }),
            step({ status: 'waiting', waiting_for: 'server_task', dispatch_mode: 'mcp' }),
            step({ status: 'waiting', waiting_for: 'session', dispatch_mode: 'session' }),
        ])])).toEqual([]);
    });

    it('is nobody\'s once the turn is over', () => {
        expect(findPendingClientToolCalls([
            job([waiting()], { status: 'cancelled' }),
            job([waiting()], { status: 'expired' }),
        ])).toEqual([]);
    });
});
