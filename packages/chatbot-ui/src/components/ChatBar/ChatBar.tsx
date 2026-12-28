import React from 'react';
import './ChatBar.css';
import { formatLabel } from '../../common/labels';
import { useChatActions, useChatState, useIcons, useLabels } from '../../store/hooks';

/**
 * Above the transcript, what the open chat belongs to: its project, and for a session
 * another chat started, the way back to that chat, with *Keep in chats* while the chat list
 * leaves the session out. Nothing for any other chat.
 */
export const ChatBar: React.FC = () => {
    const project = useChatState(s => s.chatProject);
    const opened = useChatState(s => s.openedSession);
    const conversationId = useChatState(s => s.activeConversationId);
    const actions = useChatActions();
    const labels = useLabels();
    const icons = useIcons();
    const session = conversationId ? opened : null;
    if (!project && !session) return null;

    const keep = () => {
        if (!conversationId) return;
        actions.keepSession(conversationId).catch(error => console.error('[ChatBar] keeping the session failed', error));
    };
    const startedBy = session?.startedBy;

    return (
        <div className="cb-chat-bar">
            <div className="cb-chat-bar-links">
                {project && (
                    <button
                        type="button"
                        className="cb-chat-bar-link cb-chat-bar-project"
                        title={labels.openProject}
                        onClick={() => actions.openProject(project.uuid)}
                    >
                        {icons.projects}
                        <span className="cb-bidi" dir="auto">{project.title}</span>
                    </button>
                )}
                {startedBy && (
                    <button
                        type="button"
                        className="cb-chat-bar-link cb-chat-bar-back"
                        onClick={() => void actions.selectConversation(startedBy.uuid)}
                    >
                        {icons.back}
                        <span className="cb-bidi" dir="auto">
                            {startedBy.title ? formatLabel(labels.sessionBackTo, { title: startedBy.title }) : labels.sessionBackToChat}
                        </span>
                    </button>
                )}
            </div>
            {session?.hidden && (
                <button type="button" className="cb-chat-bar-keep" onClick={keep}>
                    {labels.sessionKeep}
                </button>
            )}
        </div>
    );
};
