// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GatewayStreamClient } from '../../api/GatewayStreamClient';
import type { ChatSession, ConversationDetail, ConversationJob, SessionWaiting } from '../../api/types';
import { ChatbotProvider } from '../../context/ChatbotContext';
import { SESSIONS_REFRESH_SECONDS } from '../../hooks/useSessions';
import { ConversationSidebar } from '../ConversationSidebar/ConversationSidebar';
import { MainChat } from '../MainChat/MainChat';

// The attachment viewer's PDF library needs DOMMatrix, which jsdom lacks.
vi.mock('react-pdf', () => ({
    Document: () => null,
    Page: () => null,
    pdfjs: { GlobalWorkerOptions: {}, version: 'test' },
}));

/** The card of a session call, in a chat: what it shows, what its buttons do, and how often it asks. */

const CHAT = 'chat-1';
const SESSION = 'session-1';
const TURN = 'job-session';

let root: Root | null = null;
let container: HTMLElement | null = null;
let sessions: ChatSession[] = [];
let details: Record<string, ConversationDetail> = {};
let client: ReturnType<typeof makeClient>;

function makeJob(overrides: Partial<ConversationJob> = {}): ConversationJob {
    return {
        uuid: 'job-1', user_prompt: 'Compare our suppliers', status: 'completed',
        total_steps: 1, total_input_tokens: 1, total_output_tokens: 1, total_credits_charged: 2,
        created_at: '2026-12-27T10:00:00Z', updated_at: '2026-12-27T10:00:00Z', attachments: [],
        steps: [{
            uuid: 'step-1', step_type: 'tool_call', step_sequence: 1, status: 'waiting', waiting_for: 'session',
            request_message: null, response_payload: null, tool_slug: 'start_session',
            tool_input: { title: 'Supplier research', prompt: 'Find three.' }, tool_output: null, dispatch_mode: 'session',
            input_tokens: 0, output_tokens: 0, credits_charged: 0, started_at: '2026-12-27T10:00:00Z', completed_at: null,
        }],
        ...overrides,
    };
}

const detail = (uuid: string, overrides: Partial<ConversationDetail> = {}): ConversationDetail => ({
    uuid, title: uuid, created_at: '2026-12-27T10:00:00Z', updated_at: '2026-12-27T10:00:00Z', jobs: [], ...overrides,
});

const session = (overrides: Partial<ChatSession> = {}): ChatSession => ({
    step_uuid: 'step-1', session_id: SESSION, title: 'Supplier research', hidden: true,
    agent: { uuid: 'agent-1', name: 'Researcher' }, job_uuid: TURN, status: 'processing', error_code: null,
    started_at: '2026-12-27T10:00:01Z', ended_at: null,
    tools: [{ tool_slug: 'web_search', calls: 3 }, { tool_slug: 'read_file', calls: 1 }], current_tool: 'web_search',
    credits_charged: 4, files: [], waiting: [],
    ...overrides,
});

const waiting = (overrides: Partial<SessionWaiting> = {}): SessionWaiting => ({
    approval_uuid: 'ap-1', tool_slug: 'web_search', tool_input: { query: 'prices' }, dispatch_mode: 'kafka', kind: 'tool_gate',
    job_uuid: TURN, session_id: SESSION, session_title: 'Supplier research', ...overrides,
});

const answered = (output: object, status = 'completed'): ConversationJob => {
    const job = makeJob();
    return { ...job, steps: [{ ...job.steps[0], status, tool_output: output }] };
};

const summary = (uuid: string, more: object = {}) =>
    ({ uuid, title: uuid, created_at: '2026-12-27T10:00:00Z', updated_at: '2026-12-27T10:00:00Z', starred_at: null, ...more });

