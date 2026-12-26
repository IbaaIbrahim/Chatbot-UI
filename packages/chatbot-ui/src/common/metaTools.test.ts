import { describe, expect, it } from 'vitest';
import { DEFAULT_LABELS } from './labels';
import { LEGACY_HOST_REQUEST_SLUG, META_TOOL_SLUGS, describeMetaTool, isLegacyHostRequest, isMetaTool } from './metaTools';
import { DEFAULT_TOOL_NAMES, resolveToolDisplayName } from './toolConfig';

const describe_ = (
    slug: string,
    status: 'running' | 'completed' | 'failed',
    args: unknown,
    result: unknown,
    toolName?: (name: string) => string,
) => describeMetaTool(slug, status, args, result, DEFAULT_LABELS, toolName);

describe('isMetaTool', () => {
    it('recognises the platform\'s three (ADR-024, ADR-025) and those from before, for older transcripts', () => {
        expect([...META_TOOL_SLUGS]).toEqual(['tool_search', 'load_skill', 'read_file', 'search_tools', 'load_tool', 'search_skills']);
        for (const slug of META_TOOL_SLUGS) expect(isMetaTool(slug)).toBe(true);
    });

    it('rejects everything else', () => {
        for (const slug of ['web_search', 'switch_agent', 'load_tools', 'Load tools', '', null, undefined]) {
            expect(isMetaTool(slug)).toBe(false);
        }
    });

    it('gives every meta-tool a default name for the generic row', () => {
        for (const slug of META_TOOL_SLUGS) expect(DEFAULT_TOOL_NAMES[slug]).toBeTruthy();
        // Kept so transcripts from before 4.0 still read well.
        expect(DEFAULT_TOOL_NAMES.switch_agent).toBe('Switch agent');
    });
});

describe('describeMetaTool — tool_search (ADR-024)', () => {
    const blocks = [
        { type: 'tool_reference', tool_name: 'checklist_read' },
        { type: 'tool_reference', tool_name: 'checklist_add_items' },
        { type: 'text', text: 'Not in this run: x.' },
    ];
    const loadedRow = (names: string[]) => describe_('load_tool', 'completed', {}, { loaded: names });

    it('running shows the query', () => {
        expect(describe_('tool_search', 'running', { query: 'checklist' }, undefined))
            .toEqual({ text: 'Searching tools…', detail: '“checklist”' });
    });

    it('done reads as the tools it found, which the model can call at once', () => {
        expect(describe_('tool_search', 'completed', { query: 'checklist' }, JSON.stringify(blocks)))
            .toEqual(loadedRow(['checklist_read', 'checklist_add_items']));
        expect(describe_('tool_search', 'completed', { query: 'select:checklist_read' }, { content: blocks.slice(0, 1) }))
            .toEqual(loadedRow(['checklist_read']));
    });

    it('names the tools through the given function', () => {
        const row = describe_('tool_search', 'completed', { query: 'checklist' }, blocks, name => name.toUpperCase());
        expect(row?.text).toContain('CHECKLIST_READ');
    });

    it('found nothing: the search, with its query', () => {
        expect(describe_('tool_search', 'completed', { query: 'zzz' }, [{ type: 'text', text: 'No tool matched the search.' }]))
            .toEqual({ text: 'Searched tools', detail: '“zzz”' });
        expect(describe_('tool_search', 'completed', {}, undefined)).toEqual({ text: 'Searched tools' });
    });

    it('a failed search falls back to the generic row', () => {
        expect(describe_('tool_search', 'failed', { query: 'x' }, undefined)).toBeNull();
    });
});

describe('isLegacyHostRequest', () => {
    it('recognises only the reserved slug of the host requests from before ADR-024', () => {
        expect(isLegacyHostRequest(LEGACY_HOST_REQUEST_SLUG)).toBe(true);
        for (const slug of ['tool_search', 'host_request', '', null, undefined]) expect(isLegacyHostRequest(slug)).toBe(false);
    });
});

describe('describeMetaTool — searches', () => {
    it('search_tools: running, done, with and without a query', () => {
        expect(describe_('search_tools', 'running', { query: 'checklist' }, undefined))
            .toEqual({ text: 'Searching tools…', detail: '“checklist”' });
        expect(describe_('search_tools', 'completed', { query: '  checklist ' }, '{"tools":[]}'))
            .toEqual({ text: 'Searched tools', detail: '“checklist”' });
        expect(describe_('search_tools', 'completed', {}, undefined)).toEqual({ text: 'Searched tools' });
        expect(describe_('search_tools', 'completed', { query: '   ' }, undefined)).toEqual({ text: 'Searched tools' });
    });

    it('search_skills: running, done, missing arguments', () => {
        expect(describe_('search_skills', 'running', { query: 'audit' }, undefined))
            .toEqual({ text: 'Searching skills…', detail: '“audit”' });
        expect(describe_('search_skills', 'completed', null, null)).toEqual({ text: 'Searched skills' });
    });

    it('a failed search falls back to the generic row', () => {
        expect(describe_('search_tools', 'failed', { query: 'x' }, 'boom')).toBeNull();
        expect(describe_('search_skills', 'failed', { query: 'x' }, 'boom')).toBeNull();
    });
});

