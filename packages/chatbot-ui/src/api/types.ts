import { MessageProps } from '../components/MessageBubble/MessageBubble';

export interface AttachedFile {
    file_id: string;
    filename: string;
    content_type: string;
    size_bytes: number;
    localBlobUrl?: string;
    url?: string;
}

export interface ChatState {
    messages: MessageProps[];
    isThinking: boolean;
    isWaitingForDeltas?: boolean; // True when job is running but no deltas received recently
    conversationTitle?: string; // Auto-generated title from first user-assistant exchange
}

export interface ConversationSummary {
    uuid: string;
    title: string;
    created_at: string;
    updated_at: string;
    /**
     * When the user starred it, or `null` when not starred. Absent altogether
     * from a Gateway that predates starring — which is how the sidebar knows
     * not to offer it.
     */
    starred_at?: string | null;
    /** The chat a session was started from (since 6.0); `null` for a chat the user opened. */
    started_by?: ConversationLink | null;
    /** The project it is in (since 6.0); `null` for one in none. */
    project?: ConversationProject | null;
}

/** The project a conversation is in, to name and to open. Since 6.0. */
export interface ConversationProject {
    uuid: string;
    title: string;
}

/** Another conversation, to name and to open. `title` is `null` while it has none. */
export interface ConversationLink {
    uuid: string;
    title: string | null;
}

/** Narrows `GET /v1/user/conversations`. All are optional and combine. */
export interface ConversationListFilters {
    /** Case-insensitive match on the title, on anything the user wrote in the conversation, or on an answer. */
    query?: string;
    /** Case-insensitive match on the title alone. Since 6.0. */
    title?: string;
    /** `true` for starred only, `false` for unstarred only. */
    starred?: boolean;
    /** Those of this project, by its uuid, or with `null` those in none. Since 6.0. */
    project?: string | null;
}

// --- Projects (since 6.0, platform ADR-026 §8) ---

/** A project as a list shows it. */
export interface ProjectSummary extends ConversationProject {
    /** For the user alone: the agent is not told it. */
    description: string | null;
    created_at: string;
    /** The last thing that happened in it: a change, or a turn of one of its chats. */
    updated_at: string;
}

/** One project. Its files are `StorageClient.listProjectFiles`'. */
export interface Project extends ProjectSummary {
    /** Told to every run in the project. */
    instructions: string | null;
}

/** What a user writes of a project. Of a change, what is left out stays as it is. */
export interface ProjectDraft {
    title: string;
    description?: string | null;
    instructions?: string | null;
}

export interface ProjectListResponse {
    items: ProjectSummary[];
    pagination: Pagination;
}

/** One live allowance grant: from the user's plan, or from a top-up. */
export interface CreditGrant {
    source: 'plan' | 'topup';
    credit_cap: number;
    consumed: number;
    /** Clamped at zero; an overdraft shows as `consumed > credit_cap`. */
    remaining: number;
    /** ISO 8601; `null` = never lapses. */
    valid_until: string | null;
}

/** Whose limit stops the user from starting a job — a party, never its figures. */
export type CreditBlock = 'no_plan' | 'provider_account' | 'organization_allowance' | 'user_allowance';

/**
 * The signed-in user's own credits, from `GET /v1/user/credits`.
 *
 * A user holds no credits of their own: the platform bills the partner, and
 * what a user holds is allowance — grants capping how much their work may
 * spend. The organisation's and the partner's figures are never included.
 */
export interface UserCredits {
    allowance: {
        /** `false`: no personal limit, and the totals are zero. */
        limited: boolean;
        credit_cap: number;
        consumed: number;
        remaining: number;
        grants: CreditGrant[];
    };
    /** Credits charged for the user's work since `month_started_at`, with or without a limit. */
    used_this_month: number;
    month_started_at: string;
    /** Whether a job submitted now would be admitted. */
    can_run: boolean;
    blocked_by: CreditBlock | null;
}

/** An entry of standing context: a directive the assistant follows, or a fact it is told. */
export type StandingEntryKind = 'instruction' | 'memory';

/**
 * One entry of the user's standing context (`GET /v1/user/standing-context`,
 * ADR-021): an instruction or memory every conversation of theirs is told —
 * their own (`scope: 'user'`, `editable`) or their organisation's
 * (`scope: 'tenant'`, read-only, listed only while in force).
 */
