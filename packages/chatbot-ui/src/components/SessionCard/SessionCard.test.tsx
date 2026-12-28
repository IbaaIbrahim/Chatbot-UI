// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GatewayStreamClient } from '../../api/GatewayStreamClient';
import type { ChatSession, ConversationDetail, ConversationJob, SessionMessage } from '../../api/types';
import { ChatbotProvider } from '../../context/ChatbotContext';
import { SESSIONS_REFRESH_SECONDS } from '../../hooks/useSessions';
import { useChatActions } from '../../store/hooks';
import { Composer } from '../Composer/Composer';
import { ConversationSidebar } from '../ConversationSidebar/ConversationSidebar';
import { MainChat } from '../MainChat/MainChat';

// The attachment viewer's PDF library needs DOMMatrix, which jsdom lacks.
vi.mock('react-pdf', () => ({
    Document: () => null,
    Page: () => null,
    pdfjs: { GlobalWorkerOptions: {}, version: 'test' },
}));

/**
 * A session call in a chat: the row that says what the session is doing and opens it, the
 * suggestion the user answers, and how often the chat asks. And the turns the platform
 * starts there with what a session answered.
 */

const CHAT = 'chat-1';
const SESSION = 'session-1';
const TURN = 'job-session';

let root: Root | null = null;
let container: HTMLElement | null = null;
let sessions: ChatSession[] = [];
/** The platform will start a turn in the chat. */
let isTurnExpected = false;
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
    step_uuid: 'step-1', session_id: SESSION, title: 'Supplier research', job_uuid: TURN, status: 'processing',
    started_at: '2026-12-27T10:00:01Z', waiting: false, credits_charged: 4,
    ...overrides,
});

const answered = (output: object, status = 'completed'): ConversationJob => {
    const job = makeJob();
    return { ...job, steps: [{ ...job.steps[0], status, tool_output: output }] };
};

/** The call as it is answered when nobody waits for its session. */
const answeredAtOnce = (status: string, more: object = {}): ConversationJob =>
    answered({ session_id: SESSION, title: 'Supplier research', status, message: 'For the model.', ...more });

const summary = (uuid: string, more: object = {}) =>
    ({ uuid, title: uuid, created_at: '2026-12-27T10:00:00Z', updated_at: '2026-12-27T10:00:00Z', starred_at: null, ...more });

function makeClient() {
    let open: string | null = CHAT;
    return {
        sendMessage: vi.fn(async (_text: string, _onEvent: unknown, _onComplete: () => void) => {}),
        getConversationId: () => open,
        setConversationId: (id: string | null) => { open = id; },
        startNewConversation: () => { open = null; },
        getConversations: vi.fn(async () => ({ items: [summary(CHAT)], pagination: { total: 1, page: 1, per_page: 20, pages: 1 } })),
        getConversationDetail: vi.fn(async (id: string) => details[id]),
        getSessions: vi.fn(async (id: string) => ({
            sessions, turns: details[id].jobs.map(job => job.uuid), turn_expected: isTurnExpected,
        })),
        startSuggestedSession: vi.fn(async (_step: string) => { sessions = [session()]; }),
        keepConversation: vi.fn(async (id: string) =>
            summary(id, { title: 'Supplier research', started_by: { uuid: CHAT, title: 'Quarterly report' } })),
    };
}

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
});

