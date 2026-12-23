import React from 'react';
import '../Menu/Menu.css';
import './SkillPicker.css';
import { estimateDirection, readDirection } from '../../common/direction';
import { formatLabel } from '../../common/labels';
import { findClippingAncestor, menuBounds } from '../../common/menuRoom';
import type { ChatSkill } from '../../common/skills';
import type { SkillsStatus } from '../../store/types';
import { useIcons, useLabels } from '../../store/hooks';

/**
 * One row the picker's keyboard moves through: a skill, or one of the two
 * actions after them — reading the skills again after a failure, and the
 * host's skills settings.
 */
export type SkillPickerEntry =
    | { kind: 'skill'; skill: ChatSkill }
    | { kind: 'retry' }
    | { kind: 'manage' };

export interface SkillPickerProps {
    /** The listbox's id: the composer's text field names it in `aria-controls`. */
    id: string;
    /** The `/` being typed, which the picker opens at. */
    anchorRef: React.RefObject<HTMLElement>;
    /** Every row, in the order the arrows move through them: the user's own skills, the system's, the actions. */
    entries: SkillPickerEntry[];
    activeIndex: number;
    /** What follows the `/`, for the "no skill matches" line. */
    query: string;
    status: SkillsStatus;
    /** The user has skills at all, whatever the query matches. */
    hasSkills: boolean;
    /** The id of the row at `index`: the text field's `aria-activedescendant`. */
    optionId: (index: number) => string;
    onActivate: (index: number) => void;
    onHover: (index: number) => void;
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
 * The composer's skill picker (since 5.1): a compact menu at the `/` being
 * typed, one line per skill.
 *
 * The composer owns everything but the drawing: which rows there are, which
 * one is active, what choosing one does. Focus never leaves the composer's
 * text field, which names this list and its active row (`aria-controls`,
 * `aria-activedescendant`), so a press on a row must not take focus either.
 *
 * Render it after the text field and inside the composer's box: it is placed
 * against the nearest positioned ancestor once the `/` has been drawn.
 */
export const SkillPicker: React.FC<SkillPickerProps> = ({
    id,
    anchorRef,
    entries,
    activeIndex,
    query,
    status,
    hasSkills,
    optionId,
    onActivate,
    onHover,
}) => {
    const labels = useLabels();
    const icons = useIcons();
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

    const option = (entry: SkillPickerEntry, index: number) => {
        const active = index === activeIndex;
        const common = {
            id: optionId(index),
            role: 'option' as const,
            className: `cb-menu-item${active ? ' is-active' : ''}`,
            'aria-selected': active,
            'data-index': index,
            // Not `mouseenter`: a list that scrolls under a still pointer as
            // the arrows move would take the highlight back.
            onMouseMove: () => { if (!active) onHover(index); },
            onClick: () => onActivate(index),
        };
        if (entry.kind === 'skill') {
            const { skill } = entry;
            return (
                <div key={`skill:${skill.name}`} {...common} title={skill.description ?? undefined}>
                    <span className="cb-skill-option-name cb-bidi" dir="auto">{skill.name}</span>
                    {skill.description && (
                        <span className="cb-skill-option-desc cb-bidi" dir={estimateDirection(skill.description)}>{skill.description}</span>
                    )}
                </div>
            );
        }
        return (
            <div key={entry.kind} {...common}>
                <span className="cb-menu-item-label">
                    {entry.kind === 'retry' ? labels.retrySkills : labels.manageSkills}
                </span>
                {entry.kind === 'manage' && (
                    <span className="cb-menu-item-icon is-trailing is-directional" aria-hidden>{icons.openSettings}</span>
                )}
            </div>
        );
    };

    // The rows by group, each keeping its place in `entries` for the keyboard.
    const indexed = entries.map((entry, index) => ({ entry, index }));
    const mine = indexed.filter(row => row.entry.kind === 'skill' && row.entry.skill.source === 'mine');
    const system = indexed.filter(row => row.entry.kind === 'skill' && row.entry.skill.source !== 'mine');
    const actions = indexed.filter(row => row.entry.kind !== 'skill');

    let notice: string | null = null;
    if (mine.length + system.length === 0) {
        if (status === 'failed' && !hasSkills) notice = labels.skillsLoadFailed;
        else if ((status === 'loading' || status === 'idle') && !hasSkills) notice = labels.loadingSkills;
        else if (!hasSkills) notice = labels.noSkills;
        else notice = formatLabel(labels.noSkillsMatch, { query });
    }

    const group = (rows: typeof indexed, headingKey: 'mine' | 'system', heading: string) => rows.length > 0 && (
        <div role="group" aria-labelledby={`${id}-${headingKey}`}>
            <div id={`${id}-${headingKey}`} className="cb-menu-heading">{heading}</div>
            {rows.map(row => option(row.entry, row.index))}
        </div>
    );

    return (
        // A press here must not blur the composer's text field, which closes
        // the picker; a click still chooses the row.
        <div ref={panelRef} className="cb-menu cb-skill-picker" onMouseDown={event => event.preventDefault()}>
            {notice && <div className="cb-menu-notice cb-bidi" dir={estimateDirection(notice)} role="status">{notice}</div>}
            <div ref={listRef} id={id} role="listbox" aria-label={labels.skillPicker} className="cb-menu-scroll">
                {group(mine, 'mine', labels.mySkills)}
                {group(system, 'system', labels.systemSkills)}
                {actions.length > 0 && <div className="cb-menu-separator" role="presentation" />}
                {actions.map(row => option(row.entry, row.index))}
            </div>
        </div>
    );
};