describe('describeMetaTool — load_tool', () => {
    it('running shows what was asked for', () => {
        expect(describe_('load_tool', 'running', { names: ['a', 'b'] }, undefined))
            .toEqual({ text: 'Loading tools…', detail: 'a, b' });
        expect(describe_('load_tool', 'running', {}, undefined)).toEqual({ text: 'Loading tools…' });
    });

    it('done lists what was loaded, from a JSON string or an object', () => {
        const output = { loaded: ['a', 'b'], refused: [] };
        expect(describe_('load_tool', 'completed', { names: ['a', 'b'] }, JSON.stringify(output)))
            .toEqual({ text: 'Loaded tools · a, b' });
        expect(describe_('load_tool', 'completed', { names: ['a', 'b'] }, output))
            .toEqual({ text: 'Loaded tools · a, b' });
    });

    it('counts refusals, and lists only what was actually loaded', () => {
        const output = { loaded: ['a'], refused: [{ name: 'b', reason: 'not_in_snapshot' }] };
        expect(describe_('load_tool', 'completed', { names: ['a', 'b'] }, output))
            .toEqual({ text: 'Loaded tools · a (1 refused)' });
    });

    it('nothing loaded at all falls back to the generic row', () => {
        const output = { loaded: [], refused: [{ name: 'a', reason: 'cap_reached' }, { name: 'b', reason: 'x' }] };
        expect(describe_('load_tool', 'completed', { names: ['a', 'b'] }, output)).toBeNull();
    });

    it('a missing or unparseable output falls back to the names asked for', () => {
        expect(describe_('load_tool', 'completed', { names: ['a'] }, undefined)).toEqual({ text: 'Loaded tools · a' });
        expect(describe_('load_tool', 'completed', { names: ['a'] }, 'not json')).toEqual({ text: 'Loaded tools · a' });
        expect(describe_('load_tool', 'completed', {}, undefined)).toBeNull();
    });

    it('resolves tool names through the given function', () => {
        const output = { loaded: ['web_search', 'my_tool'], refused: [] };
        expect(describe_('load_tool', 'completed', {}, output, name => resolveToolDisplayName(name)))
            .toEqual({ text: 'Loaded tools · Web search, My Tool' });
    });

    it('a failed load falls back to the generic row', () => {
        expect(describe_('load_tool', 'failed', { names: ['a'] }, { loaded: ['a'], refused: [] })).toBeNull();
    });
});

describe('describeMetaTool — load_skill', () => {
    const skill = { uuid: 'u-1', slug: 'audit-planning', name: 'Audit planning' };

    it('running shows the skill asked for', () => {
        expect(describe_('load_skill', 'running', { skill: 'audit-planning' }, undefined))
            .toEqual({ text: 'Loading skill…', detail: 'audit-planning' });
        expect(describe_('load_skill', 'running', {}, undefined)).toEqual({ text: 'Loading skill…' });
    });

    it('done names the skill: its name, else its slug, else the argument', () => {
        const output = { skill, instructions: '# Plan', tools_loaded: ['a'], tools_unavailable: [] };
        expect(describe_('load_skill', 'completed', { skill: 'audit-planning' }, JSON.stringify(output)))
            .toEqual({ text: 'Loaded skill · Audit planning' });
        expect(describe_('load_skill', 'completed', { skill: 'x' }, { skill: { slug: 'audit-planning' } }))
            .toEqual({ text: 'Loaded skill · audit-planning' });
        expect(describe_('load_skill', 'completed', { skill: 'audit-planning' }, undefined))
            .toEqual({ text: 'Loaded skill · audit-planning' });
    });

    it('tools the skill could not bring do not change the row', () => {
        const output = { skill, instructions: '', tools_loaded: [], tools_unavailable: ['b', 'c'] };
        expect(describe_('load_skill', 'completed', { skill: 'audit-planning' }, output))
            .toEqual({ text: 'Loaded skill · Audit planning' });
    });

    it('nothing to name falls back to the generic row', () => {
        expect(describe_('load_skill', 'completed', {}, undefined)).toBeNull();
        expect(describe_('load_skill', 'completed', {}, 'not json')).toBeNull();
    });

    it('a failed load falls back to the generic row', () => {
        expect(describe_('load_skill', 'failed', { skill: 'audit-planning' }, { skill })).toBeNull();
    });
});

