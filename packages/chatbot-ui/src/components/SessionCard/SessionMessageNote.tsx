import React from 'react';
import './SessionCard.css';
import type { SessionMessage } from '../../api/types';
import { estimateDirection } from '../../common/direction';
import { formatLabel } from '../../common/labels';
import { endedState } from '../../common/sessionCard';
import { useChatActions, useIcons, useLabels } from '../../store/hooks';
import { MarkdownContent } from '../MarkdownContent/MarkdownContent';
import { SESSION_STATE_LABEL } from './SessionCard';

/**
 * What another session sent this chat, where the user's message would be: said to be
 * that session's, as the user never wrote it.
 *
 * A message is shown whole. An answer is one quiet line that leads to the session: the
 * agent that asked for it says what is in it, right below.
 */
export const SessionMessageNote: React.FC<{ message: SessionMessage }> = ({ message }) => {
    const { kind, sender, text, files } = message;
    const actions = useChatActions();
    const labels = useLabels();
    const icons = useIcons();

    const senderId = sender?.uuid;
    const open = senderId ? () => void actions.selectConversation(senderId) : undefined;

    if (kind === 'answer') {
        const ended = endedState(message.status);
        const line = [
            sender?.title ? formatLabel(labels.sessionAnswerFrom, { title: sender.title }) : labels.sessionAnswerFromSession,
            ended && ended !== 'done' ? labels[SESSION_STATE_LABEL[ended]] as string : null,
        ].filter(Boolean).join(labels.activitySeparator);
        return (
            <div className="cb-session-answer">
                {open ? (
                    <button type="button" onClick={open}>
                        <span className="cb-bidi" dir="auto">{line}</span>
                        <span className="cb-session-arrow" aria-hidden="true">{icons.openSession}</span>
                    </button>
                ) : (
                    <span className="cb-bidi" dir="auto">{line}</span>
                )}
            </div>
        );
    }

    const from = sender?.title ? formatLabel(labels.sessionMessageFrom, { title: sender.title }) : labels.sessionMessageFromChat;
    return (
        <div className="cb-session-message">
            {open ? (
                <button type="button" className="cb-session-message-from cb-bidi" dir="auto" onClick={open}>{from}</button>
            ) : (
                <span className="cb-session-message-from cb-bidi" dir="auto">{from}</span>
            )}
            <div className="cb-markdown-content" dir={estimateDirection(text)}>
                <MarkdownContent content={text} blocks={false} />
            </div>
            {files.length > 0 && (
                <ul className="cb-session-message-files">
                    {files.map(file => <li key={file.file_id} className="cb-bidi" dir="auto">{file.filename}</li>)}
                </ul>
            )}
        </div>
    );
};
