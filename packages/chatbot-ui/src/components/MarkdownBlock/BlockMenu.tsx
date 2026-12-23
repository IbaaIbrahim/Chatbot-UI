import React from 'react';
import { estimateDirection } from '../../common/direction';
import { useIcons, useLabels } from '../../store/hooks';

const { useEffect, useRef, useState } = React;

/** How long the button says that an entry was done. */
const DONE_MS = 2000;

export interface BlockMenuItem {
    id: string;
    label: string;
    icon?: React.ReactNode;
    disabled?: boolean;
    /** What it does; `true` when it is done, for {@link doneLabel}. */
    onSelect: () => void | Promise<boolean>;
    /** Said by the menu's button for a moment once {@link onSelect} is done: "Copied!". */
    doneLabel?: string;
}

/**
 * "More actions" of a rich block or a table: a button and its menu.
 *
 * `items` is read each time the menu is drawn, so an entry can depend on what
 * is on screen when it opens.
 */
export const BlockMenu: React.FC<{ items: () => BlockMenuItem[] }> = ({ items }) => {
    const labels = useLabels();
    const icons = useIcons();
    const [open, setOpen] = useState(false);
    const [done, setDone] = useState<string | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (!open) return undefined;
        const closeOnOutsidePointer = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', closeOnOutsidePointer);
        return () => document.removeEventListener('mousedown', closeOnOutsidePointer);
    }, [open]);

    useEffect(() => {
        if (done === null) return undefined;
        const timer = setTimeout(() => setDone(null), DONE_MS);
        return () => clearTimeout(timer);
    }, [done]);

    const choose = async (item: BlockMenuItem) => {
        // The entry goes with the menu, and focus would go with it.
        buttonRef.current?.focus();
        setOpen(false);
        const isDone = await item.onSelect();
        // The ref is empty once the menu itself is gone.
        if (isDone && item.doneLabel && containerRef.current) setDone(item.doneLabel);
    };

    const buttonLabel = done ?? labels.blockMore;
    return (
        <div
            className={`cb-md-block-more-wrap${open ? ' is-open' : ''}`}
            ref={containerRef}
            onKeyDown={event => {
                // Before the overlay's own Escape, which would close the
                // whole expanded view instead of just this menu.
                if (event.key === 'Escape' && open) {
                    event.stopPropagation();
                    setOpen(false);
                    buttonRef.current?.focus();
                }
            }}
        >
            <button
                ref={buttonRef}
                type="button"
                className="cb-md-block-btn cb-md-block-more"
                onClick={() => setOpen(value => !value)}
                aria-label={buttonLabel}
                title={buttonLabel}
                aria-haspopup="menu"
                aria-expanded={open}
            >
                {done ? icons.check : icons.more}
            </button>
            {open && (
                <div className="cb-md-block-popup" role="menu">
                    {items().map(item => (
                        <button
                            key={item.id}
                            type="button"
                            role="menuitem"
                            className="cb-md-block-popup-item"
                            // The chat's language, whatever the answer's.
                            dir={estimateDirection(item.label)}
                            disabled={item.disabled}
                            onClick={() => { void choose(item); }}
                        >
                            {item.icon && <span className="cb-md-block-popup-icon" aria-hidden="true">{item.icon}</span>}
                            <span>{item.label}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};
