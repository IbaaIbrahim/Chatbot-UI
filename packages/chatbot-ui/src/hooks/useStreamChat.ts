import * as React from 'react';
import { StreamChatClient, StreamEvent, StreamOutcome } from '../api/StreamClient';
import { MessageProps, MessageStep, type LocalizedText } from '../components/MessageBubble/MessageBubble';
import { AttachedFile, PendingApproval, SendMessageOptions, UsageFigures, UsagePayload } from '../api/types';
import { turnUsage } from '../common/usageSummary';
import { resolveToolDisplayName } from '../common/toolConfig';
import { isLegacyHostRequest } from '../common/metaTools';
import { settledToolStatus } from '../api/toolOutput';
import { appendText, patchStep, setConfirmStatus } from './messageSteps';
import { resolveStorageAttachmentFileUrl } from '../common/attachmentUtils';
import { DEFAULT_LABELS, formatLabel, type ChatLabels } from '../common/labels';
import { createChatFormat, describeLabelledError } from '../common/i18n';
import { isCreditStop } from '../common/creditStop';
import { keepingIds } from '../common/shownTurns';
import type { FollowedTurn } from '../common/runningTurn';

export interface UseStreamChatOptions {
    client: StreamChatClient | null;
    onEvent?: (event: StreamEvent, assistantMessageId: string, updateMessage: (updater: (prev: string) => string) => void) => void;
    storageApiUrl?: string;
    /** Per-tool handlers and presentation, forwarded to MessageBubble. */
    tools?: MessageProps['tools'];
    /**
     * The labels in force, read when the hook writes into a message — an
     * error, a check-in, "Stopped." — so it is written in the chat's
     * language at that moment. The library's English without it.
     */
    getLabels?: () => ChatLabels;
    /** The locale numbers in such text are written for. */
    getLanguage?: () => string | undefined;
}

/**
 * Append a chunk of streamed text to the live assistant message.
 *
 * Streamed tokens are accumulated into a **`'text'` step on `m.steps`** rather
 * than into the message's top-level ``content`` field, so the step ordering in
 * a live stream matches the ordering the persisted history produces (see
 * ``mapSteps`` in useConversations.ts). Without this, text streamed *after* a
 * ``tool-call`` step would still render at the front of the bubble and only
 * reorder correctly after a reload.
 *
 * A new ``'text'`` step is created when there is no trailing ``'text'`` step to
 * extend (e.g. the previous step was a tool call), preserving true arrival
 * order. ``messageId``-unique ids keep React keys stable across appends.
 */
/** How many characters of a gated call's arguments to show the user. */
const MAX_APPROVAL_ARGS_CHARS = 400;

/**
 * The one method this hook needs from a client to settle an approval.
 *
 * Structurally typed rather than importing ``GatewayStreamClient``: the hook is
 * written against ``StreamChatClient``, and only the gateway client can answer a
 * gate. Narrowing to the single method keeps that optional without the hook
 * depending on the concrete class.
 */
type GatewayApprovalSubmitter = (
    approvalUuid: string,
    decision: 'approved' | 'denied',
    reason?: string,
    jobId?: string,
) => Promise<void>;

/**
 * Describe a held tool call for the confirmation card.
 *
 * The arguments are shown, not just the tool name, because they are the thing
 * being approved: "fetch a web page" is not a decision a user can make, while
 * "fetch `https://example.com/pricing`" is. Truncated rather than omitted when
 * long — an approval prompt that hides what it is asking about is worse than one
 * that is slightly clipped.
 */
export function describeApprovalRequest(
    toolSlug: string,
    toolInput: any,
    dispatchMode?: string,
    labels: Pick<
        ChatLabels,
        | 'approvalInApp' | 'approvalOnServer' | 'approvalInAppWith' | 'approvalOnServerWith'
        | 'approvalMessageTo' | 'approvalMessageToChat'
    > = DEFAULT_LABELS,
    /** What `{tool}` says: the tool's name as the chat shows it. Its slug without one. */
    toolName: string = toolSlug,
    /** The conversation a held message is for, which its arguments name only by an id. */
    toSession?: PendingApproval['to_session'],
): string {
    if (toSession) {
        const lead = toSession.title
            ? formatLabel(labels.approvalMessageTo, { title: toSession.title })
            : labels.approvalMessageToChat;
        return `${lead}\n${clip(String(toolInput?.message ?? ''))}`;
    }
    const inApp = dispatchMode === 'client';
    const entries = toolInput && typeof toolInput === 'object'
        ? Object.entries(toolInput as Record<string, any>)
        : [];
    if (entries.length === 0) {
        return formatLabel(inApp ? labels.approvalInApp : labels.approvalOnServer, { tool: toolName });
    }
    const rendered = entries
        .map(([key, value]) => {
            const shown = typeof value === 'string' ? value : JSON.stringify(value);
            return `${key}: ${shown}`;
        })
        .join('\n');
    return `${formatLabel(inApp ? labels.approvalInAppWith : labels.approvalOnServerWith, { tool: toolName })}\n${clip(rendered)}`;
}

/** What is asked about, as much of it as the card has room for. */
function clip(text: string): string {
    return text.length > MAX_APPROVAL_ARGS_CHARS ? `${text.slice(0, MAX_APPROVAL_ARGS_CHARS)}…` : text;
}

/**
 * Failures the caller cannot clear by trying again: entitlement, quota and
 * authorisation are configuration, not weather. Telling someone to retry a
 * `model_not_entitled` denial sends them round a loop that can never succeed.
 */
const NON_RETRYABLE_ERROR_PATTERNS: RegExp[] = [
    // The platform's own wording for a failure retrying cannot fix (its
    // provider_error messages): an administrator has to act, or the thread is
    // too long to continue.
    /contact your administrator/i,
    /start a new conversation/i,
    /not entitled/i,
    /no model available/i,
    /insufficient[\s_]credits/i,
    /credits[\s_]exhausted/i,
    /not permitted/i,
    /forbidden/i,
    /unauthor(?:is|iz)ed/i,
    /not allowed/i,
];

