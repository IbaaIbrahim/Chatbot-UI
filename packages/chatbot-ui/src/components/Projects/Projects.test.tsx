// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GatewayStreamClient } from '../../api/GatewayStreamClient';
import type { ConversationListFilters, ConversationProject, Project, ProjectDraft } from '../../api/types';
import { MAX_PROJECT_INSTRUCTIONS_CHARS } from '../../common/projects';
import { ChatbotProvider } from '../../context/ChatbotContext';
import { ChatContainer } from '../ChatContainer/ChatContainer';
import { Composer } from '../Composer/Composer';
import { options, press, type } from '../Composer/composer.testkit';

// The attachment viewer's PDF library needs DOMMatrix, which jsdom lacks.
vi.mock('react-pdf', () => ({
    Document: () => null,
    Page: () => null,
    pdfjs: { GlobalWorkerOptions: {}, version: 'test' },
}));

/**
 * Projects (6.0, platform ADR-026 §8) as a user has them: the view in the chat's place, a
 * project's page, moving a chat, and what a chat in a project says and reaches.
 */

const AT = '2026-12-27T10:00:00Z';
const steel: Project = {
    uuid: 'steel', title: 'Steel 2027', description: 'The offers', instructions: 'Per tonne.', created_at: AT, updated_at: AT,
};
const travel: Project = { ...steel, uuid: 'travel', title: 'Travel', description: null, instructions: null };

let root: Root | null = null;
let page: HTMLElement;
let projects: Project[] = [];
let inProject: Record<string, ConversationProject | null> = {};
/** What the platform refuses, by the client's function. */
let refused: Set<string> = new Set();
let storage: { files: string[]; requests: string[]; status: number };
let client: ReturnType<typeof makeClient>;

const chat = (uuid: string) => ({
    uuid, title: `Chat ${uuid}`, created_at: AT, updated_at: AT, starred_at: null, started_by: null,
    project: inProject[uuid] ?? null,
});
const paged = <Item,>(items: Item[]) => ({ items, pagination: { total: items.length, page: 1, per_page: 20, pages: 1 } });

function makeClient() {
    let open: string | null = null;
    const answer = async <Result,>(name: string, result: () => Result): Promise<Result> => {
        if (refused.has(name)) throw Object.assign(new Error('Refused'), { status: 404 });
        return result();
    };
    const found = (uuid: string) => projects.find(project => project.uuid === uuid)!;
    return {
        sendMessage: vi.fn(async (_text: string, _onEvent: unknown, onComplete: () => void) => {
            open = 'new';
            onComplete();
        }),
        getConversationId: () => open,
        setConversationId: (id: string | null) => { open = id; },
        getConversations: vi.fn(async (_offset?: number, _limit?: number, filters: ConversationListFilters = {}) =>
            paged(Object.keys(inProject)
                .filter(uuid => filters.project === undefined || (inProject[uuid]?.uuid ?? null) === filters.project)
                .filter(uuid => `Chat ${uuid}`.toLowerCase().includes((filters.title ?? '').toLowerCase()))
                .filter(() => !filters.starred)
                .map(chat))),
        getConversationDetail: vi.fn(async (uuid: string) => ({ ...chat(uuid), jobs: [] })),
        moveConversation: vi.fn((uuid: string, project: string | null) => answer('moveConversation', () => {
            inProject[uuid] = project ? { uuid: project, title: found(project).title } : null;
            return chat(uuid);
        })),
        setProjectId: vi.fn(),
        listProjects: vi.fn((_offset: number, _limit: number) => answer('listProjects', () => paged([...projects]))),
        getProject: vi.fn((uuid: string) => answer('getProject', () => found(uuid))),
        createProject: vi.fn((draft: ProjectDraft) => answer('createProject', () => {
            const made = { ...steel, instructions: null, description: null, ...draft, uuid: 'made' } as Project;
            projects = [made, ...projects];
            return made;
        })),
        updateProject: vi.fn((uuid: string, changes: Partial<ProjectDraft>) => answer('updateProject', () => {
            projects = projects.map(project => (project.uuid === uuid ? { ...project, ...changes } : project));
            return found(uuid);
        })),
        deleteProject: vi.fn((uuid: string) => answer('deleteProject', () => {
            projects = projects.filter(project => project.uuid !== uuid);
            Object.keys(inProject).forEach(id => { if (inProject[id]?.uuid === uuid) inProject[id] = null; });
        })),
    };
}

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
});

