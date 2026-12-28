import type { ChatSession } from '../api/types';
import { parseToolOutput } from '../api/toolOutput';
import type { MessageStep } from '../components/MessageBubble/MessageBubble';

/**
 * What the row of a session call shows (platform ADR-026 §5).
 *
 * Two sources say it: the session's state, read every few seconds while it works
 * (`ChatSession`), and the call's own result, which stays in the transcript: how the
 * session ended for a call that waited, or that it was started, suggested or sent a
 * message. The row needs either: a chat whose client cannot read the first still shows
 * the title, that the session works, and how it ended.
 */

export type SessionState =
    /** Nothing has started: the user decides. */
    | 'suggested'
    /** Its message waits for another turn of the session to end. */
    | 'queued'
    | 'starting'
    | 'working'
    | 'waiting'
    | 'done'
    | 'failed'
    | 'stopped'
    /** Its message went out, and no more is known of it: not asked yet, or it was deleted, or many came after it. */
    | 'sent'
    /** The same of one that was started. */
    | 'unknown';

/** What the row reads of the call's result: which session, and how its turn ended. */
interface SessionAnswer {
    session_id?: string;
    title?: string | null;
    status?: string;
}

type EndedState = Extract<SessionState, 'done' | 'failed' | 'stopped'>;

const ENDED: ReadonlyMap<string, EndedState> = new Map<string, EndedState>([
    ['completed', 'done'],
    ['cancelled', 'stopped'],
    ['failed', 'failed'],
    ['expired', 'failed'],
]);

/** How a session's turn ended, by its job's status; `undefined` while it has not. */
export function endedState(status: string | null | undefined): EndedState | undefined {
    return ENDED.get(status ?? '');
}

/** Whether a session still has a turn to end. */
export function isSessionUnderWay(session: ChatSession): boolean {
    return !ENDED.has(session.status);
}

function answerOf(step: MessageStep): SessionAnswer {
    const result = parseToolOutput(step.toolResult);
    return result && typeof result === 'object' ? result as SessionAnswer : {};
}

/** `isTurnOver`: the chat's own turn has ended, so a call without a session never got one. */
export function sessionStateOf(step: MessageStep, session: ChatSession | null, isTurnOver: boolean): SessionState {
    const result = answerOf(step).status;
    const ended = endedState(session?.status) ?? endedState(result);
    if (ended) return ended;
    if (session) {
        if (session.waiting) return 'waiting';
        if (session.status === 'queued') return 'queued';
        return session.started_at ? 'working' : 'starting';
    }
    if (result === 'suggested' || result === 'sent') return result;
    // While the turn runs, the platform may still be writing what it has just started.
    if (result === 'started') return isTurnOver ? 'unknown' : 'starting';
    if (step.toolStatus === 'failed') return 'failed';
    return isTurnOver ? 'stopped' : 'starting';
}

/** The session's name: as it is called now, else as the call named it. `null` for none. */
export function sessionTitleOf(step: MessageStep, session: ChatSession | null): string | null {
    return session?.title || answerOf(step).title || parseToolOutput(step.toolArgs)?.title || null;
}

export function sessionIdOf(step: MessageStep, session: ChatSession | null): string | null {
    return session?.session_id ?? answerOf(step).session_id ?? null;
}

/** What a suggested session would do: the first paragraph of its task, which says it. */
export function sessionTaskOf(step: MessageStep): string {
    const task: unknown = parseToolOutput(step.toolArgs)?.prompt;
    return typeof task === 'string' ? task.trim().split(/\n\s*\n/, 1)[0] : '';
}

/** The calls of these steps that work through another session. */
export function sessionCallsOf(steps: readonly MessageStep[] | undefined): MessageStep[] {
    return (steps ?? []).filter(step => step.type === 'session');
}

/** Whether a call that did not wait works through a session the platform had not named yet, when last asked. */
export function awaitsItsSession(step: MessageStep, sessions: readonly ChatSession[]): boolean {
    return ['started', 'sent'].includes(answerOf(step).status ?? '')
        && !sessions.some(session => session.step_uuid === step.id);
}

/** Whether everything this turn still has out is a session that waits for the user: nothing is being worked on. */
export function waitsOnSessionsForUser(
    steps: readonly MessageStep[] | undefined,
    sessions: readonly ChatSession[],
): boolean {
    const running = (steps ?? []).filter(step => step.toolStatus === 'running');
    return running.length > 0 && running.every(step => sessions.some(
        session => session.step_uuid === step.id && session.waiting
    ));
}
