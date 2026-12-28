import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GatewayStreamClient } from '../api/GatewayStreamClient';
import type { ConversationProject, ConversationSummary } from '../api/types';
import type { ProjectsService, ProjectsView } from '../store/types';

export interface UseProjectsOptions {
    gateway: GatewayStreamClient | null;
    /** The host turned projects on (`config.projects`). */
    isOn: boolean;
    /** Reads the chat list again: a deleted project's chats are in none. */
    refreshConversations: () => Promise<void>;
}

export interface UseProjectsResult {
    canUseProjects: boolean;
    /** The Projects view in the chat's place, or `null` while the chat shows. */
    projectsView: ProjectsView | null;
    setProjectsView: (view: ProjectsView | null) => void;
    /** The project the open chat is in, or a new one will start in. */
    chatProject: ConversationProject | null;
    setChatProject: (project: ConversationProject | null) => void;
    /** The chat "Move to project" was chosen for. */
    movingConversation: ConversationSummary | null;
    setMovingConversation: (conversation: ConversationSummary | null) => void;
    projects: ProjectsService;
}

/** The user's projects (since 6.0, platform ADR-026 §8): what the chat shows of them, and what the server keeps. */
export function useProjects({ gateway, isOn, refreshConversations }: UseProjectsOptions): UseProjectsResult {
    const canUseProjects = isOn && Boolean(gateway && 'listProjects' in gateway);
    const [projectsView, setProjectsView] = useState<ProjectsView | null>(null);
    const [chatProject, setChatProject] = useState<ConversationProject | null>(null);
    const [movingConversation, setMovingConversation] = useState<ConversationSummary | null>(null);

    const projectId = canUseProjects ? chatProject?.uuid ?? null : null;
    useEffect(() => {
        if (gateway && 'setProjectId' in gateway) gateway.setProjectId(projectId);
    }, [gateway, projectId]);

    const client = useCallback((): GatewayStreamClient => {
        if (!canUseProjects || !gateway) throw new Error('This chat has no projects.');
        return gateway;
    }, [canUseProjects, gateway]);

    const projects = useMemo((): ProjectsService => ({
        list: async (offset, limit) => client().listProjects(offset, limit),
        get: async uuid => client().getProject(uuid),
        chats: async (uuid, offset, limit) => client().getConversations(offset, limit, { project: uuid }),
        create: async draft => client().createProject(draft),
        update: async (uuid, changes) => {
            const project = await client().updateProject(uuid, changes);
            setChatProject(open => (open?.uuid === uuid ? { uuid, title: project.title } : open));
            return project;
        },
        remove: async uuid => {
            await client().deleteProject(uuid);
            setChatProject(open => (open?.uuid === uuid ? null : open));
            void refreshConversations();
        },
    }), [client, refreshConversations]);

    return {
        canUseProjects,
        projectsView: canUseProjects ? projectsView : null,
        setProjectsView,
        chatProject: canUseProjects ? chatProject : null,
        setChatProject,
        movingConversation: canUseProjects ? movingConversation : null,
        setMovingConversation,
        projects,
    };
}
