// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { StreamChatClient } from '../../api/StreamClient';
import type { StandingEntry } from '../../api/types';
import { DEFAULT_LABELS } from '../../common/labels';
import type { ChatSkill } from '../../common/skills';
import { ChatbotProvider } from '../../context/ChatbotContext';
import { useChatRuntime, useChatState } from '../../store/hooks';
import type { ChatRuntime, SkillsAdapter, StandingContextService } from '../../store/types';
import { Composer } from '../Composer/Composer';
import { MessageBubble } from '../MessageBubble/MessageBubble';

// The attachment viewer's PDF library needs DOMMatrix, which jsdom lacks; no
// attachment is drawn here.
vi.mock('react-pdf', () => ({
    Document: () => null,
    Page: () => null,
    pdfjs: { GlobalWorkerOptions: {}, version: 'test' },
}));

/**
 * The composer's `/` picker (5.1): the skills the host's adapter lists, in two
 * groups; a `/` typed anywhere or the `+` menu opens it; the keyboard moves and
 * chooses in it while focus stays in the text; a chosen skill is `/name` in
 * the text where the `/` was typed, and rides on the job as `invoked_skill`.
 */

const L = DEFAULT_LABELS;

let root: Root | null = null;
let container: HTMLElement | null = null;
let runtime: ChatRuntime | null = null;

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    runtime = null;
    vi.restoreAllMocks();
});

const SKILLS: ChatSkill[] = [
    { name: 'build-checklist', description: 'Builds a checklist from a description.', source: 'mine' },
    { name: 'review-report', description: 'Reviews a report.', source: 'system' },
    { name: 'flowdit:flowdit-issues', description: 'Reads issues.', source: 'system', server: 'flowdit' },
    { name: 'model-only', source: 'system', user_invocable: false },
    { name: 'switched-off', source: 'system', enabled: false },
];

function fakeClient() {
    return {
        sendMessage: vi.fn(async (
            _text: string,
            _onEvent: unknown,
            onComplete: () => void,
            _onError?: unknown,
            _fileIds?: string[],
            _options?: { invokedSkill?: string | null },
        ) => onComplete()),
        getConversationId: () => null,
        setConversationId: () => undefined,
        reset: () => undefined,
        getConversations: async () => ({ items: [], pagination: { total: 0, page: 1, per_page: 20, pages: 0 } }),
    };
}

const Probe: React.FC = () => {
    runtime = useChatRuntime();
    const can = useChatState(s => s.canManageStandingContext);
    return <span className="probe">{can ? 'can' : 'cannot'}</span>;
};

async function mount(
    client: ReturnType<typeof fakeClient>,
    props: { skills?: SkillsAdapter; standingContext?: StandingContextService } = {},
): Promise<HTMLElement> {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root!.render(
            <ChatbotProvider client={client as unknown as StreamChatClient} open onOpenChange={() => undefined} {...props}>
                <Probe />
                <Composer />
            </ChatbotProvider>
        );
    });
    // The provider reads the skills when the chat opens.
    await act(async () => undefined);
    return container;
}

const textarea = (): HTMLTextAreaElement => container!.querySelector('textarea')!;
const listbox = (): HTMLElement | null => container!.querySelector('[role="listbox"]');
const optionNames = (): string[] => Array.from(container!.querySelectorAll('[role="option"]'))
    .map(option => option.firstElementChild?.textContent ?? '');
const activeOption = (): string | null => {
    const id = textarea().getAttribute('aria-activedescendant');
    return id ? document.getElementById(id)?.firstElementChild?.textContent ?? null : null;
};

