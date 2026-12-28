import React from 'react';
import { netFetch, configureLocalNetworkAccess, warnIfLocalNetworkUrl } from '../common/localNetwork';
import { StreamClient, StreamChatClient } from '../api/StreamClient';
import { GatewayStreamClient } from '../api/GatewayStreamClient';
import { StorageClient, StorageRequestError } from '../api/StorageClient';
import { BlobUrlCache } from '../common/blobCache';
import { useStreamChat, UseStreamChatOptions } from '../hooks/useStreamChat';
import { collectPendingApprovals, useConversations } from '../hooks/useConversations';
import type { MessageProps } from '../components/MessageBubble/MessageBubble';
import { isStepSettled } from '../hooks/messageSteps';
import { useProjects } from '../hooks/useProjects';
import { useRefreshEvery } from '../hooks/useRefreshEvery';
import { useSessions } from '../hooks/useSessions';
import { isClientTool } from '../common/toolConfig';
import type { ToolCallContext, ToolConfig } from '../common/toolConfig';
import { findPendingClientToolCalls, isQuestionnaire, type PendingClientToolCall } from '../common/pendingCalls';
import { findTurnToFollow, isFirstTurn, lastTurnOf } from '../common/runningTurn';
import type { AttachedFile, ConversationDetail, SendMessageOptions, UserCredits } from '../api/types';
import type { McpServersAdapter, SkillsAdapter, StandingContextService } from '../store/types';
import { pickableSkills, type ChatSkill } from '../common/skills';
import { useHostList } from '../hooks/useHostList';
import { useMcpServers } from '../hooks/useMcpServers';
import { withEditable } from '../common/standingContext';
import { summarizeUsage } from '../common/usageSummary';
import { creditAlertFor, creditAlertKey } from '../common/creditAlert';
import { awaitsCredits } from '../common/creditStop';
import { resolveChatbotConfig } from '../common/chatbotConfig';
import { formattingLocale, labelledError } from '../common/i18n';
import { blockLanguagesOf } from '../common/markdownBlocks';
import type { ChatbotConfig } from '../common/chatbotConfig';
import type { QuestionSpec } from '../components/Questionnaire/QuestionnaireForm';
import type { ChatMode } from '../components/ChatContainer/presentation';
import { createChatStore, shallowEqual } from '../store/createChatStore';
import { createEventBus } from '../store/eventBus';
import { ChatRuntimeContext } from '../store/hooks';
import type {
    ChatActions,
    ChatRuntime,
    ChatServices,
    ChatSnapshot,
    ComposerControl,
    OpenedSession,
} from '../store/types';

const { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } = React;

/**
 * When to read the list again after a new thread's first turn, for its title.
 *
 * The Gateway names a thread from its first turn after that turn ends — the
 * Orchestrator asks the model once the reply is complete, and the Archiver
 * stores the answer — so the read made the moment the turn finishes still
 * shows the six-word fallback. Two later reads cover a quick answer and a slow
 * one; past the second the title appears on the next read anyway.
 */
const TITLE_REFRESH_DELAYS_MS = [3000, 8000];

/** How often a user with no credits left is asked about again while the chat is in view. */
const CREDITS_RECHECK_SECONDS = 30;

/** How often, and how far apart, the sessions are read for one that was just started. */
const START_READS = 10;
const START_READ_PAUSE_MS = 1000;

const CONFIG_GROUPS = ['icons', 'header', 'composer', 'sidebar', 'greeting', 'markdown'] as const;
const CONFIG_LISTS = ['suggestions', 'quickActions', 'featureCards'] as const;

/**
 * Two label maps that say the same: key by key, a counting label's plural
 * forms compared form by form — so `{ credits: { one, other } }` written
 * inline is equal to itself on the next render.
 */
function labelMapsEqual(left: object | undefined, right: object | undefined): boolean {
    if (Object.is(left, right)) return true;
    if (!left || !right) return false;
    const leftEntries = Object.entries(left);
    if (leftEntries.length !== Object.keys(right).length) return false;
    return leftEntries.every(([key, value]) => {
        if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
        const other = (right as Record<string, unknown>)[key];
        return Object.is(value, other)
            || (typeof value === 'object' && typeof other === 'object' && shallowEqual(value, other));
    });
}

/** Two translation maps that say the same: language by language, each map as {@link labelMapsEqual}. */
function translationsEqual(left: ChatbotConfig['translations'], right: ChatbotConfig['translations']): boolean {
    if (Object.is(left, right)) return true;
    if (!left || !right) return false;
    const languages = Object.keys(left);
    if (languages.length !== Object.keys(right).length) return false;
    return languages.every(language =>
        Object.prototype.hasOwnProperty.call(right, language) && labelMapsEqual(left[language], right[language])
    );
}

/**
 * Whether two override layers say the same thing, so re-registering an equal
 * layer — a literal rebuilt on every render — changes nothing downstream.
 * Groups compare key by key; `labels` and `translations` one level further,
 * so plural forms and a language's map written inline count as equal.
 */
function layersEqual(left: ChatbotConfig, right: ChatbotConfig): boolean {
    return CONFIG_GROUPS.every(group => shallowEqual(left[group], right[group]))
        && labelMapsEqual(left.labels, right.labels)
        && translationsEqual(left.translations, right.translations)
        && CONFIG_LISTS.every(list => Object.is(left[list], right[list]))
        && Object.is(left.language, right.language)
        && Object.is(left.projects, right.projects);
}

interface OverrideLayer {
    owner: string;
    layer: ChatbotConfig;
}

export interface ChatbotProviderProps {
    children: React.ReactNode;
    client?: StreamChatClient | GatewayStreamClient | null;
    /** Builds a plain `StreamClient` when no `client` is given. */
    streamUrl?: string;
    streamHeaders?: Record<string, string>;
    storageApiUrl?: string;
    accessToken?: string | null;
    /** Fills `{name}` in the greeting. Defaults to `labels.defaultUserName` ("User"). */
    userName?: string;
    onEvent?: UseStreamChatOptions['onEvent'];
    allowLocalNetworkAccess?: boolean;
    /**
     * This application's tools, by name: every one with a `definition` rides on
     * each job as one of its `client_tools` (platform ADR-024 §7). Memoise it.
     * Skills are no longer passed here: the platform keeps them, registered for
     * the application or the user (ADR-024 §7), and every run sees them.
     */
    tools?: Record<string, ToolConfig>;
    /**
     * The skills the composer's `/` picker offers, listed by the host through
     * its own backend (since 5.1): with it a `/` typed anywhere in the message,
     * or "Skills" in the composer's `+` menu, opens the picker, and the chosen
     * skill stays in the text as `/name` and rides on the job as
     * `invoked_skill`.
     * Without it there is no picker; a `/name` that starts the message is
     * still sent as text, which the platform also reads.
     */
    skills?: SkillsAdapter;
    /**
     * The user's MCP servers, listed and switched by the host through its own
     * backend (since 5.1): with it the composer's `+` menu has "Connections",
     * the servers with their switches. Without this or `skills` the `+` opens
     * the file chooser.
     */
    mcpServers?: McpServersAdapter;
    /**
     * Reads and writes "Memory & instructions" through the host's own backend
     * instead of the Gateway (since 5.1). Each call rejects with the refusal's
     * `status` and `reason` as the Gateway gives them. An entry may leave out
     * `editable`: the user's own (`scope: 'user'`) are then theirs to change.
     * Without it the client's own calls are used, as before.
     */
    standingContext?: StandingContextService;
    /** Labels, icons, which controls exist and the welcome content. See `ChatbotConfig`. */
    config?: ChatbotConfig;

