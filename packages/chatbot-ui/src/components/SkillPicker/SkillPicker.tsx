import React from 'react';
import './SkillPicker.css';
import { formatLabel } from '../../common/labels';
import type { ChatSkill } from '../../common/skills';
import type { SkillsStatus } from '../../store/types';
import { useLabels } from '../../store/hooks';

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

/** Room left between the picker's top and the edge that clips it. */
const EDGE_GAP_PX = 8;

/** A floor for a chat too short to hold a real list: a couple of rows beat none. */
const MIN_HEIGHT_PX = 120;

/**
 * The nearest ancestor that hides its overflow: the box the picker must fit
 * in. Found by looking, not by class name — the chat's three modes and a
 * host's own layout clip at different boxes.
 */
function findClippingAncestor(element: HTMLElement): HTMLElement | null {
    let current = element.parentElement;
    while (current && current !== document.body) {
        if (window.getComputedStyle(current).overflowY !== 'visible') return current;
        current = current.parentElement;
    }
    return null;
}

/**
 * The composer's skill picker (since 5.1): a list above the composer, or a
 * sheet across it in a narrow chat (520px or less, a container query).
 *
 * The composer owns everything but the drawing: which rows there are, which
 * one is active, what choosing one does. Focus never leaves the composer's
 * text field, which names this list and its active row (`aria-controls`,
 * `aria-activedescendant`), so a press on a row must not take focus either.
 */
export const SkillPicker: React.FC<SkillPickerProps> = ({
    id,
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
    const panelRef = React.useRef<HTMLDivElement>(null);
    const listRef = React.useRef<HTMLDivElement>(null);

    // Cap the list at the room between the composer and the top of the box
    // that clips it: a viewport-relative ceiling is taller than a floating
    // chat, and the excess is clipped rather than scrolled.
    React.useLayoutEffect(() => {
        const panel = panelRef.current;
        const anchor = panel?.parentElement;
        if (!panel || !anchor || typeof window === 'undefined') return undefined;
        const clip = findClippingAncestor(anchor);
        const applyAvailableHeight = () => {
            const clipTop = clip?.getBoundingClientRect().top ?? 0;
            const available = anchor.getBoundingClientRect().bottom - clipTop - EDGE_GAP_PX;
            panel.style.setProperty('--cb-skill-picker-available-height', `${Math.max(available, MIN_HEIGHT_PX)}px`);
        };
        applyAvailableHeight();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(applyAvailableHeight);
        if (clip) observer.observe(clip);
        if (anchor.parentElement) observer.observe(anchor.parentElement);
        return () => observer.disconnect();
    }, []);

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
            'aria-selected': active,
            'data-index': index,
            onMouseEnter: () => onHover(index),
            onClick: () => onActivate(index),
        };
        if (entry.kind === 'skill') {
            const { skill } = entry;
            return (
                <div key={`skill:${skill.name}`} {...common} className={`cb-skill-option${active ? ' is-active' : ''}`}>
                    <span className="cb-skill-option-name cb-bidi" dir="auto">{`/${skill.name}`}</span>
                    {skill.description && (
                        <span className="cb-skill-option-desc cb-bidi" dir="auto" title={skill.description}>
                            {skill.description}
                        </span>
                    )}
                </div>
            );
        }
        const text = entry.kind === 'retry' ? labels.retrySkills : labels.manageSkills;
        return (
            <div
                key={entry.kind}
                {...common}
                className={`cb-skill-option cb-skill-option--action${active ? ' is-active' : ''}`}
            >
                <span className="cb-skill-option-name">{text}</span>
            </div>
        );
    };

    // The rows by group, each keeping its place in `entries` for the keyboard.
    const indexed = entries.map((entry, index) => ({ entry, index }));
    const mine = indexed.filter(row => row.entry.kind === 'skill' && row.entry.skill.source === 'mine');
    const system = indexed.filter(row => row.entry.kind === 'skill' && row.entry.skill.source !== 'mine');
    const actions = indexed.filter(row => row.entry.kind !== 'skill');
    const shownSkills = mine.length + system.length;

    let notice: string | null = null;
    if (shownSkills === 0) {
        if (status === 'failed' && !hasSkills) notice = labels.skillsLoadFailed;
        else if ((status === 'loading' || status === 'idle') && !hasSkills) notice = labels.loadingSkills;
        else if (!hasSkills) notice = labels.noSkills;
        else notice = formatLabel(labels.noSkillsMatch, { query });
    }

    const group = (rows: typeof indexed, headingKey: 'mine' | 'system', heading: string) => rows.length > 0 && (
        <div role="group" aria-labelledby={`${id}-${headingKey}`} className="cb-skill-group">
            <div id={`${id}-${headingKey}`} className="cb-skill-group-heading">{heading}</div>
            {rows.map(row => option(row.entry, row.index))}
        </div>
    );

    return (
        <div className="cb-skill-picker-layer">
            {/* A press here must not blur the composer's text field, which
                closes the picker; a click still chooses the row. */}
            <div ref={panelRef} className="cb-skill-picker" onMouseDown={event => event.preventDefault()}>
                {notice && <div className="cb-skill-picker-notice cb-bidi" dir="auto" role="status">{notice}</div>}
                <div ref={listRef} id={id} role="listbox" aria-label={labels.skillPicker} className="cb-skill-picker-list">
                    {group(mine, 'mine', labels.mySkills)}
                    {group(system, 'system', labels.systemSkills)}
                    {actions.length > 0 && (
                        <div role="group" className="cb-skill-group cb-skill-group--actions">
                            {actions.map(row => option(row.entry, row.index))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
