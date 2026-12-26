// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationJob } from '../api/types';
import { MessageBubble } from '../components/MessageBubble/MessageBubble';
import { jobsToMessageProps } from '../hooks/useConversations';
import { describeStreamError } from '../hooks/useStreamChat';
import { awaitsCredits, creditStopLabel, isCreditStop } from './creditStop';
import { labelledError } from './i18n';
import { DEFAULT_LABELS } from './labels';

// The attachment viewer's PDF library needs DOMMatrix, which jsdom lacks.
vi.mock('react-pdf', () => ({
    Document: () => null,
    Page: () => null,
    pdfjs: { GlobalWorkerOptions: {}, version: 'test' },
}));

/** A turn stopped because its credits ran out: what it says, and when it can go on. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const job = (uuid: string, overrides: Partial<ConversationJob> = {}): ConversationJob => ({
    uuid, user_prompt: 'Build the checklist', status: 'failed', error_code: 'credits_exhausted',
    total_steps: null, total_input_tokens: null, total_output_tokens: null, total_credits_charged: null,
    created_at: '2026-12-26T10:00:00Z', updated_at: '2026-12-26T10:00:00Z', attachments: [], steps: [],
    ...overrides,
});

const stopsOf = (...jobs: ConversationJob[]) =>
    jobsToMessageProps(jobs).filter(message => message.role === 'assistant')
        .map(message => message.steps?.find(step => step.type === 'error'));

describe('a stop for credits, live', () => {
    it('is known by its code, and is not told to try again', () => {
        const error = labelledError('creditsStopped', 'You have used all your credits');
        expect(isCreditStop(error)).toBe(true);
        expect(describeStreamError(error)).toBe(DEFAULT_LABELS.creditsStopped);
    });

    it('is no other failure', () => {
        expect(creditStopLabel('max_steps_exceeded')).toBeUndefined();
        expect(creditStopLabel(null)).toBeUndefined();
        expect(isCreditStop(new Error('credits_exhausted'))).toBe(false);
        expect(isCreditStop(undefined)).toBe(false);
    });
});

describe('a stopped turn read from the history', () => {
    it('says why, and can be continued while it is the last', () => {
        const [first, last] = stopsOf(job('a'), job('b', { error_code: 'partner_credits_exhausted' }));
        expect(first).toMatchObject({ content: DEFAULT_LABELS.creditsStopped, recovery: null, awaitsCredits: true });
        expect(last).toMatchObject({ content: DEFAULT_LABELS.creditsStoppedProvider, recovery: 'continue', awaitsCredits: true });
    });

    it.each(['failed', 'expired'])('says only that it did not finish when it %s for another reason', status => {
        const [stop] = stopsOf(job('a', { status, error_code: 'run_abandoned' }));
        expect(stop).toMatchObject({ content: DEFAULT_LABELS.turnNotFinished, recovery: 'continue', awaitsCredits: false });
    });

    it.each(['completed', 'cancelled', 'accepted'])('adds nothing to one that is %s', status => {
        const text = { uuid: 's', step_type: 'llm_call', status: 'completed', response_payload: { content_blocks: [{ type: 'text', text: 'Hi' }] } };
        expect(stopsOf(job('a', { status, error_code: null, steps: [text as never] }))).toEqual([undefined]);
    });

    it('is what the balance is asked about again for, while it ends the thread', () => {
        expect(awaitsCredits(jobsToMessageProps([job('a')]))).toBe(true);
        expect(awaitsCredits(jobsToMessageProps([job('a'), job('b', { error_code: 'run_abandoned' })]))).toBe(false);
        expect(awaitsCredits([])).toBe(false);
    });
});

describe('its Continue button', () => {
    let unmount = () => {};
    afterEach(() => unmount());

    const buttonOf = (awaits: boolean, isOutOfCredits: boolean | undefined, onContinue = vi.fn()) => {
        const host = document.body.appendChild(document.createElement('div'));
        const root = createRoot(host);
        act(() => root.render(
            <MessageBubble
                id="a" role="assistant" onContinue={onContinue} isOutOfCredits={isOutOfCredits}
                steps={[{ id: 'e', type: 'error', content: 'Stopped', recovery: 'continue', awaitsCredits: awaits }]}
            />
        ));
        unmount = () => { act(() => root.unmount()); host.remove(); };
        return host.querySelector<HTMLButtonElement>('.cb-error-action')!;
    };

    it('waits until there are credits', () => {
        expect(buttonOf(true, true).disabled).toBe(true);
    });

    it('works once there are, or when the balance is not known', () => {
        const onContinue = vi.fn();
        const button = buttonOf(true, false, onContinue);
        act(() => button.click());
        expect(onContinue).toHaveBeenCalledTimes(1);
        unmount();
        expect(buttonOf(true, undefined).disabled).toBe(false);
    });

    it('is not held back on a turn that failed for another reason', () => {
        expect(buttonOf(false, true).disabled).toBe(false);
    });
});