beforeEach(() => {
    vi.useFakeTimers();
    projects = [steel, travel];
    inProject = { offers: { uuid: 'steel', title: 'Steel 2027' }, prices: { uuid: 'steel', title: 'Steel 2027' }, trip: null, lunch: null };
    refused = new Set();
    storage = { files: ['plan.pdf'], requests: [], status: 201 };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';
        storage.requests.push(`${method} ${url.replace('https://storage.test/api/v1', '')}`);
        const sent = (init.body as FormData | undefined)?.get?.('file') as File | undefined;
        const described = (name: string) => ({ uuid: name, project_uuid: 'steel', filename: name, size_bytes: 9, created_at: AT });
        if (method === 'POST' && storage.status !== 201) {
            return { ok: false, status: storage.status, text: async () => '{"code": "X", "message": "Not this one."}' };
        }
        if (method === 'POST') storage.files = [sent!.name, ...storage.files];
        if (method === 'DELETE') storage.files = storage.files.filter(name => !url.endsWith(encodeURIComponent(name)));
        return {
            ok: true, status: method === 'DELETE' ? 204 : 200,
            json: async () => ({ data: method === 'POST' ? { file: described(sent!.name) } : { files: storage.files.map(described) } }),
        };
    });
    client = makeClient();
});

afterEach(() => {
    act(() => root?.unmount());
    page.remove();
    root = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function openChat(props: Partial<React.ComponentProps<typeof ChatbotProvider>> = {}): Promise<void> {
    page = document.createElement('div');
    document.body.appendChild(page);
    root = createRoot(page);
    await act(async () => {
        root!.render(
            <ChatbotProvider
                client={client as unknown as GatewayStreamClient}
                config={{ projects: true }}
                storageApiUrl="https://storage.test"
                accessToken="token"
                {...props}
            >
                <ChatContainer mode="fullscreen" embedded footer={<Composer />} />
            </ChatbotProvider>
        );
    });
    await settle();
}

const view = () => page.querySelector<HTMLElement>('.cb-projects-view');
const dialog = () => page.querySelector<HTMLElement>('[role="dialog"]');
const bar = () => page.querySelector('.cb-chat-bar')?.textContent ?? null;
/** A button by its words, or by its name without any. */
const button = (name: string, within: Element = page): HTMLButtonElement | undefined =>
    Array.from(within.querySelectorAll('button')).find(each => each.textContent === name)
    ?? Array.from(within.querySelectorAll('button')).find(each => each.getAttribute('aria-label')?.startsWith(name));
const click = async (name: string, within?: Element) => {
    await act(async () => { button(name, within)!.click(); });
    await settle();
};
const rows = (within: Element = view()!) => Array.from(within.querySelectorAll('.cb-file-title')).map(row => row.textContent);
const openRow = async (title: string, within: Element = view()!) => {
    const row = Array.from(within.querySelectorAll('.cb-file-item')).find(each => each.querySelector('.cb-file-title')?.textContent === title)!;
    await act(async () => { row.querySelector<HTMLButtonElement>('button.cb-file-main')!.click(); });
    await settle();
};
const write = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
});
const section = (title: string) =>
    Array.from(view()!.querySelectorAll<HTMLElement>('.cb-project-section')).find(each => each.querySelector('h3')?.textContent === title)!;
