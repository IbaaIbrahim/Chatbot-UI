import React from 'react';
import '../Menu/Menu.css';
import './PickerPanel.css';
import { estimateDirection, readDirection } from '../../common/direction';
import { findClippingAncestor, menuBounds } from '../../common/menuRoom';

export interface PickerPanelProps {
    /** The listbox's id: the composer's text field names it in `aria-controls`. */
    id: string;
    /** The sign being typed, which the panel opens at. */
    anchorRef: React.RefObject<HTMLElement>;
    /** What the rows are, for a screen reader. */
    label: string;
    activeIndex: number;
    /** Said instead of rows, or above them. */
    notice?: string | null;
    className?: string;
    /** The rows, each a {@link PickerOption}, with whatever groups them. */
    children?: React.ReactNode;
}

/** Between the picker and the line of text it opens at. */
const LINE_GAP_PX = 6;

/** The picker's greatest height, where there is room for it. */
const MAX_HEIGHT_PX = 320;

/** Less room than this above the line, and the picker opens below it when there is more there. */
const ENOUGH_ROOM_PX = 160;

/**
 * Puts the panel at the anchor: above its line — the composer is at the foot
 * of the chat — or below where there is more room, starting at the `/` and
 * moved back as far as it must to stay inside the composer's box.
 */
function placePanel(panel: HTMLElement, anchor: HTMLElement): void {
    const box = panel.offsetParent;
    if (!(box instanceof HTMLElement)) return;
    const frame = box.getBoundingClientRect();
    const line = anchor.getClientRects()[0] ?? anchor.getBoundingClientRect();
    // A line scrolled out of the text field is off the box, which the picker stays with.
    const lineTop = Math.min(Math.max(line.top, frame.top), frame.bottom);
    const lineBottom = Math.min(Math.max(line.bottom, frame.top), frame.bottom);
    const bounds = menuBounds(box);
    const above = lineTop - LINE_GAP_PX - bounds.top;
    const below = bounds.bottom - lineBottom - LINE_GAP_PX;
    const opensUp = above >= ENOUGH_ROOM_PX || above >= below;

    // Inside the box's border, which absolute positions are measured from.
    const originX = frame.left + box.clientLeft;
    const originY = frame.top + box.clientTop;
    const width = panel.offsetWidth;
    const start = readDirection(anchor) === 'rtl' ? line.right - width : line.left;
    const left = Math.max(0, Math.min(start - originX, box.clientWidth - width));

    panel.style.left = `${left}px`;
    panel.style.maxHeight = `${Math.min(MAX_HEIGHT_PX, Math.max(opensUp ? above : below, 0))}px`;
    panel.style.top = opensUp ? 'auto' : `${lineBottom + LINE_GAP_PX - originY}px`;
    panel.style.bottom = opensUp ? `${originY + box.clientHeight - lineTop + LINE_GAP_PX}px` : 'auto';
}

/**
 * The panel of a menu that opens at a sign typed in the composer: `/` for a skill, `@`
 * for another chat.
 *
 * The composer owns everything but the drawing: which rows there are, which one is
 * active, what choosing one does. Focus never leaves the composer's text field, which
 * names this list and its active row (`aria-controls`, `aria-activedescendant`), so a
 * press on a row must not take focus either.
 *
 * Render it after the text field and inside the composer's box: it is placed against
 * the nearest positioned ancestor once the sign has been drawn.
 */
export const PickerPanel: React.FC<PickerPanelProps> = ({
    id,
    anchorRef,
    label,
    activeIndex,
    notice = null,
    className = '',
    children,
}) => {
    const panelRef = React.useRef<HTMLDivElement>(null);
    const listRef = React.useRef<HTMLDivElement>(null);

    const place = React.useCallback(() => {
        if (panelRef.current && anchorRef.current) placePanel(panelRef.current, anchorRef.current);
    }, [anchorRef]);

    // After every render: the text around the `/` may have moved it.
    React.useLayoutEffect(place);

    // As the text scrolls in its field.
    React.useEffect(() => {
        const box = panelRef.current?.offsetParent;
        if (!box) return undefined;
        // Captured: a scroll does not bubble.
        box.addEventListener('scroll', place, true);
        return () => box.removeEventListener('scroll', place, true);
    }, [place]);

    // And as the composer grows with its text, or the chat changes size.
    React.useEffect(() => {
        const box = panelRef.current?.offsetParent;
        if (!(box instanceof HTMLElement) || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(place);
        observer.observe(box);
        const clip = findClippingAncestor(box);
        if (clip) observer.observe(clip);
        return () => observer.disconnect();
    }, [place]);

    // The active row stays in sight as the arrows move.
    React.useEffect(() => {
        const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
        if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    }, [activeIndex]);

    return (
        // A press here must not blur the composer's text field, which closes
        // the panel; a click still chooses the row.
        <div ref={panelRef} className={`cb-menu cb-picker-panel ${className}`} onMouseDown={event => event.preventDefault()}>
            {notice && <div className="cb-menu-notice cb-bidi" dir={estimateDirection(notice)} role="status">{notice}</div>}
            <div ref={listRef} id={id} role="listbox" aria-label={label} className="cb-menu-scroll">{children}</div>
        </div>
    );
};

export interface PickerOptionProps {
    /** Its place among all the rows, which the arrows move through. */
    index: number;
    activeIndex: number;
    /** The id of the row at `index`: the text field's `aria-activedescendant`. */
    optionId: (index: number) => string;
    onActivate: (index: number) => void;
    onHover: (index: number) => void;
    title?: string;
    children: React.ReactNode;
}

/** One row of a {@link PickerPanel}. */
export const PickerOption: React.FC<PickerOptionProps> = ({
    index, activeIndex, optionId, onActivate, onHover, title, children,
}) => {
    const active = index === activeIndex;
    return (
        <div
            id={optionId(index)}
            role="option"
            className={`cb-menu-item${active ? ' is-active' : ''}`}
            aria-selected={active}
            data-index={index}
            title={title}
            // Not `mouseenter`: a list that scrolls under a still pointer as
            // the arrows move would take the highlight back.
            onMouseMove={() => { if (!active) onHover(index); }}
            onClick={() => onActivate(index)}
        >
            {children}
        </div>
    );
};
