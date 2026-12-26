import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * One tab per turn, by Web Lock. A page is a fresh copy of the module; the lock
 * manager is the browser's, shared by all of them.
 */

class LockManagerDouble {
    private holders = new Map<string, Promise<unknown>>();

    async request(name: string, { signal }: { signal: AbortSignal }, hold: () => Promise<unknown>): Promise<unknown> {
        while (this.holders.has(name)) {
            await Promise.race([
                this.holders.get(name),
                new Promise((_, reject) => {
                    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
                }),
            ]);
        }
        const holding = hold().finally(() => this.holders.delete(name));
        this.holders.set(name, holding);
        return holding;
    }
}

async function openPage() {
    vi.resetModules();
    return import('./turnOwnership');
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('claimTurn', () => {
    it('gives a turn to one page, and to the next once it is let go', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('navigator', { locks: new LockManagerDouble() });
        const sender = await openPage();
        const copy = await openPage();

        expect(await sender.claimTurn('turn')).toBe(true);
        // The same page again, a client rebuilt in it for one, still has it.
        expect(await sender.claimTurn('turn')).toBe(true);

        const refused = copy.claimTurn('turn');
        await vi.advanceTimersByTimeAsync(2000);
        expect(await refused).toBe(false);
        expect(await copy.claimTurn('another turn')).toBe(true);

        // A reload: the page that had it goes while the new one is asking.
        const reloaded = (await openPage()).claimTurn('turn');
        await vi.advanceTimersByTimeAsync(300);
        sender.releaseTurn('turn');
        await vi.advanceTimersByTimeAsync(0);
        expect(await reloaded).toBe(true);
    });

    it('grants every claim where the browser has no locks, or refuses them', async () => {
        vi.stubGlobal('navigator', {});
        const plainHttp = await openPage();
        expect(await plainHttp.claimTurn('turn')).toBe(true);
        plainHttp.releaseTurn('turn');

        const refusing = { request: () => Promise.reject(new DOMException('no', 'SecurityError')) };
        vi.stubGlobal('navigator', { locks: refusing });
        expect(await (await openPage()).claimTurn('turn')).toBe(true);
    });
});