export interface StandingEntry {
    uuid: string;
    scope: 'tenant' | 'user';
    kind: StandingEntryKind;
    /** One line: the Gateway flattens whitespace and removes `<` / `>`. */
    body: string;
    status: 'active' | 'retired';
    /** The last day it applies (UTC), `YYYY-MM-DD`; `null` for no end. */
    expires_on: string | null;
    /** `expires_on` has passed: no conversation is told it any more. */
    expired: boolean;
    /** `agent`: the assistant saved it, on a turn the user approved. */
    source: 'api' | 'agent';
    source_job_uuid: string | null;
    created_at: string;
    updated_at: string;
    /** The user's own, so theirs to change; the organisation's are not. */
    editable: boolean;
}

/** How a message is sent (since 5.1). */
export interface SendMessageOptions {
    /**
     * The skill the user chose for this message, by its `name`: sent as the
     * job's `invoked_skill`, which the platform loads before the model's first
     * step. The text says `/name` where the user put it (the composer), or at
     * its start (`skillPrompt`); a text that does not shows the skill as a chip.
     */
    invokedSkill?: string | null;
}

/** A new entry of the user's own. */
export interface StandingEntryDraft {
    kind: StandingEntryKind;
    body: string;
    /** `YYYY-MM-DD`, the last day it applies; omit or `null` for no end. */
    expires_on?: string | null;
}

/** A change to one of the user's entries. `expires_on: null` removes the end date; leaving it out keeps it. */
export interface StandingEntryChanges {
    body?: string;
    expires_on?: string | null;
    status?: 'active' | 'retired';
}

/**
 * What a saved artifact is. The platform stores it as `artifact_kind`; the
 * library knows only these five, for the filter and the icon, and shows any
 * other value as a `file`.
 */
export type ArtifactKind = 'chart' | 'table' | 'kpi' | 'report' | 'file';

/**
 * Where a conversation's file came from: `upload` — the user attached it to a
 * message; `generated` — the application produced it (an export); `artifact`
 * — the user saved a visual from an answer.
 */
export type ConversationFileSource = 'upload' | 'generated' | 'artifact';

/**
 * One file stored against a conversation's turn, from the storage API
 * (`job_attachments`). The same shape for the conversation's files and for the
 * user's artifacts across conversations; the field names are the platform's.
 */
export interface ConversationFile {
    attachment_uuid: string;
    /** The turn it belongs to; with `attachment_uuid`, what downloads it. `null` for a project's file (6.0). */
    job_uuid: string | null;
    /** The project it belongs to, of a project's file alone. Since 6.0. */
    project_uuid: string | null;
    conversation_uuid: string | null;
    /** Only in the artifacts listing, which spans conversations. */
    conversation_title: string | null;
    filename: string;
    content_type: string | null;
    size_bytes: number;
    is_artifact: boolean;
    artifact_kind: ArtifactKind | null;
    /** What the user or the application named it; `filename` is the fallback. */
    title: string | null;
    /** A saved artifact kept the source it was drawn from (`StorageClient.getArtifact` returns it). */
    has_spec: boolean;
    source: ConversationFileSource;
    created_at: string;
    /**
     * The storage API's download route for it. Authenticated — fetch it with
     * the user's token (`StorageClient.fetchFile` / `downloadFile`), never as a
     * plain link.
     */
    download_url: string;
    /**
     * Kept as an artifact (2026-10-14): `true` for an artifact, and for a
     * generated file the user saved (a copy of it is an artifact — see
     * `saved_from_uuid`); always `false` for an upload.
     */
    saved: boolean;
    /**
     * For an artifact saved from a drawn block: that block's `blockKey`
     * (`SaveFileOptions.blockKey`), which ties the two together — the block is
     * then "Saved". `null` otherwise.
     */
    block_key: string | null;
    /** For an artifact saved from a generated file (`saveGeneratedFile`): that file's uuid. */
    saved_from_uuid: string | null;
}

/**
 * Whether an artifact is kept: `saved` — the user pressed Save, and a stored,
 * downloadable artifact exists; `unsaved` — drawn or generated, never saved;
 * `all` — both.
 */
export type ArtifactStatus = 'all' | 'saved' | 'unsaved';

/**
 * A rich block the agent drew in an answer, as the platform indexed it when
 * the turn ended (`jobs.job_blocks`, 2026-10-14): a fence of a language the
 * client draws (`block_languages`). Only the text exists — a block is drawn
 * again from its `source` by the host's renderer — until the user saves it.
 */
