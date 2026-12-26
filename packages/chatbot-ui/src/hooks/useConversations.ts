import { useCallback, useEffect, useRef, useState } from 'react';
import { GatewayStreamClient } from '../api/GatewayStreamClient';
import {
    ConversationDetail,
    ConversationJob,
    ConversationListFilters,
    ConversationListResponse,
    ConversationStep,
    ConversationSummary,
    PendingApproval,
    UsageFigures,
    ContextFigures,
    RunUsage,
    TreeFigures,
} from '../api/types';
import { MessageProps, MessageStep, type LocalizedText } from '../components/MessageBubble/MessageBubble';
import { describeApprovalRequest } from './useStreamChat';
import { resolveToolDisplayName } from '../common/toolConfig';
import { DEFAULT_LABELS, type ChatLabels } from '../common/labels';
import { createChatFormat } from '../common/i18n';
import { isLegacyHostRequest } from '../common/metaTools';
import { isJobOver } from '../common/pendingCalls';
import { creditStopLabel } from '../common/creditStop';
import { invokedSkillOf } from '../common/skills';
import { settledToolStatus } from '../api/toolOutput';
import type { ConversationSearch } from '../store/types';

function extractTextFromContentBlocks(responsePayload: any): string {
    if (!responsePayload || typeof responsePayload !== 'object') return '';
    const blocks = responsePayload.content_blocks;
    if (!Array.isArray(blocks)) return '';

    const textParts: string[] = [];
    for (const block of blocks) {
        if (block && block.type === 'text' && typeof block.text === 'string') {
            textParts.push(block.text);
        }
    }
    return textParts.join('\n\n');
}

/**
 * The thinking a step recorded, if any.
 *
 * A sibling of ``content_blocks``, never one of them: the orchestrator keeps
 * reasoning out of the blocks so it is never replayed to the model, which is
 * exactly why it has to be read separately here.
 */
function extractReasoning(responsePayload: any): string {
    if (!responsePayload || typeof responsePayload !== 'object') return '';
    const reasoning = responsePayload.reasoning;
    return typeof reasoning === 'string' ? reasoning : '';
}

function extractFinalText(steps: ConversationStep[]): string {
    // Walk backwards to find the last llm_call or final_synthesis with text content
    for (let i = steps.length - 1; i >= 0; i--) {
        const step = steps[i];
        if (step.step_type === 'llm_call' || step.step_type === 'final_synthesis') {
            const text = extractTextFromContentBlocks(step.response_payload);
            if (text) return text;
        }
    }
    return '';
}

/**
 * The child a ``run_sub_agent`` step delegated to, from the same job's nested
 * list. The server sends both halves of the link — ``child_job_uuid`` on the
 * step, the job in ``sub_agent_jobs`` — so the block renders at the point in
 * the transcript where it was actually started, not appended at the end.
 */
function findSubAgentJob(
    step: ConversationStep,
    subAgentJobs: ConversationJob[]
): ConversationJob | undefined {
    if (!step.child_job_uuid) return undefined;
    return subAgentJobs.find(job => job.uuid === step.child_job_uuid);
}

/**
 * A job's steps as the transcript draws them, its held calls among them.
 *
 * A held call is in the history twice: as a `waiting` step, and as a pending
 * approval named by the step's `waiting_ref`. It is drawn once, as the card,
 * where the step stands. A `waiting` step no approval stands for keeps its row.
 */
