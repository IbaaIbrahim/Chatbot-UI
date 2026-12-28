import React from 'react';
import '../Files/Files.css';
import './Projects.css';
import type { ConversationSummary } from '../../api/types';
import { useChatActions, useChatState, useIcons, useLabels } from '../../store/hooks';
import { FilesPanelShell, ListRow } from '../Files/FilesShared';
import { ProjectRows, ProjectSearch } from './ProjectRows';
import { useProjectList } from './useProjectList';

const { useRef, useState } = React;

/**
 * "Move to project" (since 6.0): the project a chat goes to, or none. Opened by a chat's
 * menu (`useChatActions().chooseProject`). `ChatContainer` renders it; a host with its own
 * layout renders it once, inside a positioned element it should cover.
 */
export const MoveToProjectDialog: React.FC = () => {
    const conversation = useChatState(s => s.movingConversation);
    return conversation ? <ProjectChoice key={conversation.uuid} conversation={conversation} /> : null;
};

const ProjectChoice: React.FC<{ conversation: ConversationSummary }> = ({ conversation }) => {
    const list = useProjectList();
    const actions = useChatActions();
    const labels = useLabels();
    const icons = useIcons();
    const [hasFailed, setHasFailed] = useState(false);
    const [isMoving, setIsMoving] = useState(false);
    const searchRef = useRef<HTMLInputElement>(null);

    const move = (projectId: string | null) => {
        if (isMoving) return;
        setIsMoving(true);
        setHasFailed(false);
        actions.moveConversation(conversation.uuid, projectId).then(actions.closeChooseProject, () => {
            setIsMoving(false);
            setHasFailed(true);
        });
    };

    return (
        <FilesPanelShell
            className="cb-project-dialog"
            initialFocusRef={searchRef}
            title={labels.moveToProject}
            icon={icons.projects}
            subtitle={<span className="cb-bidi" dir="auto">{conversation.title || labels.untitledConversation}</span>}
            onClose={actions.closeChooseProject}
            toolbar={list.isEmpty ? undefined : <ProjectSearch list={list} inputRef={searchRef} />}
        >
            {hasFailed && <p className="cb-project-error" role="alert">{labels.moveToProjectFailed}</p>}
            <ProjectRows
                list={list}
                onChoose={project => move(project.uuid)}
                chooseLabel={labels.moveToProject}
                chosenId={conversation.project?.uuid}
                first={conversation.project && (
                    <ListRow
                        itemId="none"
                        picture={<span className="cb-file-thumb" aria-hidden="true">{icons.conversation}</span>}
                        title={labels.noProject}
                        details={[]}
                        onOpen={() => move(null)}
                        openLabel={labels.moveToProject}
                    />
                )}
            />
            {list.isEmpty && (
                <div className="cb-files-state">
                    <button
                        type="button"
                        className="cb-files-text-btn"
                        onClick={() => {
                            actions.closeChooseProject();
                            actions.openProjects();
                        }}
                    >
                        {labels.newProject}
                    </button>
                </div>
            )}
        </FilesPanelShell>
    );
};
