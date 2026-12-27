import type { MessageProps } from '../components/MessageBubble/MessageBubble';
import type { LabelledError } from './i18n';

type CreditStopLabel = 'creditsStopped' | 'creditsStoppedProvider';

/**
 * A turn the platform stopped between two steps because its credits ran out (since
 * 5.2), by the code its error carries, live and in the history: what the transcript
 * says of it, by whose credits they were.
 *
 * Nothing went wrong, so the user is not told to "try again", and *Continue* waits for
 * credits: a message sent before there are any is refused.
 */
const CREDIT_STOP_LABELS: ReadonlyMap<string, CreditStopLabel> = new Map<string, CreditStopLabel>([
    ['credits_exhausted', 'creditsStopped'],
    ['partner_credits_exhausted', 'creditsStoppedProvider'],
]);

/** The label for a stop with this code; `undefined` for any other failure. */
export function creditStopLabel(code: string | null | undefined): CreditStopLabel | undefined {
    return code ? CREDIT_STOP_LABELS.get(code) : undefined;
}

/** Whether an error the client raised is such a stop. */
export function isCreditStop(error: Error | undefined): boolean {
    const key = (error as Partial<LabelledError> | undefined)?.labelKey;
    return key === 'creditsStopped' || key === 'creditsStoppedProvider';
}

/** Whether the thread ends in a turn stopped for credits, which its *Continue* would go on with. */
export function awaitsCredits(messages: readonly MessageProps[]): boolean {
    return Boolean(messages[messages.length - 1]?.steps?.some(step => step.awaitsCredits));
}