describe('describeMetaTool — read_file (ADR-025)', () => {
    const FILE_ID = '6f0c1b9e-3c43-4a55-9a56-0a8f3f0f7a11';
    /** The result as the platform writes it: a text for the model, then the file and the pages shown. */
    const shown = (name: string, pageCount: number, first: number, last: number) => [
        { type: 'text', text: `Pages ${first}-${last} of ${pageCount} of '${name}' are shown after these results.` },
        {
            type: 'file_ref', file_id: FILE_ID, name, form: 'document', page_count: pageCount,
            first, last, text_page_count: pageCount, size_bytes: 48_213,
        },
    ];

    it('running shows the pages asked for, since the call holds no name', () => {
        expect(describe_('read_file', 'running', { file_id: FILE_ID, pages: '40-60' }, undefined))
            .toEqual({ text: 'Reading file…', detail: 'pages 40–60' });
        expect(describe_('read_file', 'running', { file_id: FILE_ID, pages: ' 7 ' }, undefined))
            .toEqual({ text: 'Reading file…', detail: 'page 7' });
        expect(describe_('read_file', 'running', { file_id: FILE_ID, pages: 7 }, undefined))
            .toEqual({ text: 'Reading file…', detail: 'page 7' });
    });

    it('running without pages, or with pages that cannot be read, is the read alone', () => {
        for (const pages of [undefined, null, '', 'the first ones', '2-']) {
            expect(describe_('read_file', 'running', { file_id: FILE_ID, pages }, undefined)).toEqual({ text: 'Reading file…' });
        }
        expect(describe_('read_file', 'running', undefined, undefined)).toEqual({ text: 'Reading file…' });
    });

    it('done names the file and the pages shown, from a JSON string or the blocks', () => {
        const blocks = shown('report.pdf', 9, 2, 4);
        const row = { text: 'Read file · report.pdf', detail: 'pages 2–4' };
        expect(describe_('read_file', 'completed', { file_id: FILE_ID, pages: '2-4' }, JSON.stringify(blocks))).toEqual(row);
        expect(describe_('read_file', 'completed', { file_id: FILE_ID, pages: '2-4' }, blocks)).toEqual(row);
        expect(describe_('read_file', 'completed', {}, { content: blocks })).toEqual(row);
    });

    it('done names one page as one, and all of them when no pages were asked for', () => {
        expect(describe_('read_file', 'completed', { pages: '7' }, shown('report.pdf', 9, 7, 7)))
            .toEqual({ text: 'Read file · report.pdf', detail: 'page 7' });
        expect(describe_('read_file', 'completed', {}, shown('report.pdf', 9, 1, 9)))
            .toEqual({ text: 'Read file · report.pdf', detail: 'pages 1–9' });
    });

    it('a file of one page names no pages, even when the call did', () => {
        expect(describe_('read_file', 'completed', { pages: '1' }, shown('photo.png', 1, 1, 1)))
            .toEqual({ text: 'Read file · photo.png' });
    });

    it('pages shown already come without the file: the read, with the pages asked for', () => {
        const already = [{ type: 'text', text: "Pages 2-4 of 9 of 'report.pdf' are shown already in this conversation, above." }];
        expect(describe_('read_file', 'completed', { pages: '2-4' }, already)).toEqual({ text: 'Read a file', detail: 'pages 2–4' });
        expect(describe_('read_file', 'completed', {}, already)).toEqual({ text: 'Read a file' });
        expect(describe_('read_file', 'completed', {}, undefined)).toEqual({ text: 'Read a file' });
    });

    it('a refused read falls back to the generic row', () => {
        expect(describe_('read_file', 'failed', { file_id: FILE_ID, pages: '1-90' }, undefined)).toBeNull();
    });

    it('is written in the labels and the numbers of the language', () => {
        const labels = { ...DEFAULT_LABELS, metaReadFile: 'Datei gelesen · {name}', metaFilePages: 'Seiten {first} bis {last}' };
        expect(describeMetaTool('read_file', 'completed', {}, shown('Bericht.pdf', 2000, 1200, 1210), labels, undefined, 'de'))
            .toEqual({ text: 'Datei gelesen · Bericht.pdf', detail: 'Seiten 1.200 bis 1.210' });
    });

    it('is the library\'s English for a host\'s labels from before 5.2', () => {
        const { metaReadingFile, metaReadFile, metaReadUnnamedFile, metaFilePage, metaFilePages, ...older } = DEFAULT_LABELS;
        const row = (status: 'running' | 'completed', pages: string, result?: unknown) =>
            describeMetaTool('read_file', status, { pages }, result, older);
        expect(row('running', '7')).toEqual({ text: metaReadingFile, detail: 'page 7' });
        expect(row('completed', '2-4', shown('report.pdf', 9, 2, 4))).toEqual({ text: 'Read file · report.pdf', detail: 'pages 2–4' });
        expect(row('completed', '7')).toEqual({ text: metaReadUnnamedFile, detail: 'page 7' });
    });
});

describe('describeMetaTool — anything else', () => {
    it('returns null for a tool that is not a meta-tool', () => {
        expect(describe_('web_search', 'completed', { query: 'x' }, 'y')).toBeNull();
    });

    it('is written in the labels it is given', () => {
        const labels = { ...DEFAULT_LABELS, metaLoadedTools: 'Werkzeuge geladen · {names}', metaRefused: '{count} abgelehnt' };
        const output = { loaded: ['a'], refused: [{ name: 'b', reason: 'x' }] };
        expect(describeMetaTool('load_tool', 'completed', {}, output, labels))
            .toEqual({ text: 'Werkzeuge geladen · a (1 abgelehnt)' });
    });
});