const openSteel = async () => {
    await click('Projects');
    await openRow('Steel 2027');
};
const openMenuOf = async (title: string) => {
    const row = Array.from(page.querySelectorAll<HTMLElement>('.cb-conversation-item')).find(each => each.title === title)!;
    await act(async () => { row.querySelector<HTMLButtonElement>('.cb-sidebar-row-menu-btn')!.click(); });
    return row;
};
const openConversation = async (title: string) => {
    const row = Array.from(page.querySelectorAll<HTMLElement>('.cb-conversation-item')).find(each => each.title === title)!;
    await act(async () => { row.click(); });
    await settle();
};

describe('projects', () => {
    it.each([
        ['the host did not turn them on', { config: {} }],
        ['the client cannot read them', { client: (() => {
            const { listProjects: _none, ...older } = makeClient();
            return older as unknown as GatewayStreamClient;
        })() }],
    ])('are nowhere in the chat when %s', async (_why, props) => {
        await openChat(props);

        expect(button('Projects')).toBeUndefined();
        expect((await openMenuOf('Chat offers')).textContent).not.toContain('Move to project');
        await openConversation('Chat offers');
        expect(bar()).toBeNull();
    });

    it("stand in the chat's place: the list, one project, and its chats, which open in the chat", async () => {
        await openChat();
        await click('Projects');

        expect(page.querySelector('.cb-chat-view')?.getAttribute('aria-hidden')).toBe('true');
        expect(button('Projects')!.getAttribute('aria-current')).toBe('page');
        expect(rows()).toEqual(['Steel 2027', 'Travel']);
        await write(view()!.querySelector('input')!, 'TRAV');
        expect(rows()).toEqual(['Travel']);
        await write(view()!.querySelector('input')!, 'zinc');
        expect(view()!.textContent).toContain('No projects match your search.');
        await write(view()!.querySelector('input')!, '');

        await openRow('Steel 2027');
        expect(view()!.querySelector('h2')?.textContent).toBe('Steel 2027');
        expect(view()!.querySelector('.cb-project-description')?.textContent).toBe('The offers');
        expect(rows(section('Chats'))).toEqual(['Chat offers', 'Chat prices']);
        expect(section('Instructions').textContent).toContain('Per tonne.');
        expect(rows(section('Files'))).toEqual(['plan.pdf']);

        await openRow('Chat prices');
        expect(view()).toBeNull();
        expect(client.getConversationDetail).toHaveBeenLastCalledWith('prices');
        expect(bar()).toBe('Steel 2027');
        await click('Steel 2027');
        expect(view()!.querySelector('h2')?.textContent).toBe('Steel 2027');
    });

    it('step back with Escape, but not from a field, where a text may be half written', async () => {
        await openChat();
        await openSteel();
        const escape = (from: Element) => act(async () => {
            from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });

        await click('Edit', section('Instructions'));
        await escape(section('Instructions').querySelector('textarea')!);
        expect(section('Instructions').querySelector('textarea')).not.toBeNull();

        await escape(view()!.querySelector('h2')!);
        await settle();
        expect(rows()).toEqual(['Steel 2027', 'Travel']);
        await escape(view()!.querySelector('h2')!);
        expect(view()).toBeNull();
    });

    it('are made with a name, and open on their page', async () => {
        projects = [];
        await openChat();
        await click('Projects');
        expect(view()!.textContent).toContain('A project keeps chats that belong together');
        await click('New project');
        expect(button('Create project')!.disabled).toBe(true);
        await write(view()!.querySelector('input')!, '  Copper ');

        refused.add('createProject');
        await click('Create project');
        expect(view()!.querySelector('[role="alert"]')?.textContent).toBe("Couldn't save the project.");
        refused.clear();
        await click('Create project');

        expect(client.createProject).toHaveBeenLastCalledWith({ title: 'Copper', description: null });
        expect(view()!.querySelector('h2')?.textContent).toBe('Copper');
        expect(section('Chats').textContent).toContain('No chats yet.');
    });

    it("show more chats when asked, each once, though one moved up the list meanwhile", async () => {
        const every = Array.from({ length: 25 }, (_, index) => ({ ...chat(`c${index}`), title: `Chat ${index}` }));
        client.getConversations.mockImplementation(async (offset = 0, limit = 20, filters = {}) => {
            const rows = filters.project ? every : [];
            return { items: rows.slice(offset, offset + limit), pagination: { total: rows.length, page: 1, per_page: limit, pages: 2 } };
        });
        await openChat();
        await openSteel();
        expect(rows(section('Chats'))).toHaveLength(20);

        every.unshift(every.splice(22, 1)[0]);
        await click('Load more', section('Chats'));
        expect(rows(section('Chats'))).toEqual([...Array.from({ length: 22 }, (_, index) => `Chat ${index}`), 'Chat 23', 'Chat 24']);
        expect(button('Load more', section('Chats'))).toBeUndefined();
    });

    it('that are gone say so', async () => {
        await openChat();
        await click('Projects');
        refused.add('getProject');
        await openRow('Travel');
        expect(view()!.querySelector('[role="alert"]')?.textContent).toContain('This project no longer exists.');
    });
});

