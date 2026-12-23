// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { StreamChatClient } from '../../api/StreamClient';
import { DEFAULT_LABELS } from '../../common/labels';
import type { ChatMcpServer } from '../../common/mcpServers';
import { ChatbotProvider } from '../../context/ChatbotContext';
import type { McpServersAdapter, SkillsAdapter } from '../../store/types';
import { Composer } from '../Composer/Composer';

/**
 * The composer's `+` menu (5.1): with a `skills` or an `mcpServers` adapter it
 * offers files, the skills and the user's MCP servers, each with a switch that
 * moves at once, goes through the host and goes back when the host refuses.
 */

const L = DEFAULT_LABELS;

const SERVERS: ChatMcpServer[] = [
    { uuid: 'slack', name: 'slack', enabled: false },
    { uuid: 'flowdit', name: 'flowdit', enabled: true },
];

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    vi.restoreAllMocks();
});

const client = {
    sendMessage: async () => undefined,
    getConversationId: () => null,
    setConversationId: () => undefined,
    reset: () => undefined,
    getConversations: async () => ({ items: [], pagination: { total: 0, page: 1, per_page: 20, pages: 0 } }),
} as unknown as StreamChatClient;

const adapter = (overrides: Partial<McpServersAdapter> = {}) => ({
    list: vi.fn(async () => SERVERS),
    setEnabled: vi.fn(async (_uuid: string, _enabled: boolean) => undefined),
    ...overrides,
});

async function mount(props: { mcpServers?: McpServersAdapter; skills?: SkillsAdapter }): Promise<void> {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root!.render(
            <ChatbotProvider client={client} open onOpenChange={() => undefined} {...props}>
                <Composer />
            </ChatbotProvider>
        );
    });
}

const button = (label: string): HTMLButtonElement | null => container!.querySelector(`button[aria-label="${label}"]`);
const items = (): string[] => Array.from(container!.querySelectorAll('[role="menuitem"]'))
    .map(item => item.querySelector('.cb-menu-item-label')?.textContent ?? '');
const item = (label: string): HTMLButtonElement => Array.from(container!.querySelectorAll<HTMLButtonElement>('.cb-menu-item'))
    .find(row => row.querySelector('.cb-menu-item-label')?.textContent === label)!;
const list = (): HTMLElement | null => container!.querySelector('[role="dialog"]');
const switches = (): Record<string, string | null> => Object.fromEntries(
    Array.from(container!.querySelectorAll('[role="switch"]'))
        .map(row => [row.querySelector('.cb-menu-item-label')!.textContent, row.getAttribute('aria-checked')])
);

const click = (element: HTMLElement) => act(async () => element.click());
const press = (key: string) => act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
});
async function openList(): Promise<void> {
    await click(button(L.composerMenu)!);
    await click(item(L.mcpServers));
}