/** Types `value`, the caret at its `|`, or at its end without one. */
async function type(value: string): Promise<void> {
    const text = value.replace('|', '');
    const caret = value.includes('|') ? value.indexOf('|') : text.length;
    await act(async () => {
        const field = textarea();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
        field.setSelectionRange(caret, caret);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

async function press(key: string): Promise<void> {
    await act(async () => {
        textarea().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
}

/** Moves the caret without typing, as the arrows or a click do. */
async function moveCaret(position: number): Promise<void> {
    await act(async () => {
        const field = textarea();
        field.focus();
        field.setSelectionRange(position, position);
        field.dispatchEvent(new Event('select', { bubbles: true }));
        document.dispatchEvent(new Event('selectionchange'));
        field.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
    });
}

/** The text with a `|` at the caret. */
const written = (): string => {
    const { value, selectionStart } = textarea();
    return `${value.slice(0, selectionStart)}|${value.slice(selectionStart)}`;
};

/** What is marked in the composer's text: the skill the message will run. */
const marked = (): string[] => Array.from(container!.querySelectorAll('.cb-composer-highlights .cb-skill-mention'))
    .map(mark => mark.textContent ?? '');

async function click(element: Element): Promise<void> {
    await act(async () => {
        (element as HTMLElement).click();
    });
}

const adapter = (overrides: Partial<SkillsAdapter> = {}): SkillsAdapter & { list: ReturnType<typeof vi.fn> } => ({
    list: vi.fn(async () => SKILLS),
    ...overrides,
}) as SkillsAdapter & { list: ReturnType<typeof vi.fn> };

describe('the skill picker', () => {
    it('is not offered without a skills adapter, and a typed /name is sent as text', async () => {
        const client = fakeClient();
        await mount(client);

        expect(container!.querySelector(`button[aria-label="${L.composerMenu}"]`)).toBeNull();
        await type('/build-checklist go');
        expect(listbox()).toBeNull();
        await press('Enter');

        expect(client.sendMessage).toHaveBeenCalledTimes(1);
        expect(client.sendMessage.mock.calls[0][0]).toBe('/build-checklist go');
        expect(client.sendMessage.mock.calls[0][5]).toBeUndefined();
    });

    it('opens on a typed slash with the user\'s own skills first, never one they may not choose', async () => {
        const skills = adapter();
        await mount(fakeClient(), { skills });
        expect(skills.list).toHaveBeenCalled();

        await type('/');

        expect(listbox()?.getAttribute('aria-label')).toBe(L.skillPicker);
        const headings = Array.from(container!.querySelectorAll('.cb-menu-heading')).map(h => h.textContent);
        expect(headings).toEqual([L.mySkills, L.systemSkills]);
        expect(optionNames()).toEqual(['build-checklist', 'flowdit:flowdit-issues', 'review-report']);
        expect(textarea().getAttribute('aria-controls')).toBe(listbox()!.id);
        expect(activeOption()).toBe('build-checklist');
    });

    it('filters as the user types, and says when nothing matches', async () => {
        await mount(fakeClient(), { skills: adapter() });

        await type('/');
        expect(container!.querySelector('.cb-composer-hint')?.textContent).toBe(L.typeToFilter);

        await type('/issu');
        expect(optionNames()).toEqual(['flowdit:flowdit-issues']);
        expect(container!.querySelector('.cb-composer-hint')).toBeNull();

        await type('/flowdit:flowdit-i');
        expect(optionNames()).toEqual(['flowdit:flowdit-issues']);

        await type('/nothing');
        expect(optionNames()).toEqual([]);
        expect(container!.querySelector('[role="status"]')?.textContent).toBe('No skill matches “nothing”.');
    });

    it('opens in the middle of a sentence, and not inside a word, a URL or a path', async () => {
        await mount(fakeClient(), { skills: adapter() });

        await type('please /| for the forklifts');
        expect(optionNames()).toHaveLength(3);
        // The hint would be drawn over the words after the caret.
        expect(container!.querySelector('.cb-composer-hint')).toBeNull();
        await type('first line\n/rev');
        expect(optionNames()).toEqual(['review-report']);

        for (const text of ['and/', 'https://example.com/', 'src/', '/etc/']) {
            await type(text);
            expect(listbox(), text).toBeNull();
        }
    });

    it('puts a skill chosen with the arrows and Enter where the / was typed, and sends it as invoked_skill', async () => {
        const client = fakeClient();
        await mount(client, { skills: adapter() });

        await type('Please use /| for the forklifts');
        await press('ArrowDown');
        expect(activeOption()).toBe('flowdit:flowdit-issues');
        await press('ArrowUp');
        await press('Enter');

        expect(listbox()).toBeNull();
        expect(client.sendMessage).not.toHaveBeenCalled();
        expect(written()).toBe('Please use /build-checklist |for the forklifts');
        expect(marked()).toEqual(['/build-checklist']);
        expect(document.activeElement).toBe(textarea());

        await press('Enter');
        expect(client.sendMessage).toHaveBeenCalledTimes(1);
        const [text, , , , , options] = client.sendMessage.mock.calls[0];
        expect(text).toBe('Please use /build-checklist for the forklifts');
        expect(options).toEqual({ invokedSkill: 'build-checklist' });
        expect(textarea().value).toBe('');
    });

    it('chooses with Tab or a click, and sends a skill alone', async () => {
        const client = fakeClient();
        await mount(client, { skills: adapter() });

        await type('/rev');
        await press('Tab');
        expect(written()).toBe('/review-report |');

        await type('/');
        await click(container!.querySelectorAll('[role="option"]')[1]);
        expect(written()).toBe('/flowdit:flowdit-issues |');
        expect(container!.querySelector('.cb-skill-chip')).toBeNull();

        await press('Enter');
        expect(client.sendMessage.mock.calls[0][0]).toBe('/flowdit:flowdit-issues');
        expect(client.sendMessage.mock.calls[0][5]).toEqual({ invokedSkill: 'flowdit:flowdit-issues' });
    });

    it('takes a skill off as its name is deleted, like any text', async () => {
        const client = fakeClient();
        await mount(client, { skills: adapter() });
        await type('go /rev');
        await press('Enter');
        expect(marked()).toEqual(['/review-report']);

        await type('go /review-repor');
        expect(marked()).toEqual([]);
        await type('go ');
        await press('Enter');

        expect(client.sendMessage.mock.calls[0][0]).toBe('go');
        expect(client.sendMessage.mock.calls[0][5]).toBeUndefined();
    });

    it('runs one skill per message: the one picked last, the other left as text', async () => {
        const client = fakeClient();
        await mount(client, { skills: adapter() });

        await type('/bui');
        await press('Enter');
        await type(`${textarea().value}then /rev`);
        await press('Enter');

        expect(textarea().value).toBe('/build-checklist then /review-report ');
        expect(marked()).toEqual(['/review-report']);
        await press('Enter');
        expect(client.sendMessage.mock.calls[0][0]).toBe('/build-checklist then /review-report');
        expect(client.sendMessage.mock.calls[0][5]).toEqual({ invokedSkill: 'review-report' });

        // Nothing of it is left for the next message: the first one named runs.
        await type('/build-checklist or /review-report ');
        expect(marked()).toEqual(['/build-checklist']);
    });

    it('closes on Escape for as long as that / is typed, leaving the text alone', async () => {
        await mount(fakeClient(), { skills: adapter() });

        await type('about 5 /d');
        await press('Escape');
        expect(listbox()).toBeNull();
        expect(textarea().value).toBe('about 5 /d');
        await type('about 5 /day');
        expect(listbox()).toBeNull();

        await type('about 5 /day /');
        expect(listbox()).not.toBeNull();
    });

    it('closes when the caret moves off the token, and does not open on a name already written', async () => {
        await mount(fakeClient(), { skills: adapter() });

        await type('/bui');
        await moveCaret(2);
        expect(listbox()).toBeNull();
        await moveCaret(4);
        expect(listbox()).toBeNull();
    });

    it('sends a typed /name that names one of the user\'s skills as invoked_skill, and one that names none as text', async () => {
        const client = fakeClient();
        await mount(client, { skills: adapter() });

        await type('Show the open ones, /flowdit:flowdit-issues, please');
        await press('Enter');
        expect(client.sendMessage.mock.calls[0][0]).toBe('Show the open ones, /flowdit:flowdit-issues, please');
        expect(client.sendMessage.mock.calls[0][5]).toEqual({ invokedSkill: 'flowdit:flowdit-issues' });

        await type('/etc/hosts');
        await press('Enter');
        expect(client.sendMessage.mock.calls[1][0]).toBe('/etc/hosts');
        expect(client.sendMessage.mock.calls[1][5]).toBeUndefined();
    });

    it('runs the text in the direction of the user\'s words, not of a skill\'s name', async () => {
        await mount(fakeClient(), { skills: adapter() });

        await type('/build-checklist ');
        expect(textarea().hasAttribute('dir')).toBe(false);
        await type('/build-checklist للرافعات');
        expect(textarea().getAttribute('dir')).toBe('rtl');
        expect(container!.querySelector('.cb-composer-highlights')?.getAttribute('dir')).toBe('rtl');
        await type('/build-checklist for forklifts');
        expect(textarea().getAttribute('dir')).toBe('ltr');
    });

    it('opens from the + menu, and offers the host\'s settings when it has them', async () => {
        const onManage = vi.fn();
        const client = fakeClient();
        await mount(client, { skills: adapter({ onManage }) });

        const openFromMenu = async () => {
            await click(container!.querySelector(`button[aria-label="${L.composerMenu}"]`)!);
            await click(Array.from(container!.querySelectorAll('[role="menuitem"]'))
                .find(item => item.textContent?.startsWith(L.skillPicker))!);
        };
        await openFromMenu();
        expect(textarea().value).toBe('/');
        expect(optionNames()).toContain(L.manageSkills);

        // In a text it types the / where the caret is, apart from the word before.
        await type('make| it');
        await openFromMenu();
        expect(written()).toBe('make /| it');
        expect(listbox()).not.toBeNull();

        // Enter on a query that matches nothing sends the text, not the settings…
        await type('/zzz');
        await press('Enter');
        expect(onManage).not.toHaveBeenCalled();
        expect(client.sendMessage).toHaveBeenCalledTimes(1);

        // …and reaches them once the user moves to the entry.
        await type('/zzz');
        await press('ArrowDown');
        await press('Enter');
        expect(onManage).toHaveBeenCalledTimes(1);
    });

    it('says when the skills could not be read, and reads them again on request', async () => {
        let failing = true;
        const list = vi.fn(async () => {
            if (failing) throw new Error('down');
            return SKILLS;
        });
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await mount(fakeClient(), { skills: { list } });

        // The provider's read when the chat opened failed, and so does the
        // one the picker makes as it opens.
        await type('/');
        await act(async () => undefined);
        expect(list).toHaveBeenCalledTimes(2);
        expect(container!.querySelector('[role="status"]')?.textContent).toBe(L.skillsLoadFailed);
        expect(optionNames()).toEqual([L.retrySkills]);

        failing = false;
        await press('ArrowDown');
        await press('Enter');
        await act(async () => undefined);

        expect(list).toHaveBeenCalledTimes(3);
        expect(optionNames()).toEqual(['build-checklist', 'flowdit:flowdit-issues', 'review-report']);
    });
});

describe('a message sent with a skill', () => {
    it('reads as written, the skill marked where the user put it', async () => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        await act(async () => {
            root!.render(
                <ChatbotProvider client={fakeClient() as unknown as StreamChatClient} open onOpenChange={() => undefined}>
                    <MessageBubble id="u1" role="user" content="Please use /build-checklist, not /review-report." invokedSkill="build-checklist" />
                    <MessageBubble id="u2" role="user" content="/review-report" invokedSkill="review-report" />
                    <MessageBubble id="u3" role="user" content="make a forklift check" invokedSkill="build-checklist" />
                </ChatbotProvider>
            );
        });

        const [first, second, unnamed] = Array.from(container.querySelectorAll('.cb-message-row'));
        const marks = (row: Element) => Array.from(row.querySelectorAll('.cb-skill-mention')).map(mark => mark.textContent);
        expect(first.querySelector('.cb-message-bubble')?.textContent).toBe('Please use /build-checklist, not /review-report.');
        expect(marks(first)).toEqual(['/build-checklist']);
        expect(second.querySelector('.cb-message-bubble')?.textContent).toBe('/review-report');
        expect(marks(second)).toEqual(['/review-report']);
        expect(container.querySelectorAll('.cb-skill-chip')).toHaveLength(1);

        // A host may send one its text does not name.
        expect(unnamed.querySelector('.cb-skill-chip-name')?.textContent).toBe('/build-checklist');
        expect(unnamed.querySelector('.cb-message-bubble')?.textContent).toBe('make a forklift check');
    });
});

describe('the standingContext adapter', () => {
    it('offers "Memory & instructions" through the host, filling in what is editable', async () => {
        const entries = [
            { uuid: 'mine', scope: 'user', kind: 'memory', body: 'Mine.' },
            { uuid: 'org', scope: 'tenant', kind: 'instruction', body: 'The organisation\'s.' },
        ] as unknown as StandingEntry[];
        const standingContext: StandingContextService = {
            list: vi.fn(async () => entries),
            create: vi.fn(),
            update: vi.fn(),
            remove: vi.fn(async () => undefined),
        };
        await mount(fakeClient(), { standingContext });

        expect(container!.querySelector('.probe')?.textContent).toBe('can');
        const listed = await runtime!.services.standingContext.list();
        expect(listed.map(entry => [entry.uuid, entry.editable])).toEqual([['mine', true], ['org', false]]);
        await runtime!.services.standingContext.remove('mine');
        expect(standingContext.remove).toHaveBeenCalledWith('mine');
    });
});
