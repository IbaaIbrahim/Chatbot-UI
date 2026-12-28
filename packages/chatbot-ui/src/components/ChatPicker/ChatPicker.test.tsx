// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { StreamChatClient } from '../../api/StreamClient';
import type { ConversationListFilters, ConversationSummary } from '../../api/types';
import type { ChatbotConfig } from '../../common/chatbotConfig';
import { DEFAULT_LABELS } from '../../common/labels';
import type { ChatSkill } from '../../common/skills';
import { ChatbotProvider } from '../../context/ChatbotContext';
import { useChatRuntime } from '../../store/hooks';
import type { ChatRuntime } from '../../store/types';
import { Composer } from '../Composer/Composer';
import {
    activeOption, click, listbox, marked, moveCaret, options, press, textarea, type, written,
} from '../Composer/composer.testkit';
import { MessageBubble } from '../MessageBubble/MessageBubble';

// The attachment viewer's PDF library needs DOMMatrix, which jsdom lacks; no
// attachment is drawn here.
vi.mock('react-pdf', () => ({
    Document: () => null,
    Page: () => null,
    pdfjs: { GlobalWorkerOptions: {}, version: 'test' },
}));

/**
 * The composer's `@` menu (6.0, platform ADR-026 §6): the user's other chats at an `@`, the
 * latest first, filtered by title; a chosen one is `@its title` in the text, and a link to
 * that chat in what is sent.
 */

const L = DEFAULT_LABELS;
const ID = {
    travel: '11111111-1111-4111-8111-111111111111',
    budget: '22222222-2222-4222-8222-222222222222',
    old: '33333333-3333-4333-8333-333333333333',
    starred: '44444444-4444-4444-8444-444444444444',
};

const summary = (uuid: string, title: string, day: string, starred = false): ConversationSummary => ({
    uuid,
    title,
    created_at: `2026-12-${day}T09:00:00Z`,
    updated_at: `2026-12-${day}T09:00:00Z`,
    starred_at: starred ? '2026-12-01T09:00:00Z' : null,
});

const RECENT = [summary(ID.travel, 'Travel to Berlin', '27'), summary(ID.budget, 'Budget 2027', '20')];
const STARRED = [summary(ID.starred, 'House rules', '25', true)];
/** Only the server knows it: older than the page the list has. */
const OLD = summary(ID.old, 'Budget of the old house', '02');

let root: Root | null = null;
let container: HTMLElement | null = null;
let runtime: ChatRuntime | null = null;

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    runtime = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
});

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
        getConversations: vi.fn(async (_offset?: number, _limit?: number, filters: ConversationListFilters = {}) => {
            const { starred, title } = filters;
            const items = title !== undefined
                ? [...RECENT, ...STARRED, OLD].filter(chat => chat.title!.toLowerCase().includes(title.toLowerCase()))
                : starred ? STARRED : RECENT;
            return { items, pagination: { total: 40, page: 1, per_page: 20, pages: 2 } };
        }),
        getConversationDetail: vi.fn(async (uuid: string) => ({ uuid, title: 'Budget 2027', jobs: [] })),
    };
}

const Probe: React.FC = () => {
    runtime = useChatRuntime();
    return null;
};

async function mount(
    { client = fakeClient(), config, skills, children }: {
        client?: ReturnType<typeof fakeClient>;
        config?: ChatbotConfig;
        skills?: ChatSkill[];
        children?: React.ReactNode;
    } = {},
): Promise<ReturnType<typeof fakeClient>> {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root!.render(
            <ChatbotProvider
                client={client as unknown as StreamChatClient}
                open
                onOpenChange={() => undefined}
                config={config}
                skills={skills ? { list: async () => skills } : undefined}
            >
                <Probe />
                <Composer />
                {children}
            </ChatbotProvider>
        );
    });
    // The provider reads the chats as it mounts.
    await act(async () => undefined);
    return client;
}

const titles = (): string[] => options().map(option => option.textContent ?? '');
const titleSearches = (client: ReturnType<typeof fakeClient>): string[] => client.getConversations.mock.calls
    .flatMap(([, , filters]) => (filters?.title === undefined ? [] : [filters.title]));

/** The pause after which the server is asked, and its answer. */
const pause = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });

