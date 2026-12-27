import React from 'react';
import './SessionCard.css';
import type { SessionMessage } from '../../api/types';
import { estimateDirection } from '../../common/direction';
import { formatLabel } from '../../common/labels';
import { useChatActions, useLabels } from '../../store/hooks';
import { MarkdownContent } from '../MarkdownContent/MarkdownContent';

/**
 * What another chat wrote to this one, where the user's message would be: said to be
 * that chat's, as the user never wrote it.
 */
export const SessionMessageNote: React.FC<{ message: SessionMessage }> = ({ message: { sender, text, files } }) => {
    const actions = useChatActions();
    const labels = useLabels();
    const from = sender?.title ? formatLabel(labels.sessionMessageFrom, { title: sender.title }) : labels.sessionMessageFromChat;

    return (
        <div className="cb-session-message">
            {sender ? (
                <button
                    type="button"
                    className="cb-session-message-from cb-bidi"
                    dir="auto"
                    onClick={() => void actions.selectConversation(sender.uuid)}
                >
                    {from}
                </button>
            ) : (
                <span className="cb-session-message-from">{from}</span>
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