    /**
     * Whether the chat is open. Pass it to own the state (a host that persists
     * it, or must navigate when the chat closes); omit it and the chat keeps its
     * own, starting from `defaultOpen`. Either way `onOpenChange` hears every
     * request, including `useChatActions().close()` from anywhere in the app.
     */
    open?: boolean;
    defaultOpen?: boolean;
    onOpenChange?: (open: boolean) => void;

    /** The conversation sidebar, on the same terms as `open`. */
    sidebarOpen?: boolean;
    defaultSidebarOpen?: boolean;
    onSidebarOpenChange?: (open: boolean) => void;

    /** Enables the header's "Switch view" item. */
    onSwitchMode?: (mode: ChatMode) => void;
    /** Enables the header's share button. */
    onShare?: () => void;
    /**
     * The URL that opens a conversation in the host, e.g.
     * `id => \`${location.origin}/ai/assistant/${id}\``. With it the header's
     * menu offers "Copy conversation link" instead of "Copy conversation ID":
     * only the host knows its own routes, so the library cannot build one.
     */
    conversationLink?: (conversationId: string) => string;
    /**
     * How often, in seconds, to ask the server what changed elsewhere: a message sent
     * from another tab or device, a new conversation, a new title. At least 2; without
     * it, or at 0, nothing is asked. A hidden tab and a closed chat ask nothing.
     */
    refreshIntervalSeconds?: number;
}

/**
 * The chat itself: its client, its conversations, the turn in progress and
 * every action on them, for everything rendered below.
 *
 * Mount it once, high enough that every part of the host that wants to drive
 * the chat is inside it — then any component can open the chat, send a
 * message or toggle the sidebar with `useChatActions()`, and read any part of
 * it with `useChatState()`. The widgets (`ChatApp`, `ChatContainer`,
 * `MainChat`, `Composer`, `ChatHeader`, `ConversationSidebar`) read from it and
 * can be placed anywhere under it, portals included.
 *
 * State is published through an external store rather than as the context
 * value, so a component re-renders when the slice it reads changes — not on
 * every streamed token.
 */