function mapSteps(job: ConversationJob, labels: ChatLabels, language?: string): MessageStep[] {
    const messageSteps: MessageStep[] = [];
    const cards = new Map(approvalSteps(job.pending_approvals, labels, language).map(card => [card.id, card]));

    for (const step of job.steps) {
        const card = step.status === 'waiting' && step.waiting_ref ? cards.get(step.waiting_ref) : undefined;
        if (card) {
            messageSteps.push(card);
            cards.delete(card.id);
            continue;
        }
        if (step.step_type === 'run_sub_agent') {
            const child = findSubAgentJob(step, job.sub_agent_jobs ?? []);
            messageSteps.push({
                id: step.uuid,
                type: 'sub-agent',
                // Unnamed: the block shows the label `subAgentName`.
                agentName: child?.agent?.name || undefined,
                // Recursive: a sub-agent may itself have delegated. Bounded by
                // MAX_SUB_AGENT_DEPTH server-side, so this cannot run away.
                subSteps: child ? mapSteps(child, labels, language) : [],
                content: child ? extractFinalText(child.steps) : '',
                // Never `waiting`: the platform leaves the step `running` while
                // its child waits, and the child's own step says for what.
                toolStatus:
                    step.status === 'completed'
                        ? 'completed'
                        : step.status === 'running'
                            ? 'running'
                            : 'failed',
            });
        } else if (step.step_type === 'tool_call') {
            // A host request from before ADR-024 was the platform asking this
            // browser about its tools, not a tool call, and never drew a row.
            if (isLegacyHostRequest(step.tool_slug)) continue;
            messageSteps.push({
                id: step.uuid,
                type: 'tool-call',
                // The platform's name, as recorded: the name shown is worked
                // out from the slug when the row is drawn — the host's `tools`
                // first, in the chat's language (`resolveToolDisplayName`).
                // Neither a slug nor a name: the row shows the label `toolName`.
                toolName: (step as any).tool_name || undefined,
                toolSlug: step.tool_slug || undefined,
                toolArgs: step.tool_input,
                toolResult: step.tool_output,
                // Three-way, matching the sub-agent branch above. A two-way
                // completed/failed split was survivable only while the history
                // read hid unfinished jobs: now that a live turn is returned,
                // collapsing 'running' into 'failed' would draw every tool call
                // in flight as a red error on reload. A completed call whose
                // body is an error is a failure too (settledToolStatus), as the
                // live stream shows it. A job that ends while a call waits (the
                // user stopped it) leaves the step `waiting`, and nothing will
                // answer it any more.
                toolStatus: step.status === 'waiting' && isJobOver(job)
                    ? 'failed'
                    : settledToolStatus(step.status, step.tool_output),
            });
        } else if (step.step_type === 'llm_call' || step.step_type === 'final_synthesis') {
            // Thinking first, in the order it streamed: the model deliberates,
            // then answers. Its own step so it renders as the same collapsible
            // block a live turn produces — a reload that dropped it made the
            // transcript disagree with what the user had just watched.
            const reasoning = extractReasoning(step.response_payload);
            if (reasoning) {
                messageSteps.push({
                    id: `${step.uuid}-thinking`,
                    type: 'thinking',
                    content: reasoning,
                    isFinished: true,
                });
            }
            const text = extractTextFromContentBlocks(step.response_payload);
            if (text) {
                messageSteps.push({
                    id: step.uuid,
                    type: 'text',
                    content: text,
                });
            } else if (!reasoning) {
                // Neither text nor thinking: the step's visible work is a tool
                // call, which is its own step. The empty block is what shows a
                // turn still in flight, so it stays — but only when there is
                // genuinely nothing else to draw.
                messageSteps.push({
                    id: step.uuid,
                    type: 'thinking',
                    content: '',
                    isFinished: true,
                });
            }
        }
    }

    // Held with no step to stand at: a check-in, and any held call of a platform
    // older than 2026-12-10. It is by definition the last thing the run did.
    messageSteps.push(...cards.values());
    return messageSteps;
}

/**
 * Render a run's held approvals as the same card a live gate produces.
 *
 * The identical shape ``useStreamChat`` builds from an ``approval_request``
 * event — a ``confirm-request`` step whose ``toolCallId`` is the
 * ``approval_uuid`` — so the buttons already wired on every message settle it
 * without knowing where it came from.
 */
/** The history record a paused run leaves for its "continue?" question (ADR-010). */
const CHECK_IN_TOOL_SLUG = 'continue_working';

function describeRecordedCheckIn(toolInput: any): LocalizedText {
    const elapsed = Number(toolInput?.elapsed_seconds ?? 0);
    return ({ format }) => format.label(format.labels.checkInRecorded, { duration: format.duration(elapsed) });
}