export interface BlockRecord {
    uuid: string;
    /**
     * The turn that drew it. What a block is saved against, and with `block_key`
     * what tells two blocks apart (the same block drawn twice in a turn is one).
     */
    job_uuid: string;
    conversation_uuid: string | null;
    conversation_title: string | null;
    /** The fence's language (`chart`). */
    language: string;
    /** The language when it is one of the artifact kinds (`chart`, `table`, `kpi`, `report`); `null` otherwise. */
    kind: ArtifactKind | null;
    /** `blockKeyOf(language, source)` — the drawn block's `blockKey`. */
    block_key: string;
    /** Its `"title"`, when the body declares one. */
    title: string | null;
    /** Its order among the job's blocks. */
    position: number;
    created_at: string;
    /** An artifact with its key hangs off its turn. */
    saved: boolean;
    /** Those artifacts, oldest first. */
    artifact_uuids: string[];
}

/** A block with its body, to draw it again (`StorageClient.getBlock`). */
export interface BlockWithSource extends BlockRecord {
    /** The fence's body exactly as the renderer draws it. */
    source: string;
}

/**
 * Everything a conversation holds (`StorageClient.listConversationFiles`):
 * its files — uploads, generated files, artifacts — newest first, and the
 * blocks its answers drew, oldest turn first and in order within a turn.
 * Blocks are indexed when a turn ends; the current turn's are only in the
 * transcript until then.
 */
export interface ConversationContents {
    conversation_uuid: string;
    files: ConversationFile[];
    blocks: BlockRecord[];
}

/**
 * One of the user's artifacts across conversations, saved or not
 * (`StorageClient.listArtifactEntries`): a stored file — an artifact, or a
 * generated file nobody saved — or an indexed block nobody saved. A saved
 * block is listed as its artifact file.
 */
export interface ArtifactEntry {
    /** `file:<uuid>` or `block:<uuid>`. */
    id: string;
    type: 'file' | 'block';
    saved: boolean;
    /** A block of a language that is no artifact kind has none. */
    kind: ArtifactKind | null;
    title: string | null;
    created_at: string;
    job_uuid: string;
    /** `null` for a saved artifact whose conversation was deleted. */
    conversation_uuid: string | null;
    conversation_title: string | null;
    /** Set when `type` is `file`. */
    file: ConversationFile | null;
    /** Set when `type` is `block`. */
    block: BlockRecord | null;
}

/** `listArtifactEntries`' query. */
export interface ArtifactEntryQuery {
    /** Default `all`. */
    status?: ArtifactStatus;
    kind?: ArtifactKind;
    /** Matches the title, or a file's filename. Cut at 200 characters. */
    q?: string;
    /** Default 20; at most 100. */
    limit?: number;
    offset?: number;
}

/** One page of the user's artifacts, saved and not, newest first. */
export interface ArtifactEntryPage {
    items: ArtifactEntry[];
    /** `null` when the server does not say. */
    total: number | null;
    limit: number;
    offset: number;
    hasMore: boolean;
}

/** `saveFile`'s options. */
export interface SaveFileOptions {
    /** Shown in the files panel and the artifacts list; the filename otherwise. */
    title?: string;
    kind?: ArtifactKind;
    /**
     * What the file was made from, so it can be drawn again — a block's fence
     * body, say. The storage API keeps one JSON object of at most 256 KiB and
     * refuses the whole save otherwise, so `saveFile` sends an object (or a
     * string holding one) as that object, keeps anything else as its text
     * under `source` (`{"source": "…"}`), and leaves out — with a console
     * warning, saving the file without it — a spec still outside the limits.
     * `prepareSpec(spec)` says beforehand what will be sent.
     */
    spec?: unknown;
    /**
     * `true` saves it as an artifact (the user chose to keep it: it appears
     * under "Artifacts"); `false`, the default, as a generated file of the
     * conversation (an export).
     */
    isArtifact?: boolean;
    /** The name for a `Blob` that has none; a `File` keeps its own unless this is set. */
    filename?: string;
    /**
     * For an artifact saved from a drawn block: the block's `blockKey` (its
     * prop). It ties the artifact to the block, so the block is listed as
     * "Saved" in the conversation's files and no longer as "Not saved" under
     * Artifacts. Sent only with `isArtifact: true`.
     */
    blockKey?: string;
}

/** `listArtifacts`' query. */
export interface ArtifactListQuery {
    /** Default 20; at most 100, what the storage API serves per page. */
    limit?: number;
    offset?: number;
    /** Matches the title or the filename. Cut at 200 characters, the storage API's limit. */
    q?: string;
    kind?: ArtifactKind;
}

/** One page of the user's artifacts, newest first. */
export interface ArtifactPage {
    items: ConversationFile[];
    /** `null` when the server does not say. */
    total: number | null;
    limit: number;
    offset: number;
    hasMore: boolean;
}

export interface ConversationAttachment {
    uuid: string;
    filename: string;
    content_type: string | null;
    size_bytes: number;
}