beforeEach(() => {
    vi.useFakeTimers();
    sessions = [session()];
    isTurnExpected = false;
    details = {
        [CHAT]: detail(CHAT, { title: 'Quarterly report', jobs: [makeJob()] }),
        [SESSION]: detail(SESSION, {
            title: 'Supplier research', hidden: true, started_by: { uuid: CHAT, title: 'Quarterly report' },
            jobs: [makeJob({
                uuid: TURN, user_prompt: '', steps: [],
                session_messages: [{
                    kind: 'message', sender: { uuid: CHAT, title: 'Quarterly report' }, text: 'Find **three**.',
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

async function openChat(
    props: Partial<React.ComponentProps<typeof ChatbotProvider>> = {},
    beside?: React.ReactNode,
): Promise<HTMLElement> {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root!.render(
            <ChatbotProvider client={client as unknown as GatewayStreamClient} {...props}>
                <ConversationSidebar embedded />
                <MainChat />
                {beside}
            </ChatbotProvider>
        );
    });
    await pass(0);
    return container;
}

const row = () => container!.querySelector('.cb-session-card')!;
const state = () => row().querySelector('.cb-session-card-state')?.textContent;
const suggestion = () => container!.querySelector('.cb-session-suggestion');
const buttonIn = (within: Element, label: string) =>
    Array.from(within.querySelectorAll('button')).find(candidate => candidate.textContent === label);
const press = async (label: string, within: Element = container!) => {
    await act(async () => { buttonIn(within, label)!.click(); });
    await pass(0);
};
/** Sends a message as the composer does. */
const Send = ({ text }: { text: string }) => {
    const { sendMessage } = useChatActions();
    return <button type="button" onClick={() => void sendMessage(text)}>Send it</button>;
};
/** The next turn runs until the function this gives is called. */
const holdTurn = () => {
    let endTurn = () => {};
    client.sendMessage.mockImplementationOnce((_text, _onEvent, onComplete: () => void) => new Promise<void>(resolve => {
        endTurn = () => { onComplete(); resolve(); };
    }));
    return () => act(async () => { endTurn(); });
};

describe("a session's row", () => {
    it('says what the session is called and doing, and nothing else', async () => {
        await openChat();
        expect(row().textContent).toBe('Supplier researchWorking…');

        // What it answered and made is for the agent that asked, which tells the user.
        const file = { file_id: 'f-1', job_uuid: TURN, filename: 'prices.xlsx', content_type: 'application/vnd.ms-excel' };
        sessions = [session({ status: 'completed' })];
        details[CHAT].jobs = [answered({ session_id: SESSION, title: 'Supplier research', status: 'completed', answer: 'Three found.', files: [file] })];
        act(() => root?.unmount());
        container?.remove();
        await openChat({ storageApiUrl: 'https://storage.test', accessToken: 'token' });
        expect(row().textContent).toBe('Supplier researchDone');
        expect(container!.querySelector('.cb-files-list')).toBeNull();
        expect(container!.textContent).not.toContain('Three found.');
    });

    it('opens the session: what it was told, the way back, and a place among the chats', async () => {
        const page = await openChat();
        await press('Supplier research', row());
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
        expect(Array.from(page.querySelectorAll('.cb-conversation-names')).map(name => name.textContent))
            .toContain('Supplier researchFrom “Quarterly report”');

        await press('Back to “Quarterly report”');
        expect(page.querySelector('.cb-session-bar')).toBeNull();
        expect(row()).not.toBeNull();
    });

    it('says that the session waits for the user, whom the chat then does not wait for', async () => {
        sessions = [session({ waiting: true })];
        details[CHAT].jobs = [makeJob({ status: 'processing' })];
        await openChat();
        expect(state()).toBe('Waiting for you');
        expect(container!.querySelector('.cb-main-chat-thinking')).toBeNull();
    });

    it('goes by the answer once it is here, though the last read is older', async () => {
        sessions = [session({ waiting: true })];
        details[CHAT].jobs = [answered({ session_id: SESSION, title: 'Supplier research', status: 'completed', answer: 'Three.' })];
        await openChat();
        expect(state()).toBe('Done');
    });

    it('is drawn from the call alone with a client that reads no sessions', async () => {
        details[CHAT].jobs = [answered({ session_id: SESSION, title: 'Supplier research', status: 'cancelled', files: [] }, 'failed')];
        client = { ...client, getSessions: undefined } as unknown as typeof client;
        await openChat();
        expect(row().textContent).toBe('Supplier researchStopped');
        expect(buttonIn(row(), 'Supplier research')).toBeDefined();
    });

    it('opens nothing when there never was a session', async () => {
        sessions = [];
        await openChat();
        expect(row().textContent).toBe('Supplier researchFailed');
        expect(row().querySelector('button')).toBeNull();
    });

    it('has no Stop of its own: the opened session has the chat\'s, for its own turn', async () => {
        const following = {
            ...client,
            followStream: vi.fn((_conversation: string, _turn: { jobUuid: string }) => new Promise(() => {})),
            cancelTurn: vi.fn(async () => {}),
        };
        client = following as unknown as typeof client;
        details[SESSION].jobs = [{ ...details[SESSION].jobs[0], status: 'processing', updated_at: new Date().toISOString() }];
        await openChat({}, <Composer />);
        await press('Supplier research', row());
        expect(following.followStream.mock.calls.map(([conversation, turn]) => [conversation, turn.jobUuid])).toEqual([[SESSION, TURN]]);
        await act(async () => { container!.querySelector<HTMLButtonElement>('.cb-stop-btn')!.click(); });
        expect(client.getConversationId(), 'which is what the client stops the turn of').toBe(SESSION);
        expect(following.cancelTurn).toHaveBeenCalledTimes(1);
    });
});

describe('a call that does not wait for its session', () => {
    it('says what the session is doing all the same', async () => {
        details[CHAT].jobs = [answeredAtOnce('started')];
        await openChat();
        expect(state()).toBe('Working…');
    });

    it('says that its message waits for a busy session', async () => {
        sessions = [session({ status: 'queued', started_at: null, credits_charged: 0 })];
        details[CHAT].jobs = [answeredAtOnce('sent')];
        await openChat();
        expect(state()).toBe('Waiting for its turn');
    });

    it('says that its message went out until the first news of it', async () => {
        sessions = [];
        details[CHAT].jobs = [answeredAtOnce('sent', { title: 'Budget 2027' })];
        await openChat();
        expect(row().textContent).toBe('Budget 2027Message sent');
        expect(buttonIn(row(), 'Budget 2027')).toBeDefined();
    });

    it('shows a chat it wrote to at work, and what that one writes back', async () => {
        const reply: ConversationJob = makeJob({
            uuid: 'job-2', user_prompt: '', steps: [],
            session_messages: [{ kind: 'message', sender: { uuid: 'chat-9', title: 'Budget 2027' }, text: 'Forty thousand.', files: [] }],
        });
        sessions = [session({ session_id: 'chat-9', title: 'Budget 2027', credits_charged: 0 })];
        details[CHAT].jobs = [answeredAtOnce('sent', { title: 'Budget 2027' })];
        await openChat();
        expect(state()).toBe('Working…');

        details[CHAT].jobs = [...details[CHAT].jobs, reply];
        await pass(SESSIONS_REFRESH_SECONDS * 1000);
        const note = container!.querySelector('.cb-session-message')!;
        expect(note.querySelector('.cb-session-message-from')?.textContent).toBe('Message from “Budget 2027”');
        expect(note.textContent).toContain('Forty thousand.');
    });

    it('says nothing of a session that is gone', async () => {
        sessions = [];
        details[CHAT].jobs = [answeredAtOnce('started')];
        await openChat();
        expect(row().textContent).toBe('Supplier research');
        expect(row().querySelector('.cb-spinner-xs')).toBeNull();
    });
});

describe('a session that is only suggested', () => {
    const said = () => ['title', 'task', 'error'].map(part => suggestion()?.querySelector(`.cb-session-suggestion-${part}`)?.textContent);

    beforeEach(() => {
        sessions = [];
        details[CHAT].jobs = [answeredAtOnce('suggested', { session_id: undefined })];
    });

    it('is a question, and a row once the user starts it', async () => {
        await openChat();
        expect(container!.querySelector('.cb-session-card')).toBeNull();
        expect(suggestion()!.querySelector('.cb-session-suggestion-head')?.textContent).toBe('Suggested task');
        expect(said()).toEqual(['Supplier research', 'Find three.', undefined]);

        client.startSuggestedSession.mockResolvedValueOnce(undefined as never);
        await press('Start session');
        expect(client.startSuggestedSession.mock.calls).toEqual([['step-1']]);
        expect(suggestion()).toBeNull();
        expect(row().textContent, 'until the platform has written it').toBe('Supplier researchStarting…');
        expect(row().querySelector('button')).toBeNull();

        sessions = [session()];
        await pass(1_000);
        expect(state()).toBe('Working…');
        expect(buttonIn(row(), 'Supplier research')).toBeDefined();
    });

    it('asks again when it did not start, and says so', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        client.startSuggestedSession.mockRejectedValueOnce(new Error('no credits')).mockResolvedValueOnce(undefined as never);
        await openChat();
        await press('Start session');
        expect(said()).toEqual(['Supplier research', 'Find three.', "That didn't work. Please try again."]);

        // Accepted, and it never appeared.
        await press('Start session');
        expect(suggestion()).toBeNull();
        await pass(15_000);
        expect(said()[2]).toBe("That didn't work. Please try again.");
    });

    it('can be done in this chat instead, which is the user saying so', async () => {
        await openChat();
        await press('Do it here');
        expect(client.sendMessage.mock.calls.map(([text]) => text)).toEqual(['Do it here: Supplier research']);
        expect(suggestion()).toBeNull();
        expect(row().textContent).toBe('Supplier researchSuggested task');
        expect(client.startSuggestedSession).not.toHaveBeenCalled();
    });

    it('is a row once the user wrote something else, and can be asked for again', async () => {
        await openChat({}, <Send text="What would it cost?" />);
        const endTurn = holdTurn();
        await press('Send it');
        expect(suggestion()).toBeNull();
        await press('Supplier research', row());
        expect(said()[0]).toBe('Supplier research');
        // A message cannot be sent while a turn runs; a session can start.
        expect(['Do it here', 'Start session'].map(label => buttonIn(suggestion()!, label)!.disabled)).toEqual([true, false]);

        await endTurn();
        expect(buttonIn(suggestion()!, 'Do it here')!.disabled).toBe(false);
    });
});

describe('a turn the platform started with what a session answered', () => {
    const answer = (overrides: Partial<SessionMessage> = {}): SessionMessage => ({
        kind: 'answer', sender: { uuid: SESSION, title: 'Supplier research' }, status: 'completed', text: 'Three **found**.',
        files: [{ file_id: 'f-1', filename: 'prices.xlsx' }], ...overrides,
    });
    const reply = (messages: SessionMessage[]): ConversationJob => {
        const [step] = makeJob().steps;
        return makeJob({
            uuid: 'job-2', user_prompt: '', session_messages: messages,
            steps: [{
                ...step, uuid: 'step-2', step_type: 'llm_call', status: 'completed', dispatch_mode: null, waiting_for: null,
                tool_slug: null, response_payload: { content_blocks: [{ type: 'text', text: 'The research is back.' }] },
            }],
        });
    };
    const notes = () => Array.from(container!.querySelectorAll('.cb-session-answer'));

    beforeEach(() => {
        details[CHAT].jobs = [answeredAtOnce('started')];
        isTurnExpected = true;
    });

    it('is shown on a page that did not send it, though it came and went between two reads', async () => {
        await openChat();
        sessions = [session({ status: 'completed' })];
        await pass(SESSIONS_REFRESH_SECONDS * 1000);
        expect(notes()).toHaveLength(0);

        // Its answer has not opened the turn yet, so the page goes on asking.
        isTurnExpected = false;
        details[CHAT].jobs = [...details[CHAT].jobs, reply([answer()])];
        await pass(SESSIONS_REFRESH_SECONDS * 1000);
        expect(notes().map(note => note.textContent)).toEqual(['Answer from “Supplier research”']);
        expect(container!.textContent).toContain('The research is back.');

        const reads = () => [client.getConversationDetail, client.getConversations].map(read => read.mock.calls.length);
        const read = reads();
        await pass(SESSIONS_REFRESH_SECONDS * 10_000);
        expect(reads(), 'once, and no more').toEqual(read);

        await press('Answer from “Supplier research”');
        expect(client.getConversationDetail).toHaveBeenLastCalledWith(SESSION);
    });

    it("is drawn once the user's own turn beside it has ended", async () => {
        const endTurn = holdTurn();
        await openChat({}, <><Send text="And in euros?" /><Composer /></>);
        const box = container!.querySelector('textarea')!;
        const type = (text: string) => act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text);
            box.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await press('Send it');
        await type('And in dollars?');
        expect(box.disabled, 'the next message can be written meanwhile').toBe(false);
        await act(async () => { box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
        expect(client.sendMessage, 'and is not sent').toHaveBeenCalledTimes(1);
        details[CHAT].jobs = [...details[CHAT].jobs, reply([answer()]), makeJob({ uuid: 'job-3', user_prompt: 'And in euros?', steps: [] })];
        await pass(SESSIONS_REFRESH_SECONDS * 1000);
        expect(notes(), 'its answer is being written').toHaveLength(0);

        await endTurn();
        await pass(0);
        expect(notes()).toHaveLength(1);
        expect(container!.textContent).toContain('And in euros?');
        expect(box.value).toBe('And in dollars?');
    });

    it('says how the others ended, one of which never came to be', async () => {
        details[CHAT].jobs = [reply([
            answer(), answer({ status: 'failed', text: 'It broke.' }),
            answer({ status: 'cancelled', sender: { uuid: null, title: null }, text: 'The user stopped it.' }),
        ])];
        await openChat();
        expect(notes().map(note => note.textContent))
            .toEqual(['Answer from “Supplier research”', 'Answer from “Supplier research” · Failed', 'Answer from a session · Stopped']);
        expect(notes().map(note => note.querySelector('button') !== null), 'the last has nothing to open').toEqual([true, true, false]);
    });
});

describe('how often the chat asks', () => {
    const everyFewSeconds = SESSIONS_REFRESH_SECONDS * 1000;

    it('is every few seconds while a session works, and no more once none does', async () => {
        await openChat();
        expect(client.getSessions).toHaveBeenCalledTimes(1);
        await pass(everyFewSeconds * 2);
        expect(client.getSessions).toHaveBeenCalledTimes(3);

        sessions = [session({ status: 'completed' })];
        await pass(everyFewSeconds);
        expect(state()).toBe('Done');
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
