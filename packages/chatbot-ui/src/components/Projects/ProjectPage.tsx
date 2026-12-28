import React from 'react';
import type { Project } from '../../api/types';
import { useChatActions, useChatRuntime, useIcons, useLabels, useStorageClient } from '../../store/hooks';
import { FilesHeader, FilesSkeleton, useSecondClick } from '../Files/FilesShared';
import { ProjectChats } from './ProjectChats';
import { ProjectFiles } from './ProjectFiles';
import { ProjectForm } from './ProjectForm';
import { ProjectInstructions } from './ProjectInstructions';

const { useEffect, useRef, useState } = React;

const HTTP_NOT_FOUND = 404;

type Load = { status: 'loading' } | { status: 'failed'; isGone: boolean } | { status: 'ready'; project: Project };

/** One project: a new chat in it, its chats, and the instructions and files they share. */
export const ProjectPage: React.FC<{ projectId: string; onClose: () => void }> = ({ projectId, onClose }) => {
    const { services } = useChatRuntime();
    const storage = useStorageClient();
    const actions = useChatActions();
    const labels = useLabels();
    const icons = useIcons();
    const titleRef = useRef<HTMLHeadingElement>(null);
    const [load, setLoad] = useState<Load>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const [isEditing, setIsEditing] = useState(false);
    const [hasDeleteFailed, setHasDeleteFailed] = useState(false);
    const project = load.status === 'ready' ? load.project : null;

    useEffect(() => {
        let isCurrent = true;
        setLoad({ status: 'loading' });
        services.projects.get(projectId).then(
            read => { if (isCurrent) setLoad({ status: 'ready', project: read }); },
            (error: { status?: number }) => {
                if (isCurrent) setLoad({ status: 'failed', isGone: error?.status === HTTP_NOT_FOUND });
            }
        );
        return () => {
            isCurrent = false;
        };
    }, [services, projectId, attempt]);

    useEffect(() => titleRef.current?.focus(), []);

    const saved = (next: Project) => {
        setLoad({ status: 'ready', project: next });
        setIsEditing(false);
    };
    const [isConfirmingDelete, clickDelete] = useSecondClick(() => {
        setHasDeleteFailed(false);
        services.projects.remove(projectId).then(actions.openProjects, () => setHasDeleteFailed(true));
    });

    return (
        <div className="cb-artifact-detail">
            <FilesHeader
                className="cb-artifact-detail-header"
                start={(
                    <button
                        type="button"
                        className="cb-files-icon-btn cb-artifact-back"
                        onClick={actions.openProjects}
                        aria-label={labels.backToProjects}
                        title={labels.backToProjects}
                    >
                        {icons.back}
                    </button>
                )}
                icon={icons.projects}
                title={project?.title ?? labels.projects}
                titleRef={titleRef}
                focusableTitle
                actions={project && (
                    <button
                        type="button"
                        className="cb-file-action"
                        onClick={() => setIsEditing(true)}
                        aria-label={labels.editProject}
                        title={labels.editProject}
                    >
                        {icons.rename}
                    </button>
                )}
                onClose={onClose}
            />
            <div className="cb-files-body">
                {load.status === 'loading' && <FilesSkeleton variant="rows" />}
                {load.status === 'failed' && (
                    <div className="cb-files-state" role="alert">
                        <p>{load.isGone ? labels.projectGone : labels.projectLoadFailed}</p>
                        <button
                            type="button"
                            className="cb-files-text-btn"
                            onClick={load.isGone ? actions.openProjects : () => setAttempt(count => count + 1)}
                        >
                            {load.isGone ? labels.backToProjects : labels.retry}
                        </button>
                    </div>
                )}
                {project && (
                    <div className="cb-project">
                        <div className="cb-project-main">
                            {isEditing ? (
                                <ProjectForm project={project} onSaved={saved} onCancel={() => setIsEditing(false)} />
                            ) : project.description && (
                                <p className="cb-project-description cb-bidi" dir="auto">{project.description}</p>
                            )}
                            <button
                                type="button"
                                className="cb-files-text-btn is-primary cb-project-new-chat"
                                onClick={() => actions.newProjectChat(project)}
                            >
                                {icons.newChat}
                                {labels.newChat}
                            </button>
                            <ProjectChats projectId={projectId} />
                        </div>
                        <div className="cb-project-shared">
                            <ProjectInstructions project={project} onSaved={saved} />
                            {storage && <ProjectFiles projectId={projectId} storage={storage} />}
                            <button
                                type="button"
                                className={`cb-files-text-btn cb-project-delete${isConfirmingDelete ? ' is-confirming' : ''}`}
                                onClick={clickDelete}
                            >
                                {isConfirmingDelete ? labels.confirmDeleteProject : labels.deleteProject}
                            </button>
                            {hasDeleteFailed && <p className="cb-project-error" role="alert">{labels.projectDeleteFailed}</p>}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};
