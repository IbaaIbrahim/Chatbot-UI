import './styles.css';

// --- The chat: one provider, mounted once, high in the host's tree ----------
export { ChatbotProvider } from './context/ChatbotContext';
export type { ChatbotProviderProps } from './context/ChatbotContext';

// Read any slice, do anything, react to anything — from anywhere under it.
export {
    useChatState,
    useChatActions,
    useChatEvent,
    useChatOverrides,
    useChatConfig,
    useLabels,
    useIcons,
    useAuthenticatedFetch,
    useMarkdownConfig,
    useStorageClient,
    useActiveConversationId,
    useChatLanguage,
    useChatFormat,
} from './store/hooks';
export { shallowEqual } from './store/createChatStore';
export type {
    ChatSnapshot,
    ChatActions,
    ChatEventMap,
    ChatEventType,
    ChatEventHandler,
    ConversationSearch,
    FilesChangedPayload,
    ProjectsView,
    StandingContextService,
    SkillsAdapter,
    SkillsStatus,
    McpServersAdapter,
    McpServersStatus,
} from './store/types';

// The direction a text is written in, by the share of its words (5.1): for a
// host that draws the chat's texts, or its own beside them.
export { estimateDirection } from './common/direction';
export type { TextDirection } from './common/direction';

// --- Skills: the composer's `/` picker (5.1) --------------------------------
export {
    pickableSkills,
    groupSkills,
    filterSkills,
    slashTokenAt,
    insertSlash,
    insertSkill,
    skillMentions,
    skillToInvoke,
    skillPrompt,
    invokedSkillOf,
} from './common/skills';
export type { ChatSkill, SkillGroups, SkillMention, SlashToken, TextEdit } from './common/skills';
export { SkillPicker } from './components/SkillPicker/SkillPicker';
export type { SkillPickerProps, SkillPickerEntry } from './components/SkillPicker/SkillPicker';
export { SkillChip } from './components/SkillPicker/SkillChip';
export type { SkillChipProps } from './components/SkillPicker/SkillChip';

// --- MCP servers: the composer's `+` menu (5.1) -----------------------------
export type { ChatMcpServer } from './common/mcpServers';

// --- Configuration: words, icons, which controls exist, welcome content ----
export * from './common/chatbotConfig';
export {
    DEFAULT_LABELS,
    LABEL_KEYS,
    PLURAL_LABEL_KEYS,
    PLURAL_CATEGORIES,
    DEPRECATED_LABEL_ALIASES,
    formatLabel,
    formatPlural,
    formatCount,
    pluralCategory,
    isPluralLabel,
    labelPlaceholders,
    canonicalLanguage,
} from './common/labels';
export type {
    ChatLabels,
    ChatLabelTexts,
    DeprecatedLabels,
    ChatLabelInputs,
    ChatTranslations,
    PluralLabel,
    PluralCategory,
    LabelValue,
    LabelKey,
    PluralLabelKey,
    DeprecatedLabelInputs,
    DeprecatedLabelKey,
} from './common/labels';
// Internationalisation (4.2): the labels for a language, what a language's
// translations lack, and writing numbers, dates and counts in it.
export {
    resolveLabels,
    missingTranslations,
    languageFallbacks,
    createChatFormat,
    labelledError,
    describeLabelledError,
} from './common/i18n';
export type { ChatFormat, LabelledError } from './common/i18n';
export { DEFAULT_ICONS } from './common/icons';
export type { ChatIcons } from './common/icons';

// --- The ready-made chat, and the widgets it is built from ------------------
export * from './components/App/App';
export * from './components/ChatContainer/ChatContainer';
export { ChatRoot } from './components/ChatRoot/ChatRoot';
export type { ChatRootProps } from './components/ChatRoot/ChatRoot';
export * from './components/ChatHeader/ChatHeader';
export * from './components/ConversationSidebar/ConversationSidebar';
export { CreditUsageDialog } from './components/CreditUsage/CreditUsageDialog';
export { StandingContextDialog } from './components/StandingContext/StandingContextDialog';
export { CreditNotice } from './components/CreditNotice/CreditNotice';
export type { CreditNoticeProps } from './components/CreditNotice/CreditNotice';
export { creditAlertFor, creditAlertKey, normalizeCreditThresholds } from './common/creditAlert';
export type { CreditAlert } from './common/creditAlert';
export * from './components/MainChat/MainChat';
export * from './components/Composer/Composer';
export * from './components/WelcomeScreen/WelcomeScreen';