describe('the @ menu', () => {
    it('opens on a typed @ with the latest chats first, and asks the server nothing for them', async () => {
        const client = await mount();

        await type('as in @');

        expect(titles()).toEqual(['Travel to Berlin', 'House rules', 'Budget 2027']);
        expect(listbox()?.getAttribute('aria-label')).toBe(L.sidebarTitle);
        expect(textarea().getAttribute('aria-controls')).toBe(listbox()!.id);
        expect(activeOption()?.textContent).toBe('Travel to Berlin');
        expect(container!.querySelector('.cb-composer-hint')?.textContent).toBe(L.typeToFilter);
        await pause();
        expect(titleSearches(client)).toEqual([]);
    });

    it('filters by title as the user types, and has the server find the older ones once they pause', async () => {
        const client = await mount();

        await type('@bu');
        expect(titles()).toEqual(['Budget 2027']);
        await type('@bud');
        await pause();

        expect(titleSearches(client)).toEqual(['bud']);
        expect(titles()).toEqual(['Budget 2027', 'Budget of the old house']);
    });

    it('is not there where no chat has what is typed, nor inside a word', async () => {
        const client = await mount();

        for (const text of ['@sam', 'sam@', 'mail sam@bud']) {
            await type(text);
            await pause();
            expect(listbox()).toBeNull();
        }
        await type('@sam');
        await press('Enter');
        expect(client.sendMessage.mock.calls[0][0]).toBe('@sam');
    });

    it('puts the chosen chat\'s title in the text, marked, and sends a link to it', async () => {
        const client = await mount();

        await type('Compare @bud| with this');
        await press('Enter');
        expect(written()).toBe('Compare @Budget 2027 |with this');
        expect(marked()).toEqual(['@Budget 2027']);
        expect(listbox()).toBeNull();
        expect(client.sendMessage).not.toHaveBeenCalled();

        await press('Enter');
        expect(client.sendMessage.mock.calls[0][0]).toBe(`Compare [@Budget 2027](#session_${ID.budget}) with this`);

        // Nothing is named in the next message.
        await type('@Budget 2027 again');
        expect(marked()).toEqual([]);
    });

    it('chooses with the arrows, Tab or a click, and a name changed by hand names nothing', async () => {
        const client = await mount();

        await type('@');
        await press('ArrowDown');
        await press('Tab');
        expect(textarea().value).toBe('@House rules ');
        await type('@House rules and @');
        await click(options()[0]);
        expect(textarea().value).toBe('@House rules and @Travel to Berlin ');
        await type('@House rule and @Travel to Berlin');
        expect(marked()).toEqual(['@Travel to Berlin']);
        await press('Enter');
        expect(client.sendMessage.mock.calls[0][0]).toBe(`@House rule and [@Travel to Berlin](#session_${ID.travel})`);
    });

    it('closes on Escape, on a caret moved away, and as the box is left', async () => {
        await mount();

        await type('@bu');
        await press('Escape');
        await type('@bud');
        expect(listbox()).toBeNull();

        await type('and @bud');
        expect(listbox()).not.toBeNull();
        await moveCaret(2);
        expect(listbox()).toBeNull();

        await type('and @budg');
        expect(listbox()).not.toBeNull();
        await act(async () => { textarea().dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
        expect(listbox()).toBeNull();
    });

    it('leaves out the open chat', async () => {
        await mount();
        await act(async () => { await runtime!.actions.selectConversation(ID.budget); });

        await type('@');
        expect(titles()).toEqual(['Travel to Berlin', 'House rules']);
    });

    it('is not there when the host turns it off', async () => {
        const client = await mount({ config: { composer: { mentions: false } } });

        await type('@bud');
        await pause();
        expect(listbox()).toBeNull();
        expect(titleSearches(client)).toEqual([]);
    });

    it('is quiet when the server cannot say, with the chats at hand still there', async () => {
        const client = await mount();
        const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        client.getConversations.mockRejectedValueOnce(new Error('Gateway 502'));

        await type('@bud');
        await pause();
        expect(titles()).toEqual(['Budget 2027']);
        expect(reported).toHaveBeenCalledTimes(1);
    });

    it('never runs a skill whose name is in the title of a chat', async () => {
        const client = fakeClient();
        const chat = summary(ID.budget, 'Try /build-checklist now', '28');
        client.getConversations.mockImplementation(async () => (
            { items: [chat], pagination: { total: 1, page: 1, per_page: 20, pages: 1 } }
        ));
        await mount({ client, skills: [{ name: 'build-checklist', source: 'mine' }] });

        await type('@try');
        await press('Enter');
        await press('Enter');

        expect(client.sendMessage.mock.calls[0][0]).toBe(`[@Try /build-checklist now](#session_${ID.budget})`);
        expect(client.sendMessage.mock.calls[0][5]).toBeUndefined();
    });
});

describe('a message that names a chat', () => {
    it('shows its title as a link, which opens it', async () => {
        const client = await mount({
            children: <MessageBubble id="u1" role="user" content={`See [@Plan \\[draft\\]](#session_${ID.budget}).`} />,
        });

        const link = container!.querySelector('.cb-message-bubble a')!;
        expect(link.textContent).toBe('@Plan [draft]');
        expect(link.getAttribute('dir')).toBe('ltr');
        await click(link);
        expect(client.getConversationDetail).toHaveBeenCalledWith(ID.budget);
    });

    it('keeps the direction of a title in the other script', async () => {
        await mount({
            children: <MessageBubble id="u1" role="user" content={`Is [@أسعار 2027](#session_${ID.budget}) 640?`} />,
        });
        expect(container!.querySelector('.cb-message-bubble a')!.getAttribute('dir')).toBe('rtl');
    });
});
