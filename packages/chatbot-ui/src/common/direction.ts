import * as React from 'react';

/** The direction text runs in: left-to-right or right-to-left. */
export type TextDirection = 'ltr' | 'rtl';

/**
 * The direction the browser resolved for `element`: its computed `direction`,
 * which it inherits from the nearest `dir` (or from a host stylesheet's
 * `direction`). The library's CSS is injected from JavaScript and never passes
 * through a host's RTL tooling, so this — read, not assumed — is how the chat
 * learns which way the page around it runs.
 *
 * Where no style engine resolves `direction` (a test DOM such as jsdom reports
 * an empty string), the nearest `dir="ltr"` or `dir="rtl"` ancestor decides,
 * which is the browser's own rule for an unstyled document.
 */
export function readDirection(element: Element): TextDirection {
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const computed = window.getComputedStyle(element).direction;
        if (computed === 'rtl' || computed === 'ltr') return computed;
    }
    const marked = element.closest('[dir="rtl"], [dir="ltr"]');
    return marked?.getAttribute('dir') === 'rtl' ? 'rtl' : 'ltr';
}

/** The blocks of the scripts written right to left: Hebrew, Arabic and the rest. */
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/** Code in Markdown, a fence still open included: left to right in every language, and no word of the text's. */
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;

const URL_WORD = /^(?:https?:\/\/|www\.)/i;

/** A skill's `/name`, not a path: a name, which says nothing of the language around it. */
const SLASH_NAME = /^\/[^\s/]*$/;

/** Above this share of right-to-left words a text is right-to-left: Google's figure. */
const RTL_WORD_SHARE = 0.4;

/**
 * The direction a text is written in, by its words rather than its first
 * letter (2026-12-23): each word counts for the direction of its own first
 * letter, and more than 40% of right-to-left words make the text one. It is
 * the estimate of Google's bidi libraries (Closure's `estimateDirection`, the
 * Dart `intl` package's `Bidi.estimateDirectionOfText`).
 *
 * `dir="auto"` takes the first letter alone, so an Arabic sentence that opens
 * with an English name — "React هي مكتبة…" — ran left to right, its words out
 * of order and its full stop at the wrong end. The share is under half because
 * Arabic prose carries English names and terms far oftener than the reverse.
 *
 * Code, URLs and a skill's `/name` are not counted: they are Latin in every
 * language. `undefined` where nothing says — no words, or numbers alone — and
 * the text then runs the way the chat does: pass it to `dir` as it is.
 */
export function estimateDirection(text: string | null | undefined): TextDirection | undefined {
    let words = 0;
    let rtlWords = 0;
    let hasUrl = false;
    for (const word of (text ?? '').replace(CODE, ' ').split(/\s+/)) {
        if (URL_WORD.test(word)) {
            hasUrl = true;
            continue;
        }
        const letter = SLASH_NAME.test(word) ? undefined : /\p{L}/u.exec(word)?.[0];
        if (!letter) continue;
        words += 1;
        if (RTL_LETTER.test(letter)) rtlWords += 1;
    }
    if (words === 0) return hasUrl ? 'ltr' : undefined;
    return rtlWords > RTL_WORD_SHARE * words ? 'rtl' : 'ltr';
}

/** The document's own direction — the best guess before the chat has an element to read. */
function documentDirection(): TextDirection {
    return typeof document === 'undefined' || !document.documentElement
        ? 'ltr'
        : readDirection(document.documentElement);
}

// Layout effects warn outside a browser; the chat renders nothing there anyway.
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;

/**
 * The direction `element` inherits, kept current.
 *
 * Read after every commit, before paint, so the first frame is already
 * placed for the page's direction and a host that re-renders the chat after
 * switching language is followed at once. A `dir` attribute changed anywhere
 * in the document — many hosts set it on `<html>` — is followed without a
 * render. A direction a host switches through a stylesheet class alone is
 * picked up on the chat's next render.
 *
 * `element` is a state-held node (a callback ref), not a ref object, so the
 * hook knows when the chat swaps one root for another — the launcher button
 * for the open panel.
 */
export function useInheritedDirection(element: Element | null): TextDirection {
    const [direction, setDirection] = React.useState<TextDirection>(documentDirection);

    // No dependency list on purpose: one `getComputedStyle` per commit of the
    // frame, which re-renders on open, close and placement — not per token.
    useIsomorphicLayoutEffect(() => {
        if (element) setDirection(readDirection(element));
    });

    React.useEffect(() => {
        if (!element || typeof MutationObserver === 'undefined' || typeof document === 'undefined') return undefined;
        // `dir` alone across the document: rare, so the observer costs nothing,
        // and it does not miss the chat being moved under another ancestor.
        const observer = new MutationObserver(() => setDirection(readDirection(element)));
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['dir'], subtree: true });
        return () => observer.disconnect();
    }, [element]);

    return direction;
}