// --- Transcript building blocks ---------------------------------------------
export * from './components/MessageBubble/MessageBubble';
export * from './components/ThinkingIndicator/ThinkingIndicator';
export { WorkingIndicator } from './components/WorkingIndicator/WorkingIndicator';
export * from './components/BlinkingIndicator/BlinkingIndicator';
export * from './components/ToolInvocation/ToolInvocation';
export { ToolActionControl } from './components/ToolInvocation/ToolInvocation';
export * from './components/ConfirmButtons/ConfirmButtons';
export * from './components/MessageActions/MessageActions';
export * from './components/BranchNavigator/BranchNavigator';
export * from './components/AuthenticatedImage/AuthenticatedImage';
export { AttachmentViewerModal, parseCsv } from './components/AttachmentViewer/AttachmentViewer';
export type { AttachmentViewerProps } from './components/AttachmentViewer/AttachmentViewer';

// --- Rich blocks: fences the host draws (`config.markdown.blockRenderers`) ---
// The renderer every answer goes through, and the pure helpers a host uses to
// export a message's blocks or copy it as text. The types (`MarkdownConfig`,
// `BlockRenderer`, `BlockRenderProps`, `BlockAction`, `BlockDescriptor`,
// `BlockPlaceholderProps`) come with the configuration above.
export { MarkdownContent } from './components/MarkdownContent/MarkdownContent';
export type { MarkdownContentProps } from './components/MarkdownContent/MarkdownContent';
export {
    toPlainText,
    extractBlocks,
    extractBlockTitle,
    isFenceClosed,
    fnv1a,
    blockKeyOf,
    rendererFor,
    scanBlocks,
    blockLanguagesOf,
    BLOCK_LANGUAGE_PATTERN,
    MAX_BLOCK_LANGUAGES,
} from './common/markdownBlocks';
export type { ScannedBlock } from './common/markdownBlocks';
// A block drawn outside its message, by its host renderer: expanded, in the
// library's overlay or in a host's own panel.
export { ExpandedBlock, BlockDialog } from './components/MarkdownBlock/MarkdownBlock';
export type { ExpandedBlockProps } from './components/MarkdownBlock/MarkdownBlock';

// --- Conversation files and artifacts (storage API) ---------------------------
export { ConversationFilesPanel } from './components/Files/ConversationFilesPanel';
export { ArtifactsPanel } from './components/Files/ArtifactsPanel';
export {
    StorageClient,
    StorageRequestError,
    ARTIFACT_KINDS,
    ARTIFACT_STATUSES,
    normalizeConversationFile,
    normalizeBlockRecord,
    normalizeArtifactEntry,
    saveBlob,
    prepareSpec,
    MAX_SPEC_BYTES,
    MAX_ARTIFACT_OFFSET,
} from './api/StorageClient';
export type { StorageClientConfig } from './api/StorageClient';

// --- Projects (6.0): `ChatContainer` renders both; for a host with its own layout ---
export { ProjectsPanel } from './components/Projects/ProjectsPanel';
export { MoveToProjectDialog } from './components/Projects/MoveToProjectDialog';

export { ConversationDrawer } from './components/ConversationDrawer/ConversationDrawer';
export type { ConversationDrawerProps } from './components/ConversationDrawer/ConversationDrawer';

// Interactive questionnaire (built-in ``ask_user_questions`` client tool)
export { QuestionnaireForm, formatAnswers } from './components/Questionnaire/QuestionnaireForm';
export type { QuestionnaireFormProps, QuestionSpec, QuestionType } from './components/Questionnaire/QuestionnaireForm';

// Attachment utilities
export * from './common/attachmentUtils';

