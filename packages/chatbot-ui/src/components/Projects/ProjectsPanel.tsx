import React from 'react';
import '../Files/Files.css';
import './Projects.css';
import { useChatActions, useChatState, useIcons, useLabels } from '../../store/hooks';
import { FilesHeader } from '../Files/FilesShared';
import { ProjectForm } from './ProjectForm';
import { ProjectPage } from './ProjectPage';
import { ProjectRows, ProjectSearch } from './ProjectRows';
import { useProjectList } from './useProjectList';

const { useEffect, useRef, useState } = React;

/** The user's projects, the last one something happened in first, and a form for a new one. */
const ProjectList: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const list = useProjectList();
    const actions = useChatActions();
    const labels = useLabels();
    const icons = useIcons();
    const titleRef = useRef<HTMLHeadingElement>(null);
    const [isAdding, setIsAdding] = useState(false);

    useEffect(() => titleRef.current?.focus(), []);

    return (
        <div className="cb-artifacts-list-pane">
            <FilesHeader
                title={isAdding ? labels.newProject : labels.projects}
                titleRef={titleRef}
                focusableTitle
                icon={icons.projects}
                actions={!isAdding && (
                    <button type="button" className="cb-files-text-btn" onClick={() => setIsAdding(true)}>
                        {labels.newProject}
                    </button>
                )}
                onClose={onClose}
            />
            {!isAdding && list.status === 'ready' && !list.isEmpty && (
                <div className="cb-files-toolbar"><ProjectSearch list={list} /></div>
            )}
            <div className="cb-files-body">
                {isAdding ? (
                    <div className="cb-project is-new">
                        <ProjectForm
                            onSaved={project => actions.openProject(project.uuid)}
                            onCancel={() => setIsAdding(false)}
                        />
                    </div>
                ) : (
                    <ProjectRows
                        list={list}
                        onChoose={project => actions.openProject(project.uuid)}
                        chooseLabel={labels.openProject}
                    />
                )}
            </div>
        </div>
    );
};

/**
 * "Projects" (since 6.0, platform ADR-026 §8): the user's projects, and one project's page
 * with its chats and the instructions and files they share.
 *
 * It stands in the chat column in place of the transcript and the composer, as "Artifacts"
 * does: `ChatContainer` renders it there, and a host with its own layout renders it where
 * its `MainChat` is while `projectsView` is set. It draws nothing otherwise.
 */
export const ProjectsPanel: React.FC = () => {
    const view = useChatState(s => s.projectsView);
    const actions = useChatActions();
    const labels = useLabels();
    if (!view) return null;

    const close = () => {
        actions.closeProjects();
        actions.focusComposer();
    };
    // Escape steps back: from a project to the list, from the list to the chat. In a field
    // it is the field's own, so a text half written is not lost.
    const onKeyDown = (event: React.KeyboardEvent) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
        if (view.projectId) actions.openProjects();
        else close();
    };

    return (
        <section className="cb-artifacts-view cb-projects-view" role="region" aria-label={labels.projects} onKeyDown={onKeyDown}>
            {view.projectId
                ? <ProjectPage key={view.projectId} projectId={view.projectId} onClose={close} />
                : <ProjectList onClose={close} />}
        </section>
    );
};
