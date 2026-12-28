import React from 'react';
import type { TypedToken } from '../../common/typedToken';

const { useEffect, useRef, useState } = React;

export interface PickerKeysOptions {
    /** What the menu is open on, or `null` while it is closed. */
    token: TypedToken | null;
    /** How many rows it has. */
    count: number;
    /** A row is what the user looks for, so Enter takes it before the arrows moved. */
    offersMatch: boolean;
    activate: (index: number) => void;
    dismiss: () => void;
}

export interface PickerKeysState {
    activeIndex: number;
    setActiveIndex: (index: number) => void;
    /** A key pressed in the text field; whether it was the menu's. */
    onKey: (event: React.KeyboardEvent) => boolean;
}

/**
 * The keys of a menu that opens at a sign in the composer, whose focus stays in the
 * text: the arrows move the mark, Enter and Tab choose, Escape closes. Enter on a query
 * that matches nothing sends the message, unless the user moved to another row.
 */
export function usePickerKeys({ token, count, offersMatch, activate, dismiss }: PickerKeysOptions): PickerKeysState {
    const [selectedIndex, setSelectedIndex] = useState(0);
    // Whether the arrows moved since the query changed.
    const navigatedRef = useRef(false);
    const activeIndex = Math.min(selectedIndex, Math.max(count - 1, 0));
    const query = token?.query;

    useEffect(() => {
        setSelectedIndex(0);
        navigatedRef.current = false;
    }, [query]);

    const onKey = (event: React.KeyboardEvent): boolean => {
        if (!token || event.nativeEvent.isComposing) return false;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (count === 0) return false;
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            navigatedRef.current = true;
            setSelectedIndex((activeIndex + step + count) % count);
            return true;
        }
        if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
            if (count === 0 || (!offersMatch && !navigatedRef.current)) return false;
            event.preventDefault();
            activate(activeIndex);
            return true;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            dismiss();
            return true;
        }
        return false;
    };

    return { activeIndex, setActiveIndex: setSelectedIndex, onKey };
}