function makeClient() {
    let open: string | null = CHAT;
    return {
        sendMessage: vi.fn(),
        getConversationId: () => open,
        setConversationId: (id: string | null) => { open = id; },
        startNewConversation: () => { open = null; },
        getConversations: vi.fn(async () => ({ items: [summary(CHAT)], pagination: { total: 1, page: 1, per_page: 20, pages: 1 } })),
        getConversationDetail: vi.fn(async (id: string) => details[id]),
        getSessions: vi.fn(async () => sessions),
        keepConversation: vi.fn(async (id: string) => {
            sessions = sessions.map(entry => ({ ...entry, hidden: false }));
            return summary(id, { title: 'Supplier research', started_by: { uuid: CHAT, title: 'Quarterly report' } });
        }),
        cancelJob: vi.fn(async (_jobId: string) => { sessions = sessions.map(entry => ({ ...entry, status: 'cancelled' })); }),
        submitApproval: vi.fn(async (_approval: string, _decision: string, _reason?: string, _jobId?: string) => { sessions = sessions.map(entry => ({ ...entry, waiting: [] })); }),
    };
}

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
});

beforeEach(() => {
    vi.useFakeTimers();
    sessions = [session()];
    details = {
        [CHAT]: detail(CHAT, { title: 'Quarterly report', jobs: [makeJob()] }),
        [SESSION]: detail(SESSION, {
            title: 'Supplier research', hidden: true, started_by: { uuid: CHAT, title: 'Quarterly report' },
            jobs: [makeJob({
                uuid: TURN, user_prompt: '', steps: [],
                session_messages: [{
                    sender: { uuid: CHAT, title: 'Quarterly report' }, text: 'Find **three**.',
                    files: [{ file_id: 'f-0', filename: 'list.xlsx' }],
                }],
            })],
        }),
    };
    client = makeClient();
});

afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function openChat(props: Partial<React.ComponentProps<typeof ChatbotProvider>> = {}): Promise<HTMLElement> {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root!.render(
            <ChatbotProvider client={client as unknown as GatewayStreamClient} {...props}>
                <ConversationSidebar embedded />
                <MainChat />
            </ChatbotProvider>
        );
    });
    await pass(0);
    return container;
}

const card = () => container!.querySelector('.cb-session-card')!;
const line = (name: string) => card().querySelector(`.cb-session-card-${name}`)?.textContent;
const buttons = () => Array.from(card().querySelectorAll('button')).map(button => button.textContent);
const press = async (label: string, within: Element = container!) => {
    const button = Array.from(within.querySelectorAll('button')).find(candidate => candidate.textContent === label)!;
    await act(async () => { button.click(); });
    await pass(0);
};

describe("a session's card", () => {
    it('says what the session is doing, with what it used and spent', async () => {
        await openChat();
        expect(line('title')).toBe('Supplier research');
        expect(line('state')).toBe('Working · Web search');
        // The agent is the chat's own, so it is not named.
        expect(line('did')).toBe('Web search ×3, Read file · 4 credits');
        expect(buttons()).toEqual(['Open', 'Keep in chats', 'Stop']);
    });

    it('names the agent when the call chose another one', async () => {
        const [step] = makeJob().steps;
        details[CHAT].jobs = [makeJob({ steps: [{ ...step, tool_input: { ...step.tool_input, agent_id: 7 } }] })];
        await openChat();
        expect(line('did')).toBe('Researcher · Web search ×3, Read file · 4 credits');
    });

    it("keeps the session's words behind a button, and shows the files it made", async () => {
        const file = { file_id: 'f-1', job_uuid: TURN, filename: 'prices.xlsx', content_type: 'application/vnd.ms-excel', size_bytes: 2048 };
        sessions = [session({ status: 'completed', current_tool: null, files: [file] })];
        details[CHAT].jobs = [answered({ session_id: SESSION, title: 'Supplier research', status: 'completed', answer: 'Three **found**.', files: [file] })];
        await openChat({ storageApiUrl: 'https://storage.test', accessToken: 'token' });

        expect(line('state')).toBe('Done');
        expect(card().textContent).not.toContain('Three');
        expect(card().querySelector('.cb-files-list')?.textContent).toContain('prices.xlsx');
        await press('Show answer');
        expect(card().querySelector('.cb-session-card-answer strong')?.textContent).toBe('found');
        expect(buttons()).toContain('Hide answer');
    });

    it('goes by the answer once it is here, though the last read is older', async () => {
        const file = { file_id: 'f-1', job_uuid: TURN, filename: 'prices.xlsx', content_type: 'application/vnd.ms-excel' };
        sessions = [session({ waiting: [waiting()] })];
        details[CHAT].jobs = [answered({ session_id: SESSION, title: 'Supplier research', status: 'completed', answer: 'Three.', files: [file] })];
        await openChat({ storageApiUrl: 'https://storage.test', accessToken: 'token' });

        expect(line('state')).toBe('Done');
        expect(buttons().slice(0, 2)).toEqual(['Open', 'Keep in chats']);
        expect(buttons()).not.toContain('Stop');
        expect(card().querySelector('.cb-confirm-buttons')).toBeNull();
        expect(card().querySelector('.cb-files-list')?.textContent).toContain('prices.xlsx');
    });

    it('is drawn from the call alone with a client that reads no sessions', async () => {
        const old = { ...client, getSessions: undefined };
        details[CHAT].jobs = [answered({ session_id: SESSION, title: 'Supplier research', status: 'cancelled', files: [] }, 'failed')];
        client = old as unknown as typeof client;
        await openChat();
        expect([line('title'), line('state')]).toEqual(['Supplier research', 'Stopped']);
        expect(buttons()).toEqual(['Open']);
    });
});

