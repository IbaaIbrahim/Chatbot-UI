import React from 'react';
import './SessionCard.css';
import type { SessionMessage } from '../../api/types';
import { estimateDirection } from '../../common/direction';
import { formatLabel } from '../../common/labels';
import { endedState } from '../../common/sessionCard';
import { useChatActions, useLabels } from '../../store/hooks';
import { MarkdownContent } from '../MarkdownContent/MarkdownContent';
import { SESSION_STATE_LABEL } from './SessionCard';

const { useState } = React;

/**
 * What another session sent this chat, where the user's message would be: said to be
 * that session's, as the user never wrote it.
 *
 * A message is shown whole. An answer stays behind *Show answer*, as on the session's
 * card: the agent that asked for it says what is in it, right below. One that has none
 * says how the session ended.
 */
export const SessionMessageNote: React.FC<{ message: SessionMessage }> = ({ message }) => {
    const { kind, sender, text, files } = message;
    const actions = useChatActions();
    const labels = useLabels();
    const [isOpen, setOpen] = useState(false);

    const isAnswer = kind === 'answer';
    const from = isAnswer
        ? (sender?.title ? formatLabel(labels.sessionAnswerFrom, { title: sender.title }) : labels.sessionAnswerFromSession)
        : (sender?.title ? formatLabel(labels.sessionMessageFrom, { title: sender.title }) : labels.sessionMessageFromChat);
    const ended = isAnswer ? endedState(message.status) : undefined;
    const senderId = sender?.uuid;
    const written = (
        <div className="cb-markdown-content" dir={estimateDirection(text)}>
            <MarkdownContent content={text} blocks={false} />
        </div>
    );

    return (
        <div className="cb-session-message">
            {senderId ? (
                <button
                    type="button"
                    className="cb-session-message-from cb-bidi"
                    dir="auto"
                    onClick={() => void actions.selectConversation(senderId)}
                >
                    {from}
                </button>
            ) : (
                <span className="cb-session-message-from cb-bidi" dir="auto">{from}</span>
            )}
            {!isAnswer && written}
            {!isAnswer && files.length > 0 && (
                <ul className="cb-session-message-files">
                    {files.map(file => <li key={file.file_id} className="cb-bidi" dir="auto">{file.filename}</li>)}
                </ul>
            )}
            {ended && ended !== 'done' && (
                <div className="cb-session-card-state">{labels[SESSION_STATE_LABEL[ended]] as string}</div>
            )}
            {ended === 'done' && text && (
                <>
                    <button
                        type="button"
                        className="cb-session-card-toggle"
                        aria-expanded={isOpen}
                        onClick={() => setOpen(open => !open)}
                    >
                        {isOpen ? labels.sessionHideAnswer : labels.sessionShowAnswer}
                    </button>
                    {isOpen && written}
                </>
            )}
        </div>
    );
};
