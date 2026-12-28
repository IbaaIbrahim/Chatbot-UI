import React from 'react';
import './SessionCard.css';
import type { SessionWaiting } from '../../api/types';
import { formatLabel } from '../../common/labels';
import {
    sessionAnswerOf,
    sessionFilesOf,
    sessionIdOf,
    sessionStateOf,
    sessionTaskOf,
    sessionTitleOf,
    type SessionState,
} from '../../common/sessionCard';
import { estimateDirection } from '../../common/direction';
import type { ChatLabels, LabelKey } from '../../common/labels';
import { approvalSteps } from '../../hooks/useConversations';
import { useChatFormat, useOptionalChatRuntime, useSession, useStorageClient } from '../../store/hooks';
import { CallFiles } from '../CallFiles/CallFiles';
import { ConfirmButtons, type ConfirmStatus } from '../ConfirmButtons/ConfirmButtons';
import { MarkdownContent } from '../MarkdownContent/MarkdownContent';
import type { LocalizeContext, MessageStep } from '../MessageBubble/MessageBubble';

const { useMemo, useState } = React;

/** What the card says the session is doing; nothing for one the platform says no more of. */
export const SESSION_STATE_LABEL: Record<Exclude<SessionState, 'unknown'>, LabelKey> = {
    suggested: 'sessionSuggested',
    queued: 'sessionQueued',
    starting: 'sessionStarting',
    working: 'sessionWorking',
    waiting: 'sessionWaiting',
    done: 'sessionDone',
    failed: 'sessionFailed',
    stopped: 'sessionStopped',
    sent: 'sessionMessageSent',
};

export interface SessionCardProps {
    /** The call that wrote to the session (a step of type `session`). */
    step: MessageStep;
    /** How the chat names a tool. */
    toolName: LocalizeContext['toolName'];
    /** The chat's own turn has ended. */
    isTurnOver?: boolean;
}

/**
 * The card of a call that works through another session (platform ADR-026 §5): what
 * the session is doing, what it made, and what it waits for, which nobody else may
 * have open to see.
 *
 * What the session wrote stays behind *Show answer*: the agent that asked for it is
 * the one that answers the user. One that is only suggested shows its task, and starts
 * when the user says so.
 */
