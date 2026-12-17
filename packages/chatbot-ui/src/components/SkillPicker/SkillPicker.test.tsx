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
 * groups; typed `/` or the button opens it; the keyboard moves and chooses in
 * it while focus stays in the text; a chosen skill is a chip and rides on the
 * job as `invoked_skill`, the text starting with its `/name`.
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
    .map(option => option.querySelector('.cb-skill-option-name')?.textContent ?? '');
const activeOption = (): string | null => {
    const id = textarea().getAttribute('aria-activedescendant');
    return id ? document.getElementById(id)?.querySelector('.cb-skill-option-name')?.textContent ?? null : null;
};

async function type(value: string): Promise<void> {
    await act(async () => {
        const field = textarea();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
        field.setSelectionRange(value.length, value.length);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

async function press(key: string): Promise<void> {
    await act(async () => {
        textarea().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
}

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

        expect(container!.querySelector(`button[aria-label="${L.skillPicker}"]`)).toBeNull();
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
        const headings = Array.from(container!.querySelectorAll('.cb-skill-group-heading')).map(h => h.textContent);
        expect(headings).toEqual([L.mySkills, L.systemSkills]);
        expect(optionNames()).toEqual(['/build-checklist', '/flowdit:flowdit-issues', '/review-report']);
        expect(textarea().getAttribute('aria-controls')).toBe(listbox()!.id);
        expect(activeOption()).toBe('/build-checklist');
    });

    it('filters as the user types, and says when nothing matches', async () => {
        await mount(fakeClient(), { skills: adapter() });

        await type('/issu');
        expect(optionNames()).toEqual(['/flowdit:flowdit-issues']);

        await type('/nothing');
        expect(optionNames()).toEqual([]);
        expect(container!.querySelector('[role="status"]')?.textContent).toBe('No skill matches “nothing”.');
    });

    it('chooses with the arrows and Enter: the skill becomes a chip and is sent as invoked_skill', async () => {
        const client = fakeClient();
        await mount(client, { skills: adapter() });

        await type('/');
        await press('ArrowDown');
        expect(activeOption()).toBe('/flowdit:flowdit-issues');
        await press('ArrowUp');
        await press('Enter');

        expect(listbox()).toBeNull();
        expect(container!.querySelector('.cb-skill-chip-name')?.textContent).toBe('/build-checklist');
        expect(textarea().value).toBe('');

        await type('make a forklift check');
        await press('Enter');

        expect(client.sendMessage).toHaveBeenCalledTimes(1);
        const [text, , , , , options] = client.sendMessage.mock.calls[0];
        expect(text).toBe('/build-checklist make a forklift check');
        expect(options).toEqual({ invokedSkill: 'build-checklist' });
        expect(container!.querySelector('.cb-composer .cb-skill-chip')).toBeNull();
    });

    it('keeps what was typed after the token as the skill\'s arguments, and sends a skill alone', async () => {
        const client = fakeClient();
        await mount(client, { skills: adapter() });

        await type('/rev');
        await press('Tab');
        expect(container!.querySelector('.cb-skill-chip-name')?.textContent).toBe('/review-report');

        await press('Enter');
        expect(client.sendMessage.mock.calls[0][0]).toBe('/review-report');
        expect(client.sendMessage.mock.calls[0][5]).toEqual({ invokedSkill: 'review-report' });
    });

    it('closes on Escape until the token changes, and a chip comes off with its button', async () => {
        await mount(fakeClient(), { skills: adapter() });

        await type('/bui');
        await press('Escape');
        expect(listbox()).toBeNull();
        await type('/buil');
        expect(listbox()).not.toBeNull();

        await press('Enter');
        await click(container!.querySelector(`button[aria-label="${L.removeSkill}"]`)!);
        expect(container!.querySelector('.cb-skill-chip')).toBeNull();
    });

    it('sends a typed /name that names one of the user\'s skills as invoked_skill, and one that names none as text', async () => {
        const client = fakeClient();
        await mount(client, { skills: adapter() });

        await type('/flowdit:flowdit-issues open ones');
        await press('Enter');
        expect(client.sendMessage.mock.calls[0][0]).toBe('/flowdit:flowdit-issues open ones');
        expect(client.sendMessage.mock.calls[0][5]).toEqual({ invokedSkill: 'flowdit:flowdit-issues' });

        await type('/etc/hosts');
        await press('Enter');
        expect(client.sendMessage.mock.calls[1][0]).toBe('/etc/hosts');
        expect(client.sendMessage.mock.calls[1][5]).toBeUndefined();
    });

    it('opens from the / button, and offers the host\'s settings when it has them', async () => {
        const onManage = vi.fn();
        const client = fakeClient();
        await mount(client, { skills: adapter({ onManage }) });

        await click(container!.querySelector(`button[aria-label="${L.skillPicker}"]`)!);
        expect(textarea().value).toBe('/');
        expect(optionNames()).toContain(L.manageSkills);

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
        expect(optionNames()).toEqual(['/build-checklist', '/flowdit:flowdit-issues', '/review-report']);
    });
});

describe('a message sent with a skill', () => {
    it('shows the skill as a chip and the text without its /name', async () => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        await act(async () => {
            root!.render(
                <ChatbotProvider client={fakeClient() as unknown as StreamChatClient} open onOpenChange={() => undefined}>
                    <MessageBubble id="u1" role="user" content="/build-checklist make a forklift check" invokedSkill="build-checklist" />
                    <MessageBubble id="u2" role="user" content="/review-report" invokedSkill="review-report" />
                </ChatbotProvider>
            );
        });

        const [first, second] = Array.from(container.querySelectorAll('.cb-message-row'));
        expect(first.querySelector('.cb-skill-chip-name')?.textContent).toBe('/build-checklist');
        expect(first.querySelector('.cb-message-bubble')?.textContent).toBe('make a forklift check');
        expect(second.querySelector('.cb-skill-chip-name')?.textContent).toBe('/review-report');
        expect(second.querySelector('.cb-message-bubble')).toBeNull();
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
