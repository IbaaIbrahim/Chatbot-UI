import React from 'react';
import type { Project } from '../../api/types';
import { MAX_PROJECT_DESCRIPTION_CHARS, MAX_PROJECT_TITLE_CHARS } from '../../common/projects';
import { estimateDirection } from '../../common/direction';
import { useStableId } from '../../common/useStableId';
import { useChatRuntime, useLabels } from '../../store/hooks';

const { useEffect, useRef, useState } = React;

export interface ProjectFormProps {
    /** The project whose name and description change; without one, a new project. */
    project?: Project;
    onSaved: (project: Project) => void;
    onCancel: () => void;
}

/** A project's name and what it is for, which is for the user alone. */
export const ProjectForm: React.FC<ProjectFormProps> = ({ project, onSaved, onCancel }) => {
    const { services } = useChatRuntime();
    const labels = useLabels();
    const [title, setTitle] = useState(project?.title ?? '');
    const [description, setDescription] = useState(project?.description ?? '');
    const [isSaving, setIsSaving] = useState(false);
    const [hasFailed, setHasFailed] = useState(false);
    const titleRef = useRef<HTMLInputElement>(null);
    const titleId = useStableId('cb-project-name');
    const descriptionId = useStableId('cb-project-description');

    useEffect(() => titleRef.current?.focus(), []);

    const save = (event: React.FormEvent) => {
        event.preventDefault();
        const draft = { title: title.trim(), description: description.trim() || null };
        setIsSaving(true);
        setHasFailed(false);
        (project ? services.projects.update(project.uuid, draft) : services.projects.create(draft)).then(onSaved, () => {
            setIsSaving(false);
            setHasFailed(true);
        });
    };

    return (
        <form className="cb-project-form" onSubmit={save}>
            <label htmlFor={titleId}>{labels.projectName}</label>
            <input
                id={titleId}
                ref={titleRef}
                className="cb-project-field"
                dir={estimateDirection(title)}
                maxLength={MAX_PROJECT_TITLE_CHARS}
                value={title}
                onChange={event => setTitle(event.target.value)}
            />
            <label htmlFor={descriptionId}>{labels.projectDescription}</label>
            <textarea
                id={descriptionId}
                className="cb-project-field"
                dir={estimateDirection(description)}
                rows={3}
                maxLength={MAX_PROJECT_DESCRIPTION_CHARS}
                value={description}
                onChange={event => setDescription(event.target.value)}
            />
            {hasFailed && <p className="cb-project-error" role="alert">{labels.projectSaveFailed}</p>}
            <div className="cb-project-form-actions">
                <button type="button" className="cb-files-text-btn" disabled={isSaving} onClick={onCancel}>
                    {labels.cancel}
                </button>
                <button type="submit" className="cb-files-text-btn is-primary" disabled={isSaving || !title.trim()}>
                    {project ? labels.standingSave : labels.createProject}
                </button>
            </div>
        </form>
    );
};