// Local Network Access (Chromium 142+) — see src/common/localNetwork.ts
export {
    configureLocalNetworkAccess,
    isLocalNetworkAccessEnabled,
    isLocalNetworkUrl,
    addressSpaceOf,
} from './common/localNetwork';
export type { TargetAddressSpace } from './common/localNetwork';

// --- Streaming API clients ---------------------------------------------------
export { StreamClient } from './api/StreamClient';
export type { StreamClientConfig, StreamEvent, StreamChatClient, StreamOutcome } from './api/StreamClient';
export type { FollowedTurn } from './common/runningTurn';
export { GatewayStreamClient } from './api/GatewayStreamClient';
export type { GatewayStreamClientConfig, ChatAgent, HostContext, HostContextValue, HostContextProvider } from './api/GatewayStreamClient';

// The tool contract: what a host application declares per tool in the
// provider's `tools` prop. One entry per tool; `run` handles a client-dispatched
// call, `preview` a server-dispatched tool's output.
export { isClientTool, isServerTool, DEFAULT_TOOL_NAMES, TOOL_NAME_LABELS, formatToolSlug, resolveToolDisplayName } from './common/toolConfig';
export type { ToolNameOptions } from './common/toolConfig';
// The platform's meta-tools — how a run finds deferred tools and loads skills
// (ADR-024 §6), and the four from before it in older transcripts — and the
// compact text their steps render as.
export { META_TOOL_SLUGS, isMetaTool, describeMetaTool, LEGACY_HOST_REQUEST_SLUG, isLegacyHostRequest } from './common/metaTools';
// The activity section: runs of thinking and tool calls drawn as one
// collapsible row, with a live header and a finished count.
export { groupActivity, summarizeActivity, describeLatestActivity, isActivityStep, isStepRunning } from './common/activity';
export type { ActivityItem, ActivityLine, ActivityLabels, ToolNamer } from './common/activity';
export type { MetaToolSlug, MetaToolStatus, MetaToolDescription, MetaToolLabels } from './common/metaTools';
export type {
    ToolConfig,
    ClientToolConfig,
    ServerToolConfig,
    ToolPresentation,
    ToolActionPlacement,
    ToolActionRenderProps,
    ToolCallContext,
    ResultPreviewContext,
    ClientToolDefinition,
} from './common/toolConfig';
export { parseToolOutput, settledToolStatus } from './api/toolOutput';
export { AuthClient } from './api/AuthClient';
export type { TokenResponse, Session, PersonaQuestion, RegisterPayload, LoginPayload } from './api/AuthClient';
export {
    useStreamChat,
    describeApprovalRequest,
    STALE_TURN_NOTICE,
    STOPPED_NOTICE,
    CONTINUE_PROMPT,
} from './hooks/useStreamChat';
export type { UseStreamChatOptions } from './hooks/useStreamChat';

// Core types
export type {
    ChatState,
    AttachedFile,
    ConversationSummary,
    ConversationLink,
    ConversationDetail,
    ChatSession,
    ChatSessions,
    SessionMessage,
    ConversationJob,
    ConversationStep,
    ConversationListResponse,
    ConversationListFilters,
    ConversationProject,
    Project,
    ProjectSummary,
    ProjectDraft,
    ProjectListResponse,
    PendingApproval,
    UserCredits,
    CreditGrant,
    StandingEntry,
    StandingEntryKind,
    StandingEntryDraft,
    StandingEntryChanges,
    SendMessageOptions,
    CreditBlock,
    ConversationFile,
    ConversationFileSource,
    ArtifactKind,
    SaveFileOptions,
    ArtifactListQuery,
    ArtifactPage,
    ArtifactStatus,
    ArtifactEntry,
    ArtifactEntryQuery,
    ArtifactEntryPage,
    BlockRecord,
    BlockWithSource,
    ConversationContents,
} from './api/types';
export { ConversationClient } from './api/ConversationClient';
export type { GatewayError } from './api/ConversationClient';
export { useConversations, collectPendingApprovals } from './hooks/useConversations';
export type { UseConversationsResult } from './hooks/useConversations';
export { hasPendingClientToolCall, findPendingClientToolCalls } from './common/pendingCalls';
export type { PendingClientToolCall } from './common/pendingCalls';
