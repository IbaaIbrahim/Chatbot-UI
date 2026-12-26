/**
 * The platform's meta-tools, and the compact text their steps render as.
 *
 * The platform gives a run three tools of its own: `tool_search`, which finds
 * the deferred tools the turn needs, and `load_skill`, which loads a skill's
 * instructions (platform ADR-024 §6); and `read_file`, which opens a file of
 * the conversation again, or some of its pages (platform ADR-025 §6). Drawn
 * like any other tool call they read "Ran Search tools", one row per step,
 * which says nothing a user wants to know and buries the call that answered.
 * Drawn as what they did — "Loaded skill · Audit planning", "Loaded tools · Web
 * search", "Read file · report.pdf" — they say which specialist, which tools
 * and which file the answer came from, in the words of the step itself.
 *
 * The result shapes are the Orchestrator's harness tools
 * (`app/services/harness_tools.py` and `read_file.py` under
 * `services/orchestrator` in the platform repo):
 *
 * - `tool_search` → its input's `query` (or `select:<name>,…`); its output a
 *   list of content blocks, one `{ type: 'tool_reference', tool_name }` per
 *   tool found, which the model can call at once, and a text block for what
 *   the platform says beside them. A search that found tools reads as what it
 *   loaded; one that found none, as the search.
 * - `load_skill` → `{ skill, args?, path? }` in, the skill's text out; the
 *   row names the skill asked for.
 * - `read_file` → `{ file_id, pages? }` in, `pages` being one page or a range
 *   (`7`, `40-60`); its output a list of content blocks, a text block for the
 *   model and one `{ type: 'file_ref', name, page_count, first, last, … }`, the
 *   file and the pages shown. The file's name is only there, so a running read
 *   names the pages it asked for alone, and so does one whose pages the
 *   conversation showed already, which holds no `file_ref`.
 *
 * Before ADR-024 (platform ADR-018) the run had four, which transcripts from
 * then still hold and which still render as below:
 *
 * - `load_tool` → `{ loaded: string[], refused: [{ name, reason }],
 *   evicted?: string[], note? }`
 * - `load_skill` → `{ skill: { slug, name, source, uuid? }, instructions,
 *   tools_loaded: string[], tools_unavailable: string[], evicted?,
 *   evicted_skills?, note? }` — `source` is `platform` or `host`; a host
 *   (client) skill has no `uuid`, which is why the name, then the slug, is
 *   what the row reads.
 * - `search_tools` / `search_skills` → a ranked list; only the call's query is
 *   shown, since the model reads the list and the user does not need to.
 *
 * `evicted` named what a load pushed out past the run's caps (least recently
 * used first), and `note` said when the application did not answer; neither
 * changes the row, whose details show both.
 *
 * A call that failed gets no summary: the generic row says "Failed" and its
 * details hold the reason, which a summary line would only hide. (The
 * harness's own refusals — `tool_not_loaded` for a tool the run has not
 * loaded, `unknown_tool` for a name that does not exist — land on the step of
 * the tool that was called, so they render as that tool's failed row.)
 */

import { parseToolOutput } from '../api/toolOutput';
import { DEFAULT_LABELS, formatLabel, formatNumber, formatPlural } from './labels';
import type { ChatLabels, LabelValue } from './labels';
import { formatList } from './i18n';

export const META_TOOL_SLUGS = ['tool_search', 'load_skill', 'read_file', 'search_tools', 'load_tool', 'search_skills'] as const;

export type MetaToolSlug = typeof META_TOOL_SLUGS[number];

/** A step's state, as `MessageStep.toolStatus` and `ToolInvocation` carry it. */
export type MetaToolStatus = 'running' | 'completed' | 'failed';

/** The labels a meta-tool row is written in; `DEFAULT_LABELS` or a host's set. */
export type MetaToolLabels = Pick<
    ChatLabels,
    | 'metaSearchingTools'
    | 'metaSearchedTools'
    | 'metaLoadingTools'
    | 'metaLoadedTools'
    | 'metaSearchingSkills'
    | 'metaSearchedSkills'
    | 'metaLoadingSkill'
    | 'metaLoadedSkill'