function approvalSteps(
    approvals: PendingApproval[] | undefined,
    labels: ChatLabels,
    language?: string,
): MessageStep[] {
    // As written now, for whatever reads the step; drawn again in the
    // language in force each render (`LocalizedText`).
    const now = {
        format: createChatFormat(labels, language),
        toolName: (slug: string, rawName?: string) => resolveToolDisplayName(slug, undefined, { labels, rawName }),
    };
    return (approvals ?? []).map(approval => {
        // A check-in is recorded where a held tool call is, and answered the
        // same way; only its wording differs — nobody is approving a tool.
        const isCheckIn = approval.tool_slug === CHECK_IN_TOOL_SLUG;
        const rawName: string | undefined = (approval as any).tool_name || undefined;
        if (isCheckIn) {
            const title: LocalizedText = ({ format }) => format.labels.checkInTitle;
            const body = describeRecordedCheckIn(approval.tool_input);
            return {
                id: approval.approval_uuid,
                type: 'confirm-request' as const,
                toolCallId: approval.approval_uuid,
                toolName: rawName,
                toolSlug: approval.tool_slug,
                confirmLabel: title(now),
                confirmDescription: body(now),
                localizedConfirmLabel: title,
                localizedConfirmDescription: body,
                confirmStatus: 'pending' as const,
            };
        }
        // The card's title is the tool's name, worked out when drawn.
        const describe: LocalizedText = ({ format, toolName }) => describeApprovalRequest(
            approval.tool_slug, approval.tool_input, approval.dispatch_mode, format.labels,
            toolName(approval.tool_slug, rawName),
        );
        return {
            id: approval.approval_uuid,
            type: 'confirm-request' as const,
            toolCallId: approval.approval_uuid,
            toolName: rawName,
            toolSlug: approval.tool_slug,
            confirmDescription: describe(now),
            localizedConfirmDescription: describe,
            confirmStatus: 'pending' as const,
        };
    });
}

/**
 * The usage footer of a turn loaded from history.
 *
 * Built from the job's persisted totals, which the Archiver stamps at
 * completion (and recomputes if a step lands late). ``credits_waived`` is not
 * totalled on the row, so a reloaded footer shows no waived badge — the live
 * ``usage`` event carries it while the run is in flight. Absent when the row
 * has no totals yet (a run still in progress at load time).
 */
function figuresOf(job: ConversationJob): UsageFigures {
    return {
        steps: job.total_steps ?? job.steps.length,
        input_tokens: job.total_input_tokens ?? 0,
        output_tokens: job.total_output_tokens ?? 0,
        credits_charged: job.total_credits_charged ?? 0,
        credits_waived: 0,
    };
}

/**
 * Every sub-agent under a job, recursively, each with its own totals. A turn's
 * cost is the root job plus all of these — the nested ``sub_agent_jobs`` are
 * what the Archiver stamped for the runs this turn started.
 */
function collectSubAgentRuns(jobs: ConversationJob[], into: Record<string, RunUsage>): void {
    for (const child of jobs) {
        into[child.uuid] = {
            agentName: child.agent?.name ?? null,
            figures: figuresOf(child),
            context: contextOf(child),
        };
        collectSubAgentRuns(child.sub_agent_jobs ?? [], into);
    }
}

/**
 * Where a run's last prompt sat against its model's window: the last LLM
 * step's input tokens over the job's ``context_window`` (null when the model's
 * limit is not seeded, so no ratio and no bar).
 */
function contextOf(job: ConversationJob): ContextFigures {
    const lastLlmStep = [...job.steps].reverse().find(step => step.step_type === 'llm_call');
    const inputTokens = lastLlmStep?.input_tokens ?? 0;
    const window = job.context_window ?? null;
    return {
        input_tokens: inputTokens,
        max_input_tokens: window,
        ratio: window ? Math.round((inputTokens / window) * 10000) / 10000 : null,
        max_output_tokens: null,
    };
}

function usageFromJob(job: ConversationJob): {
    usage: UsageFigures | null;
    context: ContextFigures | null;
    subAgentRuns: Record<string, RunUsage> | undefined;
    tree: TreeFigures | null;
} {
    if (job.total_credits_charged === null && job.total_input_tokens === null) {
        return { usage: null, context: null, subAgentRuns: undefined, tree: null };
    }
    const usage = figuresOf(job);
    const subAgentRuns: Record<string, RunUsage> = {};
    collectSubAgentRuns(job.sub_agent_jobs ?? [], subAgentRuns);
    const children = Object.values(subAgentRuns);
    // No Redis counter to read after the fact; the tree's spend is the sum of
    // what the Archiver stamped on every run in it.
    const tree: TreeFigures | null = children.length > 0
        ? {
            credits_spent: children.reduce((sum, run) => sum + run.figures.credits_charged, usage.credits_charged),
            max_tree_credits: null,
        }
        : null;
    // The last LLM step's prompt is the most recent measure of the window.
    const context = contextOf(job);
    return { usage, context, subAgentRuns: children.length > 0 ? subAgentRuns : undefined, tree };
}

