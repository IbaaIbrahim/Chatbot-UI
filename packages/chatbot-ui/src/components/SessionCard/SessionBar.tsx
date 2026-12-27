import React from 'react';
import './SessionCard.css';
import { formatLabel } from '../../common/labels';
import { useChatActions, useChatState, useIcons, useLabels } from '../../store/hooks';

/**
 * Above the transcript of a session another chat started: the way back to that chat,
 * and *Keep in chats* while the chat list leaves the session out.
 */
export const SessionBar: React.FC = () => {
    const opened = useChatState(s => s.openedSession);
    const conversationId = useChatState(s => s.activeConversationId);
    const actions = useChatActions();
    const labels = useLabels();
    const icons = useIcons();
    if (!opened || !conversationId) return null;

    const { startedBy, hidden } = opened;
    const keep = () => {
        actions.keepSession(conversationId).catch(error => console.error('[SessionBar] keeping the session failed', error));
    };

    return (
        <div className="cb-session-bar">
            {startedBy && (
                <button
                    type="button"
                    className="cb-session-bar-back"
                    onClick={() => void actions.selectConversation(startedBy.uuid)}
                >
                    {icons.back}
                    <span className="cb-bidi" dir="auto">
                        {startedBy.title ? formatLabel(labels.sessionBackTo, { title: startedBy.title }) : labels.sessionBackToChat}
                    </span>
                </button>
            )}
            {hidden && (
                <button type="button" className="cb-session-bar-keep" onClick={keep}>
                    {labels.sessionKeep}
                </button>
            )}
        </div>
    );
};