export const ChatbotProvider: React.FC<ChatbotProviderProps> = ({
    children,
    client: clientProp,
    streamUrl,
    streamHeaders,
    storageApiUrl = '',
    accessToken = null,
    userName: userNameProp,
    onEvent,
    allowLocalNetworkAccess = false,
    tools,
    skills: skillsAdapter,
    mcpServers: mcpServersAdapter,
    standingContext: standingContextAdapter,
    config,
    open: openProp,
    defaultOpen = true,
    onOpenChange,
    sidebarOpen: sidebarOpenProp,
    defaultSidebarOpen = false,
    onSidebarOpenChange,
    onSwitchMode,
    onShare,
    conversationLink,
    refreshIntervalSeconds,
}) => {
    // Before any child effect can issue a request.
    configureLocalNetworkAccess({ enabled: allowLocalNetworkAccess });
    warnIfLocalNetworkUrl('ChatbotProvider streamUrl', streamUrl);
    warnIfLocalNetworkUrl('ChatbotProvider storageApiUrl', storageApiUrl);

    const streamHeadersKey = JSON.stringify(streamHeaders ?? {});
    const internalClient = useMemo(
        () => (streamUrl ? new StreamClient({ baseUrl: streamUrl, headers: JSON.parse(streamHeadersKey) }) : null),
        [streamUrl, streamHeadersKey]
    );
    const activeClient = clientProp !== undefined ? clientProp : internalClient;
    const gateway = activeClient as GatewayStreamClient | null;

    // --- Configuration: the provider's `config`, then each screen's layer ---
    const [overrideLayers, setOverrideLayers] = useState<OverrideLayer[]>([]);
    const resolvedConfig = useMemo(
        () => resolveChatbotConfig([config, ...overrideLayers.map(entry => entry.layer)]),
        [config, overrideLayers]
    );
    // What the turn's hooks write into a message — an error, a check-in — is
    // written in the language in force when it happens: read through a ref, so
    // the hooks' callbacks need not change with it.
    const labelsRef = useRef(resolvedConfig.labels);
    labelsRef.current = resolvedConfig.labels;
    const languageRef = useRef(resolvedConfig.language);
    languageRef.current = resolvedConfig.language;
    const getLabels = useCallback(() => labelsRef.current, []);
    const getLanguage = useCallback(() => formattingLocale(languageRef.current), []);
    const userName = userNameProp ?? resolvedConfig.labels.defaultUserName;

    // --- Authenticated storage access ---
    // Object URLs of fetched files, by URL, least recently used first — see
    // `common/blobCache.ts` for why it is bounded.
    const blobCacheRef = useRef<BlobUrlCache>(new BlobUrlCache());
    // A fetch already under way for a URL, so two thumbnails of one file share it.
    const pendingBlobsRef = useRef<Map<string, Promise<string>>>(new Map());

    const fetchAuthenticatedUrl = useCallback(
        async (url: string): Promise<string> => {
            const resolvedUrl = url.startsWith('http')
                ? url
                : `${storageApiUrl.replace(/\/$/, '')}${url.startsWith('/') ? url : `/${url}`}`;

            const cached = blobCacheRef.current.get(resolvedUrl);
            if (cached) {
                return cached;
            }
            const pending = pendingBlobsRef.current.get(resolvedUrl);
            if (pending) return pending;

            if (!accessToken) {
                throw labelledError('attachmentNoAuth', 'No access token available for authenticated fetch');
            }

            const load = (async () => {
                const response = await netFetch(resolvedUrl, {
                    headers: {
                        Authorization: `Bearer ${accessToken}`,
                    },
                });

                if (!response.ok) {
                    throw labelledError(
                        'attachmentLoadFailedStatus',
                        `Failed to fetch authenticated URL: ${response.status}`,
                        { status: response.status },
                    );
                }

                const blob = await response.blob();
                const blobUrl = URL.createObjectURL(blob);
                blobCacheRef.current.set(resolvedUrl, blobUrl, blob.size);
                return blobUrl;
            })();
            pendingBlobsRef.current.set(resolvedUrl, load);
            try {
                return await load;
            } finally {
                pendingBlobsRef.current.delete(resolvedUrl);
            }
        },
        [accessToken, storageApiUrl]
    );

    const getFileDownloadUrl = useCallback(
        async (fileIdOrDownloadUrl: string): Promise<string> => {
            if (!accessToken) {
                throw new Error('No access token available');
            }
            const base = storageApiUrl.replace(/\/$/, '');
            const uuidLike = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
            const fileId = uuidLike.test(fileIdOrDownloadUrl)
                ? fileIdOrDownloadUrl
                : (fileIdOrDownloadUrl.match(/\/files\/([a-f0-9-]+)(?:\/download)?\/?$/i) ||
                      fileIdOrDownloadUrl.match(/\/v1\/files\/([a-f0-9-]+)(?:\/download)?\/?$/i))?.[1] ??
                  fileIdOrDownloadUrl;
            const url = `${base}/v1/files/${fileId}/download-url`;
            const response = await netFetch(url, {
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                },
            });
            if (!response.ok) {
                throw new Error(`Failed to get download URL: ${response.status}`);
            }
            const data = await response.json();
            return data.url as string;
        },
        [accessToken, storageApiUrl]
    );

    // --- Conversation files and artifacts (storage API) ---
    // One client per URL and token, so a panel's effects that depend on it run
    // when the user's session changes and not on every render.
    const storageClient = useMemo(
        () => (storageApiUrl && accessToken ? new StorageClient({ storageApiUrl, token: accessToken }) : null),
        [storageApiUrl, accessToken]
    );
    const [isFilesPanelOpen, setFilesPanelOpen] = useState(false);
    const [isArtifactsPanelOpen, setArtifactsPanelOpen] = useState(false);
    const [artifactsOpenings, setArtifactsOpenings] = useState(0);
    const [filesRevision, setFilesRevision] = useState(0);

    // Cleanup blob URLs on unmount
    useEffect(() => {
        const cache = blobCacheRef.current;
        return () => {
            cache.clear();
        };
    }, []);

    // --- The built-in questionnaire tool ---
    const [pendingQuestionnaire, setPendingQuestionnaire] = useState<{
        stepUuid: string;
        questions: QuestionSpec[];
        resolve: (formatted: string) => void;
    } | null>(null);

    const handleAskUserQuestions = useCallback((data: any, context: ToolCallContext): Promise<string> => {
        const questions: QuestionSpec[] = Array.isArray(data?.questions) ? data.questions : [];
        return new Promise<string>(resolve => {
            setPendingQuestionnaire({ stepUuid: context.step_uuid, questions, resolve });
        });
    }, []);

    const submitQuestionnaire = useCallback((formatted: string) => {
        setPendingQuestionnaire(prev => {
            prev?.resolve(formatted);
            return null;
        });
    }, []);

    const registeredTools = useMemo<Record<string, ToolConfig>>(() => ({
        ask_user_questions: { run: handleAskUserQuestions, show: false },
        ...tools,
    }), [tools, handleAskUserQuestions]);

    useEffect(() => {
        if (activeClient && 'setTools' in activeClient) {
            (activeClient as GatewayStreamClient).setTools(registeredTools);
        }
    }, [activeClient, registeredTools]);

    // The fence languages this page draws, sent with every job as
    // `block_languages` so the platform indexes the turn's blocks (the files
    // panel and Artifacts list them as "Not saved" until saved). Keyed on the
    // list's text, so a renderer map rebuilt with the same languages changes
    // nothing. Duck-typed like `setTools`: only the gateway client sends it.
    const blockLanguagesKey = blockLanguagesOf(Object.keys(resolvedConfig.markdown.blockRenderers)).join(',');
    useEffect(() => {
        if (activeClient && 'setBlockLanguages' in activeClient) {
            (activeClient as GatewayStreamClient).setBlockLanguages(blockLanguagesKey ? blockLanguagesKey.split(',') : []);
        }
    }, [activeClient, blockLanguagesKey]);

    // --- The tools a job offers from its first step, as the host names them ---
    // Until 4.6 also the user's switches in the composer's tools menu, listed by
    // `GET /v1/user/tools/enablable`, which the platform removed on 2026-12-08.
    const [enabledToolIds, setEnabledToolIds] = useState<string[]>([]);

    const handledToolSlugs = useMemo(
        () =>
            Object.entries(registeredTools)
                .filter(([, cfg]) => isClientTool(cfg))
                .map(([slug]) => slug),
        [registeredTools]
    );

    useEffect(() => {
        if (activeClient && 'setEnabledToolIds' in activeClient) {
            (activeClient as GatewayStreamClient).setEnabledToolIds(enabledToolIds);
        }
    }, [activeClient, enabledToolIds]);

    const changeEnabledToolIds = useCallback((next: string[]) => setEnabledToolIds([...next]), []);

    // --- The turn ---
    const {
        messages,
        isThinking,
        isResuming,
        isStopping,
        sendMessage: sendStreamMessage,
        resumeTurn,
        followTurn,
        retryTurn,
        continueTurn,
        stopTurn,
        loadConversation,
        reset,
        confirmApproval,
        rejectApproval,
    } = useStreamChat({
        client: activeClient,
        onEvent,
        storageApiUrl,
        tools: registeredTools,
        getLabels,
        getLanguage,
    });

    const isBusy = isThinking || isResuming;

    // Answered in another tab: the form goes, as there is nothing left to answer.
    const pendingStepUuid = pendingQuestionnaire?.stepUuid;
    useEffect(() => {
        if (pendingStepUuid && isStepSettled(messages, pendingStepUuid)) setPendingQuestionnaire(null);
    }, [messages, pendingStepUuid]);

    // --- Conversations ---
    const {
        conversations,
        starredConversations,
        starringSupported,
        renamingSupported,
        isLoading: isLoadingConversations,
        isLoadingMore,
        hasMore,
        activeConversationId,
        search,
        fetchConversations,
        refreshQuietly,
        loadMore,
        selectConversation,
        readConversation,
        newChat,
        deleteConversation,
        setStarred,
        renameConversation,
        keepConversation,
        moveConversation,
        searchConversations,
        findConversations,
    } = useConversations(gateway, storageApiUrl, { getLabels, getLanguage });
    const currentConversationId = activeConversationId || gateway?.getConversationId?.() || null;

    const [staleClientCall, setStaleClientCall] = useState(false);

    // --- Presence: open and sidebar, controlled or not ---
    const [internalOpen, setInternalOpen] = useState(defaultOpen);
    const isOpen = openProp ?? internalOpen;
    const [internalSidebarOpen, setInternalSidebarOpen] = useState(defaultSidebarOpen);
    const isSidebarOpen = resolvedConfig.sidebar.enabled && (sidebarOpenProp ?? internalSidebarOpen);

    const setOpen = useCallback((next: boolean) => {
        if (next === isOpen) return;
        if (openProp === undefined) setInternalOpen(next);
        onOpenChange?.(next);
    }, [isOpen, openProp, onOpenChange]);

    const setSidebarOpen = useCallback((next: boolean) => {
        if (next === isSidebarOpen) return;
        if (sidebarOpenProp === undefined) setInternalSidebarOpen(next);
        onSidebarOpenChange?.(next);
    }, [isSidebarOpen, sidebarOpenProp, onSidebarOpenChange]);

    // --- Sessions: what the ones this chat started are doing (since 6.0) ---
    const { sessions, turns, refreshSessions } = useSessions({
        gateway,
        conversationId: currentConversationId,
        messages,
        isOpen,
        isBusy,
    });
    const [openedSession, setOpenedSession] = useState<OpenedSession | null>(null);

    // --- Projects: the view, and the one the open chat is in (since 6.0) ---
    const {
        canUseProjects,
        projectsView,
        setProjectsView,
        chatProject,
        setChatProject,
        movingConversation,
        setMovingConversation,
        projects,
    } = useProjects({ gateway, isOn: resolvedConfig.projects, refreshConversations: fetchConversations });

    const usageSummary = useMemo(
        () => summarizeUsage(messages, isBusy, sessions),
        [messages, isBusy, sessions]
    );

    // --- Credit usage: the user's own allowance, read when the dialog opens ---
    const [isCreditUsageOpen, setCreditUsageOpen] = useState(false);
    const canShowCredits = Boolean(activeClient && 'getCredits' in activeClient);
    // The figures as last read, by whoever read them — the composer's notice
    // shows what the dialog just read too.
    const [credits, setCredits] = useState<UserCredits | null>(null);

    // Another client is another user, perhaps: their figures are not these.
    useEffect(() => {
        setCredits(null);
    }, [activeClient]);

    const fetchCredits = useCallback((): Promise<UserCredits> => {
        if (!activeClient || !('getCredits' in activeClient)) {
            return Promise.reject(new Error('This client cannot read credit usage.'));
        }
        return (activeClient as GatewayStreamClient).getCredits().then(read => {
            setCredits(read);
            return read;
        });
    }, [activeClient]);

    // --- Memory & instructions: the user's standing context (since 4.4, ADR-021) ---
    const [isStandingContextOpen, setStandingContextOpen] = useState(false);
    // A host's adapter (since 5.1) goes through the host's backend; read
    // through a ref, so an adapter written inline changes nothing downstream.
    const standingAdapterRef = useRef(standingContextAdapter);
    standingAdapterRef.current = standingContextAdapter;
    const hasStandingAdapter = Boolean(standingContextAdapter);
    const canManageStandingContext = hasStandingAdapter
        || Boolean(activeClient && 'listStandingContext' in activeClient);
    const standingContext = useMemo((): StandingContextService => {
        const unavailable = () => Promise.reject(new Error('This client cannot read standing context.'));
        if (hasStandingAdapter) {
            const adapter = () => standingAdapterRef.current;
            return {
                list: () => adapter()?.list().then(entries => entries.map(withEditable)) ?? unavailable(),
                create: draft => adapter()?.create(draft).then(withEditable) ?? unavailable(),
                update: (uuid, changes) => adapter()?.update(uuid, changes).then(withEditable) ?? unavailable(),
                remove: uuid => adapter()?.remove(uuid) ?? unavailable(),
            };
        }
        const gateway = canManageStandingContext ? (activeClient as GatewayStreamClient) : null;
        return {
            list: () => (gateway ? gateway.listStandingContext() : unavailable()),
            create: draft => (gateway ? gateway.createStandingEntry(draft) : unavailable()),
            update: (uuid, changes) => (gateway ? gateway.updateStandingEntry(uuid, changes) : unavailable()),
            remove: uuid => (gateway ? gateway.deleteStandingEntry(uuid) : unavailable()),
        };
    }, [activeClient, canManageStandingContext, hasStandingAdapter]);

    // --- Skills: what the composer's `/` picker offers (since 5.1) ---
    const canPickSkills = Boolean(skillsAdapter);
    const canManageSkills = Boolean(skillsAdapter?.onManage);
    const { items: skills, status: skillsStatus, refresh: refreshSkills } = useHostList<ChatSkill>({
        list: skillsAdapter ? () => skillsAdapter.list() : null,
        keep: pickableSkills,
        owner: activeClient,
        what: 'skills',
    });

    // Read when the chat opens, so the picker has them at the first `/`; the
    // composer reads them again each time the picker opens.
    useEffect(() => {
        if (isOpen && canPickSkills) void refreshSkills();
    }, [isOpen, canPickSkills, activeClient, refreshSkills]);

    // --- MCP servers: the composer's `+` menu (since 5.1) ---
    const canSwitchMcpServers = Boolean(mcpServersAdapter);
    const canManageMcpServers = Boolean(mcpServersAdapter?.onManage);
    // Read again after a switch: which skills a host lists may follow its servers.
    const {
        servers: mcpServers,
        status: mcpServersStatus,
        refresh: refreshMcpServers,
        setEnabled: setMcpServerEnabled,
    } = useMcpServers(mcpServersAdapter, activeClient, refreshSkills);

    // A failed read leaves the last figures in place: a notice that vanished
    // because the network blinked would let a user who is out try to send.
    const refreshCredits = useCallback(
        (): Promise<UserCredits | null> => fetchCredits().catch(() => null),
        [fetchCredits]
    );

    // --- The composer's credit notice (since 4.3) ---
    const creditAlertsOn = resolvedConfig.composer.creditAlerts && canShowCredits;
    const creditWarningThresholds = resolvedConfig.composer.creditWarningThresholds;
    const pendingCreditAlert = useMemo(
        () => creditAlertFor(credits, creditWarningThresholds),
        [credits, creditWarningThresholds]
    );
    // The warning the user closed, by `creditAlertKey`: a higher threshold
    // passed later is another warning, and shows.
    const [dismissedCreditAlert, setDismissedCreditAlert] = useState<string | null>(null);
    const creditAlert = creditAlertsOn
        && pendingCreditAlert
        && (pendingCreditAlert.kind === 'blocked' || creditAlertKey(pendingCreditAlert) !== dismissedCreditAlert)
        ? pendingCreditAlert
        : null;

    // Each opening shows a closed warning again, from figures read afresh.
    useEffect(() => {
        if (isOpen) setDismissedCreditAlert(null);
    }, [isOpen]);

    useEffect(() => {
        if (isOpen && creditAlertsOn) void refreshCredits();
    }, [isOpen, creditAlertsOn, refreshCredits]);

    // Out of credits, the composer and a stopped turn's *Continue* are both waiting
    // for the figures to change, and a renewal happens somewhere else.
    const isWaitingForCredits = credits?.can_run === false || awaitsCredits(messages);
    useRefreshEvery(CREDITS_RECHECK_SECONDS, isOpen && creditAlertsOn && isWaitingForCredits, async () => {
        await refreshCredits();
    });

    // --- The composer, which registers itself when it mounts ---
    const composerRef = useRef<ComposerControl | null>(null);

    const focusComposer = useCallback(() => {
        window.setTimeout(() => {
            const field = document.activeElement;
            if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
                return;
            }
            composerRef.current?.focus();
        }, 0);
    }, []);

    // When a turn ends: back to the composer, and the allowance read again — a
    // turn is what spends it, and the next one may not be admitted.
    const wasBusyRef = useRef(false);
    useEffect(() => {
        if (wasBusyRef.current && !isBusy) {
            focusComposer();
            if (creditAlertsOn) void refreshCredits();
        }
        wasBusyRef.current = isBusy;
    }, [isBusy, focusComposer, creditAlertsOn, refreshCredits]);

    const titleRefreshTimers = useRef<number[]>([]);
    useEffect(() => () => titleRefreshTimers.current.forEach(timer => window.clearTimeout(timer)), []);

    /** Read the list again once a turn is over, whichever tab sent it. */
    const refreshListAfterTurn = useCallback((startedThread: boolean) => {
        void fetchConversations();
        if (!startedThread) return;
        titleRefreshTimers.current.forEach(timer => window.clearTimeout(timer));
        titleRefreshTimers.current = TITLE_REFRESH_DELAYS_MS.map(delay =>
            window.setTimeout(() => void fetchConversations(), delay)
        );
    }, [fetchConversations]);

    const sendMessage = useCallback(
        async (text: string, attachedFiles?: AttachedFile[], options?: SendMessageOptions) => {
            const startsThread = !(activeConversationId || gateway?.getConversationId?.());
            // Writing in a hidden session puts it among the user's chats.
            setOpenedSession(session => (session?.hidden ? { ...session, hidden: false } : session));
            await sendStreamMessage(text, attachedFiles, options);
            refreshListAfterTurn(startsThread);
        },
        [sendStreamMessage, refreshListAfterTurn, activeConversationId, gateway]
    );

    /** Ask a questionnaire the history shows open. Only a questionnaire: see `QUESTIONNAIRE_TOOL_SLUG`. */
    const askPendingQuestionnaire = useCallback(
        async (call: PendingClientToolCall) => {
            const cfg = registeredTools[call.toolSlug];
            const run = cfg && isClientTool(cfg) ? cfg.run : null;
            if (!gateway?.submitClientToolResult || !run) {
                setStaleClientCall(true);
                return;
            }
            try {
                const answer = await run(call.toolInput ?? {}, {
                    tool_slug: call.toolSlug,
                    step_uuid: call.stepUuid,
                    job_uuid: call.jobUuid,
                });
                await gateway.submitClientToolResult(
                    call.jobUuid,
                    call.stepUuid,
                    answer ?? { status: 'previewed' }
                );
            } catch (error) {
                const status = (error as { status?: number })?.status;
                if (status === 409) setStaleClientCall(true);
                else console.error('[ChatbotProvider] answering pending call failed', error);
            }
        },
        [gateway, registeredTools]
    );

    const applyLoadedConversation = useCallback(
        async (id: string, detail: ConversationDetail) => {
            const readAgain = async () => {
                try {
                    const loaded = await readConversation(id);
                    // The user may have opened another thread meanwhile.
                    if (gateway?.getConversationId?.() !== id) return;
                    loadConversation(loaded.messages, collectPendingApprovals(loaded.detail.jobs));
                } catch (error) {
                    console.error('[ChatbotProvider] could not read the finished turn', error);
                }
            };
            // Without it this tab kept showing the first message where the
            // thread's title belongs, until the page was reloaded.
            const watched = (turn: Promise<void>) =>
                void turn.then(() => refreshListAfterTurn(isFirstTurn(detail.jobs)));
            if (gateway?.hasLiveTurn?.(id)) {
                const jobId = gateway.getLiveJobId?.(id);
                if (jobId) {
                    watched(resumeTurn(id, `${jobId}-assistant`, readAgain));
                    return;
                }
            }
            // Running, and not from this tab: watch it. Its client tools are
            // for the tab that sent it, so none is answered from here either —
            // but for a questionnaire, which following it asks.
            const runningTurn = gateway?.followStream ? findTurnToFollow(detail.jobs, Date.now()) : null;
            if (runningTurn) {
                watched(followTurn(id, runningTurn, readAgain));
                return;
            }
            // Not followed: the client cannot, or the turn has been silent for
            // too long. Opening a conversation runs none of the host's tools,
            // which may be running in the tab that sent the message.
            const lastTurn = lastTurnOf(detail.jobs);
            const pending = lastTurn ? findPendingClientToolCalls([lastTurn]) : [];
            const questionnaire = pending.find(isQuestionnaire);
            if (questionnaire) await askPendingQuestionnaire(questionnaire);
            else if (pending.length > 0) setStaleClientCall(true);
        },
        [
            gateway, resumeTurn, followTurn, readConversation, loadConversation,
            askPendingQuestionnaire, refreshListAfterTurn,
        ]
    );

    // The open conversation's `updated_at` when it was last compared with the server's.
    const comparedRef = useRef<{ id: string; updatedAt: string } | null>(null);

    const showConversation = useCallback(
        async (id: string, { messages, detail }: { messages: MessageProps[]; detail: ConversationDetail }) => {
            comparedRef.current = { id, updatedAt: detail.updated_at };
            setPendingQuestionnaire(null);
            setStaleClientCall(false);
            setOpenedSession(detail.started_by || detail.hidden
                ? { startedBy: detail.started_by ?? null, hidden: Boolean(detail.hidden) }
                : null);
            setChatProject(detail.project ?? null);
            loadConversation(messages, collectPendingApprovals(detail.jobs));
            await applyLoadedConversation(id, detail);
        },
        [loadConversation, applyLoadedConversation, setChatProject]
    );

    const isBusyRef = useRef(false);
    isBusyRef.current = isBusy;
    const messagesRef = useRef(messages);
    messagesRef.current = messages;

    /** Whether this page draws a turn of the open conversation, or has just sent it. */
    const isTurnShown = useCallback(
        (id: string, jobUuid: string) => jobUuid === gateway?.getLastJobId?.(id)
            || messagesRef.current.some(message => message.jobUuid === jobUuid),
        [gateway]
    );

    /**
     * Draw the open conversation again if it has a turn this page does not show, and
     * follow that turn, as when the conversation is opened. Never under a live turn:
     * what came beside it is drawn once it is over.
     */
    const showNewTurns = useCallback(async (id: string) => {
        const loaded = await readConversation(id);
        if (gateway?.getConversationId?.() !== id || isBusyRef.current) return;
        comparedRef.current = { id, updatedAt: loaded.detail.updated_at };
        if (!loaded.detail.jobs.every(job => isTurnShown(id, job.uuid))) await showConversation(id, loaded);
    }, [gateway, readConversation, isTurnShown, showConversation]);

    // A turn no tab sent: the platform starts one with what a session answered.
    useEffect(() => {
        const id = currentConversationId;
        if (!id || isBusy || turns.every(turn => isTurnShown(id, turn))) return;
        // It also moved the conversation up the list.
        showNewTurns(id).then(refreshQuietly)
            .catch(error => console.error('[ChatbotProvider] could not show a new turn', error));
    }, [currentConversationId, isBusy, turns, isTurnShown, showNewTurns, refreshQuietly]);

    /**
     * Ask what changed elsewhere (`refreshIntervalSeconds`): the list, and the open
     * conversation when the list says it moved.
     */
    const checkForUpdates = useCallback(async () => {
        const newest = await refreshQuietly();
        const id = gateway?.getConversationId?.() ?? null;
        const updatedAt = newest.find(summary => summary.uuid === id)?.updated_at;
        // A turn on this page is already live, and the list is read again when it ends.
        if (!id || !updatedAt || isBusyRef.current) return;
        if (comparedRef.current?.id === id && comparedRef.current.updatedAt === updatedAt) return;
        await showNewTurns(id);
    }, [gateway, refreshQuietly, showNewTurns]);
    useRefreshEvery(refreshIntervalSeconds, isOpen && Boolean(gateway), checkForUpdates);

    const handleSelectConversation = useCallback(
        async (id: string): Promise<boolean> => {
            const departing = gateway?.getConversationId?.() ?? null;

            const loaded = await selectConversation(id);
            if (!loaded) return false;

            if (departing && departing !== id) {
                gateway?.parkStream?.(departing);
            }
            await showConversation(id, loaded);
            return true;
        },
        [gateway, selectConversation, showConversation]
    );

    const handleNewChat = useCallback(() => {
        newChat();
        reset();
        setPendingQuestionnaire(null);
        setStaleClientCall(false);
        setOpenedSession(null);
        setChatProject(null);
        // The files panel lists the open conversation's files, and a new chat
        // has none: left open it would show the empty state of a thread that
        // does not exist yet.
        setFilesPanelOpen(false);
        focusComposer();
    }, [newChat, reset, focusComposer, setChatProject]);

    /** Give the chat its column back from the view that stands in its place, "Artifacts" or "Projects". */
    const showChat = useCallback(() => {
        setArtifactsPanelOpen(false);
        setProjectsView(null);
    }, [setProjectsView]);

    /**
     * Reopen the conversation the client points at — the one this tab last had
     * open, or one the host named before handing the client over (a link to
     * it, say).
     *
     * One that will not load is let go of rather than retried. The client's
     * pointer is also where the *next message* goes, so keeping a pointer to a
     * thread that was deleted, or that is someone else's (a link they were
     * sent), filed that message into a conversation the Gateway refuses, and
     * every send failed. Only if the pointer still names it: the user may have
     * picked another thread while this one was loading, and that pick stands.
     */
    const didRestoreRef = useRef(false);
    useEffect(() => {
        if (didRestoreRef.current || activeConversationId) return;
        const restored = gateway?.getConversationId?.();
        if (!restored) return;
        didRestoreRef.current = true;
        void handleSelectConversation(restored).then(ok => {
            if (!ok && gateway?.getConversationId?.() === restored) handleNewChat();
        });
    }, [gateway, activeConversationId, handleSelectConversation, handleNewChat]);

    const copyConversationId = useCallback(() => {
        if (currentConversationId && navigator.clipboard) {
            void navigator.clipboard.writeText(currentConversationId);
        }
    }, [currentConversationId]);

    const copyConversationLink = useCallback(() => {
        if (currentConversationId && conversationLink && navigator.clipboard) {
            void navigator.clipboard.writeText(conversationLink(currentConversationId));
        }
    }, [currentConversationId, conversationLink]);

    const handleDeleteConversation = useCallback(
        async (id: string) => {
            await deleteConversation(id);
            if (currentConversationId === id) {
                handleNewChat();
            }
        },
        [deleteConversation, currentConversationId, handleNewChat]
    );

    // --- What the store publishes ---
    const snapshot: ChatSnapshot = {
        client: activeClient,
        storageApiUrl,
        accessToken,
        userName,
        config: resolvedConfig,

        isOpen,
        isSidebarOpen,
        hostHandlesOpenChange: Boolean(onOpenChange),
        canSwitchMode: Boolean(onSwitchMode),
        canShare: Boolean(onShare),
        canCopyConversationLink: Boolean(conversationLink),
        canStop: Boolean(activeClient && 'cancelTurn' in activeClient),
        canShowCredits,
        isCreditUsageOpen: canShowCredits && isCreditUsageOpen,
        credits,
        creditAlert,
        canManageStandingContext,
        isStandingContextOpen: canManageStandingContext && isStandingContextOpen,

        storageClient,
        isFilesPanelOpen: Boolean(storageClient) && isFilesPanelOpen,
        isArtifactsPanelOpen: Boolean(storageClient) && isArtifactsPanelOpen,
        artifactsOpenings,
        filesRevision,

        messages,
        isThinking,
        isResuming,
        isStopping,
        usageSummary,
        pendingQuestions: pendingQuestionnaire?.questions ?? null,
        staleClientCall,

        sessions,
        openedSession,

        canUseProjects,
        projectsView,
        chatProject,
        movingConversation,

        activeConversationId: currentConversationId,
        conversations,
        starredConversations,
        starringSupported,
        renamingSupported,
        isLoadingConversations,
        isLoadingMore,
        hasMore,
        search,

        registeredTools,
        enabledToolIds,
        handledToolSlugs,

        canPickSkills,
        skills,
        skillsStatus,
        canManageSkills,

        canSwitchMcpServers,
        mcpServers,
        mcpServersStatus,
        canManageMcpServers,
    };

    // --- What the actions do, as of this render ---
    const [events] = useState(createEventBus);

    const saveFile: ChatActions['saveFile'] = async (jobUuid, file, options) => {
        if (!storageClient) {
            throw new StorageRequestError(
                'Saving a file needs the provider\'s storageApiUrl and accessToken.', 0, null, 'storageNotConfigured'
            );
        }
        const stored = await storageClient.saveFile(jobUuid, file, options);
        // After the server accepted, never before: a panel that read again on
        // a refused save would show nothing new, and a host listening for the
        // event would count a file that does not exist.
        setFilesRevision(revision => revision + 1);
        events.emit('chat.files.changed', {
            change: 'saved',
            attachmentUuid: stored.attachment_uuid,
            file: stored,
            conversationId: stored.conversation_uuid ?? currentConversationId,
            jobUuid,
            blockKey: stored.block_key ?? (options?.isArtifact && options.blockKey ? options.blockKey : null),
            savedFromUuid: stored.saved_from_uuid,
        });
        return stored;
    };

    const saveGeneratedFile: ChatActions['saveGeneratedFile'] = async attachmentUuid => {
        if (!storageClient) {
            throw new StorageRequestError(
                'Saving a file needs the provider\'s storageApiUrl and accessToken.', 0, null, 'storageNotConfigured'
            );
        }
        const stored = await storageClient.saveGeneratedFile(attachmentUuid);
        setFilesRevision(revision => revision + 1);
        events.emit('chat.files.changed', {
            change: 'saved',
            attachmentUuid: stored.attachment_uuid,
            file: stored,
            conversationId: stored.conversation_uuid ?? currentConversationId,
            jobUuid: stored.job_uuid,
            blockKey: null,
            savedFromUuid: stored.saved_from_uuid ?? attachmentUuid,
        });
        return stored;
    };

    const showProjects = (projectId: string | null) => {
        setFilesPanelOpen(false);
        setArtifactsPanelOpen(false);
        setProjectsView({ projectId });
    };

    const actionsNow: ChatActions = {
        open: () => setOpen(true),
        close: () => setOpen(false),
        toggleOpen: () => setOpen(!isOpen),
        openSidebar: () => setSidebarOpen(true),
        closeSidebar: () => setSidebarOpen(false),
        toggleSidebar: () => setSidebarOpen(!isSidebarOpen),
        switchMode: (mode) => onSwitchMode?.(mode),
        share: () => onShare?.(),
        openCreditUsage: () => setCreditUsageOpen(true),
        closeCreditUsage: () => setCreditUsageOpen(false),
        refreshCredits,
        dismissCreditAlert: () => {
            if (creditAlert?.kind === 'warning') setDismissedCreditAlert(creditAlertKey(creditAlert));
        },
        openStandingContext: () => setStandingContextOpen(true),
        closeStandingContext: () => setStandingContextOpen(false),
        // One at a time: the files panel covers the chat, the Artifacts and the
        // Projects view take its place, and a view can open a conversation the
        // files panel would then describe.
        openFiles: () => {
            showChat();
            setFilesPanelOpen(true);
        },
        closeFiles: () => setFilesPanelOpen(false),
        openArtifacts: () => {
            setFilesPanelOpen(false);
            setProjectsView(null);
            setArtifactsPanelOpen(true);
            // Counted, so "Artifacts" chosen while it already shows takes the
            // view back to its list (an artifact may be open) and focus to it.
            setArtifactsOpenings(count => count + 1);
        },
        closeArtifacts: () => setArtifactsPanelOpen(false),

        saveFile,
        saveArtifact: (jobUuid, file, options) => saveFile(jobUuid, file, { ...options, isArtifact: true }),
        saveGeneratedFile,
        deleteArtifact: async (attachmentUuid) => {
            if (!storageClient) {
                throw new StorageRequestError(
                    'Deleting an artifact needs the provider\'s storageApiUrl and accessToken.', 0, null, 'storageNotConfigured'
                );
            }
            await storageClient.deleteArtifact(attachmentUuid);
            // Its bytes, if a thumbnail or a preview fetched them, are of a
            // file that no longer exists: let them go now, not at unmount.
            blobCacheRef.current.forgetAttachment(attachmentUuid);
            setFilesRevision(revision => revision + 1);
            events.emit('chat.files.changed', {
                change: 'deleted',
                attachmentUuid,
                file: null,
                conversationId: null,
                jobUuid: null,
                blockKey: null,
                savedFromUuid: null,
            });
        },

        sendMessage: async (text, attachedFiles, options) => {
            events.emit('message.sent', { text, invokedSkill: options?.invokedSkill?.trim() || null });
            await sendMessage(text, attachedFiles, options);
        },
        stopTurn,
        retryTurn,
        continueTurn,
        confirmApproval,
        rejectApproval,
        submitQuestionnaire,

        startSession: async (stepUuid) => {
            if (!gateway?.startSuggestedSession) throw new Error('This client cannot start a session.');
            await gateway.startSuggestedSession(stepUuid);
            // Accepted, and written a moment later.
            for (let read = 0; read < START_READS; read += 1) {
                const started = await refreshSessions();
                if (started?.some(session => session.step_uuid === stepUuid)) return;
                await new Promise(resolve => window.setTimeout(resolve, START_READ_PAUSE_MS));
            }
            throw new Error('The session did not start.');
        },
        keepSession: async (conversationId) => {
            await keepConversation(conversationId);
            if (conversationId === currentConversationId) {
                setOpenedSession(session => session && { ...session, hidden: false });
            }
            events.emit('conversation.kept', { conversationId });
            await refreshSessions();
        },

        openProjects: () => showProjects(null),
        openProject: projectId => showProjects(projectId),
        closeProjects: () => setProjectsView(null),
        newProjectChat: project => {
            showChat();
            handleNewChat();
            setChatProject({ uuid: project.uuid, title: project.title });
            events.emit('conversation.created', {});
        },
        chooseProject: conversation => setMovingConversation(conversation),
        closeChooseProject: () => setMovingConversation(null),
        moveConversation: async (conversationId, projectId) => {
            const moved = await moveConversation(conversationId, projectId);
            if (conversationId === currentConversationId) setChatProject(moved.project ?? null);
            events.emit('conversation.moved', { conversationId, projectId });
        },

        // A new chat, a conversation picked or a prompt put in the composer
        // is a chat the user wants to see: the Artifacts view, which stands
        // in its place (2026-10-14), gives the column back — from the
        // sidebar, the header or a host's own button alike.
        newChat: () => {
            showChat();
            handleNewChat();
            events.emit('conversation.created', {});
        },
        selectConversation: async (conversationId) => {
            showChat();
            const selected = await handleSelectConversation(conversationId);
            if (selected) events.emit('conversation.selected', { conversationId });
            return selected;
        },
        deleteConversation: async (conversationId) => {
            await handleDeleteConversation(conversationId);
            events.emit('conversation.deleted', { conversationId });
        },
        setConversationStarred: async (conversationId, starred) => {
            await setStarred(conversationId, starred);
            events.emit('conversation.starred', { conversationId, starred });
        },
        renameConversation: async (conversationId, title) => {
            await renameConversation(conversationId, title);
            events.emit('conversation.renamed', { conversationId, title: title.trim() });
        },
        searchConversations,
        findConversations: title => findConversations(title, chatProject?.uuid ?? null),
        refreshConversations: fetchConversations,
        loadMoreConversations: loadMore,
        copyConversationId,
        copyConversationLink,

        setEnabledToolIds: changeEnabledToolIds,

        focusComposer,
        setComposerText: (text) => {
            composerRef.current?.setText(text);
            if (isArtifactsPanelOpen || projectsView) {
                // Hidden behind the view until the next render: focus once it is back.
                showChat();
                focusComposer();
            } else {
                composerRef.current?.focus();
            }
        },

        refreshSkills,
        manageSkills: () => skillsAdapter?.onManage?.(),

        refreshMcpServers,
        setMcpServerEnabled,
        manageMcpServers: () => mcpServersAdapter?.onManage?.(),
    };
    const servicesNow: ChatServices = {
        fetchAuthenticatedUrl, getFileDownloadUrl, fetchCredits, standingContext, projects,
    };

    // Read through refs by the stable runtime below, so a caller holding an
    // action from an earlier render still acts on the current state.
    const latestActions = useRef(actionsNow);
    const latestServices = useRef(servicesNow);
    useLayoutEffect(() => {
        latestActions.current = actionsNow;
        latestServices.current = servicesNow;
    });

    const [runtime] = useState<ChatRuntime>(() => ({
        store: createChatStore(snapshot),
        actions: delegateActions(latestActions),
        events,
        services: {
            fetchAuthenticatedUrl: url => latestServices.current.fetchAuthenticatedUrl(url),
            getFileDownloadUrl: fileIdOrUrl => latestServices.current.getFileDownloadUrl(fileIdOrUrl),
            fetchCredits: () => latestServices.current.fetchCredits(),
            standingContext: {
                list: () => latestServices.current.standingContext.list(),
                create: draft => latestServices.current.standingContext.create(draft),
                update: (uuid, changes) => latestServices.current.standingContext.update(uuid, changes),
                remove: uuid => latestServices.current.standingContext.remove(uuid),
            },
            projects: {
                list: (offset, limit) => latestServices.current.projects.list(offset, limit),
                get: uuid => latestServices.current.projects.get(uuid),
                chats: (uuid, offset, limit) => latestServices.current.projects.chats(uuid, offset, limit),
                create: draft => latestServices.current.projects.create(draft),
                update: (uuid, changes) => latestServices.current.projects.update(uuid, changes),
                remove: uuid => latestServices.current.projects.remove(uuid),
            },
        },
        overrides: {
            register: (owner, layer) =>
                setOverrideLayers(prev => {
                    const index = prev.findIndex(entry => entry.owner === owner);
                    if (index === -1) return [...prev, { owner, layer }];
                    if (layersEqual(prev[index].layer, layer)) return prev;
                    const next = [...prev];
                    next[index] = { owner, layer };
                    return next;
                }),
            unregister: owner =>
                setOverrideLayers(prev =>
                    prev.some(entry => entry.owner === owner) ? prev.filter(entry => entry.owner !== owner) : prev
                ),
        },
        registerComposer: control => {
            composerRef.current = control;
            return () => {
                if (composerRef.current === control) composerRef.current = null;
            };
        },
    }));

    // Publish after commit. Children render from the store, so between the
    // provider's render and this effect they still show the previous snapshot —
    // never a torn mix of two — and re-render before the browser paints.
    useLayoutEffect(() => {
        runtime.store.setState(snapshot);
    });

    // Report state changes as events, whoever made them: an action, or a host
    // flipping a controlled prop.
    useStateChangeEvents(isOpen, open => events.emit(open ? 'chat.opened' : 'chat.closed', {}));
    useStateChangeEvents(isSidebarOpen, open => events.emit(open ? 'sidebar.opened' : 'sidebar.closed', {}));

    return <ChatRuntimeContext.Provider value={runtime}>{children}</ChatRuntimeContext.Provider>;
};

