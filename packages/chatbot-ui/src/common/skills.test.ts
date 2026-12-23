import { describe, expect, it } from 'vitest';
import type { ConversationStep } from '../api/types';
import {
    filterSkills,
    groupSkills,
    insertSkill,
    insertSlash,
    invokedSkillOf,
    pickableSkills,
    skillMentions,
    skillPrompt,
    skillToInvoke,
    slashTokenAt,
    type ChatSkill,
} from './skills';

/**
 * The composer's `/` picker (5.1): which skills it offers, where a `/` opens
 * it, what the text becomes when one is chosen, which skill a text runs, and
 * how a reloaded turn says which skill the user chose.
 */

const skill = (name: string, extra: Partial<ChatSkill> = {}): ChatSkill => ({ name, ...extra });

describe('pickableSkills', () => {
    it('drops what the user may not choose, keeps one of each name and sorts by name', () => {
        const listed = [
            skill('review-report', { source: 'system' }),
            skill('model-only', { user_invocable: false }),
            skill('switched-off', { enabled: false }),
            skill('build-checklist', { source: 'mine' }),
            skill('review-report', { source: 'mine' }),
            skill('two words'),
            skill(''),
            skill('flowdit:flowdit-issues', { source: 'system', server: 'flowdit' }),
        ];

        expect(pickableSkills(listed).map(s => s.name))
            .toEqual(['build-checklist', 'flowdit:flowdit-issues', 'review-report']);
    });

    it('reads a missing list as none', () => {
        expect(pickableSkills(undefined)).toEqual([]);
        expect(pickableSkills(null)).toEqual([]);
    });
});

describe('groupSkills', () => {
    it('puts the user\'s own first and reads any other source as the system\'s', () => {
        const groups = groupSkills([skill('a', { source: 'mine' }), skill('b', { source: 'system' }), skill('c')]);

        expect(groups.mine.map(s => s.name)).toEqual(['a']);
        expect(groups.system.map(s => s.name)).toEqual(['b', 'c']);
    });
});

describe('filterSkills', () => {
    const skills = [
        skill('build-checklist', { description: 'Builds an inspection form.' }),
        skill('rebuild-index'),
        skill('flowdit:flowdit-issues', { description: 'Reads issues.' }),
        skill('summarise', { description: 'Builds a short summary.' }),
    ];

    it('ranks a name that starts with the query, then one that holds it, then a description', () => {
        expect(filterSkills(skills, 'BUILD').map(s => s.name))
            .toEqual(['build-checklist', 'rebuild-index', 'summarise']);
    });

    it('finds a server\'s skill by its own name', () => {
        expect(filterSkills(skills, 'flowdit-iss').map(s => s.name)).toEqual(['flowdit:flowdit-issues']);
    });

    it('matches every skill with an empty query', () => {
        expect(filterSkills(skills, '  ')).toHaveLength(4);
    });
});

/** The token at the `|` in a text. */
const tokenAt = (marked: string) => slashTokenAt(marked.replace('|', ''), marked.indexOf('|'));

describe('slashTokenAt', () => {
    it('is the token up to the caret, at the start of the text or after whitespace', () => {
        expect(tokenAt('/|')).toEqual({ query: '', start: 0, end: 1 });
        expect(tokenAt('/bui|')).toEqual({ query: 'bui', start: 0, end: 4 });
        expect(tokenAt('make a check /bui|')).toEqual({ query: 'bui', start: 13, end: 17 });
        expect(tokenAt('make\n/bui|')).toEqual({ query: 'bui', start: 5, end: 9 });
    });

    it('leaves what is after the caret out of it', () => {
        expect(tokenAt('make /| for forklifts')).toEqual({ query: '', start: 5, end: 6 });
        expect(tokenAt('make /|forklifts')).toEqual({ query: '', start: 5, end: 6 });
    });

    it('takes a name with a colon and hyphens, and one that is a URI after its server', () => {
        expect(tokenAt('/flowdit:flowdit-iss|')?.query).toBe('flowdit:flowdit-iss');
        expect(tokenAt('/files:skill://docs/a|')?.query).toBe('files:skill://docs/a');
    });

    it.each([
        ['inside a word', 'and/or|'],
        ['in a URL', 'see https://example.com/bui|'],
        ['in a path', 'open src/app|'],
        ['in a path from the root', 'open /etc/hosts|'],
        ['at a second slash', '//|'],
        ['before the slash', '|/bui'],
        ['past the word', '/bui make|'],
        ['with no text', '|'],
    ])('is nothing %s', (_where, marked) => {
        expect(tokenAt(marked)).toBeNull();
    });
});

/** An edit as a text with a `|` where the caret goes. */
const shown = ({ text, caret }: { text: string; caret: number }) => `${text.slice(0, caret)}|${text.slice(caret)}`;