describe("a project's page", () => {
    it('renames the project, in the open chat too', async () => {
        await openChat();
        await openConversation('Chat offers');
        await click('Steel 2027');
        await click('Edit name and description');
        await write(view()!.querySelector<HTMLInputElement>('.cb-project-form input')!, 'Steel 2028');
        await click('Save');

        expect(client.updateProject).toHaveBeenLastCalledWith('steel', { title: 'Steel 2028', description: 'The offers' });
        expect(view()!.querySelector('h2')?.textContent).toBe('Steel 2028');
        await click('Close', view()!);
        expect(bar()).toBe('Steel 2028');
    });

    it('changes the instructions, and takes none that are too long', async () => {
        await openChat();
        await openSteel();
        await click('Edit', section('Instructions'));
        const field = section('Instructions').querySelector('textarea')!;
        expect(field.value).toBe('Per tonne.');

        await write(field, 'x'.repeat(MAX_PROJECT_INSTRUCTIONS_CHARS + 1));
        expect(field.value).toHaveLength(MAX_PROJECT_INSTRUCTIONS_CHARS + 1);
        expect(button('Save')!.disabled).toBe(true);
        expect(section('Instructions').textContent).toContain('16,001 / 16,000');

        await write(field, ' ');
        await click('Save');
        expect(client.updateProject).toHaveBeenLastCalledWith('steel', { instructions: null });
        expect(button('Add instructions')).toBeDefined();
    });

    it('takes files a message would take, until it is full, and lets them go at a second click', async () => {
        await openChat();
        await openSteel();
        const pick = (...names: string[]) => act(async () => {
            const input = section('Files').querySelector<HTMLInputElement>('input[type="file"]')!;
            Object.defineProperty(input, 'files', { configurable: true, value: names.map(name => new File(['x'], name)) });
            input.dispatchEvent(new Event('change', { bubbles: true }));
            await vi.advanceTimersByTimeAsync(0);
        });

        await pick('a.csv', 'song.mp3', 'b.docx');
        expect(rows(section('Files'))).toEqual(['b.docx', 'a.csv', 'plan.pdf']);
        expect(section('Files').querySelector('[role="alert"]')?.textContent).toBe('Unsupported file type: song.mp3');

        storage.status = 409;
        storage.requests = [];
        await pick('c.csv', 'd.csv');
        expect(section('Files').querySelector('[role="alert"]')?.textContent).toBe('A project holds at most 100 files.');
        expect(storage.requests).toEqual(['POST /projects/steel/files']);
        storage.status = 422;
        await pick('c.csv');
        expect(section('Files').querySelector('[role="alert"]')?.textContent).toBe('Not this one.');

        await click('Remove: a.csv');
        expect(rows(section('Files'))).toHaveLength(3);
        await click('Click again to remove');
        expect(storage.requests[storage.requests.length - 1]).toBe('DELETE /projects/steel/files/a.csv');
        expect(rows(section('Files'))).toEqual(['b.docx', 'plan.pdf']);
    });

    it('deletes the project at a second click, and its chats stay, in none', async () => {
        await openChat();
        await openConversation('Chat offers');
        await click('Steel 2027');
        await click('Delete project');
        expect(client.deleteProject).not.toHaveBeenCalled();
        await settle(5000);
        await click('Delete project');
        await click('Its chats stay. Click again to delete');

        expect(client.deleteProject).toHaveBeenCalledWith('steel');
        expect(rows()).toEqual(['Travel']);
        await click('Close', view()!);
        expect(bar()).toBeNull();
        expect(client.setProjectId).toHaveBeenLastCalledWith(null);
    });

    it('starts a chat in the project, which says so before its first message', async () => {
        await openChat();
        await openConversation('Chat trip');
        expect(client.setProjectId).not.toHaveBeenCalledWith('steel');
        await openSteel();
        await click('New chat', view()!);

        expect([view(), bar()]).toEqual([null, 'Steel 2027']);
        expect(client.setProjectId).toHaveBeenLastCalledWith('steel');
        await type('Compare the offers');
        await press('Enter');
        await settle();
        expect(client.sendMessage).toHaveBeenCalledOnce();
        expect(bar()).toBe('Steel 2027');

        // A chat in none is one, and so is a new one from the sidebar.
        await openConversation('Chat trip');
        expect(bar()).toBeNull();
        expect(client.setProjectId).toHaveBeenLastCalledWith(null);
        await openSteel();
        await click('New chat', page.querySelector('.cb-sidebar-nav')!);
        expect([view(), bar()]).toEqual([null, null]);
    });
});

