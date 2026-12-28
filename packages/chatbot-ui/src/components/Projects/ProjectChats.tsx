import React from 'react';
import { usePages } from '../../hooks/usePages';
import { useStableId } from '../../common/useStableId';
import { useChatActions, useChatFormat, useChatRuntime, useIcons } from '../../store/hooks';
import { FilesSkeleton, ListRow } from '../Files/FilesShared';

const { useCallback } = React;

const PAGE_SIZE = 20;

/** The project's chats, the latest first. One opens in the chat's place. */
export const ProjectChats: React.FC<{ projectId: string }> = ({ projectId }) => {
    const { services } = useChatRuntime();
    const actions = useChatActions();
    const format = useChatFormat();
    const { labels } = format;
    const icons = useIcons();
    const headingId = useStableId('cb-project-chats');
    const read = useCallback(
        (offset: number, limit: number) => services.projects.chats(projectId, offset, limit),
        [services, projectId]
    );
    const { status, rows, hasMore, loadMore, retry } = usePages(read, PAGE_SIZE);

    return (
        <section className="cb-project-section" aria-labelledby={headingId}>
            <div className="cb-project-section-head">
                <h3 id={headingId}>{labels.projectChats}</h3>
            </div>
            {status === 'loading' && <FilesSkeleton variant="rows" />}
            {status === 'failed' && (
                <div className="cb-files-state" role="alert">
                    <p>{labels.projectChatsLoadFailed}</p>
                    <button type="button" className="cb-files-text-btn" onClick={retry}>{labels.retry}</button>
                </div>
            )}
            {status === 'ready' && rows.length === 0 && <p className="cb-project-hint">{labels.projectNoChats}</p>}
            {status === 'ready' && rows.length > 0 && (
                <ul className="cb-files-list">
                    {rows.map(chat => (
                        <ListRow
                            key={chat.uuid}
                            itemId={chat.uuid}
                            picture={<span className="cb-file-thumb" aria-hidden="true">{icons.conversation}</span>}
                            title={chat.title || labels.untitledConversation}
                            details={[format.relativeDate(chat.updated_at)]}
                            onOpen={() => void actions.selectConversation(chat.uuid)}
                            openLabel={labels.openConversation}
                        />
                    ))}
                </ul>
            )}
            {status === 'ready' && hasMore && (
                <button type="button" className="cb-files-load-more" onClick={loadMore}>{labels.loadMore}</button>
            )}
        </section>
    );
};