describe('what a session waits for', () => {
    it('is decided on the card, against its own turn, and once', async () => {
        sessions = [session({ waiting: [waiting()] })];
        await openChat();
        expect(line('state')).toBe('Waiting for you');
        expect(card().querySelector('.cb-confirm-description')?.textContent)
            .toBe('The assistant wants to run Web search on the server with:\nquery: prices');

        await press('Confirm', card());
        expect(client.submitApproval.mock.calls).toEqual([['ap-1', 'approved', undefined, TURN]]);
        expect(card().querySelector('.cb-confirm-buttons')).toBeNull();
        expect(line('state')).toBe('Working · Web search');
    });

    it('can be decided again when the answer did not arrive', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        sessions = [session({ waiting: [waiting()] })];
        client.submitApproval.mockRejectedValueOnce(new Error('offline'));
        await openChat();
        await press('Cancel', card());
        expect(line('error')).toBe("That didn't work. Please try again.");
        await press('Cancel', card());
        expect(client.submitApproval).toHaveBeenLastCalledWith('ap-1', 'denied', undefined, TURN);
        expect(line('error')).toBeUndefined();
    });

    it('is also what a session under it waits for, and says which', async () => {
        const checkIn = waiting({
            approval_uuid: 'ap-2', tool_slug: 'continue_working', tool_input: { elapsed_seconds: 600 }, dispatch_mode: 'check_in',
            job_uuid: 'job-under', session_id: 'session-2', session_title: 'Prices',
        });
        sessions = [session({ waiting: [checkIn] })];
        await openChat();
        expect(line('under')).toBe('In “Prices”');
        expect(card().querySelector('.cb-tool-label')?.textContent).toBe('Continue working?');
        await press('Confirm', card());
        expect(client.submitApproval).toHaveBeenCalledWith('ap-2', 'approved', undefined, 'job-under');
    });

    it("says that it needs a sign-in or answers, which the card cannot give", async () => {
        const server = { uuid: 'srv', name: 'Ticket desk' };
        sessions = [session({ waiting: [
            waiting({ kind: 'sign_in', sign_in_server: server }),
            waiting({ approval_uuid: 'ap-2', kind: 'input_required', input_server: server }),
        ] })];
        await openChat();
        expect(Array.from(card().querySelectorAll('.cb-session-card-note')).map(note => note.textContent))
            .toEqual(['It needs a sign-in to Ticket desk.', 'Ticket desk has questions for you.']);
        expect(card().querySelector('.cb-confirm-buttons')).toBeNull();
    });
});