> & {
    /** A plain text (every form) or plural forms. */
    metaRefused: LabelValue;
    /** Since 4.2; the library's English when left out. */
    quotedText?: string;
    /** Since 4.2; the library's English when left out. */
    parenthetical?: string;
    /** Since 5.2, as the four after it; the library's English when left out. */
    metaReadingFile?: string;
    metaReadFile?: string;
    metaReadUnnamedFile?: string;
    metaFilePage?: string;
    metaFilePages?: string;
};

export interface MetaToolDescription {
    /** The row's text, in place of the verb and tool name: "Loaded tools · a, b". */
    text: string;
    /**
     * Something of the call's own beside the text, drawn muted: a search's
     * query, what a load in progress asked for, or the pages a read is of.
     * The model's words and the platform's names are as sent; pages are in the
     * labels given.
     */
    detail?: string;
}

const META_TOOL_SET: ReadonlySet<string> = new Set(META_TOOL_SLUGS);

/**
 * The slug the platform's host requests came under before ADR-024
 * (`__host_request`): transcripts from then hold them as client tool steps,
 * which were never drawn and are never answered. The platform sends none since.
 */
export const LEGACY_HOST_REQUEST_SLUG = '__host_request';

/** Whether a step's slug is a host request from before ADR-024. */
export function isLegacyHostRequest(slug: unknown): boolean {
    return slug === LEGACY_HOST_REQUEST_SLUG;
}

/** Whether a step's slug is one of the platform's meta-tools, or one from before ADR-024. */
export function isMetaTool(slug: string | null | undefined): slug is MetaToolSlug {
    return typeof slug === 'string' && META_TOOL_SET.has(slug);
}

function stringList(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
        : [];
}

function nonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function asRecord(value: unknown): Record<string, any> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : null;
}

/** A result's content blocks of one type, in order; none for a result that is not a list of blocks. */
function contentBlocks(output: unknown, type: string): Record<string, any>[] {
    const blocks = Array.isArray(output) ? output : asRecord(output)?.content;
    if (!Array.isArray(blocks)) return [];
    return blocks.filter(block => asRecord(block)?.type === type);
}

/** The tools a `tool_search` result names, in order: its `tool_reference` blocks. */
function referencedTools(output: unknown): string[] {
    return stringList(contentBlocks(output, 'tool_reference').map(block => block.tool_name));
}

/** Pages of a file, both ends included. */
interface PageRange {
    first: number;
    last: number;
}

/** The pages a `read_file` call asked for: `7`, `40-60`. `undefined` when it named none, or none that can be read. */
function requestedPages(value: unknown): PageRange | undefined {
    const found = /^\s*(\d{1,6})\s*(?:[-–]\s*(\d{1,6})\s*)?$/.exec(String(value ?? ''));
    return found ? { first: Number(found[1]), last: Number(found[2] ?? found[1]) } : undefined;
}

/** The pages a `file_ref` block shows, `undefined` for a file of one page. */
function shownPages(file: Record<string, any>): PageRange | undefined {
    const { page_count: pageCount, first, last } = file;
    return pageCount > 1 && Number.isInteger(first) && Number.isInteger(last) ? { first, last } : undefined;
}

/** A `read_file` row: its text, with the pages beside it when there are any to name. */
function fileRow(
    text: string,
    pages: PageRange | undefined,
    labels: MetaToolLabels,
    language: string | undefined,
): MetaToolDescription {
    if (!pages) return { text };
    const first = formatNumber(pages.first, language);
    const detail = pages.first === pages.last
        ? formatLabel(labels.metaFilePage ?? DEFAULT_LABELS.metaFilePage, { page: first })
        : formatLabel(labels.metaFilePages ?? DEFAULT_LABELS.metaFilePages, { first, last: formatNumber(pages.last, language) });
    return { text, detail };
}