/**
 * Which job each held approval must be answered against.
 *
 * The orchestrator binds an approval to the job that opened it and drops a
 * verdict claiming any other, so a gate opened inside a sub-agent is settled
 * against the **child** — the same routing rule as a client tool result. A live
 * gate carries its job on the event; a recovered one has only this.
 */
export function collectPendingApprovals(
    jobs: ConversationJob[]
): Map<string, string> {
    const byApproval = new Map<string, string>();
    for (const job of jobs) {
        for (const approval of job.pending_approvals ?? []) {
            byApproval.set(approval.approval_uuid, job.uuid);
        }
        for (const [uuid, owner] of collectPendingApprovals(job.sub_agent_jobs ?? [])) {
            byApproval.set(uuid, owner);
        }
    }
    return byApproval;
}

/**
 * Each job's turn: the top of the chain of jobs that started it
 * (`triggered_by_job_uuid`), over the conversation's jobs and their nested
 * sub-agents — the platform's `root_job_uuid`, which every job of a turn
 * shares, a handoff child's included.
 *
 * A handoff child is listed at the top level of the history, beside the job
 * that handed over; live, the stream keeps the turn the parent's (a handoff
 * child is a sub-agent there). Until 2026-10-14 its reloaded answer was keyed
 * by its own job, so its blocks were one row from the transcript and another
 * from the platform's index (`turn_job_uuid`) in the files panel, and a host
 * offered to save again a block already saved against the turn. A parent the
 * history does not list is still the closest known turn.
 */
export function turnJobsOf(jobs: ConversationJob[]): Map<string, string> {
    const parentOf = new Map<string, string | null>();
    const walk = (list: ConversationJob[]) => {
        for (const job of list) {
            parentOf.set(job.uuid, job.triggered_by_job_uuid ?? null);
            walk(job.sub_agent_jobs ?? []);
        }
    };
    walk(jobs);
    const turns = new Map<string, string>();
    parentOf.forEach((_parent, uuid) => {
        let turn = uuid;
        const seen = new Set<string>([uuid]);
        let parent = parentOf.get(turn) ?? null;
        while (parent && !seen.has(parent)) {
            seen.add(parent);
            turn = parent;
            parent = parentOf.get(turn) ?? null;
        }
        turns.set(uuid, turn);
    });
    return turns;
}

/**
 * What a turn that failed, or was given up, says after a reload, as the live one did
 * (since 5.2; until then it looked like a turn that had simply said no more).
 *
 * Only the thread's last turn can be continued: a later message has already gone on
 * from any other. A turn the user stopped is theirs, and says nothing.
 */
function stoppedStep(job: ConversationJob, isLast: boolean, labels: ChatLabels): MessageStep | null {
    if (job.status !== 'failed' && job.status !== 'expired') return null;
    const creditStop = creditStopLabel(job.error_code);
    const label = creditStop ?? 'turnNotFinished';
    return {
        id: `${job.uuid}-error`,
        type: 'error',
        content: labels[label],
        localizedContent: ({ format }) => format.labels[label],
        recovery: isLast ? 'continue' : null,
        awaitsCredits: Boolean(creditStop),
    };
}

/**
 * A thread's jobs as the transcript's messages. What the chat writes itself
 * (a check-in's question, an approval's description) is in `labels`, the
 * labels in force when the thread loads.
 */
