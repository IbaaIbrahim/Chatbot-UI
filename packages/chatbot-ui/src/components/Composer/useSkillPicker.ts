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
import { useChatActions, useChatState } from '../../store/hooks';
import type { SkillPickerEntry } from '../SkillPicker/SkillPicker';

const { useCallback, useEffect, useMemo, useRef, useState } = React;

export interface SkillPickerOptions {
    text: string;
    /** The composer takes input and the host lists skills. */
    enabled: boolean;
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
 * The composer's `/`, typed anywhere in the message (since 5.1): when the
 * picker is open and on what, its rows and its keys, and which skill the
 * message runs.
 *
 * Only typing opens it. A caret moved through a `/name` already written — by
 * the arrows or a click — does not, or the picker would take the arrows and
 * Enter from a user reading their own text. Escape closes it for as long as
 * that `/` is being typed: a `/` that means no skill (`5 /day`) is dismissed
 * once, not at every letter.
 *
 * What runs is read from the text alone, so deleting a `/name` by hand takes
 * the skill off, and pasting or typing one puts it on, picked or not. One
 * skill runs per message: the one picked last, or the first in the text.
 */
export function useSkillPicker({ text, enabled, applyEdit }: SkillPickerOptions): SkillPickerState {
    const skills = useChatState(s => s.skills);
    const status = useChatState(s => s.skillsStatus);
    const canManage = useChatState(s => s.canManageSkills);
    const actions = useChatActions();

    const [typedToken, setTypedToken] = useState<SlashToken | null>(null);
    const [picked, setPicked] = useState<string | null>(null);
    const [selectedIndex, setSelectedIndex] = useState(0);
    // Where the `/` is that Escape closed the picker on.
    const dismissedStartRef = useRef<number | null>(null);
    // Whether the arrows moved since the query changed: Enter on a query that
    // matches no skill sends the message, unless the user moved to an action.
    const navigatedRef = useRef(false);

    // A text the host put in the field may no longer have the token.
    const token = enabled && typedToken
        && text.slice(typedToken.start, typedToken.end) === `/${typedToken.query}` ? typedToken : null;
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
    const activeIndex = Math.min(selectedIndex, Math.max(entries.length - 1, 0));

    useEffect(() => {
        setSelectedIndex(0);
        navigatedRef.current = false;
    }, [isOpen, query]);

    // Read again each time the picker opens: the user may have added a skill
    // or switched one off in the host's settings since.
    useEffect(() => {
        if (isOpen) void actions.refreshSkills();
    }, [isOpen, actions]);

    const mentions = useMemo(() => skillMentions(text, skills), [text, skills]);
    const invokedSkill = skillToInvoke(mentions, picked);
    const marks = mentions.filter(({ skill, start }) => skill === invokedSkill && start !== token?.start);

    const close = useCallback(() => setTypedToken(null), []);

    const onType = useCallback((next: string, caret: number) => {
        const found = enabled ? slashTokenAt(next, caret) : null;
        if (found && found.start === dismissedStartRef.current) return;
        dismissedStartRef.current = null;
        setTypedToken(found);
    }, [enabled]);

    const onCaret = useCallback((caret: number) => {
        setTypedToken(current => (current && current.end !== caret ? null : current));
    }, []);

    const openAt = useCallback((caret: number) => {
        dismissedStartRef.current = null;
        const here = slashTokenAt(text, caret);
        const edit = here ? { text, caret } : insertSlash(text, caret);
        setTypedToken(here ?? slashTokenAt(edit.text, edit.caret));
        applyEdit(edit);
    }, [text, applyEdit]);

    const activate = useCallback((index: number) => {
        const entry = entries[index];
        if (!entry || !token) return;
        if (entry.kind === 'retry') {
            void actions.refreshSkills();
            return;
        }
        setTypedToken(null);
        if (entry.kind === 'manage') {
            actions.manageSkills();
            return;
        }
        setPicked(entry.skill.name);
        applyEdit(insertSkill(text, token, entry.skill.name));
    }, [entries, token, actions, applyEdit, text]);

    const onKey = (event: React.KeyboardEvent): boolean => {
        if (!token || event.nativeEvent.isComposing) return false;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (entries.length === 0) return false;
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            navigatedRef.current = true;
            setSelectedIndex((activeIndex + step + entries.length) % entries.length);
            return true;
        }
        if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
            const offersSkill = entries.some(entry => entry.kind === 'skill');
            if (entries.length === 0 || (!offersSkill && !navigatedRef.current)) return false;
            event.preventDefault();
            activate(activeIndex);
            return true;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            dismissedStartRef.current = token.start;
            close();
            return true;
        }
        return false;
    };

    const reset = useCallback(() => {
        dismissedStartRef.current = null;
        setTypedToken(null);
        setPicked(null);
    }, []);

    return {
        token,
        entries,
        activeIndex,
        setActiveIndex: setSelectedIndex,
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