describe("the card's buttons", () => {
    it('stop the session, whose turn is not this chat\'s', async () => {
        await openChat();
        await press('Stop', card());
        expect(client.cancelJob.mock.calls).toEqual([[TURN]]);
        expect(line('state')).toBe('Stopped');
        expect(buttons()).not.toContain('Stop');
    });

    it('say that it is stopping until the step it is in has ended, and take that back when the request failed', async () => {
        client.cancelJob.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined as never);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await openChat();
        await press('Stop', card());
        expect([line('state'), line('error')]).toEqual(['Working · Web search', "That didn't work. Please try again."]);
        await press('Stop', card());
        expect([line('state'), line('error')]).toEqual(['Stopping…', undefined]);
        await press('Stop', card());
        expect(client.cancelJob, 'once more does nothing').toHaveBeenCalledTimes(2);
        expect(buttons()).toEqual(['Open', 'Keep in chats', 'Stop']);

        sessions = [session({ status: 'cancelled' })];
        await pass(3_000);
        expect(line('state')).toBe('Stopped');
        expect(buttons()).not.toContain('Stop');
    });

    it('put a hidden session in the chat list, which says where it came from', async () => {
        const page = await openChat();
        await press('Keep in chats', card());
        expect(client.keepConversation.mock.calls).toEqual([[SESSION]]);
        expect(buttons()).toEqual(['Open', 'Stop']);
        expect(Array.from(page.querySelectorAll('.cb-conversation-names')).map(row => row.textContent))
            .toContain('Supplier researchFrom “Quarterly report”');
    });

    it('open the session: what it was told, and the way back', async () => {
        const page = await openChat();
        await press('Open', card());
        expect(client.getConversationDetail).toHaveBeenLastCalledWith(SESSION);
        const note = page.querySelector('.cb-session-message')!;
        expect(note.querySelector('.cb-session-message-from')?.textContent).toBe('Message from “Quarterly report”');
        expect(note.querySelector('strong')?.textContent).toBe('three');
        expect(note.querySelector('.cb-session-message-files')?.textContent).toBe('list.xlsx');
        // The user wrote nothing here.
        expect(page.querySelector('.cb-row-user')).toBeNull();

        await press('Keep in chats', page.querySelector('.cb-session-bar')!);
        expect(client.keepConversation.mock.calls).toEqual([[SESSION]]);
        expect(page.querySelector('.cb-session-bar')?.textContent).toBe('Back to “Quarterly report”');

        await press('Back to “Quarterly report”');
        expect(page.querySelector('.cb-session-bar')).toBeNull();
        expect(card()).not.toBeNull();
    });
});

describe('how often the chat asks', () => {
    const everyFewSeconds = SESSIONS_REFRESH_SECONDS * 1000;

    it('is every few seconds while a session works, and no more once none does', async () => {
        await openChat();
        expect(client.getSessions).toHaveBeenCalledTimes(1);
        await pass(everyFewSeconds * 2);
        expect(client.getSessions).toHaveBeenCalledTimes(3);

        sessions = [session({ status: 'completed', current_tool: null })];
        await pass(everyFewSeconds);
        expect(line('state')).toBe('Done');
        const asked = client.getSessions.mock.calls.length;
        await pass(everyFewSeconds * 10);
        expect(client.getSessions).toHaveBeenCalledTimes(asked);
    });

    it('is not at all for a closed chat, nor for a conversation that started none', async () => {
        await openChat({ open: false });
        const asked = client.getSessions.mock.calls.length;
        await pass(everyFewSeconds * 5);
        expect(client.getSessions).toHaveBeenCalledTimes(asked);

        act(() => root?.unmount());
        container?.remove();
        client = makeClient();
        details[CHAT].jobs = [makeJob({ steps: [] })];
        await openChat();
        await pass(everyFewSeconds * 5);
        expect(client.getSessions).not.toHaveBeenCalled();
    });
});