export function jobsToMessageProps(
    jobs: ConversationJob[],
    storageApiUrl?: string,
    labels: ChatLabels = DEFAULT_LABELS,
    language?: string,
): MessageProps[] {
    const messages: MessageProps[] = [];
    const turnOf = turnJobsOf(jobs);

    for (const job of jobs) {
        // An agent-started job has no user message: the *user* did not write its
        // prompt, another agent did. Rendering it would put words in their
        // mouth. Its assistant turn still shows, labelled with the agent that
        // produced it.
        //
        // Any parent counts, not only a handoff. A delegated child normally
        // renders nested inside its parent's turn and never reaches here — but
        // the server promotes one to top level when its anchor step is missing,
        // and that job's prompt is one agent's private instructions to another.
        // Requiring `handoff` too was what let those surface as the user's own
        // words.
        const isAgentStartedTurn = Boolean(job.triggered_by_job_uuid);

        // User message
        const attachments = job.attachments.map(att => ({
            id: att.uuid,
            type: (att.content_type?.startsWith('image/') ? 'image' : 'file') as 'image' | 'file',
            url: storageApiUrl
                ? `${storageApiUrl.replace(/\/$/, '')}/api/v1/attachments/jobs/${job.uuid}/files/${att.uuid}`
                : '',
            name: att.filename,
            size: att.size_bytes,
            contentType: att.content_type || undefined,
        }));

        if (!isAgentStartedTurn) {
            messages.push({
                id: job.uuid,
                role: 'user',
                content: job.user_prompt,
                attachments,
                jobUuid: job.uuid,
                invokedSkill: invokedSkillOf(job),
            });
        }

        // Assistant message
        const steps = mapSteps(job, labels, language);
        const stop = stoppedStep(job, job === jobs[jobs.length - 1], labels);
        if (stop) steps.push(stop);
        const finalText = extractFinalText(job.steps);

        // A handoff *parent* often has nothing to say — it decided to hand over
        // and stopped. An empty bubble is worse than none.
        if (!finalText && steps.length === 0) continue;

        const { usage, context, subAgentRuns, tree } = usageFromJob(job);
        const startedAt = job.created_at ? new Date(job.created_at) : undefined;
        messages.push({
            id: `${job.uuid}-assistant`,
            role: 'assistant',
            content: finalText,
            // What the live turn learnt from its first frame: the turn a block
            // in this answer is saved against — a handoff child's is the job
            // that handed over (`turnJobsOf`).
            jobUuid: turnOf.get(job.uuid) ?? job.uuid,
            // When the turn started: what the files panel orders the blocks it
            // finds in this answer by, beside the conversation's files.
            timestamp: startedAt && !Number.isNaN(startedAt.getTime()) ? startedAt : undefined,
            steps,
            // The agent that ran this job, when the history names one. No
            // stream event names the agent, so a live turn has no sender and
            // shows `labels.assistantName` until the thread is reloaded.
            senderName: job.agent?.name,
            usage,
            context,
            subAgentRuns,
            tree,
        });
    }

    return messages;
}

const PAGE_SIZE = 20;
const STARRED_PAGE_SIZE = 50;
const SEARCH_PAGE_SIZE = 50;

const NO_SEARCH: ConversationSearch = { query: '', results: [], isSearching: false };

/** The slice of a client this hook needs; a plain `StreamClient` has none of it. */
interface ConversationListClient {
    getConversations: (
        offset?: number,
        limit?: number,
        filters?: ConversationListFilters
    ) => Promise<ConversationListResponse>;
    getConversationDetail: (id: string) => Promise<ConversationDetail>;
    setConversationId: (id: string | null) => void;
    setConversationStarred?: (id: string, starred: boolean) => Promise<ConversationSummary>;
    renameConversation?: (id: string, title: string) => Promise<ConversationSummary>;
    deleteConversation?: (id: string) => Promise<void>;
}

function canListConversations(client: unknown): client is ConversationListClient {
    return Boolean(client) && typeof (client as ConversationListClient).getConversations === 'function';
}

const isStarred = (summary: ConversationSummary): boolean => Boolean(summary.starred_at);

/** Newest activity first — the order the Gateway lists them in. */
const byRecency = (left: ConversationSummary, right: ConversationSummary): number =>
    new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime();

/**
 * Whether this Gateway knows about starring. One that predates it ignores the
 * `starred` filter and omits `starred_at`, so its "starred" page would hold
 * every thread. `null` while there is nothing to tell from.
 */
function detectStarring(...pages: ConversationSummary[][]): boolean | null {
    const sample = pages.flat()[0];
    return sample ? Object.prototype.hasOwnProperty.call(sample, 'starred_at') : null;
}

/**
 * Narrow a search page to the titles that match, but only when the Gateway
 * ignored `q`. A Gateway that searches matches what the user wrote anywhere in
 * the conversation, not just the title, so filtering its results by title would
 * throw real matches away. One that predates search returns every thread
 * unfiltered — it also predates `starred_at`, which shipped with search, and
 * that absence is how it is recognised.
 */
function keepMatches(items: ConversationSummary[], query: string): ConversationSummary[] {
    if (detectStarring(items) !== false) return items;
    const needle = query.toLowerCase();
    return items.filter(summary => (summary.title || '').toLowerCase().includes(needle));
}

