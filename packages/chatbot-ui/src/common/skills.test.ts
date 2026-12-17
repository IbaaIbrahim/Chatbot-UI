import { describe, expect, it } from 'vitest';
import type { ConversationStep } from '../api/types';
import {
    filterSkills,
    groupSkills,
    invokedSkillOf,
    pickableSkills,
    skillPrompt,
    slashTokenAt,
    typedSkill,
    withoutSkillPrefix,
    type ChatSkill,
} from './skills';

/**
 * The composer's `/` picker (5.1): which skills it offers, what the typed
 * token matches, what is sent for a chosen skill, and how a reloaded turn
 * says which skill the user chose.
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

describe('slashTokenAt', () => {
    it('is the token after a leading slash while the caret is in it', () => {
        expect(slashTokenAt('/bui', 4)).toEqual({ query: 'bui', end: 4 });
        expect(slashTokenAt('/', 1)).toEqual({ query: '', end: 1 });
        expect(slashTokenAt('/bui make a check', 2)).toEqual({ query: 'bui', end: 4 });
    });

    it('is nothing past the token, before the slash, or without one', () => {
        expect(slashTokenAt('/bui make a check', 6)).toBeNull();
        expect(slashTokenAt('/bui', 0)).toBeNull();
        expect(slashTokenAt('make /bui', 9)).toBeNull();
        expect(slashTokenAt('', 0)).toBeNull();
    });
});

describe('typedSkill', () => {
    const skills = [skill('build'), skill('build-checklist'), skill('flowdit:flowdit-issues')];

    it('is the longest name the text starts with, followed by a space or the end', () => {
        expect(typedSkill('/build-checklist make a forklift check', skills)?.name).toBe('build-checklist');
        expect(typedSkill('/build', skills)?.name).toBe('build');
        expect(typedSkill('/flowdit:flowdit-issues open ones', skills)?.name).toBe('flowdit:flowdit-issues');
    });

    it('is nothing for a name it only starts like, or text that names none', () => {
        expect(typedSkill('/build-checklist-v2 go', skills)).toBeNull();
        expect(typedSkill('/etc/hosts', skills)).toBeNull();
        expect(typedSkill('build-checklist', skills)).toBeNull();
    });
});

describe('skillPrompt and withoutSkillPrefix', () => {
    it('sends /name, with the arguments after a space when there are any', () => {
        expect(skillPrompt('build-checklist', '  make a forklift check ')).toBe('/build-checklist make a forklift check');
        expect(skillPrompt('build-checklist', '   ')).toBe('/build-checklist');
    });

    it('takes the name off a message that starts with it, and nothing else', () => {
        expect(withoutSkillPrefix('/build-checklist make a forklift check', 'build-checklist')).toBe('make a forklift check');
        expect(withoutSkillPrefix('/build-checklist', 'build-checklist')).toBe('');
        expect(withoutSkillPrefix('/build-checklist-v2 go', 'build-checklist')).toBe('/build-checklist-v2 go');
        expect(withoutSkillPrefix('make a check', 'build-checklist')).toBe('make a check');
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