export interface ConversationStep {
    uuid: string;
    step_type: string;
    step_sequence: number;
    status: string;
    request_message: any;
    response_payload: any;
    tool_slug: string | null;
    tool_input: any;
    tool_output: any;
    /**
     * How this tool call is executed: ``kafka``/``inline`` run in a worker,
     * ``client`` runs in this browser, ``session`` works through another session
     * (a card), ``harness`` is a meta-tool (``tool_search`` and the rest).
     *
     * Worth reading only in combination with ``status``: a ``client`` step still
     * ``running`` is a call *this page* has not answered, which is a different
     * situation from a worker call in flight even though both look identical
     * without this field. (Since 2026-12-10 such a step is ``waiting``, and
     * ``waiting_for`` says so.) A ``harness`` step still ``running`` may be waiting
     * on this browser too — for the answer to a host request — but that is not
     * a call the transcript can answer: the platform times it out by itself and
     * carries on with its own half. ``null`` on every non-tool step.
     */
    dispatch_mode?: string | null;
    /**
     * What a ``waiting`` step waits for: ``approval``, ``sign_in``,
     * ``client_tool``, ``input_required``, ``server_task``, ``session`` or
     * ``operator_action``. Kept once the call settles, so only ``status`` says
     * that it still waits. Absent from a platform older than 2026-12-10.
     */
    waiting_for?: string | null;
    /** For a held call, its approval's uuid, as ``pending_approvals`` names it. */
    waiting_ref?: string | null;
    input_tokens: number;
    output_tokens: number;
    credits_charged: number;
    started_at: string;
    completed_at: string | null;
}

export interface ConversationAgent {
    uuid: string;
    name: string;
}

/** What another session sent this one, which a turn took (since 6.0). */
export interface SessionMessage {
    /** A `message` it wrote, or the `answer` of a session this chat had not waited for. */
    kind: 'message' | 'answer';
    /**
     * The conversation that sent it, named as it was called then; `null` when none did.
     * A session that never came to be has no `uuid`.
     */
    sender: { uuid: string | null; title: string | null } | null;
    /** How the turn an answer comes from ended; `text` says why when it is not `completed`. */
    status?: string | null;
    text: string;
    files: Array<{ file_id: string; filename: string; content_type?: string | null }>;
}

/**
 * What a session is doing for one call of the chat (since 6.0): the row drawn for that
 * call. From `GET /v1/user/conversations/{id}/sessions`.
 */
export interface ChatSession {
    /** The call: a step of this conversation. */
    step_uuid: string;
    /** The session, a conversation to open. */
    session_id: string;
    title: string | null;
    /** The turn that answers the call. */
    job_uuid: string;
    /** A job's, or `queued` while the session is busy with another turn. */
    status: string;
    /** When that turn began; `null` until it has. */
    started_at: string | null;
    /** It waits for the user, or a session under it does. */
    waiting: boolean;
    /** What it, and the sessions under it, spent. */
    credits_charged: number;
}

/** What the platform says of a conversation's sessions, and of its own turns (since 6.0). */
export interface ChatSessions {
    sessions: ChatSession[];
    /** The conversation's newest turns, oldest first, by which a page sees one it did not send. */
    turns: string[];
    /** The platform will start another: a session's answer is still to come, or waits to open it. */
    turn_expected: boolean;
}

/**
 * A tool call a run is holding until the user decides (ADR-006).
 *
 * Carried on history because the live ``approval_request`` event is a one-time
 * announcement: a page that reloads, a second tab, or a run whose gate opened
 * after the stream token expired draws the card from this. The held call is
 * also a ``waiting`` step whose ``waiting_ref`` is this ``approval_uuid``, and
 * the card is drawn in its place. A check-in has no step, and neither had a
 * held call before 2026-12-10.
 */
export interface PendingApproval {
    /** Correlation key to POST back with the verdict. */
    approval_uuid: string;
    tool_slug: string;
    tool_input: any;
    /** Where the call would run — ``kafka``/``inline`` on the server, ``client`` here. */
    dispatch_mode: string;
    /** The conversation a held message is for: the call names it only by its id (since 6.0). */
    to_session?: { session_id: string; title: string | null } | null;
}

/**
 * The run's meter — every settled step so far — as the orchestrator reports it
 * on the ``usage`` stream event (``run``) and on ``end`` / ``error``
 * (``usage``). Cumulative snapshots, never deltas: replace what is held, never
 * sum, so a replayed event is idempotent.
 */
export interface UsageFigures {
    steps: number;
    input_tokens: number;
    output_tokens: number;
    credits_charged: number;
    credits_waived: number;
}

