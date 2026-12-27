/**
 * Whether a conversation's last turn is still running, read from its history.
 *
 * A tab that did not send the turn has nothing else to go by: the job's row
 * says `processing`, and the row can go on saying so after the run was lost. So
 * a status alone never means "running" here. It counts only while the turn also
 * shows signs of life, and {@link TURN_SILENCE_LIMIT_MS} says for how long
 * without one.
 *
 * Pure: the provider asks it what to follow when a conversation opens, and the
 * client asks it again while it follows (`TurnWatch`).
 */

import type { ConversationJob } from '../api/types';
import { isJobOver, openQuestionnairesOf, type PendingClientToolCall } from './pendingCalls';

/**
 * How long a turn may show no sign of life and still be taken for running.
 *
 * The platform's own horizon and a little more: it gives a suspended run an
 * hour (`run_suspended_deadline_s`) and looks for the lost ones every minute, so
 * a turn silent for longer is one the platform will not end either.
 */
export const TURN_SILENCE_LIMIT_MS = 65 * 60 * 1000;

/** A turn another tab started, as this one needs it to follow along. */
export interface FollowedTurn {
    /** The job that is answering the user; a handoff child when one took over. */
    jobUuid: string;
    /** The job row's `created_at`: nothing of the turn was published before it. */
    startedAt: string;
    /** The turn's last sign of life the history shows, in epoch milliseconds. */
    lastActivityAt: number;
    /**
     * The questionnaires it waits on. The stream that asked them is kept for a
     * day and the wait has no end, so past that only the history has them.
     */
    questionnaires: PendingClientToolCall[];
}

/** What the history says about one turn. */
export interface TurnState {
    isOver: boolean;
    /**
     * The run waits on the user, to decide on a call or to answer a
     * questionnaire, however long that takes. Waiting on another client tool
     * does not count: no user of this page can end that.
     */
    awaitsDecision: boolean;
    lastActivityAt: number;
}

const epochMs = (stamp: string | null | undefined): number => {
    const parsed = stamp ? Date.parse(stamp) : Number.NaN;
    return Number.isNaN(parsed) ? 0 : parsed;
};

/** The newest stamp on the job, its steps and every sub-agent under it. */
function lastActivityOf(job: ConversationJob): number {
    return Math.max(
        epochMs(job.created_at),
        epochMs(job.updated_at),
        ...job.steps.flatMap(step => [epochMs(step.started_at), epochMs(step.completed_at)]),
        ...(job.sub_agent_jobs ?? []).map(lastActivityOf),
    );
}

function awaitsDecision(job: ConversationJob): boolean {
    return (job.pending_approvals ?? []).length > 0
        || openQuestionnairesOf(job).length > 0
        || (job.sub_agent_jobs ?? []).some(awaitsDecision);
}

function stateOf(job: ConversationJob): TurnState {
    return {
        isOver: isJobOver(job),
        awaitsDecision: awaitsDecision(job),
        lastActivityAt: lastActivityOf(job),
    };
}

/** One turn's state, or `null` when the history does not list its job (yet). */
export function turnStateOf(jobs: ConversationJob[], jobUuid: string): TurnState | null {
    const job = jobs.find(candidate => candidate.uuid === jobUuid);
    return job ? stateOf(job) : null;
}

/** Whether the user has sent this conversation one message so far: its first turn is what names it. */
export function isFirstTurn(jobs: ConversationJob[]): boolean {
    return jobs.filter(job => !job.triggered_by_job_uuid).length === 1;
}

/**
 * The conversation's last turn, the only one still worth waiting on: an earlier
 * one that never ended was abandoned, and the user has moved on from it. A
 * delegated sub-agent the server lists at top level (its parent's step is not
 * stored yet) is no turn; its parent is.
 */
export function lastTurnOf(jobs: ConversationJob[]): ConversationJob | null {
    const turns = jobs.filter(job => !job.triggered_by_job_uuid || job.handoff);
    return turns[turns.length - 1] ?? null;
}

/** The turn to follow in a conversation this tab has just opened, or `null`. */
export function findTurnToFollow(jobs: ConversationJob[], now: number): FollowedTurn | null {
    const last = lastTurnOf(jobs);
    if (!last) return null;
    const state = stateOf(last);
    if (state.isOver) return null;
    if (!state.awaitsDecision && now - state.lastActivityAt > TURN_SILENCE_LIMIT_MS) return null;
    return {
        jobUuid: last.uuid,
        startedAt: last.created_at,
        lastActivityAt: state.lastActivityAt,
        questionnaires: openQuestionnairesOf(last),
    };
}
