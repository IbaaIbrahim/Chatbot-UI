import React from 'react';
import './SessionCard.css';
import { estimateDirection } from '../../common/direction';
import { formatLabel, type LabelKey } from '../../common/labels';
import {
    sessionIdOf,
    sessionStateOf,
    sessionTaskOf,
    sessionTitleOf,
    type SessionState,
} from '../../common/sessionCard';
import { useCanSend, useIcons, useLabels, useOptionalChatRuntime, useSession } from '../../store/hooks';
import type { MessageStep } from '../MessageBubble/MessageBubble';

const { useState } = React;

/** What a session is doing, in a word or two; nothing for one the platform says no more of. */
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
    /** The chat's own turn has ended. */
    isTurnOver?: boolean;
    /** The user has written since, so a suggestion no longer waits for their answer. */
    isFollowedByUser?: boolean;
}

/**
 * A call that works through another session (platform ADR-026 §5), as one row: the
 * session's name, what it is doing, and the way to it. What it did or said is not here:
 * the agent that asked for it tells the user, and the session has the rest.
 *
 * One that is only suggested is a question first, until the user starts it or writes
 * something else.
 */
export const SessionCard: React.FC<SessionCardProps> = ({ step, isTurnOver = false, isFollowedByUser = false }) => {
    const session = useSession(step.id);
    const actions = useOptionalChatRuntime()?.actions;
    const labels = useLabels();
    const icons = useIcons();
    const [start, setStart] = useState<'asked' | 'failed' | null>(null);
    const [isReopened, setReopened] = useState(false);

    const told = sessionStateOf(step, session, isTurnOver);
    const state = told === 'suggested' && start === 'asked' ? 'starting' : told;
    const sessionId = sessionIdOf(step, session);
    const title = sessionTitleOf(step, session) ?? labels.sessionUntitled;

    if (state === 'suggested' && (isReopened || !isFollowedByUser)) {
        const startSession = async () => {
            setStart('asked');
            try {
                await actions?.startSession(step.id);
                setStart(null);
            } catch (error) {
                console.error('[SessionCard] starting the session failed', error);
                setStart('failed');
            }
        };
        const doItHere = () => {
            setReopened(false);
            void actions?.sendMessage(formatLabel(labels.sessionDoHereMessage, { title }));
        };
        return (
            <SuggestedSession
                title={title}
                task={sessionTaskOf(step)}
                hasFailed={start === 'failed'}
                onStart={actions && (() => void startSession())}
                onDoItHere={actions && doItHere}
            />
        );
    }

    let open: (() => void) | undefined;
    if (actions && sessionId) open = () => void actions.selectConversation(sessionId);
    else if (actions && state === 'suggested') open = () => setReopened(true);
    const direction = estimateDirection(title);

    return (
        <div className={`cb-session-card is-${state}${open ? ' is-link' : ''}`}>
            {open ? (
                <button type="button" className="cb-session-card-title cb-bidi" dir={direction} title={title} onClick={open}>
                    {title}
                </button>
            ) : (
                <span className="cb-session-card-title cb-bidi" dir={direction} title={title}>{title}</span>
            )}
            {state !== 'unknown' && (
                <span className="cb-session-card-state" role="status">
                    {(state === 'starting' || state === 'working') && <span className="cb-spinner-xs" aria-hidden="true" />}
                    {labels[SESSION_STATE_LABEL[state]] as string}
                </span>
            )}
            {open && <span className="cb-session-arrow" aria-hidden="true">{icons.openSession}</span>}
        </div>
    );
};

/** A session the agent only suggests: the user starts it, or has the work done in this chat. */
const SuggestedSession: React.FC<{
    title: string;
    task: string;
    /** The user started it, and it did not start. */
    hasFailed: boolean;
    onStart?: () => void;
    onDoItHere?: () => void;
}> = ({ title, task, hasFailed, onStart, onDoItHere }) => {
    const labels = useLabels();
    const canSend = useCanSend();
    return (
        <section className="cb-session-suggestion" aria-label={title}>
            <div className="cb-session-suggestion-head">{labels.sessionSuggested}</div>
            <div className="cb-session-suggestion-body">
                <div className="cb-session-suggestion-title cb-bidi" dir={estimateDirection(title)}>{title}</div>
                {task && <p className="cb-session-suggestion-task cb-bidi" dir={estimateDirection(task)}>{task}</p>}
                {hasFailed && <div className="cb-session-suggestion-error" role="alert">{labels.sessionActionFailed}</div>}
                {onStart && (
                    <div className="cb-session-suggestion-actions">
                        <button type="button" disabled={!canSend} onClick={onDoItHere}>{labels.sessionDoHere}</button>
                        <button type="button" className="is-main" onClick={onStart}>{labels.sessionStart}</button>
                    </div>
                )}
            </div>
        </section>
    );
};
