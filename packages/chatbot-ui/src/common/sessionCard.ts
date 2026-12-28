import type { ChatSession, ConversationFile } from '../api/types';
import { normalizeConversationFile } from '../api/StorageClient';
import { parseToolOutput } from '../api/toolOutput';
import type { MessageStep } from '../components/MessageBubble/MessageBubble';

/**
 * What the card of a session call shows (platform ADR-026 §5).
 *
 * Two sources say it: the session's state, read every few seconds while it works
 * (`ChatSession`), and the call's own result, which stays in the transcript: what the
 * session answered to a call that waited, or that it was started, suggested or sent a
 * message. The card needs either: a chat whose client cannot read the first still shows
 * the title, that the session works, and what came back.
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

/** What the call answers with: which session, how its turn ended, and what it said and made. */
interface SessionAnswer {
    session_id?: string;
    title?: string | null;
    status?: string;
    answer?: string;
    files?: unknown[];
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
        if (session.waiting.length > 0) return 'waiting';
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

/** The task a suggested session would start with. */
export function sessionTaskOf(step: MessageStep): string {
    const task: unknown = parseToolOutput(step.toolArgs)?.prompt;
    return typeof task === 'string' ? task.trim() : '';
}

/** What the session said back; empty until it has, and for one that did not finish. */
export function sessionAnswerOf(step: MessageStep): string {
    return answerOf(step).answer?.trim() ?? '';
}

/** The files the session made, and those of the sessions under it. The answer names them before the next read does. */
export function sessionFilesOf(
    step: MessageStep,
    session: ChatSession | null,
    downloadUrlFor: (jobUuid: string, attachmentUuid: string) => string,
): ConversationFile[] {
    const files: unknown[] = session?.files.length ? session.files : answerOf(step).files ?? [];
    return files
        .map(file => normalizeConversationFile(file, downloadUrlFor))
        .filter((file): file is ConversationFile => file !== null);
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
        session => session.step_uuid === step.id && session.waiting.length > 0
    ));
}
