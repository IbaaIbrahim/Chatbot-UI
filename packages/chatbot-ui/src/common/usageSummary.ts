import type { MessageProps } from '../components/MessageBubble/MessageBubble';
import type { ChatSession, ContextFigures, TreeFigures, UsageFigures } from '../api/types';

/**
 * What the composer's consumption indicator shows: the latest turn's cost, the
 * conversation's running total, and where the last prompt sat against the
 * model's window.
 *
 * Derived from the messages rather than kept separately, because the messages
 * are already where the `usage` stream event and the history hydration put the
 * figures (see useStreamChat / useConversations). One source, two views.
 *
 * A turn's cost is everything the user's message caused: the chat's own run, *and*
 * the sessions it started, whose own cost their state says (`ChatSession`).
 */
export interface TurnUsageSummary {
    /** The turn's own run: its steps and tokens. `credits_charged` counts the sessions too. */
    turn: UsageFigures;
    /** The credits of the chat's own run: what `turn` is when it started no session. */
    ownCredits: number;
    /** The sessions the turn started, or null when it started none. */
    sessions: { count: number; credits: number } | null;
    /** Sum of every turn's credits in this conversation. */
    conversationCredits: number;
    /** How many turns contributed to that sum. */
    turns: number;
    context: ContextFigures | null;
    tree: TreeFigures | null;
    /** The orchestrator warned that the prompt reached 90% of the window. */
    contextPressure: boolean;
    /** Whether the turn the figures describe is still running. */
    live: boolean;
}

const NO_USAGE: UsageFigures = {
    steps: 0, input_tokens: 0, output_tokens: 0, credits_charged: 0, credits_waived: 0,
};

/**
 * One turn's cost. Credits take the counter the orchestrator reports for the
 * whole message when it reported one, because it also counts a session whose state
 * this page has not read, and never less than the sum.
 */
export function turnUsage(message: MessageProps, sessions: readonly ChatSession[] = []): Pick<
    TurnUsageSummary, 'turn' | 'ownCredits' | 'sessions'
> {
    const own = message.usage ?? NO_USAGE;
    const calls = new Set((message.steps ?? []).filter(step => step.type === 'session').map(step => step.id));
    const started = sessions.filter(session => calls.has(session.step_uuid));
    const sessionCredits = started.reduce((sum, session) => sum + session.credits_charged, 0);
    return {
        turn: { ...own, credits_charged: Math.max(message.tree?.credits_spent ?? 0, own.credits_charged + sessionCredits) },
        ownCredits: own.credits_charged,
        sessions: started.length > 0 ? { count: started.length, credits: sessionCredits } : null,
    };
}

export function summarizeUsage(
    messages: MessageProps[],
    live: boolean,
    sessions: readonly ChatSession[] = [],
): TurnUsageSummary | null {
    const metered = messages.filter(m => m.role === 'assistant' && m.usage);
    if (metered.length === 0) return null;
    const latest = metered[metered.length - 1];
    const lastWithContext = [...metered].reverse().find(m => m.context);
    const lastWithTree = [...metered].reverse().find(m => m.tree);
    return {
        ...turnUsage(latest, sessions),
        conversationCredits: metered.reduce((sum, m) => sum + turnUsage(m, sessions).turn.credits_charged, 0),
        turns: metered.length,
        context: lastWithContext?.context ?? null,
        tree: lastWithTree?.tree ?? null,
        contextPressure: Boolean(latest.contextPressure),
        live,
    };
}