/**
 * One group of the list, its newest conversations as the server has them now.
 *
 * `page` is the newest of both groups. A conversation it does not hold is older than all
 * of it, and stays; one that is newer than its oldest, or missing from a whole list, was
 * deleted or moved to the other group. The same array when nothing changed.
 */
export function withNewestPage(
    shown: ConversationSummary[],
    newest: ConversationSummary[],
    page: ConversationSummary[],
    isWholeList: boolean,
): ConversationSummary[] {
    const inPage = new Set(page.map(summary => summary.uuid));
    const oldest = Math.min(...page.map(summary => Date.parse(summary.updated_at)));
    const older = isWholeList
        ? []
        : shown.filter(summary => !inPage.has(summary.uuid) && Date.parse(summary.updated_at) < oldest);
    const next = [...newest, ...older];
    const isSame = next.length === shown.length && next.every((summary, index) => {
        const before = shown[index];
        return before.uuid === summary.uuid && before.title === summary.title
            && before.updated_at === summary.updated_at && before.starred_at === summary.starred_at;
    });
    return isSame ? shown : next;
}

export interface UseConversationsResult {
    /** Recent conversations: the unstarred ones when starring is supported, otherwise all. */
    conversations: ConversationSummary[];
    starredConversations: ConversationSummary[];
    starringSupported: boolean;
    /** The client can rename, so a title the user types will persist. */
    renamingSupported: boolean;
    isLoading: boolean;
    isLoadingMore: boolean;
    hasMore: boolean;
    activeConversationId: string | null;
    search: ConversationSearch;
    fetchConversations: () => Promise<void>;
    /**
     * Read the newest page again without a loading state, keeping the older
     * conversations already paged in; resolves to that page.
     */
    refreshQuietly: () => Promise<ConversationSummary[]>;
    loadMore: () => Promise<void>;
    /**
     * Load a thread and make it the active one.
     *
     * Returns the raw ``detail`` as well as the rendered messages because the
     * caller has to decide, in the same tick, whether this thread has a turn to
     * resume — and React state set inside this callback is not visible to the
     * closure that awaited it, so handing it back is the only way it arrives in
     * time.
     */
    selectConversation: (
        id: string
    ) => Promise<{ messages: MessageProps[]; detail: ConversationDetail } | null>;
    /**
     * A thread as the history has it now, touching nothing else: neither which
     * one is active nor a selection already under way.
     */
    readConversation: (id: string) => Promise<{ messages: MessageProps[]; detail: ConversationDetail }>;
    newChat: () => void;
    /** Rejects when the server refuses, and then removes nothing. */
    deleteConversation: (id: string) => Promise<void>;
    /** Moves the thread between Starred and Recents at once, and back if the server refuses. */
    setStarred: (id: string, starred: boolean) => Promise<void>;
    /**
     * Shows the new title at once, then the one the server stored, and the old
     * one again if it refuses. A blank title, or the one it already has,
     * changes nothing.
     */
    renameConversation: (id: string, title: string) => Promise<void>;
    /** Searches titles on the server; an empty query ends the search. */
    searchConversations: (query: string) => void;
}

/** What `useConversations` reads when it writes into a loaded thread. */
export interface UseConversationsOptions {
    /** The labels in force, read when a thread loads; the library's English without it. */
    getLabels?: () => ChatLabels;
    /** The locale numbers are written for. */
    getLanguage?: () => string | undefined;
}

