/**
 * Which of this browser's tabs runs a turn's client tools.
 *
 * The tab that sent the turn keeps its stream credential in `sessionStorage`,
 * and holding it is what makes a tab the turn's own. "Duplicate tab" copies
 * `sessionStorage`, so two tabs then hold it and each would run every client
 * tool the turn calls. A Web Lock settles it: the browser gives a name to one
 * page at a time and takes it back when the page goes, so a reload gets its own
 * turn back and a copy finds it taken.
 *
 * Without the API (a page served over plain HTTP) every claim succeeds, which is
 * how it was before.
 */

const LOCK_PREFIX = 'chatbot-ui.turn.';

/**
 * How long a claim waits for a lock another page holds. Long enough for a
 * reloading page to let go of its own; a duplicated tab waits it out once.
 */
const CLAIM_WAIT_MS = 2000;

/**
 * The turns this page holds, with what gives each back. By page, not by client:
 * a host that rebuilds its client mid-turn is still the same tab.
 */
const held = new Map<string, () => void>();

/** Take a turn for this page. `false`: another tab of this browser has it. */
export async function claimTurn(turnKey: string): Promise<boolean> {
    if (held.has(turnKey)) return true;
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!locks) return true;

    const wait = new AbortController();
    const timer = setTimeout(() => wait.abort(), CLAIM_WAIT_MS);
    return new Promise<boolean>(resolve => {
        locks.request(`${LOCK_PREFIX}${turnKey}`, { signal: wait.signal }, () => {
            clearTimeout(timer);
            resolve(true);
            // Held until this settles: `releaseTurn`, or the page going away.
            return new Promise<void>(release => held.set(turnKey, release));
        }).catch((error: unknown) => {
            clearTimeout(timer);
            // Our own abort means the wait ran out. Anything else is the
            // browser refusing locks here (a sandboxed frame), not another tab.
            resolve((error as { name?: string })?.name !== 'AbortError');
        });
    });
}

/** Give a turn back; one this page does not hold is left alone. */
export function releaseTurn(turnKey: string): void {
    held.get(turnKey)?.();
    held.delete(turnKey);
}