/** Where the turn's last prompt sat against the model's window (migration 080). */
export interface ContextFigures {
    input_tokens: number;
    /** Null when the model's limit is not seeded — draw no bar rather than a wrong one. */
    max_input_tokens: number | null;
    ratio: number | null;
    max_output_tokens: number | null;
}

/** What one message has spent in every session it reached, against the policy's ceiling; null for a plain run. */
export interface TreeFigures {
    credits_spent: number;
    max_tree_credits: number | null;
    /** Set client-side when ``tree_ceiling_reached`` arrives: no more sessions this turn. */
    ceiling_reached?: boolean;
}

/** What one settled step cost — the ``step`` block of a ``usage`` event. */
export interface StepCost {
    step_sequence: number;
    step_type: string;
    tool_slug: string | null;
    model: { model_id: number | null; provider: string | null; model: string | null };
    input_tokens: number;
    output_tokens: number;
    credits_charged: number;
    credits_waived: number;
    charge_outcome: string | null;
}

export interface UsagePayload {
    step: StepCost;
    run: UsageFigures;
    tree: TreeFigures | null;
    context: ContextFigures;
}

export interface ConversationJob {
    uuid: string;
    /** What the user wrote. Empty in a turn another session started, which `session_messages` opens. */
    user_prompt: string;
    /** The messages of other sessions this turn answers (since 6.0). */
    session_messages?: SessionMessage[];
    status: string;
    /** Why a failed or expired job ended, as a code. From a platform of 2026-12-26 or later. */
    error_code?: string | null;
    total_steps: number | null;
    total_input_tokens: number | null;
    total_output_tokens: number | null;
    total_credits_charged: number | null;
    /**
     * The context window of the model this job ran on, so the usage footer can
     * be drawn from history as well as from the live ``usage`` event. Null when
     * the model's limit is not seeded or the job ran no model.
     */
    context_window?: number | null;
    created_at: string;
    updated_at: string;
    attachments: ConversationAttachment[];
    steps: ConversationStep[];
    /** Which agent produced this turn. Null for an agentless job. */
    agent?: ConversationAgent | null;
    /**
     * Decisions this run is still waiting on. Empty or absent for every job
     * that has reached a terminal state, and for every run holding nothing.
     */
    pending_approvals?: PendingApproval[];
}

export interface ConversationDetail {
    uuid: string;
    title: string;
    created_at: string;
    updated_at: string;
    /** A session the chat list leaves out (since 6.0). */
    hidden?: boolean;
    /** The chat a session was started from; `null` for a chat the user opened (since 6.0). */
    started_by?: ConversationLink | null;
    /** The project it is in; `null` for one in none (since 6.0). */
    project?: ConversationProject | null;
    jobs: ConversationJob[];
}

export interface Pagination {
    total: number;
    page: number;
    per_page: number;
    pages: number;
}

export interface ConversationListResponse {
    items: ConversationSummary[];
    pagination: Pagination;
}

export interface ChatClient {
    sendMessage: (content: string, onUpdate: (state: ChatState) => void, fileIds?: string[], attachedFiles?: AttachedFile[], replyToMessageId?: string, replyToContent?: string, replyToRole?: string, replyToSelectedText?: string) => Promise<void>;
    reset: (onUpdate: (state: ChatState) => void) => void;
    setModel: (model: string | null) => void;
    setEnabledTools: (tools: string[]) => void;
    setToolHandler: (name: string, handler: (args: any) => Promise<string | any>) => void;
    enableWebSearch: (enabled: boolean) => void;
    enablePageContext: (enabled: boolean) => void;
    setEffortLevel?: (level: 'low' | 'medium' | 'high') => void;
    sendConfirmResponse?: (toolCallId: string, confirmed: boolean) => Promise<void>;
    setPageReadingCallback?: (callback: (isReading: boolean) => void) => void;
    uploadFile?: (file: File) => Promise<AttachedFile>;

    // Conversation management
    getConversations?: (offset?: number, limit?: number) => Promise<ConversationListResponse>;
    getConversationDetail?: (id: string) => Promise<ConversationDetail>;
    loadConversation?: (id: string, onUpdate: (state: ChatState) => void) => Promise<void>;
    deleteConversation?: (id: string) => Promise<void>;
    searchConversations?: (query: string, offset?: number, limit?: number) => Promise<ConversationListResponse>;
    setConversationId?: (id: string | null) => void;
    getConversationId?: () => string | null;

    // Branching
    editMessage?: (messageId: string, content: string) => Promise<void>;
    switchBranch?: (branchPointMessageId: string, targetChildMessageId: string) => Promise<void>;
}