describe('insertSlash', () => {
    it('types a slash at the caret, apart from a word before it', () => {
        expect(shown(insertSlash('', 0))).toBe('/|');
        expect(shown(insertSlash('make ', 5))).toBe('make /|');
        expect(shown(insertSlash('make', 4))).toBe('make /|');
        expect(shown(insertSlash('make  it', 5))).toBe('make /| it');
    });
});

describe('insertSkill', () => {
    const insert = (marked: string, name = 'build-checklist') => {
        const token = tokenAt(marked);
        if (!token) throw new Error(`no token in ${marked}`);
        return shown(insertSkill(marked.replace('|', ''), token, name));
    };

    it('puts /name where the slash was typed, the caret after the space that follows', () => {
        expect(insert('/|')).toBe('/build-checklist |');
        expect(insert('please /bui|')).toBe('please /build-checklist |');
        expect(insert('please /issues|', 'flowdit:flowdit-issues')).toBe('please /flowdit:flowdit-issues |');
    });

    it('keeps the text after it, with one space between', () => {
        expect(insert('please /bui| for forklifts')).toBe('please /build-checklist |for forklifts');
        expect(insert('please /|for forklifts')).toBe('please /build-checklist |for forklifts');
        expect(insert('please /|\nthanks')).toBe('please /build-checklist |\nthanks');
    });

    it('replaces the rest of a word that spells the same name, and no other', () => {
        expect(insert('/bui|ld-check now')).toBe('/build-checklist |now');
        expect(insert('/|checklist')).toBe('/build-checklist |checklist');
    });
});

describe('skillMentions', () => {
    const skills = [skill('build'), skill('build-checklist'), skill('flowdit:flowdit-issues')];
    const named = (text: string) => skillMentions(text, skills).map(({ start, end }) => text.slice(start, end));

    it('finds every /name wherever it stands, the longest name that fits', () => {
        expect(named('/build-checklist make a check')).toEqual(['/build-checklist']);
        expect(named('use /build then /flowdit:flowdit-issues')).toEqual(['/build', '/flowdit:flowdit-issues']);
        expect(named('one\n/build')).toEqual(['/build']);
    });

    it('reads a name before the sentence\'s own punctuation', () => {
        expect(named('Use /build-checklist, please.')).toEqual(['/build-checklist']);
        expect(named('Can you run /build?')).toEqual(['/build']);
    });

    it('is nothing for a name it only starts like, a path, or a name with no slash of its own', () => {
        expect(named('/build-checklist-v2 go')).toEqual([]);
        expect(named('/build/output')).toEqual([]);
        expect(named('and/build')).toEqual([]);
        expect(named('build-checklist')).toEqual([]);
    });
});

describe('skillToInvoke', () => {
    const skills = [skill('build-checklist'), skill('review-report')];
    const mentions = skillMentions('/build-checklist then /review-report', skills);

    it('is the one picked last, while the text has it', () => {
        expect(skillToInvoke(mentions, 'review-report')?.name).toBe('review-report');
        expect(skillToInvoke(mentions, 'deleted-from-the-text')?.name).toBe('build-checklist');
    });

    it('is the first in the text when none was picked, and nothing when it names none', () => {
        expect(skillToInvoke(mentions, null)?.name).toBe('build-checklist');
        expect(skillToInvoke([], 'review-report')).toBeNull();
    });
});

describe('skillPrompt', () => {
    it('is /name, with the arguments after a space when there are any', () => {
        expect(skillPrompt('build-checklist', '  make a forklift check ')).toBe('/build-checklist make a forklift check');
        expect(skillPrompt('build-checklist', '   ')).toBe('/build-checklist');
    });
});

describe('invokedSkillOf', () => {
    let sequence = 0;
    const step = (extra: Partial<ConversationStep>): ConversationStep => ({
        uuid: `s${++sequence}`,
        step_type: 'tool_call',
        step_sequence: sequence,
        status: 'completed',
        request_message: null,
        response_payload: null,
        tool_slug: null,
        tool_input: null,
        tool_output: null,
        dispatch_mode: null,
        input_tokens: 0,
        output_tokens: 0,
        credits_charged: 0,
        started_at: '2026-12-17T00:00:00Z',
        completed_at: null,
        ...extra,
    });

    it('is the skill a load before the first model step names', () => {
        const steps = [
            step({ step_type: 'llm_call', step_sequence: 2 }),
            step({ tool_slug: 'load_skill', tool_input: { skill: 'build-checklist', args: 'go' }, step_sequence: 1 }),
        ];

        expect(invokedSkillOf({ steps })).toBe('build-checklist');
    });

    it('is nothing when the model loaded the skill itself, or no skill was loaded', () => {
        const modelsOwn = [
            step({ step_type: 'llm_call', step_sequence: 1 }),
            step({ tool_slug: 'load_skill', tool_input: { skill: 'build-checklist' }, step_sequence: 2 }),
        ];

        expect(invokedSkillOf({ steps: modelsOwn })).toBeNull();
        expect(invokedSkillOf({ steps: [step({ step_type: 'llm_call' })] })).toBeNull();
        expect(invokedSkillOf({ steps: [] })).toBeNull();
    });
});
