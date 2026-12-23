// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MarkdownContent } from '../MarkdownContent/MarkdownContent';

/**
 * A table of an answer and its buttons: the full view, "Copy as Markdown" and
 * "Maximize width".
 */

const TABLE = '| Site | Open |\n| - | -: |\n| **North** plant | 12 |';

let root: Root | null = null;
let page: HTMLElement;
const writeText = vi.fn();

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** `content` in a transcript 1000px wide whose column is `columnWidth`, both centred on the same line. */
function render(content: string, { columnWidth = 600, inTranscript = true } = {}) {
    if (!root) {
        document.body.innerHTML = `<div class="${inTranscript ? 'cb-scroll-view' : ''}"><div class="column"></div></div>`;
        page = document.body.querySelector<HTMLElement>('.column')!;
        const transcript = page.parentElement!;
        vi.spyOn(transcript, 'clientWidth', 'get').mockReturnValue(1000);
        transcript.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 600);
        page.getBoundingClientRect = () => new DOMRect((1000 - columnWidth) / 2, 0, columnWidth, 600);
        root = createRoot(page);
    }
    act(() => root!.render(<MarkdownContent content={content} />));
}

const frame = () => page.querySelector<HTMLElement>('.cb-md-table')!;
const button = (label: string, within: ParentNode = page) => within.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const entries = (within: ParentNode = page) => Array.from(within.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
const openMenu = (within: ParentNode = page) => {
    act(() => button('More actions', within).click());
    return entries(within).map(entry => entry.textContent);
};
const choose = (label: string, within: ParentNode = page) => act(async () => {
    entries(within).find(entry => entry.textContent === label)!.click();
});

describe('a table\'s buttons', () => {
    it('copy its markdown, and say so for a moment', async () => {
        vi.useFakeTimers();
        render(`Before.\n\n${TABLE}\n\nAfter.`);
        openMenu();
        await choose('Copy as Markdown');
        expect(writeText).toHaveBeenCalledWith(TABLE);
        expect(entries()).toEqual([]);
        expect(document.activeElement).toBe(button('Copied!'));

        act(() => { vi.advanceTimersByTime(2000); });
        expect(button('More actions')).not.toBeNull();
    });

    it('copy a table in a quote or a list without what its lines open with', async () => {
        const quoted = TABLE.split('\n').map(line => `> ${line}`).join('\n');
        render(quoted);
        openMenu();
        await choose('Copy as Markdown');
        expect(writeText).toHaveBeenLastCalledWith(TABLE);

        render(`- An item:\n\n${TABLE.split('\n').map(line => `  ${line}`).join('\n')}`);
        openMenu();
        await choose('Copy as Markdown');
        expect(writeText).toHaveBeenLastCalledWith(TABLE);
    });

    it('do not say "copied" when it was not', async () => {
        writeText.mockRejectedValue(new Error('not allowed'));
        document.execCommand = vi.fn().mockReturnValue(false);
        render(TABLE);
        openMenu();
        await choose('Copy as Markdown');
        expect(button('Copied!')).toBeNull();
        expect(button('More actions')).not.toBeNull();
    });
});

describe('a table\'s width', () => {
    it('is the transcript\'s, short of its edges, and its column\'s again', async () => {
        render(TABLE);
        expect(openMenu()).toEqual(['Copy as Markdown', 'Maximize width']);
        await choose('Maximize width');
        // 200px of the transcript on each side of the column, 16 of them kept free.
        expect(frame().classList.contains('is-wide')).toBe(true);
        expect([frame().style.marginLeft, frame().style.marginRight]).toEqual(['-184px', '-184px']);

        expect(openMenu()).toEqual(['Copy as Markdown', 'Restore width']);
        await choose('Restore width');
        expect(frame().classList.contains('is-wide')).toBe(false);
        expect(frame().style.marginLeft).toBe('');
    });

    it('stays as chosen while the answer goes on', async () => {
        render(TABLE);
        openMenu();
        await choose('Maximize width');
        render(`${TABLE}\n| South plant | 3 |\n\nMore.`);
        expect(frame().classList.contains('is-wide')).toBe(true);
        expect(page.querySelectorAll('tbody tr')).toHaveLength(2);
    });

    it('is not offered where there is nothing to gain', () => {
        render(TABLE, { columnWidth: 960 });
        expect(openMenu()).toEqual(['Copy as Markdown']);
    });

    it('is not offered outside a transcript', () => {
        render(TABLE, { inTranscript: false });
        expect(openMenu()).toEqual(['Copy as Markdown']);
    });
});

describe('a table\'s full view', () => {
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

    it('is a dialog with the whole table, closed by Escape, back where it was opened', () => {
        render('| # | المشكلة |\n| - | - |\n| 1 | تحتاج إلى صيانة |');
        act(() => button('Expand').click());
        expect(dialog()!.getAttribute('aria-label')).toBe('Table');
        expect(dialog()!.querySelector('tbody')!.textContent).toBe(page.querySelector('tbody')!.textContent);
        expect(dialog()!.querySelector('table')!.getAttribute('dir')).toBe('rtl');
        expect(document.activeElement).toBe(button('Close', dialog()!));

        act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(button('Expand'));
    });

    it('copies too, and has no width to choose', async () => {
        render(TABLE);
        act(() => button('Expand').click());
        expect(openMenu(dialog()!)).toEqual(['Copy as Markdown']);
        await choose('Copy as Markdown', dialog()!);
        expect(writeText).toHaveBeenCalledWith(TABLE);
    });
});
