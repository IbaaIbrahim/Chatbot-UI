import React from 'react';
import type { TypedToken } from '../../common/typedToken';

const { useCallback, useRef, useState } = React;

export interface TypedTokenOptions {
    text: string;
    /** The composer takes input, and there is something to choose from. */
    enabled: boolean;
    /** What opens the menu: `/` or `@`. */
    sign: string;
    /** The token of that sign the caret is at the end of. */
    tokenAt: (text: string, caret: number) => TypedToken | null;
}

export interface TypedTokenState {
    /** The token the menu is open on, or `null` while it is closed. */
    token: TypedToken | null;
    /** The user typed: opens the menu on the sign, filters it, or closes it. */
    onType: (text: string, caret: number) => void;
    /** The caret is at `caret`: moved off the token without typing, it closes the menu. */
    onCaret: (caret: number) => void;
    /** Opens the menu on a token the user did not type. */
    openOn: (token: TypedToken | null) => void;
    close: () => void;
    /** Closes it for as long as this sign is being typed: Escape. */
    dismiss: () => void;
    /** The message went. */
    reset: () => void;
}

/**
 * Whether the menu of a sign typed in the composer is open, and on what.
 *
 * Only typing opens it. A caret moved through a name already written — by the arrows
 * or a click — does not, or the menu would take the arrows and Enter from a user
 * reading their own text. Escape closes it for as long as that sign is being typed: one
 * that means nothing (`5 /day`) is dismissed once, not at every letter.
 */
export function useTypedToken({ text, enabled, sign, tokenAt }: TypedTokenOptions): TypedTokenState {
    const [typed, setTyped] = useState<TypedToken | null>(null);
    // Where the sign is that Escape closed the menu on.
    const dismissedStartRef = useRef<number | null>(null);

    // A text the host put in the field may no longer have the token.
    const token = enabled && typed && text.slice(typed.start, typed.end) === `${sign}${typed.query}` ? typed : null;

    const onType = useCallback((next: string, caret: number) => {
        const found = enabled ? tokenAt(next, caret) : null;
        if (found && found.start === dismissedStartRef.current) return;
        dismissedStartRef.current = null;
        setTyped(found);
    }, [enabled, tokenAt]);

    const onCaret = useCallback((caret: number) => {
        setTyped(current => (current && current.end !== caret ? null : current));
    }, []);

    const openOn = useCallback((next: TypedToken | null) => {
        dismissedStartRef.current = null;
        setTyped(next);
    }, []);

    const close = useCallback(() => setTyped(null), []);

    const start = token?.start ?? null;
    const dismiss = useCallback(() => {
        dismissedStartRef.current = start;
        setTyped(null);
    }, [start]);

    const reset = useCallback(() => {
        dismissedStartRef.current = null;
        setTyped(null);
    }, []);

    return { token, onType, onCaret, openOn, close, dismiss, reset };
}