/**
 * Turn a stream failure into something worth reading.
 *
 * The gateway and archiver already send a precise reason down the stream — e.g.
 * "Requested model claude-opus-5-5 is not entitled for partner plan 4 or tenant
 * plan 1". That used to be replaced wholesale with "Something went wrong.
 * Please try again.", which threw away the only actionable detail and then gave
 * advice that was wrong for this class of error.
 */
/**
 * Shown when a turn is still running, as far as anyone can tell, but this page
 * can no longer watch it: the stream is out of reach, or it has carried nothing
 * for longer than a live run stays silent. Nothing has failed, which is why
 * this is not phrased as an error and why retrying is not suggested — if the
 * run is still going, its output will be in the transcript once it finishes.
 */
/**
 * Shown in place of the rest of an answer the user chose to stop: the label
 * `stoppedNotice`, in italics. This constant is its English.
 */
export const STOPPED_NOTICE = `_${DEFAULT_LABELS.stoppedNotice}_`;

/**
 * What "Continue" says to the agent when the run it would have reattached to has
 * actually ended.
 *
 * Phrased as an instruction rather than a question so the model resumes instead
 * of asking what the user meant, and kept short so it does not dominate the
 * context it is appended to.
 */
export const CONTINUE_PROMPT = DEFAULT_LABELS.continuePrompt;

/** The label `staleTurnNotice`'s English. */
export const STALE_TURN_NOTICE = DEFAULT_LABELS.staleTurnNotice;

/**
 * A stream failure as the transcript shows it: the label an error names when
 * it names one (a client's own failures, `labelledError`), else the server's
 * reason as it sent it — then, for a failure a retry may fix, the label
 * `errorTryAgain` on a line of its own.
 */
export function describeStreamError(
    error: Error | undefined,
    labels: ChatLabels = DEFAULT_LABELS,
    language?: string,
): string {
    const detail = describeLabelledError(error, labels, language) ?? error?.message?.trim();
    if (!detail) return labels.errorGeneric;
    if (isCreditStop(error)) return detail;
    const permanent = NON_RETRYABLE_ERROR_PATTERNS.some((pattern) => pattern.test(detail));
    return permanent ? detail : `${detail}\n\n${labels.errorTryAgain}`;
}

const englishLabels = () => DEFAULT_LABELS;
const noLanguage = () => undefined;

