/**
 * Decides when to stop following a turn whose stream has gone quiet.
 *
 * A followed turn normally ends with a frame, `end` or `error`. This covers the
 * turns that never send one to this tab: the run was lost, its stream expired,
 * or the platform closed it out where this conversation's stream does not carry
 * the news. Stream Edge cannot tell — a stream with nothing in it reads as open
 * and pings for ever — so after a silence the watch asks the history instead.
 *
 * Two verdicts, and a turn that has gone quiet always reaches one:
 * - `settled` — the history says the turn is over: read it again to show how.
 * - `stalled` — nothing has moved for {@link TURN_SILENCE_LIMIT_MS}: the run is
 *   lost, or as good as.
 *
 * A wait with no deadline has no limit here either: on the user, for an approval or
 * a questionnaire this page shows, and on a session the turn started.
 */

import { TURN_SILENCE_LIMIT_MS, type TurnState } from '../common/runningTurn';

/** The first look at the history after the stream goes quiet. */
export const FIRST_CHECK_MS = 20 * 1000;

/** Each look that changes nothing doubles the wait for the next, up to this. */
export const LONGEST_CHECK_MS = 5 * 60 * 1000;

export type TurnVerdict = 'settled' | 'stalled';

export interface TurnWatchOptions {
    /** The turn's last sign of life so far, in epoch milliseconds. */
    lastActivityAt: number;
    /** What the history says now; `null` when it does not list the turn. */
    readTurn: () => Promise<TurnState | null>;
    /** Whether this page is showing the user a question the turn waits on. */
    isAskingUser: () => boolean;
    /** Called once, and the watch is over. */
    onVerdict: (verdict: TurnVerdict) => void;
}

export class TurnWatch {
    private lastActivityAt: number;
    private checkDelay = FIRST_CHECK_MS;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private stopped = false;
    /** Counts frames, so a look at the history can tell one arrived meanwhile. */
    private heardCount = 0;

    constructor(private readonly options: TurnWatchOptions) {
        this.lastActivityAt = options.lastActivityAt;
        this.arm();
    }

    /** A frame of the turn arrived, published at `at` (epoch milliseconds). */
    heard(at: number): void {
        if (this.stopped) return;
        this.heardCount += 1;
        this.lastActivityAt = Math.max(this.lastActivityAt, at);
        this.checkDelay = FIRST_CHECK_MS;
        this.arm();
    }

    stop(): void {
        this.stopped = true;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
    }

    private arm(): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.check(), this.checkDelay);
    }

    private async check(): Promise<void> {
        const heardBefore = this.heardCount;
        let state: TurnState | null = null;
        try {
            state = await this.options.readTurn();
        } catch (error) {
            // Unknown is not over: the next look may get through, and the
            // silence is still being counted.
            console.warn('[TurnWatch] could not read the followed turn', error);
        }
        // A frame that arrived during the read has re-armed the timer already.
        if (this.stopped || this.heardCount !== heardBefore) return;

        if (state?.isOver) return this.conclude('settled');
        if (state) this.lastActivityAt = Math.max(this.lastActivityAt, state.lastActivityAt);

        const mayBeSilent = Boolean(state?.waitsWithoutDeadline) || this.options.isAskingUser();
        if (!mayBeSilent && Date.now() - this.lastActivityAt > TURN_SILENCE_LIMIT_MS) {
            return this.conclude('stalled');
        }
        this.checkDelay = Math.min(this.checkDelay * 2, LONGEST_CHECK_MS);
        this.arm();
    }

    private conclude(verdict: TurnVerdict): void {
        this.stop();
        this.options.onVerdict(verdict);
    }
}
