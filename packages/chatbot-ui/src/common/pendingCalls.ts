/**
 * The calls a conversation's history shows still waiting for an answer.
 *
 * Since 2026-12-10 the platform records a call that waits on the user, on the
 * application or on a server's task as a step whose status is `waiting`, and
 * `waiting_for` says for what. Such a wait has no deadline: the run goes on when
 * the answer comes, days later too.
 *
 * Pure: the history's mapping, the rule for which turn to follow and the
 * provider all ask the same questions of it.
 */

import type { ConversationJob, ConversationStep } from '../api/types';
import { isLegacyHostRequest } from './metaTools';

/**
 * The one client tool any tab may answer: it asks the person a question and
 * touches nothing else, so it may be on two screens. The gateway takes the first
 * answer and refuses the second. Every other client tool acts on the host
 * application, and only the tab that sent the message runs those.
 */
export const QUESTIONNAIRE_TOOL_SLUG = 'ask_user_questions';

/** The statuses a job never leaves (`JobStatus` on the platform). */
const OVER_STATUSES: ReadonlySet<string> = new Set(['completed', 'failed', 'cancelled', 'expired']);

export const isJobOver = (job: ConversationJob): boolean => OVER_STATUSES.has(job.status);

/** A client tool call the application still owes an answer for. */
export interface PendingClientToolCall {
    /** The job to POST the answer to. A sub-agent's call belongs to the child. */
    jobUuid: string;
    /** The orchestrator's correlation key for the call. */
    stepUuid: string;
    toolSlug: string;
    /** The arguments the agent called it with — for a questionnaire, the questions. */
    toolInput: any;
}

/**
 * Waiting on the application's answer. Not every waiting `client` step is: one
 * held for the user's approval has not been handed to the application yet.
 */
const waitsForAnswer = (step: ConversationStep): boolean =>
    step.status === 'waiting' && step.waiting_for === 'client_tool';

/** As above, or `running`: how such a call was recorded before 2026-12-10. */
const isUnanswered = (step: ConversationStep): boolean =>
    step.status === 'running' || waitsForAnswer(step);

/** A job that is over waits for nothing, and nor does a sub-agent under it. */
function clientCallsOf(job: ConversationJob, matches: (step: ConversationStep) => boolean): PendingClientToolCall[] {
    if (isJobOver(job)) return [];
    const own = job.steps
        .filter(step => step.step_type === 'tool_call'
            && step.dispatch_mode === 'client'
            // A host request from before ADR-024 was never the transcript's to answer.
            && !isLegacyHostRequest(step.tool_slug)
            && matches(step))
        .map(step => ({
            jobUuid: job.uuid,
            stepUuid: step.uuid,
            toolSlug: step.tool_slug ?? '',
            toolInput: step.tool_input,
        }));
    return [...own, ...(job.sub_agent_jobs ?? []).flatMap(child => clientCallsOf(child, matches))];
}

/**
 * Every client tool call in this thread that is still waiting on an answer.
 *
 * The transcript carries all an answer needs: the arguments in `tool_input`, and
 * the correlation key as the step's own uuid. A sub-agent's call reports the
 * **child's** uuid as `jobUuid`, because the orchestrator binds a step to the job
 * that dispatched it and drops an answer claiming any other.
 *
 * A call listed here may be running in the tab that sent the message right now.
 * Running it again from the history would act twice on the host application;
 * only a questionnaire ({@link QUESTIONNAIRE_TOOL_SLUG}) is safe to answer from
 * any tab.
 */
export function findPendingClientToolCalls(jobs: ConversationJob[]): PendingClientToolCall[] {
    return jobs.flatMap(job => clientCallsOf(job, isUnanswered));
}

/** Whether any turn in this thread is waiting on a client tool call. */
export function hasPendingClientToolCall(jobs: ConversationJob[]): boolean {
    return findPendingClientToolCalls(jobs).length > 0;
}

export const isQuestionnaire = (call: PendingClientToolCall): boolean => call.toolSlug === QUESTIONNAIRE_TOOL_SLUG;

/**
 * The questionnaires this turn waits on for as long as the user takes. One
 * recorded as `running` is not among them: its run had an hour.
 */
export function openQuestionnairesOf(job: ConversationJob): PendingClientToolCall[] {
    return clientCallsOf(job, waitsForAnswer).filter(isQuestionnaire);
}