export const useStreamChat = ({
    client,
    onEvent,
    storageApiUrl,
    tools,
    getLabels = englishLabels,
    getLanguage = noLanguage,
}: UseStreamChatOptions) => {
    // Read through refs: a host passing new getters must not rebuild the stream handlers.
    const getLabelsRef = React.useRef(getLabels);
    getLabelsRef.current = getLabels;
    const getLanguageRef = React.useRef(getLanguage);
    getLanguageRef.current = getLanguage;
    const currentLabels = React.useCallback(() => getLabelsRef.current(), []);
    const currentLanguage = React.useCallback(() => getLanguageRef.current(), []);
    const [messages, setMessages] = React.useState<MessageProps[]>([]);
    const [isThinking, setIsThinking] = React.useState(false);
    // Kept apart from isThinking so a resumed turn can show an indicator without
    // being able to disable the composer. See resumeTurn.
    const [isResuming, setIsResuming] = React.useState(false);
    // Set the moment the user asks to stop, cleared when the turn actually ends.
    // The gap between the two is real — the run stops at its next step boundary,
    // not on the click — so the button has to be able to say "asked".
    const [isStopping, setIsStopping] = React.useState(false);
    // The same fact as `isStopping`, readable from the teardown closure. State
    // captured at render time would be stale exactly when it is needed — the
    // turn ends after the click, so the closure that reports the outcome was
    // created before the user asked.
    const stoppingRef = React.useRef(false);
    // The last thing the user sent, kept so a failed turn can be re-sent
    // verbatim. Not read from the transcript: a failed turn's user message is
    // still on screen, but recovering the exact attachments from rendered props
    // would be reconstructing what we already had.
    const lastSentRef = React.useRef<{ text: string; files?: AttachedFile[]; options?: SendMessageOptions } | null>(null);
    const assistantIdRef = React.useRef<string | null>(null);
    const currentUserMessageIdRef = React.useRef<string | null>(null);
    /**
     * Which job opened each approval gate.
     *
     * The orchestrator binds an approval to one job and drops a verdict claiming
     * another, so a gate is answered against the job its frame named. Kept here
     * from the moment the request arrives until the user answers.
     */
    const approvalJobRef = React.useRef(new Map<string, string>());
    /** Which resume is the current one, so a superseded one clears nothing. */
    const resumeSeq = React.useRef(0);
    // ``continueTurn`` is declared before ``resumeTurn`` and needs to call it.
    // A ref rather than reordering the file: the two are mutually referential in
    // spirit — a resume is one way of continuing — and a ref says that without
    // shuffling three hundred lines.
    const resumeTurnRef = React.useRef<
        ((conversationId: string, assistantMessageId: string) => Promise<void>) | null
    >(null);

    /**
     * Flip one ``confirm-request`` step to a settled state.
     *
     * Called from two places that must agree: optimistically when the user
     * clicks, and again when the server's ``approval_resolved`` event lands. The
     * second is idempotent with the first, which is the point — the click gives
     * immediate feedback and the event is what makes it true.
     *
     * ``messageId`` is optional because a decision can arrive after the run has
     * moved on to a later assistant message; searching every message is cheap
     * and avoids losing the update.
     */
    const setApprovalStatus = React.useCallback((
        messageId: string | null,
        approvalUuid: string,
        status: 'confirmed' | 'rejected',
    ) => {
        setMessages(prev =>
            prev.map(m => {
                if (!m.steps) return m;
                if (messageId && m.id !== messageId) return m;
                const steps = setConfirmStatus(m.steps, approvalUuid, status);
                return steps === m.steps ? m : { ...m, steps };
            })
        );
    }, []);

    const updateAssistantContent = React.useCallback((
        id: string,
        updater: (prev: string) => string,
        stepSequence?: string | number
    ) => {
        setMessages(prev =>
            prev.map(m => {
                if (m.id !== id) return m;

                const prevContent = m.content ?? '';
                const nextContent = updater(prevContent);
                if (nextContent === prevContent) return m;

                // Find or construct step sequence
                const seq = stepSequence !== undefined && stepSequence !== null && stepSequence !== ''
                    ? String(stepSequence)
                    : '';

                if (seq || (m.steps && m.steps.length > 0)) {
                    const steps = m.steps ?? [];
                    // If no explicit stepSequence is provided, we associate with a generic token step or the last step if it is a text step.
                    const stepId = seq ? `step-${seq}` : (steps.length > 0 && steps[steps.length - 1].type === 'text' ? steps[steps.length - 1].id : `step-token-${Date.now()}`);
                    const stepIndex = steps.findIndex(s => s.id === stepId);

                    let updatedSteps: MessageStep[];
                    if (stepIndex > -1) {
                        updatedSteps = [...steps];
                        updatedSteps[stepIndex] = {
                            ...updatedSteps[stepIndex],
                            content: nextContent.startsWith(prevContent)
                                ? (updatedSteps[stepIndex].content ?? '') + nextContent.slice(prevContent.length)
                                : nextContent,
                        };
                    } else {
                        const chunk = nextContent.startsWith(prevContent)
                            ? nextContent.slice(prevContent.length)
                            : nextContent;
                        updatedSteps = [
                            ...steps,
                            {
                                id: stepId,
                                type: 'text',
                                content: chunk,
                            }
                        ];
                    }
                    return {
                        ...m,
                        content: nextContent,
                        steps: updatedSteps,
                    };
                }

                return {
                    ...m,
                    content: nextContent,
                };
            })
        );
    }, []);

    /**
     * Build the stream handlers for one assistant bubble.
     *
     * Extracted from ``sendMessage`` because a resumed turn needs exactly the
     * same handling: a replay re-delivers the turn's frames verbatim, so the code
     * that interpreted them the first time is the code that must interpret them
     * again. Two paths sharing one implementation is also the only way they stay
     * in step — a second copy would drift on the first new event type.
     *
     * The per-turn state lives in the closure rather than in a ref, so two
     * bubbles can never share it.
     *
     * ``canRetry`` is false for a turn another tab sent: what "Retry" sends
     * again is what *this* tab sent last, which is not that turn.
     */
    const buildStreamHandlers = React.useCallback((assistantId: string, canRetry = true) => {
        // How many thinking blocks each step has already closed. A reasoning
        // model with tools thinks, calls a tool, and thinks again, so one step
        // can produce several blocks; keying only by step would merge them and
        // the second ``reasoning_complete`` would overwrite the first block's
        // text.
        const closedThinkingBlocks = new Map<string, number>();
        /**
         * The text of every thinking block already closed for a step.
         *
         * ``closedThinkingBlocks`` above is a *counter*, so the id it produces
         * changes every time a block closes — which is exactly what a second
         * ``reasoning_complete`` for the same block must not do. The orchestrator
         * can deliver that frame twice (a replay re-delivers the turn's frames
         * verbatim, and this file's other handlers are idempotent precisely
         * because of it), and the counter cannot tell a repeat from a genuine
         * second block: it minted a fresh id and the same deliberation rendered
         * twice, above one answer. A reload then showed one block, because
         * history is rebuilt from the single step the backend actually stored.
         *
         * Keyed by text because that is the only thing the duplicate frames
         * share — the frame carries no block identity of its own. A model that
         * genuinely thinks the same thing twice in one step therefore shows one
         * block, which is the better of the two wrong answers available here.
         */
        const closedThinkingTexts = new Map<string, Set<string>>();
        const thinkingStepKey = (event: any): string =>
            `${event.data?.job_uuid ?? 'self'}-step-${event.data?.step_sequence ?? '0'}`;
        const thinkingStepId = (event: any): string => {
            const key = thinkingStepKey(event);
            return `thinking-${key}-${closedThinkingBlocks.get(key) ?? 0}`;
        };
        /**
         * The id of the text step this reasoning produced, so a block that
         * arrives late can be put in front of it rather than below it.
         *
         * Mirrors the id ``updateAssistantContent`` mints for the same
         * ``step_sequence``. When the sequence is absent the answer's id is
         * generated and unpredictable, and this simply will not match, leaving
         * the append-at-the-end default.
         */
        const answerStepIdFor = (event: any): string => `step-${event.data?.step_sequence ?? '0'}`;

        const editSteps = (
            edit: (steps: MessageStep[]) => MessageStep[]
        ) => {
            setMessages(prev =>
                prev.map(m =>
                    m.id === assistantId ? { ...m, steps: edit(m.steps ?? []) } : m
                )
            );
        };

        // Fields on the turn's bubble itself (the usage footer, the pressure
        // flag) rather than on a step.
        const patchTurn = (
            patch: Partial<MessageProps> | ((message: MessageProps) => Partial<MessageProps>)
        ) => {
            setMessages(prev =>
                prev.map(m => {
                    if (m.id !== assistantId) return m;
                    return { ...m, ...(typeof patch === 'function' ? patch(m) : patch) };
                })
            );
        };

        // The turn's own job, from the first frame that names one. It is what a
        // host saves a file against (`MessageProps.jobUuid`, a block's `jobUuid`),
        // and a reload reads the same uuid from history — so it is recorded once,
        // as soon as it is known, rather than waiting for the turn to end.
        let turnJobUuid: string | null = null;
        const recordTurnJob = (event: any) => {
            const jobUuid = event?.data?.job_uuid;
            if (turnJobUuid || !jobUuid) return;
            turnJobUuid = String(jobUuid);
            patchTurn(m => (m.jobUuid ? {} : { jobUuid: turnJobUuid }));
        };

        // Text the chat writes into a step itself is kept as a function of the
        // language (`LocalizedText`), drawn again in the one in force each
        // render; the step's plain field holds it as written now.
        const writeNow = (text: LocalizedText): string => {
            const labels = currentLabels();
            return text({
                format: createChatFormat(labels, currentLanguage()),
                toolName: (slug, rawName) => resolveToolDisplayName(slug, tools, { labels, rawName }),
            });
        };

        // A check-in is answered through the same endpoint as an approval, so
        // it is rendered as the same card; this is what the card says.
        const describeCheckIn = (elapsedSeconds: number, credits?: number): LocalizedText => ({ format }) => {
            const duration = format.duration(elapsedSeconds);
            return credits !== undefined && credits > 0
                ? format.label(format.labels.checkInBodyWithCredits, {
                    duration,
                    credits: format.plural(format.labels.credits, credits),
                })
                : format.label(format.labels.checkInBody, { duration });
        };

        const handleEvent = (event: StreamEvent) => {
            recordTurnJob(event);

            // Handle attachment metadata events.
            if (event.type === 'attachments' && currentUserMessageIdRef.current && storageApiUrl) {
                const jobUuid = event.data?.job_uuid;
                let attachmentsJson = event.data?.attachments_json;
                if (typeof attachmentsJson === 'string') {
                    try { attachmentsJson = JSON.parse(attachmentsJson); } catch { attachmentsJson = []; }
                }
                if (jobUuid && Array.isArray(attachmentsJson) && attachmentsJson.length > 0) {
                    setMessages(prev =>
                        prev.map(m => {
                            if (m.id !== currentUserMessageIdRef.current) return m;
                            if (!m.attachments || m.attachments.length === 0) return m;
                            const updatedAttachments = m.attachments.map((att, idx) => {
                                const meta = attachmentsJson[idx];
                                if (!meta || !meta.attachment_uuid) return att;
                                return {
                                    ...att,
                                    id: meta.attachment_uuid,
                                    url: resolveStorageAttachmentFileUrl(storageApiUrl, jobUuid, meta.attachment_uuid),
                                    localUrl: undefined,
                                    contentType: meta.content_type || att.contentType,
                                    size: meta.size_bytes ?? att.size,
                                };
                            });
                            return { ...m, attachments: updatedAttachments };
                        })
                    );
                }
            }

            // Handle tool_request: add a running tool-call step, or the card of a
            // call that works through another session.
            if (event.type === 'tool_request') {
                const { step_uuid, tool_slug, tool_name, tool_input, dispatch_mode } = event.data?.payload ?? {};
                if (step_uuid && tool_slug) {
                    editSteps(steps => [...steps, {
                        id: step_uuid,
                        type: dispatch_mode === 'session' ? 'session' : 'tool-call',
                        // The platform's name, as sent: the name shown is
                        // worked out from the slug when the row is drawn.
                        toolName: tool_name || undefined,
                        toolSlug: tool_slug,
                        toolArgs: tool_input,
                        toolStatus: 'running',
                    }]);
                }
            }

            // Handle tool_result: update matching step to completed.
            if (event.type === 'tool_result') {
                const { step_uuid, tool_output, status } = event.data?.payload ?? {};
                if (step_uuid) {
                    editSteps(steps => patchStep(steps, step_uuid, {
                        // 'failed' too for a completed call whose body is an
                        // error (settledToolStatus): it is not a result.
                        toolStatus: (status === 'completed'
                            ? settledToolStatus('completed', tool_output)
                            : 'failed') as MessageStep['toolStatus'],
                        toolResult: tool_output,
                    }));
                }
            }

            // Handle client_tool_call: add a tool-call step. Most client tools
            // ack immediately (fire-and-forget preview), so they land as
            // 'completed'. Interactive tools that wait for user input (e.g.
            // ask_user_questions, whose form renders separately) stay 'running'
            // until the resume tool_result flips them to 'completed' — and so
            // does a call another tab runs, whose outcome only that result says.
            //
            // A host request from before ADR-024 (the reserved
            // ``__host_request`` slug) draws nothing, as it never did: the
            // platform sends none since, but a replay of an older turn may.
            if (event.type === 'client_tool_call' && !isLegacyHostRequest(event.data?.payload?.tool_slug)) {
                const { step_uuid, tool_slug, tool_name, tool_input } = event.data?.payload ?? {};
                console.debug('[useStreamChat] client_tool_call', { step_uuid, tool_slug, tool_input, hasHandler: Boolean(tools?.[tool_slug ?? '']) });
                if (step_uuid && tool_slug) {
                    const isPending = tool_slug === 'ask_user_questions' || Boolean(event.data?.runs_elsewhere);
                    editSteps(steps => [...steps, {
                        id: step_uuid,
                        type: 'tool-call',
                        toolName: tool_name || undefined,
                        toolSlug: tool_slug,
                        toolArgs: tool_input,
                        toolStatus: isPending ? 'running' : 'completed',
                        ...(isPending ? {} : { toolResult: { status: 'previewed' } }),
                    }]);
                }
            }

            // Handle approval_request: the orchestrator is holding a tool
            // call and will not dispatch it until the user answers (ADR-006).
            // Rendered as a 'confirm-request' step whose toolCallId is the
            // approval_uuid, which is what submitApproval needs back.
            if (event.type === 'approval_request') {
                const { approval_uuid, tool_slug, tool_name, tool_input, dispatch_mode, to_session } =
                    event.data?.payload ?? {};
                if (approval_uuid && tool_slug) {
                    const owningJob = event.data?.job_uuid;
                    if (owningJob) {
                        approvalJobRef.current.set(approval_uuid, String(owningJob));
                    }
                    // The card's title is the tool's name, worked out when
                    // drawn; its words follow the language in force.
                    const describe: LocalizedText = ({ format, toolName }) => describeApprovalRequest(
                        tool_slug, tool_input, dispatch_mode, format.labels, toolName(tool_slug, tool_name || undefined),
                        to_session,
                    );
                    editSteps(steps => [...steps, {
                        id: approval_uuid,
                        type: 'confirm-request',
                        toolCallId: approval_uuid,
                        toolName: tool_name || undefined,
                        toolSlug: tool_slug,
                        confirmDescription: writeNow(describe),
                        localizedConfirmDescription: describe,
                        confirmStatus: 'pending',
                    }]);
                }
            }

            // Handle approval_resolved: authoritative confirmation of how a
            // gate was settled. Not redundant with the local button press —
            // a second tab watching this run never saw that press, and a
            // reload mid-decision has only this event to rebuild from.
            if (event.type === 'approval_resolved') {
                const { approval_uuid, decision } = event.data?.payload ?? {};
                if (approval_uuid) {
                    setApprovalStatus(
                        assistantId,
                        approval_uuid,
                        decision === 'approved' ? 'confirmed' : 'rejected'
                    );
                }
            }

            // What the step that just settled cost, and where the run stands.
            // Cumulative figures are replaced, never summed: the orchestrator
            // sends snapshots so a replayed event is idempotent.
            if (event.type === 'usage') {
                const payload = event.data?.payload as UsagePayload | undefined;
                if (payload?.run) {
                    patchTurn({ usage: payload.run, context: payload.context, tree: payload.tree });
                }
                return;
            }

            // The run's final totals ride on the terminal events, so a client
            // that missed a usage frame still ends with the right number.
            if (event.type === 'end' || event.type === 'error') {
                const usage = event.data?.payload?.usage as UsageFigures | undefined;
                if (usage) patchTurn({ usage });
            }

            // The orchestrator paused between steps to ask whether the run
            // should continue (ADR-010's check-in). Answered through the same
            // endpoint as an approval, with the check-in uuid as the approval
            // uuid, so it is rendered as the same card and routed the same way.
            if (event.type === 'check_in_request') {
                const { check_in_uuid, elapsed_seconds } = event.data?.payload ?? {};
                if (check_in_uuid) {
                    const owningJob = event.data?.job_uuid;
                    if (owningJob) {
                        approvalJobRef.current.set(check_in_uuid, String(owningJob));
                    }
                    setMessages(prev => prev.map(m => {
                        if (m.id !== assistantId) return m;
                        const title: LocalizedText = ({ format }) => format.labels.checkInTitle;
                        const body = describeCheckIn(
                            Number(elapsed_seconds ?? 0),
                            turnUsage(m).turn.credits_charged,
                        );
                        const step: MessageStep = {
                            id: check_in_uuid,
                            type: 'confirm-request',
                            toolCallId: check_in_uuid,
                            toolName: 'continue_working',
                            confirmLabel: writeNow(title),
                            confirmDescription: writeNow(body),
                            localizedConfirmLabel: title,
                            localizedConfirmDescription: body,
                            confirmStatus: 'pending',
                        };
                        return { ...m, steps: [...(m.steps ?? []), step] };
                    }));
                }
                return;
            }

            if (event.type === 'check_in_resolved') {
                const { check_in_uuid, decision } = event.data?.payload ?? {};
                if (check_in_uuid) {
                    setApprovalStatus(
                        assistantId,
                        check_in_uuid,
                        decision === 'approved' ? 'confirmed' : 'rejected'
                    );
                }
                return;
            }

            // The last prompt reached 90% of the model's window. Not an error
            // and not a wait: the run goes on, and the footer turns amber.
            if (event.type === 'context_pressure') {
                patchTurn({ contextPressure: true });
                return;
            }

            // This message has spent its credit ceiling: it may start no session
            // from here on. The user is told once; the model is not.
            if (event.type === 'tree_ceiling_reached') {
                const { credits_spent, max_tree_credits } = event.data?.payload ?? {};
                patchTurn({
                    tree: {
                        credits_spent: Number(credits_spent ?? 0),
                        max_tree_credits: max_tree_credits ?? null,
                        ceiling_reached: true,
                    },
                });
                return;
            }

            // A reasoning model's thinking, into its own collapsible block.
            // Handled before the generic chunk path below because the text is
            // NOT the answer: appending it to the bubble's content would put
            // the model's deliberation in its reply.
            if (event.type === 'reasoning' || event.type === 'reasoning_complete') {
                const text: string = event.data?.payload?.text ?? '';
                const stepId = thinkingStepId(event);
                const answerStepId = answerStepIdFor(event);
                if (event.type === 'reasoning') {
                    if (text) {
                        editSteps(steps => appendText(steps, text, stepId, 'thinking', answerStepId));
                    }
                } else {
                    const key = thinkingStepKey(event);
                    let closed = closedThinkingTexts.get(key);
                    if (!closed) {
                        closed = new Set<string>();
                        closedThinkingTexts.set(key, closed);
                    }
                    // Only non-empty text is deduplicated: an empty
                    // ``reasoning_complete`` is the frame that closes a block
                    // built from deltas, and it has to be allowed through to
                    // mark it finished.
                    if (text && closed.has(text)) return;
                    editSteps(steps => {
                        // Create-then-patch so a client that connected
                        // mid-block — a reconnect, or a second tab — still
                        // gets the whole block from this one frame, having
                        // seen none of the deltas.
                        const withBlock = appendText(steps, '', stepId, 'thinking', answerStepId);
                        return patchStep(withBlock, stepId, { content: text, isFinished: true });
                    });
                    if (text) closed.add(text);
                    // The next delta on this step opens a fresh block.
                    closedThinkingBlocks.set(
                        key, (closedThinkingBlocks.get(key) ?? 0) + 1
                    );
                }
                return;
            }

            if (onEvent) {
                onEvent(event, assistantId, (updater) => updateAssistantContent(assistantId, updater, event.data?.step_sequence));
                return;
            }
            const chunk: string =
                event.data?.content ??
                event.data?.delta ??
                event.data?.text ??
                (typeof event.data === 'string' ? event.data : '');
            if (chunk) updateAssistantContent(assistantId, (prev) => prev + chunk, event.data?.step_sequence);
        };

        /**
         * Report a stream failure inside the bubble.
         *
         * Teardown is deliberately not done here: the send path clears its state
         * in a ``finally`` that also covers the abort paths this is never called
         * on, and the resume path has its own flag to clear.
         */
        const handleError = (error: Error) => {
            console.error('[useStreamChat] stream error:', error);
            // Its own block, with a button. Appending the failure to the answer
            // as prose was the previous behaviour and it had two problems: the
            // apology read as part of the reply, and there was nothing to press.
            //
            // Which button depends on what the turn already produced, which only
            // the message state knows — so it is decided here: a turn that has
            // said something can be *continued*, one that has not can only be
            // *retried*. Offering the wrong one either discards a partial answer
            // or silently starts a second billable turn.
            setMessages(prev => prev.map(m => {
                if (m.id !== assistantId) return m;
                const steps = m.steps ?? [];
                const producedSomething = Boolean(m.content?.trim()) || steps.length > 0;
                return {
                    ...m,
                    steps: [
                        ...steps,
                        {
                            id: `${assistantId}-error`,
                            type: 'error' as const,
                            content: describeStreamError(error, currentLabels(), currentLanguage()),
                            localizedContent: ({ format }) => describeStreamError(error, format.labels, format.locale),
                            recovery: producedSomething
                                ? ('continue' as const)
                                : canRetry ? ('retry' as const) : null,
                            awaitsCredits: isCreditStop(error),
                        },
                    ],
                };
            }));
        };

        return { handleEvent, handleError };
    }, [onEvent, tools, setApprovalStatus, storageApiUrl, updateAssistantContent, currentLabels, currentLanguage]);

    const sendMessage = React.useCallback(async (
        text: string,
        attachedFiles?: AttachedFile[],
        options?: SendMessageOptions,
    ) => {
        const hasText = Boolean(text && text.trim());
        const hasFiles = Boolean(attachedFiles && attachedFiles.length > 0);
        if (!client || (!hasText && !hasFiles) || isThinking) return;

        const userId = `user-${Date.now()}`;
        const assistantId = `assistant-${Date.now() + 1}`;
        assistantIdRef.current = assistantId;
        currentUserMessageIdRef.current = userId;

        const fileIds = attachedFiles?.map(f => f.file_id).filter(Boolean);
        const attachments = attachedFiles?.map(f => ({
            id: f.file_id,
            type: (f.content_type?.startsWith('image/') ? 'image' : 'file') as 'image' | 'file',
            url: f.url || f.localBlobUrl || '',
            name: f.filename,
            size: f.size_bytes,
            contentType: f.content_type ?? undefined,
            localUrl: f.localBlobUrl ?? undefined,
        }));

        const invokedSkill = options?.invokedSkill?.trim() || null;
        setMessages(prev => [
            ...prev,
            { id: userId, role: 'user', content: text, attachments, invokedSkill },
            { id: assistantId, role: 'assistant', content: '', tools },
        ]);
        setIsThinking(true);

        lastSentRef.current = { text, files: attachedFiles, options };
        const handlers = buildStreamHandlers(assistantId);

        try {
            await client.sendMessage(
                text,
                handlers.handleEvent,
                () => undefined,
                handlers.handleError,
                fileIds,
                invokedSkill ? { invokedSkill } : undefined,
            );
        } finally {
            // Say so, rather than letting the answer just stop. A cancelled turn
            // and a finished one look identical in the transcript otherwise, and
            // the user who pressed stop is the one person entitled to know which
            // happened. The steps that ran are kept: they ran, and they were
            // charged for.
            if (stoppingRef.current) {
                updateAssistantContent(assistantId, (prev) =>
                    (prev ? prev + '\n\n' : '') + `_${currentLabels().stoppedNotice.trim()}_`
                );
            }
            stoppingRef.current = false;
            // In a finally, not in onComplete/onError, because the abort paths
            // call neither: an aborted reader used to leave ``isThinking`` true
            // for good, and ``sendMessage`` early-returns while it is, so one
            // superseded turn permanently disabled sending.
            setIsThinking(false);
            setIsStopping(false);
            assistantIdRef.current = null;
            currentUserMessageIdRef.current = null;
        }
    }, [client, isThinking, buildStreamHandlers, tools, updateAssistantContent, currentLabels]);

    /**
     * Show a turn that is already running, from the replay of its stream.
     *
     * ``read`` opens the stream: this tab's own turn re-opened
     * ({@link resumeTurn}), or another's followed ({@link followTurn}).
     * ``readAgain`` replaces the transcript from history, for a turn that is
     * over without its stream having said how.
     *
     * ``assistantMessageId`` is the bubble the history read already rendered for
     * that turn, and this **clears** it rather than appending to it. Both halves
     * of that are deliberate:
     *
     * * Clearing, because the replay starts at the turn's own boundary and
     *   re-delivers every frame of it. Keeping the history-built steps would
     *   duplicate everything the archiver has already persisted — and still not
     *   recover the part that matters, since the tokens of the step that was in
     *   flight at reload time exist only on the stream: that step's persisted
     *   payload is empty until it completes.
     * * Writing into that id, because the persisted steps and the streamed ones
     *   are keyed differently (the database's step uuid versus the step's
     *   sequence), so the two cannot be interleaved into one bubble at all.
     *
     * ``isResuming`` is separate from ``isThinking`` on purpose. ``isThinking``
     * gates the composer and ``sendMessage``'s own re-entry guard, so reusing it
     * would let a resumed turn lock the only input in the UI — and with one flag
     * the send teardown and this setup would overwrite each other.
     */
    const watchTurn = React.useCallback(async (
        assistantMessageId: string,
        read: (
            onEvent: (event: StreamEvent) => void,
            onError: (error: Error) => void,
        ) => Promise<StreamOutcome>,
        { canRetry, readAgain }: { canRetry: boolean; readAgain?: () => Promise<void> },
    ) => {
        // A turn that reloaded before producing anything has no bubble at all —
        // jobsToMessageProps omits an assistant message with no text and no
        // steps — so make sure there is somewhere for the replay to land.
        // An existing bubble is left exactly as the history read
        // rendered it.
        setMessages(prev => prev.some(m => m.id === assistantMessageId)
            ? prev
            : [
                ...prev,
                {
                    id: assistantMessageId,
                    role: 'assistant' as const,
                    content: '',
                    steps: [],
                    tools,
                },
            ]);

        assistantIdRef.current = assistantMessageId;
        // The replayed attachments frame is correctly a no-op: this turn's
        // attachment metadata is already in the history-built user message.
        currentUserMessageIdRef.current = null;

        const handlers = buildStreamHandlers(assistantMessageId, canRetry);

        // Blank the bubble on the first frame, not before it.
        //
        // Clearing is still required — the replay re-delivers every frame of the
        // turn, so keeping the history-built steps beside them would show
        // everything twice, and the two cannot be merged because the persisted
        // steps and the streamed ones are keyed differently. But doing it up
        // front meant an expired, stalled or superseded resume erased a
        // transcript it then had nothing to replace with. Deferring it to the
        // first frame makes the erasure conditional on the replay actually
        // arriving. A first frame that ``continues_history`` is no replay: the
        // stream was deleted while the turn waited on the user, and the
        // history-built steps are all there is of what came before.
        let cleared = false;
        const clearOnFirstFrame = (event: StreamEvent) => {
            if (!cleared && !event.data?.continues_history) {
                setMessages(prev => prev.map(m =>
                    m.id === assistantMessageId
                        ? { ...m, content: '', steps: [] }
                        : m
                ));
            }
            cleared = true;
            handlers.handleEvent(event);
        };

        const seq = ++resumeSeq.current;
        setIsResuming(true);
        try {
            const outcome = await read(clearOnFirstFrame, handlers.handleError);
            if (outcome === 'settled') {
                // Inside the busy state, so the composer cannot send into a
                // transcript that is about to be replaced.
                await readAgain?.();
            } else if (outcome === 'expired' || outcome === 'stalled') {
                // Not describeStreamError: nothing failed. The turn is still
                // running on the server, this page just can no longer watch it.
                updateAssistantContent(assistantMessageId, (prev) =>
                    (prev ? prev + '\n\n' : '') + currentLabels().staleTurnNotice
                );
            }
        } finally {
            // Only if this is still the current resume: a superseded one
            // finishing later must not clear the indicator that belongs to the
            // resume that replaced it.
            if (seq === resumeSeq.current) {
                // The user stopped it from here: say so, as the send path does,
                // and do not leave the flag for the next turn to report.
                if (stoppingRef.current) {
                    updateAssistantContent(assistantMessageId, (prev) =>
                        (prev ? prev + '\n\n' : '') + `_${currentLabels().stoppedNotice.trim()}_`
                    );
                }
                stoppingRef.current = false;
                setIsResuming(false);
                setIsStopping(false);
                assistantIdRef.current = null;
            }
        }
    }, [
        buildStreamHandlers, tools,
        updateAssistantContent, currentLabels,
    ]);

    /** Re-attach to a turn this tab sent, after a reload or a switch away. */
    const resumeTurn = React.useCallback(async (
        conversationId: string,
        assistantMessageId: string,
        readAgain?: () => Promise<void>,
    ) => {
        if (!client?.resumeStream || !client.hasLiveTurn?.(conversationId)) return;
        await watchTurn(
            assistantMessageId,
            (onStreamEvent, onError) => client.resumeStream!(conversationId, onStreamEvent, onError),
            { canRetry: true, readAgain },
        );
    }, [client, watchTurn]);

    /** Follow a turn another tab, browser or device sent. */
    const followTurn = React.useCallback(async (
        conversationId: string,
        turn: FollowedTurn,
        readAgain?: () => Promise<void>,
    ) => {
        if (!client?.followStream) return;
        await watchTurn(
            `${turn.jobUuid}-assistant`,
            (onStreamEvent, onError) => client.followStream!(conversationId, turn, onStreamEvent, onError),
            { canRetry: false, readAgain },
        );
    }, [client, watchTurn]);

    /**
     * Ask the server to stop the turn in progress.
     *
     * Deliberately does **not** abort the stream. The reader is what delivers
     * the cancellation: the run stops at its next step boundary and writes a
     * terminal event, and reading that event is what settles the transcript
     * instead of leaving it frozen mid-answer. Aborting locally would also hide
     * the fact that the run keeps going and keeps being charged until the server
     * acts.
     *
     * A client with no `cancelTurn` cannot stop anything server-side, so nothing
     * pretends otherwise — the flag is left alone and the button stays as it was.
     */
    const stopTurn = React.useCallback(async () => {
        if (!client?.cancelTurn) {
            console.warn('[useStreamChat] this client cannot cancel a run');
            return;
        }
        stoppingRef.current = true;
        setIsStopping(true);
        try {
            await client.cancelTurn();
        } catch (error) {
            console.error('[useStreamChat] cancelling the turn failed', error);
            // Put the button back: the run is still going and the user must be
            // able to ask again.
            stoppingRef.current = false;
            setIsStopping(false);
        }
    }, [client]);

    /**
     * Re-send the turn that failed.
     *
     * For a failure that produced nothing — refused at admission, rate limited
     * past its retry, a stream that never opened. The failed pair is dropped
     * first so the transcript does not show the same prompt twice.
     */
    const retryTurn = React.useCallback(async () => {
        const last = lastSentRef.current;
        if (!last) return;
        setMessages(prev => {
            // Drop the trailing assistant bubble carrying the error, and the
            // user message it answered: sendMessage appends both again.
            const cut = [...prev];
            while (cut.length && cut[cut.length - 1].role === 'assistant') cut.pop();
            if (cut.length && cut[cut.length - 1].role === 'user') cut.pop();
            return cut;
        });
        await sendMessage(last.text, last.files, last.options);
    }, [sendMessage]);

    /**
     * Pick up a turn that produced output and then stopped.
     *
     * Two different situations, and telling them apart is the point. If the run
     * is still going and only the *connection* broke, this reattaches and costs
     * nothing. If the run itself ended, the only way forward is a new turn — so
     * it asks the agent to carry on, which is a fresh billable turn and is
     * labelled as such by the button that offers it.
     */
    const continueTurn = React.useCallback(async () => {
        const conversationId = (client as { getConversationId?: () => string | null })
            ?.getConversationId?.() ?? null;
        const canReattach = Boolean(
            conversationId && client?.hasLiveTurn?.(conversationId)
        );
        if (conversationId && canReattach) {
            const jobId = (client as { getLiveJobId?: (id: string) => string | null })
                .getLiveJobId?.(conversationId);
            if (jobId) {
                await resumeTurnRef.current?.(conversationId, `${jobId}-assistant`);
                return;
            }
        }
        await sendMessage(currentLabels().continuePrompt);
    }, [client, sendMessage, currentLabels]);

    resumeTurnRef.current = resumeTurn;

    /**
     * Replace the transcript with a thread loaded from history.
     *
     * ``approvalJobs`` maps each still-open gate in that thread to the job it
     * must be answered against. Without it a recovered approval card would post
     * its verdict at the session's current job, which for a reloaded thread is
     * no job at all: the button would appear to work and change nothing.
     */
    const loadConversation = React.useCallback((
        messages: MessageProps[],
        approvalJobs?: Map<string, string>,
    ) => {
        setMessages(shown => keepingIds(messages, shown));
        setIsThinking(false);
        assistantIdRef.current = null;
        currentUserMessageIdRef.current = null;
        // The gates recorded here belong to the thread being replaced. Keeping
        // them would grow the map for the life of the mount with entries no
        // rendered step can ever refer to again.
        approvalJobRef.current.clear();
        if (approvalJobs) {
            for (const [approvalUuid, jobUuid] of approvalJobs) {
                approvalJobRef.current.set(approvalUuid, jobUuid);
            }
        }
    }, []);

    const reset = React.useCallback(() => {
        setMessages([]);
        setIsThinking(false);
        // Also the escape hatch: if a resumed turn is following a run that has
        // stopped answering, "new chat" is what gives the user their composer
        // back.
        setIsResuming(false);
        setIsStopping(false);
        stoppingRef.current = false;
        resumeSeq.current += 1;
        assistantIdRef.current = null;
        currentUserMessageIdRef.current = null;
        approvalJobRef.current.clear();
        client?.reset?.();
    }, [client]);

    /**
     * Answer an approval-gated tool call (ADR-006).
     *
     * The optimistic flip comes first so the buttons stop being clickable
     * immediately — the run is suspended on this decision, and a double-click
     * would publish two verdicts for one gate. On failure the step is put back
     * to ``pending``: the orchestrator is still waiting, so leaving the card
     * settled would strand the run with no way to answer it.
     */
    const resolveApproval = React.useCallback(async (
        approvalUuid: string,
        decision: 'approved' | 'denied',
    ) => {
        if (!client || !('submitApproval' in client)) {
            console.warn(
                '[useStreamChat] no client able to submit approvals; ignoring decision'
            );
            return;
        }
        setApprovalStatus(null, approvalUuid, decision === 'approved' ? 'confirmed' : 'rejected');
        try {
            await (client as { submitApproval: GatewayApprovalSubmitter })
                .submitApproval(
                    approvalUuid,
                    decision,
                    undefined,
                    approvalJobRef.current.get(approvalUuid),
                );
        } catch (error) {
            console.error('[useStreamChat] submitting the approval failed', error);
            setMessages(prev =>
                prev.map(m => (m.steps
                    ? { ...m, steps: setConfirmStatus(m.steps, approvalUuid, 'pending') }
                    : m))
            );
        }
    }, [client, setApprovalStatus]);

    const confirmApproval = React.useCallback(
        (approvalUuid: string) => { void resolveApproval(approvalUuid, 'approved'); },
        [resolveApproval]
    );

    const rejectApproval = React.useCallback(
        (approvalUuid: string) => { void resolveApproval(approvalUuid, 'denied'); },
        [resolveApproval]
    );

    return {
        messages,
        isThinking,
        isResuming,
        isStopping,
        sendMessage,
        resumeTurn,
        followTurn,
        retryTurn,
        continueTurn,
        stopTurn,
        loadConversation,
        reset,
        confirmApproval,
        rejectApproval,
    };
};
