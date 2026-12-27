/**
 * What the chat says beside its moving mark while a turn runs: a phrase of the
 * `workingWords` label, another every few seconds.
 *
 * They say only that work goes on, whatever the run is doing, waiting for its
 * turn included. Until 5.2 a run that waited said so ("Waiting for capacity…"),
 * which told the user about the platform's limits and nothing they could act on.
 */

/** Between two phrases of the label. */
const SEPARATOR = '|';

/** How long one phrase stays. */
export const WORKING_WORDS_INTERVAL_MS = 4000;

/** The label's phrases. One phrase alone is always the one shown. */
export function splitWorkingWords(label: string): string[] {
    return label.split(SEPARATOR).map(phrase => phrase.trim()).filter(Boolean);
}

/** Any of `count` phrases but the one shown now, so that each change is seen. */
export function nextPhraseIndex(count: number, current: number | null, random: () => number = Math.random): number {
    if (count < 2) return 0;
    if (current === null) return Math.floor(random() * count);
    return (current + 1 + Math.floor(random() * (count - 1))) % count;
}
