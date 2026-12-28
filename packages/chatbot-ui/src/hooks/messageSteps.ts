import type { MessageProps, MessageStep, MessageStepType } from '../components/MessageBubble/MessageBubble';

/**
 * How a live event changes the steps of the turn's message.
 *
 * Pure on purpose: it is the part of the stream's handling that is easy to get
 * wrong, and none of it needs React to be exercised.
 */

/** Patch the step with `stepId`. The same steps when there is none. */
export function patchStep(steps: MessageStep[], stepId: string, patch: Partial<MessageStep>): MessageStep[] {
    return steps.map(step => (step.id === stepId ? { ...step, ...patch } : step));
}

/** Set the status of an approval's card. The same array when it is not there. */
export function setConfirmStatus(
    steps: MessageStep[],
    approvalUuid: string,
    confirmStatus: MessageStep['confirmStatus'],
): MessageStep[] {
    const isCard = (step: MessageStep) => step.type === 'confirm-request' && step.toolCallId === approvalUuid;
    return steps.some(isCard) ? steps.map(step => (isCard(step) ? { ...step, confirmStatus } : step)) : steps;
}

/** Whether an approval's card waits for the user's answer. */
export function hasOpenConfirm(steps: MessageStep[] | undefined): boolean {
    return (steps ?? []).some(step => step.type === 'confirm-request' && (step.confirmStatus ?? 'pending') === 'pending');
}

/** Whether a call the transcript shows has its result. */
export function isStepSettled(messages: MessageProps[], stepId: string): boolean {
    return messages.some(message => message.steps?.some(step => step.id === stepId && step.toolStatus !== 'running'));
}

/**
 * Append streamed text, extending the step with `stepId` rather than starting a new
 * one per token.
 *
 * `type` is what the step is created as when it does not exist yet, so the same
 * accumulator serves answer text and a reasoning model's thinking.
 */
export function appendText(
    steps: MessageStep[],
    chunk: string,
    stepId: string,
    type: MessageStepType = 'text',
    /**
     * Put a *newly created* step in front of this one instead of at the end.
     * Ignored once the step exists, and ignored if no step here has this id, so
     * the default stays a plain append.
     *
     * This exists for one case: reasoning that arrives **after** the answer it
     * produced. Some providers emit no ``reasoning`` deltas at all and only a
     * closing ``reasoning_complete`` once the call is done, by which time the
     * text step is already in the array — and appending would render the
     * model's deliberation below its reply. Reloading the same conversation
     * then moved it back up, because history is rebuilt thinking-first from each
     * ``llm_call`` (see ``mapSteps``), so the live turn and the reload disagreed
     * about a transcript the user had just watched.
     */
    beforeId?: string,
): MessageStep[] {
    const index = steps.findIndex(step => step.id === stepId);
    if (index === -1) {
        const created: MessageStep = { id: stepId, type, content: chunk };
        const at = beforeId ? steps.findIndex(step => step.id === beforeId) : -1;
        return at === -1 ? [...steps, created] : [...steps.slice(0, at), created, ...steps.slice(at)];
    }
    const next = [...steps];
    next[index] = { ...next[index], content: (next[index].content ?? '') + chunk };
    return next;
}
