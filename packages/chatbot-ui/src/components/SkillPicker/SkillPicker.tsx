import React from 'react';
import './SkillPicker.css';
import { estimateDirection } from '../../common/direction';
import { formatLabel } from '../../common/labels';
import type { ChatSkill } from '../../common/skills';
import type { SkillsStatus } from '../../store/types';
import { useIcons, useLabels } from '../../store/hooks';
import { PickerOption, PickerPanel } from '../PickerPanel/PickerPanel';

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

/**
 * The composer's skill picker (since 5.1): a compact menu at the `/` being
 * typed, one line per skill (`PickerPanel` says how it is placed and read).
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

    const option = (entry: SkillPickerEntry, index: number) => {
        const row = { index, activeIndex, optionId, onActivate, onHover };
        if (entry.kind === 'skill') {
            const { skill } = entry;
            return (
                <PickerOption key={`skill:${skill.name}`} {...row} title={skill.description ?? undefined}>
                    <span className="cb-skill-option-name cb-bidi" dir="auto">{skill.name}</span>
                    {skill.description && (
                        <span className="cb-skill-option-desc cb-bidi" dir={estimateDirection(skill.description)}>{skill.description}</span>
                    )}
                </PickerOption>
            );
        }
        return (
            <PickerOption key={entry.kind} {...row}>
                <span className="cb-menu-item-label">
                    {entry.kind === 'retry' ? labels.retrySkills : labels.manageSkills}
                </span>
                {entry.kind === 'manage' && (
                    <span className="cb-menu-item-icon is-trailing is-directional" aria-hidden>{icons.openSettings}</span>
                )}
            </PickerOption>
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
        <PickerPanel id={id} anchorRef={anchorRef} label={labels.skillPicker} activeIndex={activeIndex} notice={notice} className="cb-skill-picker">
            {group(mine, 'mine', labels.mySkills)}
            {group(system, 'system', labels.systemSkills)}
            {actions.length > 0 && <div className="cb-menu-separator" role="presentation" />}
            {actions.map(row => option(row.entry, row.index))}
        </PickerPanel>
    );
};