describe('the composer menu', () => {
    it('is not there without an adapter: the + chooses files, as before', async () => {
        await mount({});

        expect(button(L.addAttachment)).not.toBeNull();
        expect(button(L.composerMenu)).toBeNull();
    });

    it('offers files, and the skills and the MCP servers when the host lists them', async () => {
        const skills = { list: async () => [{ name: 'build-checklist' }] };
        await mount({ mcpServers: adapter() });
        await click(button(L.composerMenu)!);
        expect(items()).toEqual([L.addFiles, L.mcpServers]);

        act(() => root?.unmount());
        container?.remove();
        await mount({ skills });
        await click(button(L.composerMenu)!);
        expect(items()).toEqual([L.addFiles, L.skillPicker]);

        act(() => root?.unmount());
        container?.remove();
        await mount({ mcpServers: adapter(), skills });
        await click(button(L.composerMenu)!);
        expect(items()).toEqual([L.addFiles, L.skillPicker, L.mcpServers]);

        await click(item(L.skillPicker));
        expect(items()).toEqual([]);
        expect(container!.querySelector('textarea')!.value).toBe('/');
        expect(container!.querySelector('[role="listbox"]')).not.toBeNull();
    });

    it('lists the servers by name with their switches, and filters them', async () => {
        const mcpServers = adapter();
        await mount({ mcpServers });
        expect(mcpServers.list).not.toHaveBeenCalled();
        await openList();

        expect(mcpServers.list).toHaveBeenCalledTimes(1);
        expect(switches()).toEqual({ flowdit: 'true', slack: 'false' });

        const search = list()!.querySelector('input')!;
        const searchFor = (query: string) => act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, query);
            search.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await searchFor('SLA');
        expect(switches()).toEqual({ slack: 'false' });
        await searchFor('jira');
        expect(list()!.querySelector('[role="status"]')?.textContent).toBe('No connection matches “jira”.');
    });

    it('moves a switch at once, through the host, and reads the skills again once it is kept', async () => {
        let keep: () => void = () => undefined;
        const setEnabled = vi.fn((_uuid: string, _enabled: boolean) => new Promise<void>(resolve => { keep = resolve; }));
        const listSkills = vi.fn(async () => []);
        await mount({ mcpServers: adapter({ setEnabled }), skills: { list: listSkills } });
        await openList();
        const reads = listSkills.mock.calls.length;

        await click(item('flowdit'));
        expect(switches().flowdit).toBe('false');
        expect(setEnabled).toHaveBeenCalledWith('flowdit', false);
        expect(listSkills).toHaveBeenCalledTimes(reads);

        await act(async () => keep());
        expect(switches().flowdit).toBe('false');
        expect(listSkills).toHaveBeenCalledTimes(reads + 1);
    });

    it('puts a switch back when the host refuses', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await mount({ mcpServers: adapter({ setEnabled: async () => { throw new Error('refused'); } }) });
        await openList();

        await click(item('slack'));
        expect(switches().slack).toBe('false');
    });

    it('sends the switches of one server in turn, so the last one pressed stands', async () => {
        const settle: Array<() => void> = [];
        const setEnabled = vi.fn((_uuid: string, _enabled: boolean) => new Promise<void>(resolve => settle.push(resolve)));
        await mount({ mcpServers: adapter({ setEnabled }) });
        await openList();

        await click(item('flowdit'));
        await click(item('flowdit'));
        expect(setEnabled.mock.calls).toEqual([['flowdit', false]]);
        await act(async () => settle[0]());
        expect(setEnabled.mock.calls).toEqual([['flowdit', false], ['flowdit', true]]);
        await act(async () => settle[1]());
        expect(switches().flowdit).toBe('true');
    });

    it('is not undone by a list the host answered before the switch', async () => {
        let answer: (servers: ChatMcpServer[]) => void = () => undefined;
        const reads = vi.fn()
            .mockResolvedValueOnce(SERVERS)
            .mockImplementationOnce(() => new Promise<ChatMcpServer[]>(resolve => { answer = resolve; }));
        await mount({ mcpServers: adapter({ list: reads }) });
        await openList();
        await press('Escape');
        await press('Escape');
        await openList();
        expect(reads).toHaveBeenCalledTimes(2);

        await click(item('flowdit'));
        await act(async () => answer(SERVERS));
        expect(switches().flowdit).toBe('false');
    });

    it('is worked by the keyboard: into the list, back out of it, and closed onto the button', async () => {
        await mount({ mcpServers: adapter() });
        await click(button(L.composerMenu)!);
        // The storage API is not configured here, so "Add files" takes no focus.
        expect(document.activeElement).toBe(item(L.mcpServers));

        await press('ArrowRight');
        expect(list()!.contains(document.activeElement)).toBe(true);
        await press('ArrowDown');
        await press('ArrowDown');
        expect((document.activeElement as HTMLElement).getAttribute('role')).toBe('switch');

        await press('Escape');
        expect(list()).toBeNull();
        expect(document.activeElement).toBe(item(L.mcpServers));
        await press('Escape');
        expect(items()).toEqual([]);
        expect(document.activeElement).toBe(button(L.composerMenu));
    });

    it('opens the list under the pointer and closes it on another row, but not on the way to the list', async () => {
        // Room for the list beside the menu: jsdom lays nothing out.
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box(this: HTMLElement) {
            return new DOMRect(0, 0, this.classList.contains('cb-menu') ? 232 : 1000, 600);
        });
        await mount({ mcpServers: adapter(), skills: { list: async () => [] } });
        await click(button(L.composerMenu)!);
        const over = (element: Element) => act(async () => {
            element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
        });
        const wait = (ms: number) => act(() => new Promise<void>(resolve => { setTimeout(resolve, ms); }));

        await over(item(L.mcpServers));
        expect(list()).not.toBeNull();
        expect(items()).toHaveLength(3);

        // Across "Skills" and on into the list.
        await over(item(L.skillPicker));
        await over(list()!);
        await wait(200);
        expect(list()).not.toBeNull();

        await over(item(L.skillPicker));
        expect(list()).not.toBeNull();
        await wait(200);
        expect(list()).toBeNull();
        expect(items()).toHaveLength(3);
    });

    it('closes on a press outside it', async () => {
        await mount({ mcpServers: adapter() });
        await openList();
        await act(async () => {
            document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        });
        expect(list()).toBeNull();
        expect(items()).toEqual([]);
    });

    it('opens the host\'s settings when it has them, and says when the servers could not be read', async () => {
        const onManage = vi.fn();
        await mount({ mcpServers: adapter({ onManage }) });
        await openList();
        await click(item(L.manageMcpServers));
        expect(onManage).toHaveBeenCalledTimes(1);
        expect(list()).toBeNull();

        act(() => root?.unmount());
        container?.remove();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const reads = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(SERVERS);
        await mount({ mcpServers: adapter({ list: reads }) });
        await openList();
        expect(list()!.querySelector('[role="status"]')?.textContent).toBe(L.mcpServersLoadFailed);
        await click(item(L.retryMcpServers));
        expect(switches()).toEqual({ flowdit: 'true', slack: 'false' });
    });
});
