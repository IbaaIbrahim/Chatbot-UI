import React from 'react';
import type { ProjectSummary } from '../../api/types';
import { usePages, type PagedList } from '../../hooks/usePages';
import { useChatRuntime } from '../../store/hooks';

const { useState } = React;

/** The Gateway's largest page: more projects than most users have, so the search is on them alone. */
const PAGE_SIZE = 100;

export interface ProjectList extends PagedList<ProjectSummary> {
    /** Those whose name holds what is searched for. */
    shown: ProjectSummary[];
    /** The user has none at all. */
    isEmpty: boolean;
    query: string;
    setQuery: (query: string) => void;
}

/** The user's projects, and the search that narrows them by name. */
export function useProjectList(): ProjectList {
    const { services } = useChatRuntime();
    const pages = usePages(services.projects.list, PAGE_SIZE);
    const [query, setQuery] = useState('');
    const needle = query.trim().toLowerCase();
    return {
        ...pages,
        shown: pages.rows.filter(project => project.title.toLowerCase().includes(needle)),
        isEmpty: pages.status === 'ready' && pages.rows.length === 0,
        query,
        setQuery,
    };
}
