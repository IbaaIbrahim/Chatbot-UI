/**
 * The skills the composer's `/` picker offers, and how a chosen skill travels
 * (since 5.1).
 *
 * A skill is an Agent Skills directory the platform keeps (ADR-024 §6): the
 * application's, the partner's, the platform's, the user's own, and an MCP
 * server's as `<server>:<skill>`. The library never lists them itself: the
 * host's `skills` adapter does, through its own backend (the host's rule that
 * administration never goes from the browser to the platform), and every turn
 * still goes to the Gateway.
 *
 * A chosen skill is sent twice over, on purpose: as the job's `invoked_skill`,
 * which the platform loads before the model's first step, and as the message's
 * own `/name` prefix, which the platform strips from the skill's arguments and
 * which still invokes the skill where `invoked_skill` is not read. Pure and
 * free of I/O.
 */
import type { ConversationJob } from '../api/types';

/**
 * One skill the user's chat can reach, as the host's backend lists it. The
 * fields are the platform's capabilities listing (`GET …/users/{user}/capabilities`),
 * so a host may pass that list through unchanged; only `name` is required.
 */
export interface ChatSkill {
    /** The name as typed after `/`: `build-checklist`, or `<server>:<skill>` for an MCP server's. */
    name: string;
    /** What it is for, from its `SKILL.md`. */
    description?: string | null;
    /** `mine`: the user's own skill; `system`: every other one. Omitted reads as `system`. */
    source?: 'mine' | 'system' | string | null;
    /** Where it lives (`user`, `tenant`, `application`, `partner`, `platform`, `mcp_server`…). Shown nowhere yet. */
    scope?: string | null;
    /** `false` when its `SKILL.md` says `user-invocable: false`: the model's alone, so never offered. */
    user_invocable?: boolean | null;
    /** `false` when the user switched it off for themselves: never offered. */
    enabled?: boolean | null;
    /** The MCP server's name, for a server's skill. */
    server?: string | null;
}

/** What the composer's picker lists: the skills a user may choose, in two groups. */
export interface SkillGroups {
    mine: ChatSkill[];
    system: ChatSkill[];
}

/** The slug a skill's load step carries in a conversation's history. */
const LOAD_SKILL_SLUG = 'load_skill';

/** A model step: once one has run, a later load was the model's own choice. */
const LLM_STEP_TYPE = 'llm_call';

/**
 * A name that can follow a `/`: one word. The platform checks the rest; a
 * server's skill named by its URI (`<server>:skill://…`) holds `/` and `:`.
 */
const INVOCABLE_NAME = /^\S+$/;

/**
 * The skills a user may choose: never one the model alone may load
 * (`user_invocable: false`), one the user switched off (`enabled: false`), or
 * a second entry of one name; sorted by name.
 */
export function pickableSkills(skills: readonly ChatSkill[] | null | undefined): ChatSkill[] {
    const seen = new Set<string>();
    const pickable: ChatSkill[] = [];
    for (const skill of skills ?? []) {
        const name = typeof skill?.name === 'string' ? skill.name.trim() : '';
        if (!name || !INVOCABLE_NAME.test(name) || seen.has(name)) continue;
        if (skill.user_invocable === false || skill.enabled === false) continue;
        seen.add(name);
        pickable.push(name === skill.name ? skill : { ...skill, name });
    }
    return pickable.sort((left, right) => left.name.localeCompare(right.name));
}

/** The user's own skills first, then every other one. */
export function groupSkills(skills: readonly ChatSkill[]): SkillGroups {
    return {
        mine: skills.filter(skill => skill.source === 'mine'),
        system: skills.filter(skill => skill.source !== 'mine'),
    };
}

/**
 * The skills that match what follows the `/`: a name that starts with it
 * first, then a name that holds it, then a description that holds it — case
 * ignored. An empty query matches every skill.
 */
export function filterSkills(skills: readonly ChatSkill[], query: string): ChatSkill[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [...skills];
    const startsWith: ChatSkill[] = [];
    const nameHolds: ChatSkill[] = [];
    const descriptionHolds: ChatSkill[] = [];
    for (const skill of skills) {
        const name = skill.name.toLowerCase();
        // A server's skill is found by its own name too: "issues" finds "flowdit:flowdit-issues".
        const ownName = name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
        if (name.startsWith(needle) || ownName.startsWith(needle)) startsWith.push(skill);
        else if (name.includes(needle)) nameHolds.push(skill);
        else if ((skill.description ?? '').toLowerCase().includes(needle)) descriptionHolds.push(skill);
    }
    return [...startsWith, ...nameHolds, ...descriptionHolds];
}

/** The `/` token being typed at the start of the composer: what follows the `/`, up to the first space. */
export interface SlashToken {
    query: string;
    /** Where the token ends in the text: the arguments start after it. */
    end: number;
}

/**
 * The `/` token the caret is in, or `null`: the text must start with `/`, and
 * the caret must not be past the token's end — a user writing the arguments
 * after a typed name is no longer choosing a skill.
 */
export function slashTokenAt(text: string, caret: number): SlashToken | null {
    if (!text.startsWith('/')) return null;
    const space = text.search(/\s/);
    const end = space === -1 ? text.length : space;
    if (caret < 1 || caret > end) return null;
    return { query: text.slice(1, end), end };
}

/**
 * The skill a typed `/name` at the start of the text names, or `null`:
 * the longest name that the text starts with, followed by a space or the end
 * — `/build-checklist-v2` is not `/build-checklist`.
 */
export function typedSkill(text: string, skills: readonly ChatSkill[]): ChatSkill | null {
    if (!text.startsWith('/')) return null;
    let best: ChatSkill | null = null;
    for (const skill of skills) {
        const prefix = `/${skill.name}`;
        if (!text.startsWith(prefix)) continue;
        const next = text.charAt(prefix.length);
        if (next && !/\s/.test(next)) continue;
        if (!best || skill.name.length > best.name.length) best = skill;
    }
    return best;
}

/** The message sent for a chosen skill: `/name`, then its arguments when there are any. */
export function skillPrompt(name: string, args: string): string {
    const trimmed = args.trim();
    return trimmed ? `/${name} ${trimmed}` : `/${name}`;
}

/**
 * A message's text without the `/name` of the skill it invoked, for drawing
 * the skill as a chip beside it. Text that does not start with that name is
 * returned as it is.
 */
export function withoutSkillPrefix(content: string, name: string): string {
    const prefix = `/${name}`;
    if (!content.startsWith(prefix)) return content;
    const next = content.charAt(prefix.length);
    if (next && !/\s/.test(next)) return content;
    return content.slice(prefix.length).trimStart();
}

/**
 * The skill the user chose for a turn, read back from its history: the
 * platform loads a chosen skill before the model's first step (ADR-024 §7,
 * amendment of 2026-12-17), so a `load_skill` step that comes before any
 * model step is the user's choice, and one after it the model's own.
 */
export function invokedSkillOf(job: Pick<ConversationJob, 'steps'>): string | null {
    const steps = [...(job.steps ?? [])].sort((left, right) => left.step_sequence - right.step_sequence);
    for (const step of steps) {
        if (step.step_type === LLM_STEP_TYPE) return null;
        if (step.tool_slug !== LOAD_SKILL_SLUG) continue;
        const skill = step.tool_input?.skill;
        return typeof skill === 'string' && skill.trim() ? skill.trim() : null;
    }
    return null;
}
