import React from 'react';
import {
    filterSkills,
    groupSkills,
    insertSkill,
    insertSlash,
    skillMentions,
    skillToInvoke,
    slashTokenAt,
    type ChatSkill,
    type SkillMention,
    type SlashToken,
    type TextEdit,
} from '../../common/skills';
import type { TextRange } from '../../common/typedToken';
import { useChatActions, useChatState } from '../../store/hooks';
import type { SkillPickerEntry } from '../SkillPicker/SkillPicker';
import { usePickerKeys } from './usePickerKeys';
import { useTypedToken } from './useTypedToken';

const { useCallback, useEffect, useMemo, useState } = React;

export interface SkillPickerOptions {
    text: string;
    /** The composer takes input and the host lists skills. */
    enabled: boolean;
    /** Parts of the text that are something else: a `/name` in the title of a chat names no skill. */
    except: readonly TextRange[];
    /** Puts an edited text in the field, with focus and the caret in it. */
    applyEdit: (edit: TextEdit) => void;
}

export interface SkillPickerState {
    /** The `/` the picker is open on, or `null` while it is closed. */
    token: SlashToken | null;
    entries: SkillPickerEntry[];
    activeIndex: number;
    setActiveIndex: (index: number) => void;
    /** Does what the row at `index` says. */
    activate: (index: number) => void;
    /** The skill the message runs as it is written now. */
    invokedSkill: ChatSkill | null;
    /** Where the text names it, to be marked — but not where the user is still choosing. */
    marks: SkillMention[];
    /** The user typed: opens the picker on a `/`, filters it, or closes it. */
    onType: (text: string, caret: number) => void;
    /** The caret is at `caret`: moved off the `/` token without typing, it closes the picker. */
    onCaret: (caret: number) => void;
    /** A key pressed in the field; whether it was the picker's. */
    onKey: (event: React.KeyboardEvent) => boolean;
    /** The `+` menu's "Skills": opens the picker at the caret, typing a `/` there unless one is. */
    openAt: (caret: number) => void;
    close: () => void;
    /** The message went: nothing is picked for the next one. */
    reset: () => void;
}

/**
 * The composer's `/`, typed anywhere in the message (since 5.1): the picker's
 * rows, and which skill the message runs. When it is open is `useTypedToken`,
 * its keys `usePickerKeys`.
 *
 * What runs is read from the text alone, so deleting a `/name` by hand takes
 * the skill off, and pasting or typing one puts it on, picked or not. One
 * skill runs per message: the one picked last, or the first in the text.
 */
export function useSkillPicker({ text, enabled, except, applyEdit }: SkillPickerOptions): SkillPickerState {
    const skills = useChatState(s => s.skills);
    const status = useChatState(s => s.skillsStatus);
    const canManage = useChatState(s => s.canManageSkills);
    const actions = useChatActions();

    const { token, onType, onCaret, openOn, close, dismiss, reset: resetToken } = useTypedToken({
        text, enabled, sign: '/', tokenAt: slashTokenAt,
    });
    const [picked, setPicked] = useState<string | null>(null);
    const isOpen = token !== null;
    const query = token?.query ?? '';

    const entries = useMemo<SkillPickerEntry[]>(() => {
        if (!isOpen) return [];
        const { mine, system } = groupSkills(filterSkills(skills, query));
        const rows: SkillPickerEntry[] = [...mine, ...system].map(skill => ({ kind: 'skill', skill }));
        if (status === 'failed' && skills.length === 0) rows.push({ kind: 'retry' });
        if (canManage) rows.push({ kind: 'manage' });
        return rows;
    }, [isOpen, query, skills, status, canManage]);

    // Read again each time the picker opens: the user may have added a skill
    // or switched one off in the host's settings since.
    useEffect(() => {
        if (isOpen) void actions.refreshSkills();
    }, [isOpen, actions]);

    const mentions = useMemo(() => skillMentions(text, skills).filter(({ start, end }) => (
        !except.some(range => range.start <= start && end <= range.end)
    )), [text, skills, except]);
    const invokedSkill = skillToInvoke(mentions, picked);
    const marks = mentions.filter(({ skill, start }) => skill === invokedSkill && start !== token?.start);

    const openAt = useCallback((caret: number) => {
        const here = slashTokenAt(text, caret);
        const edit = here ? { text, caret } : insertSlash(text, caret);
        openOn(here ?? slashTokenAt(edit.text, edit.caret));
        applyEdit(edit);
    }, [text, openOn, applyEdit]);

    const activate = useCallback((index: number) => {
        const entry = entries[index];
        if (!entry || !token) return;
        if (entry.kind === 'retry') {
            void actions.refreshSkills();
            return;
        }
        close();
        if (entry.kind === 'manage') {
            actions.manageSkills();
            return;
        }
        setPicked(entry.skill.name);
        applyEdit(insertSkill(text, token, entry.skill.name));
    }, [entries, token, close, actions, applyEdit, text]);

    const { activeIndex, setActiveIndex, onKey } = usePickerKeys({
        token,
        count: entries.length,
        offersMatch: entries.some(entry => entry.kind === 'skill'),
        activate,
        dismiss,
    });

    const reset = useCallback(() => {
        resetToken();
        setPicked(null);
    }, [resetToken]);

    return {
        token,
        entries,
        activeIndex,
        setActiveIndex,
        activate,
        invokedSkill,
        marks,
        onType,
        onCaret,
        onKey,
        openAt,
        close,
        reset,
    };
}