describe('a chat', () => {
    it('moves to a project from its menu, and out of it', async () => {
        await openChat();
        await openConversation('Chat trip');
        await click('Move to project', await openMenuOf('Chat trip'));

        expect(dialog()!.textContent).toContain('Chat trip');
        expect(rows(dialog()!)).toEqual(['Steel 2027', 'Travel']);
        await openRow('Travel', dialog()!);
        expect(client.moveConversation).toHaveBeenLastCalledWith('trip', 'travel');
        expect([dialog(), bar()]).toEqual([null, 'Travel']);

        await click('Move to project', await openMenuOf('Chat trip'));
        expect(rows(dialog()!)).toEqual(['No project', 'Steel 2027', 'Travel']);
        // The one it is in is ticked, and nothing to press.
        expect(dialog()!.querySelectorAll('button.cb-file-main')).toHaveLength(2);
        await openRow('No project', dialog()!);
        expect(client.moveConversation).toHaveBeenLastCalledWith('trip', null);
        expect([dialog(), bar()]).toEqual([null, null]);
    });

    it('that is not open moves without a word in the open one, and stays where it is when refused', async () => {
        await openChat();
        await openConversation('Chat trip');
        refused.add('moveConversation');
        await click('Move to project', await openMenuOf('Chat lunch'));
        await openRow('Steel 2027', dialog()!);
        expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe("Couldn't move the chat.");

        refused.clear();
        await openRow('Steel 2027', dialog()!);
        expect(inProject.lunch?.uuid).toBe('steel');
        expect([dialog(), bar()]).toEqual([null, null]);
    });

    it("offers with @ its own project's chats, asked for at once, and one in none those in none", async () => {
        await openChat();
        await openConversation('Chat trip');
        client.getConversations.mockClear();
        await type('@');
        await settle(300);
        expect(options().map(option => option.textContent)).toEqual(['Chat lunch']);
        expect(client.getConversations).not.toHaveBeenCalled();
        await type('@lu');
        await settle(300);
        expect(client.getConversations).toHaveBeenLastCalledWith(0, 20, { title: 'lu', project: null });

        await type('');
        await openConversation('Chat offers');
        await type('@');
        await settle(300);
        expect(options().map(option => option.textContent)).toEqual(['Chat prices']);
        expect(client.getConversations).toHaveBeenLastCalledWith(0, 20, { title: '', project: 'steel' });
    });
});
