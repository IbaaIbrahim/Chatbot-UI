import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURN_SILENCE_LIMIT_MS, type TurnState } from '../common/runningTurn';
import { FIRST_CHECK_MS, LONGEST_CHECK_MS, TurnWatch } from './turnWatch';

/** What ends a followed turn that never says it ended — and what must not. */

const START = Date.parse('2026-12-26T07:47:18Z');

let state: TurnState | null;
let isAskingUser: boolean;
let readTurn: ReturnType<typeof vi.fn<() => Promise<TurnState | null>>>;
let onVerdict: ReturnType<typeof vi.fn<(verdict: string) => void>>;

const running = (overrides: Partial<TurnState> = {}): TurnState =>
    ({ isOver: false, waitsWithoutDeadline: false, lastActivityAt: START, ...overrides });

const watchTurn = () => new TurnWatch({
    lastActivityAt: START, readTurn, isAskingUser: () => isAskingUser, onVerdict,
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
    vi.useFakeTimers({ now: START });
    state = running();
    isAskingUser = false;
    readTurn = vi.fn(async () => state);
    onVerdict = vi.fn();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('TurnWatch', () => {
    it('settles once the history says the turn is over, and only looks after a silence', async () => {
        const watch = watchTurn();
        for (let elapsed = 0; elapsed < 60_000; elapsed += 5000) {
            await pass(5000);
            watch.heard(Date.now());
        }
        expect(readTurn).not.toHaveBeenCalled();

        state = running({ isOver: true });
        await pass(FIRST_CHECK_MS);
        expect(onVerdict.mock.calls).toEqual([['settled']]);

        await pass(TURN_SILENCE_LIMIT_MS);
        expect(readTurn).toHaveBeenCalledTimes(1);
        expect(onVerdict).toHaveBeenCalledTimes(1);
    });

    it('gives up on a row that goes on saying "processing" after its run was lost', async () => {
        watchTurn();
        await pass(TURN_SILENCE_LIMIT_MS);
        expect(onVerdict).not.toHaveBeenCalled();
        await pass(LONGEST_CHECK_MS);
        expect(onVerdict.mock.calls).toEqual([['stalled']]);
        // Asked less and less often: twenty minutes is not sixty questions.
        expect(readTurn.mock.calls.length).toBeLessThan(20);
    });

    it('takes a replayed frame for as old as it is, not for a sign of life', async () => {
        const watch = watchTurn();
        await pass(TURN_SILENCE_LIMIT_MS - 1000);
        watch.heard(START - 1000);
        await pass(FIRST_CHECK_MS);
        expect(onVerdict.mock.calls).toEqual([['stalled']]);
    });

    it('goes on while the row moves, though the stream says nothing', async () => {
        watchTurn();
        for (let hour = 0; hour < 3; hour += 1) {
            state = running({ lastActivityAt: Date.now() });
            await pass(60 * 60 * 1000);
        }
        expect(onVerdict).not.toHaveBeenCalled();
    });

    it('waits on the user for as long as they take, on an approval or on a question shown here', async () => {
        state = running({ waitsWithoutDeadline: true });
        watchTurn();
        await pass(TURN_SILENCE_LIMIT_MS * 3);
        expect(onVerdict).not.toHaveBeenCalled();

        state = running();
        isAskingUser = true;
        await pass(TURN_SILENCE_LIMIT_MS);
        expect(onVerdict).not.toHaveBeenCalled();

        isAskingUser = false;
        await pass(LONGEST_CHECK_MS);
        expect(onVerdict.mock.calls).toEqual([['stalled']]);
    });

    it('counts a history it cannot read as silence, not as an end', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        readTurn.mockRejectedValue(new Error('offline'));
        watchTurn();
        await pass(TURN_SILENCE_LIMIT_MS);
        expect(onVerdict).not.toHaveBeenCalled();
        await pass(LONGEST_CHECK_MS);
        expect(onVerdict.mock.calls).toEqual([['stalled']]);
    });

    it('says nothing once stopped, even with a look at the history under way', async () => {
        let answer: (value: TurnState) => void = () => {};
        readTurn.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
        const watch = watchTurn();
        await pass(FIRST_CHECK_MS);
        watch.stop();
        answer(running({ isOver: true }));
        await pass(TURN_SILENCE_LIMIT_MS * 2);
        expect(onVerdict).not.toHaveBeenCalled();
    });
});