export function useConversations(
    client: GatewayStreamClient | null,
    storageApiUrl?: string,
    options: UseConversationsOptions = {},
): UseConversationsResult {
    const latestOptions = useRef(options);
    latestOptions.current = options;
    const [conversations, setConversations] = useState<ConversationSummary[]>([]);
    const [starredConversations, setStarredConversations] = useState<ConversationSummary[]>([]);
    const [starringDetected, setStarringDetected] = useState<boolean | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [offset, setOffset] = useState(0);
    const [total, setTotal] = useState(0);
    const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
    const [search, setSearch] = useState<ConversationSearch>(NO_SEARCH);
    // Which load is the current one. See selectConversation.
    const requestSeq = useRef(0);
    const searchSeq = useRef(0);
    // Moves with every change the user makes to the list. See refreshQuietly.
    const localChanges = useRef(0);

    const listClient = canListConversations(client) ? client : null;
    const clientCanStar = typeof listClient?.setConversationStarred === 'function';
    const starringSupported = clientCanStar && starringDetected !== false;
    const renamingSupported = typeof listClient?.renameConversation === 'function';
    const hasMore = conversations.length < total;

    const fetchConversations = useCallback(async () => {
        if (!listClient) return;
        setIsLoading(true);
        setOffset(0);
        try {
            const [recentPage, starredPage] = await Promise.all([
                listClient.getConversations(0, PAGE_SIZE, { starred: false }),
                listClient.getConversations(0, STARRED_PAGE_SIZE, { starred: true }),
            ]);
            const detected = detectStarring(recentPage.items, starredPage.items);
            if (detected !== null) setStarringDetected(detected);
            setConversations(recentPage.items.filter(summary => !isStarred(summary)));
            setStarredConversations(detected ? starredPage.items.filter(isStarred) : []);
            setTotal(recentPage.pagination.total);
        } catch (e) {
            console.error('[useConversations] failed to fetch conversations:', e);
        } finally {
            setIsLoading(false);
        }
    }, [listClient]);

    const refreshQuietly = useCallback(async (): Promise<ConversationSummary[]> => {
        if (!listClient) return [];
        const changesBefore = localChanges.current;
        const { items, pagination } = await listClient.getConversations(0, PAGE_SIZE);
        // The user starred, renamed or deleted one meanwhile: this page may show it as it was.
        if (changesBefore !== localChanges.current) return items;
        const isWholeList = items.length >= pagination.total;
        setStarredConversations(prev => withNewestPage(prev, items.filter(isStarred), items, isWholeList));
        setConversations(prev => withNewestPage(prev, items.filter(item => !isStarred(item)), items, isWholeList));
        return items;
    }, [listClient]);

    const loadMore = useCallback(async () => {
        if (!listClient || isLoadingMore || !hasMore) return;
        setIsLoadingMore(true);
        const nextOffset = offset + PAGE_SIZE;
        try {
            const resp = await listClient.getConversations(nextOffset, PAGE_SIZE, { starred: false });
            // A conversation that moved up since the first page was read comes again here.
            setConversations(prev => {
                const shown = new Set(prev.map(c => c.uuid));
                return [...prev, ...resp.items.filter(summary => !isStarred(summary) && !shown.has(summary.uuid))];
            });
            setOffset(nextOffset);
            setTotal(resp.pagination.total);
        } catch (e) {
            console.error('[useConversations] failed to load more conversations:', e);
        } finally {
            setIsLoadingMore(false);
        }
    }, [listClient, isLoadingMore, hasMore, offset]);

    const readConversation = useCallback(async (
        id: string
    ): Promise<{ messages: MessageProps[]; detail: ConversationDetail }> => {
        if (!listClient) throw new Error('This client cannot read conversations.');
        const detail: ConversationDetail = await listClient.getConversationDetail(id);
        const { getLabels, getLanguage } = latestOptions.current;
        return {
            messages: jobsToMessageProps(
                detail.jobs, storageApiUrl, getLabels?.() ?? DEFAULT_LABELS, getLanguage?.()
            ),
            detail,
        };
    }, [listClient, storageApiUrl]);

    const selectConversation = useCallback(async (
        id: string
    ): Promise<{ messages: MessageProps[]; detail: ConversationDetail } | null> => {
        if (!listClient) return null;
        // Two quick clicks in the drawer are two concurrent loads, and without a
        // guard the slower one wins whatever it finishes last — leaving the
        // client pointed at one thread while the screen shows another, so the
        // next message is filed into the wrong conversation.
        const seq = ++requestSeq.current;
        setIsLoading(true);
        try {
            const loaded = await readConversation(id);
            if (seq !== requestSeq.current) return null;
            setActiveConversationId(id);
            listClient.setConversationId(id);
            return loaded;
        } catch (e) {
            console.error('[useConversations] failed to load conversation:', e);
            return null;
        } finally {
            if (seq === requestSeq.current) setIsLoading(false);
        }
    }, [listClient, readConversation]);

    const newChat = useCallback(() => {
        setActiveConversationId(null);
        listClient?.setConversationId(null);
    }, [listClient]);

    /**
     * Put a summary where its starred state says it belongs, everywhere it is
     * shown. The Recents total moves with it because the server counts the
     * unstarred set, whether or not that thread had been paged in yet.
     */
    const placeConversation = useCallback((summary: ConversationSummary, wasStarred: boolean) => {
        localChanges.current += 1;
        const starredNow = isStarred(summary);
        setStarredConversations(prev => {
            const others = prev.filter(c => c.uuid !== summary.uuid);
            return starredNow ? [summary, ...others].sort(byRecency) : others;
        });
        setConversations(prev => {
            const others = prev.filter(c => c.uuid !== summary.uuid);
            return starredNow ? others : [summary, ...others].sort(byRecency);
        });
        if (starredNow !== wasStarred) {
            setTotal(prev => Math.max(0, prev + (starredNow ? -1 : 1)));
        }
        setSearch(prev => ({
            ...prev,
            results: prev.results.map(c => (c.uuid === summary.uuid ? summary : c)),
        }));
    }, []);

    const findSummary = useCallback(
        (id: string): ConversationSummary | undefined =>
            [...starredConversations, ...conversations, ...search.results].find(c => c.uuid === id),
        [starredConversations, conversations, search.results]
    );

    const setStarred = useCallback(async (id: string, starred: boolean) => {
        if (!listClient?.setConversationStarred) return;
        const current = findSummary(id);
        if (!current || isStarred(current) === starred) return;

        const previous = current;
        placeConversation({ ...current, starred_at: starred ? new Date().toISOString() : null }, isStarred(previous));
        try {
            const updated = await listClient.setConversationStarred(id, starred);
            placeConversation({ ...previous, ...updated }, starred);
        } catch (e) {
            placeConversation(previous, starred);
            throw e;
        }
    }, [listClient, findSummary, placeConversation]);

    /** Give a thread a new title everywhere it is shown, leaving it where it is. */
    const retitle = useCallback((id: string, title: string) => {
        localChanges.current += 1;
        const apply = (list: ConversationSummary[]) =>
            list.map(c => (c.uuid === id ? { ...c, title } : c));
        setConversations(apply);
        setStarredConversations(apply);
        setSearch(prev => ({ ...prev, results: apply(prev.results) }));
    }, []);

    const renameConversation = useCallback(async (id: string, title: string) => {
        if (!listClient?.renameConversation) {
            throw new Error('This client cannot rename conversations.');
        }
        const next = title.trim();
        const current = findSummary(id);
        if (!next || current?.title === next) return;
        retitle(id, next);
        try {
            const updated = await listClient.renameConversation(id, next);
            retitle(id, updated.title);
        } catch (e) {
            if (current) retitle(id, current.title);
            throw e;
        }
    }, [listClient, findSummary, retitle]);

    const deleteConversation = useCallback(async (id: string) => {
        if (!listClient?.deleteConversation) {
            throw new Error('This client cannot delete conversations.');
        }
        await listClient.deleteConversation(id);
        localChanges.current += 1;
        const removed = findSummary(id);
        setConversations(prev => prev.filter(c => c.uuid !== id));
        setStarredConversations(prev => prev.filter(c => c.uuid !== id));
        setSearch(prev => ({ ...prev, results: prev.results.filter(c => c.uuid !== id) }));
        if (removed && !isStarred(removed)) {
            setTotal(prev => Math.max(0, prev - 1));
        }
        if (activeConversationId === id) {
            newChat();
        }
    }, [listClient, findSummary, activeConversationId, newChat]);

    const searchConversations = useCallback((query: string) => {
        const trimmed = query.trim();
        const seq = ++searchSeq.current;
        if (!trimmed || !listClient) {
            setSearch(NO_SEARCH);
            return;
        }
        setSearch(prev => ({ query: trimmed, results: prev.query ? prev.results : [], isSearching: true }));
        listClient
            .getConversations(0, SEARCH_PAGE_SIZE, { query: trimmed })
            .then(page => {
                if (seq !== searchSeq.current) return;
                setSearch({ query: trimmed, results: keepMatches(page.items, trimmed), isSearching: false });
            })
            .catch(e => {
                if (seq !== searchSeq.current) return;
                console.error('[useConversations] conversation search failed:', e);
                setSearch({ query: trimmed, results: [], isSearching: false });
            });
    }, [listClient]);

    useEffect(() => {
        fetchConversations();
    }, [fetchConversations]);

    return {
        conversations,
        starredConversations,
        starringSupported,
        renamingSupported,
        isLoading,
        isLoadingMore,
        hasMore,
        activeConversationId,
        search,
        fetchConversations,
        loadMore,
        refreshQuietly,
        selectConversation,
        readConversation,
        newChat,
        deleteConversation,
        setStarred,
        renameConversation,
        searchConversations,
    };
}
