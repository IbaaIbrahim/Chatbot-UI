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
 * A chosen skill is text: `/name` where the user put it, anywhere in the
 * message. The message is sent as written, with the name beside it as the job's
 * `invoked_skill`, which the platform loads before the model's first step. The
 * platform reads a `/name` by itself only at the very start of a message, so
 * for one further in, `invoked_skill` is what runs it. Pure and free of I/O.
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

/** The `/` token being typed: from its `/` to the caret. */
export interface SlashToken {
    /** What follows the `/`, up to the caret. */
    query: string;
    /** Where the `/` is. */
    start: number;
    /** The caret: what is after it is not part of the token. */
    end: number;
}

/**
 * The `/` token the caret is at the end of, or `null`. The `/` must open the
 * text or follow whitespace, so one inside a word (`and/or`), a URL or a path
 * (`src/app`) is text, and so is a second `/` after it (`/etc/hosts`, `//`) —
 * except past a colon, where a server's skill named by its URI has its own
 * (`<server>:skill://…`).
 */
export function slashTokenAt(text: string, caret: number): SlashToken | null {
    let start = caret;
    while (start > 0 && !/\s/.test(text.charAt(start - 1))) start -= 1;
    if (start === caret || text.charAt(start) !== '/') return null;
    const query = text.slice(start + 1, caret);
    const slash = query.indexOf('/');
    if (slash !== -1 && !query.slice(0, slash).includes(':')) return null;
    return { query, start, end: caret };
}

/** A text, and where the caret goes in it. */
export interface TextEdit {
    text: string;
    caret: number;
}

/**
 * The text with a `/` typed at `caret`, for the composer's own button: a space
 * goes before it where it would otherwise join a word and be read as text.
 */
export function insertSlash(text: string, caret: number): TextEdit {
    const before = text.slice(0, caret);
    const gap = before && !/\s$/.test(before) ? ' ' : '';
    return { text: `${before}${gap}/${text.slice(caret)}`, caret: caret + gap.length + 1 };
}

/**
 * The text with `/name` in place of the token, everything around it kept, and
 * the caret after the space that follows it. The rest of a word the caret was
 * inside goes with the token only when it spells the same name
 * (`/bui|ld-check`); a word the `/` was typed against stays (`/|forklifts`).
 */
export function insertSkill(text: string, token: SlashToken, name: string): TextEdit {
    const restOfWord = /^\S*/.exec(text.slice(token.end))?.[0] ?? '';
    const spellsName = name.startsWith(token.query + restOfWord);
    const after = text.slice(token.end + (spellsName ? restOfWord.length : 0));
    const before = text.slice(0, token.start);
    return {
        text: `${before}/${name}${after.startsWith(' ') ? '' : ' '}${after}`,
        caret: before.length + name.length + 2,
    };
}

/** A skill's `/name` in a text: the skill, and where the `/` starts and the name ends. */
export interface SkillMention {
    skill: ChatSkill;
    start: number;
    end: number;
}

/** What may follow a name and not be part of it: the sentence's own punctuation. */
const TRAILING_PUNCTUATION = /^[.,;:!?…)\]}'"»”’،؛؟。、]*$/;

/**
 * Every `/name` in the text that names one of `skills`, in the text's order:
 * at its start or after whitespace, and the whole word but for punctuation
 * after it — `/build-checklist-v2` is not `/build-checklist`, and
 * `/etc/hosts` is not `/etc`.
 */
export function skillMentions(text: string, skills: readonly ChatSkill[]): SkillMention[] {
    const mentions: SkillMention[] = [];
    for (const word of text.matchAll(/(^|\s)\/(\S+)/g)) {
        let best: ChatSkill | null = null;
        for (const skill of skills) {
            if (!word[2].startsWith(skill.name)) continue;
            if (!TRAILING_PUNCTUATION.test(word[2].slice(skill.name.length))) continue;
            if (!best || skill.name.length > best.name.length) best = skill;
        }
        if (!best) continue;
        const start = (word.index ?? 0) + word[1].length;
        mentions.push({ skill: best, start, end: start + 1 + best.name.length });
    }
    return mentions;
}

/**
 * The skill a message runs, or `null`: one skill runs per message, so of
 * several `/name`s it is the one picked last (`picked`), while the text still
 * has it, and otherwise the first.
 */
export function skillToInvoke(mentions: readonly SkillMention[], picked: string | null): ChatSkill | null {
    const named = mentions.find(mention => mention.skill.name === picked) ?? mentions[0];
    return named?.skill ?? null;
}

/** A message for a chosen skill, for a host that sends one itself: `/name`, then its arguments when there are any. */
export function skillPrompt(name: string, args: string): string {
    const trimmed = args.trim();
    return trimmed ? `/${name} ${trimmed}` : `/${name}`;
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