export const SessionCard: React.FC<SessionCardProps> = ({ step, toolName, isTurnOver = false }) => {
    const session = useSession(step.id);
    const actions = useOptionalChatRuntime()?.actions;
    const storage = useStorageClient();
    const format = useChatFormat();
    const { labels } = format;
    const [isAnswerOpen, setAnswerOpen] = useState(false);
    const [hasFailed, setHasFailed] = useState(false);
    const [isStopAsked, setStopAsked] = useState(false);
    const [isStartAsked, setStartAsked] = useState(false);

    /** Whether it worked; the card says so when it did not. */
    const attempt = async (request: Promise<unknown>): Promise<boolean> => {
        setHasFailed(false);
        try {
            await request;
            return true;
        } catch (error) {
            console.error('[SessionCard] the request failed', error);
            setHasFailed(true);
            return false;
        }
    };

    const told = sessionStateOf(step, session, isTurnOver);
    const state = told === 'suggested' && isStartAsked ? 'starting' : told;
    const sessionId = sessionIdOf(step, session);
    const title = sessionTitleOf(step, session) ?? labels.sessionUntitled;
    const answer = sessionAnswerOf(step);
    const files = useMemo(
        () => (storage ? sessionFilesOf(step, session, (job, file) => storage.fileDownloadUrl(job, file)) : []),
        [storage, step, session],
    );
    const task = told === 'suggested' ? sessionTaskOf(step) : '';
    const isUnderWay = state === 'starting' || state === 'working';
    // A session stops between two steps, so what it is doing now ends first.
    const isStopping = isStopAsked && (isUnderWay || state === 'queued');
    const stop = async (stopped: Promise<void>) => {
        setStopAsked(true);
        if (!await attempt(stopped)) setStopAsked(false);
    };
    const start = async (started: Promise<void>) => {
        setStartAsked(true);
        await attempt(started);
        setStartAsked(false);
    };
    const did = [
        // Named only when the call chose another agent: otherwise it is this chat's own.
        step.toolArgs?.agent_id != null ? session?.agent?.name : undefined,
        session && session.tools.length > 0
            ? format.list(session.tools.map(use =>
                format.plural(labels.sessionToolCalls, use.calls, { name: toolName(use.tool_slug) })))
            : undefined,
        session && session.credits_charged > 0 ? format.plural(labels.credits, session.credits_charged) : undefined,
    ].filter(Boolean).join(labels.activitySeparator);

    return (
        <section className={`cb-session-card is-${state}`} aria-label={title}>
            <div className="cb-session-card-head">
                <span className="cb-session-card-mark" aria-hidden="true">
                    {isUnderWay ? <span className="cb-spinner-xs" /> : <i />}
                </span>
                <div className="cb-session-card-text">
                    <div className="cb-session-card-title cb-bidi" dir={estimateDirection(title)}>{title}</div>
                    {state !== 'unknown' && (
                        <div className="cb-session-card-state" role="status">
                            {isStopping
                                ? labels.sessionStopping
                                : state === 'working' && session?.current_tool
                                    ? formatLabel(labels.sessionUsingTool, { tool: toolName(session.current_tool) })
                                    : labels[SESSION_STATE_LABEL[state]] as string}
                        </div>
                    )}
                </div>
                {actions && (
                    <div className="cb-session-card-actions">
                        {told === 'suggested' && (
                            <button
                                type="button"
                                className="is-main"
                                disabled={isStartAsked}
                                onClick={() => void start(actions.startSession(step.id))}
                            >
                                {labels.sessionStart}
                            </button>
                        )}
                        {sessionId && (
                            <button type="button" onClick={() => void actions.selectConversation(sessionId)}>
                                {labels.sessionOpen}
                            </button>
                        )}
                        {session?.hidden && (
                            <button type="button" onClick={() => void attempt(actions.keepSession(session.session_id))}>
                                {labels.sessionKeep}
                            </button>
                        )}
                        {session && (isUnderWay || state === 'waiting' || state === 'queued') && (
                            <button
                                type="button"
                                // Not taken away: the button beside it would slide under the pointer.
                                disabled={isStopping}
                                onClick={() => void stop(actions.stopSession(session.job_uuid))}
                            >
                                {labels.sessionStop}
                            </button>
                        )}
                    </div>
                )}
            </div>

            {task && (
                // Written for the session, so it can be long: it scrolls, and a keyboard reaches it.
                <div className="cb-session-card-task" tabIndex={0}>
                    <div className="cb-bidi" dir={estimateDirection(task)}>{task}</div>
                </div>
            )}
            {did && <div className="cb-session-card-did"><span dir="auto">{did}</span></div>}
            {hasFailed && <div className="cb-session-card-error" role="alert">{labels.sessionActionFailed}</div>}

            {actions && state === 'waiting' && session?.waiting.map(waiting => (
                <Waiting
                    key={waiting.approval_uuid}
                    waiting={waiting}
                    isUnder={waiting.session_id !== session.session_id}
                    toolName={toolName}
                    onDecide={approved => attempt(actions.decideSessionApproval(waiting.job_uuid, waiting.approval_uuid, approved))}
                />
            ))}

            {files.length > 0 && <CallFiles files={files} />}

            {answer && (
                <>
                    <button
                        type="button"
                        className="cb-session-card-toggle"
                        aria-expanded={isAnswerOpen}
                        onClick={() => setAnswerOpen(open => !open)}
                    >
                        {isAnswerOpen ? labels.sessionHideAnswer : labels.sessionShowAnswer}
                    </button>
                    {isAnswerOpen && (
                        <div className="cb-session-card-answer cb-markdown-content" dir={estimateDirection(answer)}>
                            <MarkdownContent content={answer} blocks={false} />
                        </div>
                    )}
                </>
            )}
        </section>
    );
};

/** What the card can only say, as it is answered in the session itself. */
const ANSWERED_IN_SESSION: Record<string, keyof Pick<ChatLabels, 'sessionNeedsSignIn' | 'sessionHasQuestions'>> = {
    sign_in: 'sessionNeedsSignIn',
    input_required: 'sessionHasQuestions',
};

/** One thing the session waits on the user for. */
const Waiting: React.FC<{
    waiting: SessionWaiting;
    /** A session this one started is what waits. */
    isUnder: boolean;
    toolName: LocalizeContext['toolName'];
    /** Whether the answer was taken. */
    onDecide: (approved: boolean) => Promise<boolean>;
}> = ({ waiting, isUnder, toolName, onDecide }) => {
    const format = useChatFormat();
    const { labels } = format;
    const [status, setStatus] = useState<ConfirmStatus>('pending');
    const [card] = approvalSteps([waiting], labels, format.locale);
    const answeredElsewhere = ANSWERED_IN_SESSION[waiting.kind ?? ''];
    const server = waiting.sign_in_server ?? waiting.input_server;

    const decide = async (approved: boolean) => {
        setStatus(approved ? 'confirmed' : 'rejected');
        if (!await onDecide(approved)) setStatus('pending');
    };

    return (
        <div className="cb-session-card-waiting">
            {isUnder && waiting.session_title && (
                <div className="cb-session-card-under cb-bidi" dir="auto">
                    {formatLabel(labels.sessionWaitingUnder, { title: waiting.session_title })}
                </div>
            )}
            {answeredElsewhere ? (
                <p className="cb-session-card-note">
                    {formatLabel(labels[answeredElsewhere], { server: server?.name ?? toolName(waiting.tool_slug) })}
                </p>
            ) : (
                <ConfirmButtons
                    toolCallId={waiting.approval_uuid}
                    toolName={toolName(waiting.tool_slug)}
                    label={card.localizedConfirmLabel?.({ format, toolName }) ?? toolName(waiting.tool_slug)}
                    description={card.localizedConfirmDescription?.({ format, toolName })}
                    status={status}
                    onConfirm={() => void decide(true)}
                    onReject={() => void decide(false)}
                />
            )}
        </div>
    );
};
