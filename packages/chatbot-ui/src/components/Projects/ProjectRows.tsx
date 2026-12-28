import React from 'react';
import type { ProjectSummary } from '../../api/types';
import { MAX_PROJECT_TITLE_CHARS } from '../../common/projects';
import { estimateDirection } from '../../common/direction';
import { useChatFormat, useIcons, useLabels } from '../../store/hooks';
import { FilesSkeleton, ListRow } from '../Files/FilesShared';
import type { ProjectList } from './useProjectList';

/** The field that narrows a list of projects by name. */
export const ProjectSearch: React.FC<{ list: ProjectList; inputRef?: React.Ref<HTMLInputElement> }> = ({ list, inputRef }) => {
    const labels = useLabels();
    const icons = useIcons();
    return (
        <div className="cb-files-search">
            <span className="cb-files-search-icon" aria-hidden="true">{icons.search}</span>
            <input
                ref={inputRef}
                type="search"
                className="cb-files-search-input"
                dir={estimateDirection(list.query)}
                placeholder={labels.searchProjects}
                aria-label={labels.searchProjects}
                maxLength={MAX_PROJECT_TITLE_CHARS}
                value={list.query}
                onChange={event => list.setQuery(event.target.value)}
            />
        </div>
    );
};

export interface ProjectRowsProps {
    list: ProjectList;
    onChoose: (project: ProjectSummary) => void;
    /** What choosing a row does, for its tooltip. */
    chooseLabel: string;
    /** The project that is chosen already: ticked, and nothing to press. */
    chosenId?: string;
    /** A row before the projects. */
    first?: React.ReactNode;
}

/** The user's projects, one row each, and what stands in their place while there are none to show. */
export const ProjectRows: React.FC<ProjectRowsProps> = ({ list, onChoose, chooseLabel, chosenId, first }) => {
    const format = useChatFormat();
    const { labels } = format;
    const icons = useIcons();

    if (list.status === 'loading') return <FilesSkeleton variant="rows" />;
    if (list.status === 'failed') {
        return (
            <div className="cb-files-state" role="alert">
                <p>{labels.projectsLoadFailed}</p>
                <button type="button" className="cb-files-text-btn" onClick={list.retry}>{labels.retry}</button>
            </div>
        );
    }
    if (list.shown.length === 0 && !first) {
        return <p className="cb-files-state">{list.isEmpty ? labels.projectsEmpty : labels.noProjectResults}</p>;
    }
    return (
        <>
            <ul className="cb-files-list">
                {first}
                {list.shown.map(project => {
                    const isChosen = project.uuid === chosenId;
                    return (
                        <ListRow
                            key={project.uuid}
                            itemId={project.uuid}
                            picture={<span className="cb-file-thumb" aria-hidden="true">{icons.projects}</span>}
                            title={project.title}
                            details={[format.relativeDate(project.updated_at), project.description ?? '']}
                            onOpen={isChosen ? undefined : () => onChoose(project)}
                            openLabel={chooseLabel}
                            actions={isChosen && <span className="cb-project-chosen">{icons.check}</span>}
                        />
                    );
                })}
            </ul>
            {list.hasMore && (
                <button type="button" className="cb-files-load-more" onClick={list.loadMore}>{labels.loadMore}</button>
            )}
        </>
    );
};