/**
 * The compact text a meta-tool step renders as, or `null` for the generic row.
 *
 * `null` for anything that is not a meta-tool, for a failed call (see the
 * module comment), and for a completed load that cannot say what it loaded —
 * "Loaded tools · " with nothing after it would claim a load the details may
 * contradict. `result` may be the raw `tool_output` string or already parsed.
 *
 * `toolName` turns the tool names a load reports into what the user should
 * read — the chat passes `resolveToolDisplayName` with the host's tools, so
 * `web_search` reads "Web search". Without it the names are shown as sent.
 */
export function describeMetaTool(
    slug: string,
    status: MetaToolStatus,
    args: unknown,
    result: unknown,
    labels: MetaToolLabels,
    toolName: (name: string) => string = name => name,
    language?: string,
): MetaToolDescription | null {
    if (!isMetaTool(slug) || status === 'failed') return null;
    const running = status === 'running';
    const input = asRecord(args);

    switch (slug) {
        case 'tool_search': {
            const query = nonEmptyString(input?.query);
            const searched = (): MetaToolDescription => {
                const text = running ? labels.metaSearchingTools : labels.metaSearchedTools;
                return query
                    ? { text, detail: formatLabel(labels.quotedText ?? DEFAULT_LABELS.quotedText, { text: query }) }
                    : { text };
            };
            if (running) return searched();
            const found = referencedTools(parseToolOutput(result)).map(toolName);
            return found.length > 0
                ? { text: formatLabel(labels.metaLoadedTools, { names: formatList(found, language) }) }
                : searched();
        }

        case 'search_tools':
        case 'search_skills': {
            const tools = slug === 'search_tools';
            const text = running
                ? (tools ? labels.metaSearchingTools : labels.metaSearchingSkills)
                : (tools ? labels.metaSearchedTools : labels.metaSearchedSkills);
            const query = nonEmptyString(input?.query);
            return query
                ? { text, detail: formatLabel(labels.quotedText ?? DEFAULT_LABELS.quotedText, { text: query }) }
                : { text };
        }

        case 'load_tool': {
            const requested = stringList(input?.names).map(toolName);
            if (running) {
                return requested.length > 0
                    ? { text: labels.metaLoadingTools, detail: formatList(requested, language) }
                    : { text: labels.metaLoadingTools };
            }
            const output = asRecord(parseToolOutput(result));
            // Without an output (a history row written before the output was,
            // or text that is not JSON) the call still completed, so what it
            // asked for is the best account there is; refusals are unknowable
            // then, and none are claimed.
            const loaded = output && Array.isArray(output.loaded)
                ? stringList(output.loaded).map(toolName)
                : requested;
            if (loaded.length === 0) return null;
            const refusedCount = Array.isArray(output?.refused) ? output!.refused.length : 0;
            const text = formatLabel(labels.metaLoadedTools, { names: formatList(loaded, language) });
            return {
                text: refusedCount > 0
                    ? formatLabel(labels.parenthetical ?? DEFAULT_LABELS.parenthetical, {
                        text,
                        detail: formatPlural(labels.metaRefused, refusedCount, {}, language),
                    })
                    : text,
            };
        }

        case 'load_skill': {
            const requested = nonEmptyString(input?.skill);
            if (running) {
                return requested ? { text: labels.metaLoadingSkill, detail: requested } : { text: labels.metaLoadingSkill };
            }
            const skill = asRecord(asRecord(parseToolOutput(result))?.skill);
            const name = nonEmptyString(skill?.name) ?? nonEmptyString(skill?.slug) ?? requested;
            return name ? { text: formatLabel(labels.metaLoadedSkill, { name }) } : null;
        }

        case 'read_file': {
            const requested = requestedPages(input?.pages);
            if (running) {
                return fileRow(labels.metaReadingFile ?? DEFAULT_LABELS.metaReadingFile, requested, labels, language);
            }
            const [file] = contentBlocks(parseToolOutput(result), 'file_ref');
            const name = nonEmptyString(file?.name);
            const text = name
                ? formatLabel(labels.metaReadFile ?? DEFAULT_LABELS.metaReadFile, { name })
                : labels.metaReadUnnamedFile ?? DEFAULT_LABELS.metaReadUnnamedFile;
            return fileRow(text, file ? shownPages(file) : requested, labels, language);
        }

        default:
            return null;
    }
}