function useStateChangeEvents(value: boolean, onChange: (value: boolean) => void): void {
    const previous = useRef(value);
    useEffect(() => {
        if (previous.current === value) return;
        previous.current = value;
        onChange(value);
    });
}

/** The stable action object: every call goes to the latest implementation. */
function delegateActions(latest: React.MutableRefObject<ChatActions>): ChatActions {
    return {
        open: () => latest.current.open(),
        close: () => latest.current.close(),
        toggleOpen: () => latest.current.toggleOpen(),
        openSidebar: () => latest.current.openSidebar(),
        closeSidebar: () => latest.current.closeSidebar(),
        toggleSidebar: () => latest.current.toggleSidebar(),
        switchMode: mode => latest.current.switchMode(mode),
        share: () => latest.current.share(),
        openCreditUsage: () => latest.current.openCreditUsage(),
        closeCreditUsage: () => latest.current.closeCreditUsage(),
        refreshCredits: () => latest.current.refreshCredits(),
        dismissCreditAlert: () => latest.current.dismissCreditAlert(),
        openStandingContext: () => latest.current.openStandingContext(),
        closeStandingContext: () => latest.current.closeStandingContext(),
        openFiles: () => latest.current.openFiles(),
        closeFiles: () => latest.current.closeFiles(),
        openArtifacts: () => latest.current.openArtifacts(),
        closeArtifacts: () => latest.current.closeArtifacts(),
        saveFile: (jobUuid, file, options) => latest.current.saveFile(jobUuid, file, options),
        saveArtifact: (jobUuid, file, options) => latest.current.saveArtifact(jobUuid, file, options),
        saveGeneratedFile: attachmentUuid => latest.current.saveGeneratedFile(attachmentUuid),
        deleteArtifact: attachmentUuid => latest.current.deleteArtifact(attachmentUuid),
        sendMessage: (text, attachedFiles, options) => latest.current.sendMessage(text, attachedFiles, options),
        stopTurn: () => latest.current.stopTurn(),
        retryTurn: () => latest.current.retryTurn(),
        continueTurn: () => latest.current.continueTurn(),
        confirmApproval: approvalUuid => latest.current.confirmApproval(approvalUuid),
        rejectApproval: approvalUuid => latest.current.rejectApproval(approvalUuid),
        submitQuestionnaire: formatted => latest.current.submitQuestionnaire(formatted),
        startSession: stepUuid => latest.current.startSession(stepUuid),
        keepSession: conversationId => latest.current.keepSession(conversationId),
        openProjects: () => latest.current.openProjects(),
        openProject: projectId => latest.current.openProject(projectId),
        closeProjects: () => latest.current.closeProjects(),
        newProjectChat: project => latest.current.newProjectChat(project),
        chooseProject: conversation => latest.current.chooseProject(conversation),
        closeChooseProject: () => latest.current.closeChooseProject(),
        moveConversation: (id, projectId) => latest.current.moveConversation(id, projectId),
        newChat: () => latest.current.newChat(),
        selectConversation: id => latest.current.selectConversation(id),
        deleteConversation: id => latest.current.deleteConversation(id),
        setConversationStarred: (id, starred) => latest.current.setConversationStarred(id, starred),
        renameConversation: (id, title) => latest.current.renameConversation(id, title),
        searchConversations: query => latest.current.searchConversations(query),
        findConversations: title => latest.current.findConversations(title),
        refreshConversations: () => latest.current.refreshConversations(),
        loadMoreConversations: () => latest.current.loadMoreConversations(),
        copyConversationId: () => latest.current.copyConversationId(),
        copyConversationLink: () => latest.current.copyConversationLink(),
        setEnabledToolIds: ids => latest.current.setEnabledToolIds(ids),
        focusComposer: () => latest.current.focusComposer(),
        setComposerText: text => latest.current.setComposerText(text),
        refreshSkills: () => latest.current.refreshSkills(),
        manageSkills: () => latest.current.manageSkills(),
        refreshMcpServers: () => latest.current.refreshMcpServers(),
        setMcpServerEnabled: (uuid, enabled) => latest.current.setMcpServerEnabled(uuid, enabled),
        manageMcpServers: () => latest.current.manageMcpServers(),
    };
}
