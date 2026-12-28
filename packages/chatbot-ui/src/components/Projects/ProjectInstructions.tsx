import React from 'react';
import type { Project } from '../../api/types';
import { MAX_PROJECT_INSTRUCTIONS_CHARS } from '../../common/projects';
import { estimateDirection } from '../../common/direction';
import { formatLabel } from '../../common/labels';
import { useStableId } from '../../common/useStableId';
import { useChatFormat, useChatRuntime } from '../../store/hooks';

const { useEffect, useRef, useState } = React;

export interface ProjectInstructionsProps {
    project: Project;
    onSaved: (project: Project) => void;
}

/** What every chat in the project is told, and the field that changes it. */
export const ProjectInstructions: React.FC<ProjectInstructionsProps> = ({ project, onSaved }) => {
    const { labels } = useChatFormat();
    const headingId = useStableId('cb-project-instructions');
    const [isEditing, setIsEditing] = useState(false);
    const { instructions } = project;
    return (
        <section className="cb-project-section" aria-labelledby={headingId}>
            <div className="cb-project-section-head">
                <h3 id={headingId}>{labels.projectInstructions}</h3>
                {!isEditing && (
                    <button type="button" className="cb-files-text-btn" onClick={() => setIsEditing(true)}>
                        {instructions ? labels.edit : labels.projectAddInstructions}
                    </button>
                )}
            </div>
            <p className="cb-project-hint">{labels.projectInstructionsHint}</p>
            {isEditing ? (
                <InstructionsForm
                    project={project}
                    headingId={headingId}
                    onSaved={saved => {
                        setIsEditing(false);
                        onSaved(saved);
                    }}
                    onCancel={() => setIsEditing(false)}
                />
            ) : instructions && (
                <p className="cb-project-instructions cb-bidi" dir="auto">{instructions}</p>
            )}
        </section>
    );
};

const InstructionsForm: React.FC<ProjectInstructionsProps & { headingId: string; onCancel: () => void }> = ({
    project, headingId, onSaved, onCancel,
}) => {
    const { services } = useChatRuntime();
    const format = useChatFormat();
    const { labels } = format;
    const [text, setText] = useState(project.instructions ?? '');
    const [isSaving, setIsSaving] = useState(false);
    const [hasFailed, setHasFailed] = useState(false);
    const fieldRef = useRef<HTMLTextAreaElement>(null);
    // Counted rather than cut: a text pasted too long says so, and keeps its end.
    const length = [...text].length;
    const isTooLong = length > MAX_PROJECT_INSTRUCTIONS_CHARS;

    useEffect(() => fieldRef.current?.focus(), []);

    const save = (event: React.FormEvent) => {
        event.preventDefault();
        setIsSaving(true);
        setHasFailed(false);
        services.projects.update(project.uuid, { instructions: text.trim() || null }).then(onSaved, () => {
            setIsSaving(false);
            setHasFailed(true);
        });
    };

    return (
        <form className="cb-project-form" onSubmit={save}>
            <textarea
                ref={fieldRef}
                className="cb-project-field"
                dir={estimateDirection(text)}
                rows={8}
                aria-labelledby={headingId}
                aria-invalid={isTooLong || undefined}
                value={text}
                onChange={event => setText(event.target.value)}
            />
            <p className={`cb-project-hint${isTooLong ? ' is-over' : ''}`}>
                {formatLabel(labels.standingCharacters, {
                    count: format.number(length),
                    limit: format.number(MAX_PROJECT_INSTRUCTIONS_CHARS),
                })}
            </p>
            {hasFailed && <p className="cb-project-error" role="alert">{labels.projectSaveFailed}</p>}
            <div className="cb-project-form-actions">
                <button type="button" className="cb-files-text-btn" disabled={isSaving} onClick={onCancel}>
                    {labels.cancel}
                </button>
                <button type="submit" className="cb-files-text-btn is-primary" disabled={isSaving || isTooLong}>
                    {labels.standingSave}
                </button>
            </div>
        </form>
    );
};
