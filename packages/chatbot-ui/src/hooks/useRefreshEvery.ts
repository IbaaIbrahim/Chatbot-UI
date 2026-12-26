import * as React from 'react';

/** The shortest wait between two reads, whatever the host asks for. */
export const MIN_REFRESH_SECONDS = 2;

/**
 * Run `refresh` every so many seconds while the page can be seen.
 *
 * The next wait starts when a read has come back, so a slow server is never asked
 * twice at once. A hidden tab asks nothing, and asks at once when it is shown again.
 * A read that fails is left at that: the next one may not.
 */
export function useRefreshEvery(seconds: number | undefined, isActive: boolean, refresh: () => Promise<void>): void {
    const latest = React.useRef(refresh);
    latest.current = refresh;

    const isOn = isActive && typeof seconds === 'number' && seconds > 0;
    const waitMs = isOn ? Math.max(seconds, MIN_REFRESH_SECONDS) * 1000 : 0;

    React.useEffect(() => {
        if (!isOn) return;
        let timer: number | undefined;
        let isReading = false;
        let isStopped = false;

        const read = async () => {
            window.clearTimeout(timer);
            if (isReading || document.hidden) return;
            isReading = true;
            try {
                await latest.current();
            } catch (error) {
                console.debug('[useRefreshEvery] this read failed; the next may not', error);
            } finally {
                isReading = false;
                if (!isStopped) timer = window.setTimeout(read, waitMs);
            }
        };
        const onVisibilityChange = () => {
            if (document.hidden) window.clearTimeout(timer);
            else void read();
        };

        timer = window.setTimeout(read, waitMs);
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            isStopped = true;
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, [isOn, waitMs]);
}
