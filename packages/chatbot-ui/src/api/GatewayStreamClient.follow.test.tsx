// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ChatbotProvider } from '../context/ChatbotContext';
import { findTurnToFollow, TURN_SILENCE_LIMIT_MS } from '../common/runningTurn';
import { DEFAULT_LABELS } from '../common/labels';
import type { ToolConfig } from '../common/toolConfig';
import { useChatActions, useChatState } from '../store/hooks';
import { GatewayStreamClient } from './GatewayStreamClient';
import type { StreamEvent } from './StreamClient';
import type { ConversationJob, ConversationStep } from './types';

/**
 * A turn watched from a tab that did not send it: another tab, browser or
 * device opens the conversation while it runs.
 *
 * The platform here is one object that every tab talks to, with the parts of it
 * that matter: a conversation's stream, read from a cursor and closed by any
 * terminal entry; a credential that starts where the turn does when the job is
 * created and at the tail when it is minted later; and one answer per call.
 */

const GATEWAY_URL = 'https://gateway.test';
const CONVERSATION = 'conv-1';
const EARLIER = 'job-0';
const JOB = 'job-1';
const NOW = Date.parse('2026-12-26T07:46:00Z');

interface Entry { ms: number; fields: Record<string, unknown> }

interface Reader { deliver: (entry: Entry) => void }

const iso = (ms: number) => new Date(ms).toISOString();

function job(uuid: string, overrides: Partial<ConversationJob> = {}): ConversationJob {
    return {
        uuid,
        user_prompt: `prompt of ${uuid}`,
        status: 'processing',
        total_steps: null,
        total_input_tokens: null,
        total_output_tokens: null,
        total_credits_charged: null,
        created_at: iso(Date.now()),
        updated_at: iso(Date.now()),
        attachments: [],
        steps: [],
        ...overrides,
    };
}

function llmStep(uuid: string, text: string): ConversationStep {
    return {
        uuid, step_type: 'llm_call', step_sequence: 1, status: 'completed', request_message: null,
        response_payload: { content_blocks: [{ type: 'text', text }] },
        tool_slug: null, tool_input: null, tool_output: null,
        input_tokens: 1, output_tokens: 1, credits_charged: 0,
        started_at: iso(Date.now()), completed_at: iso(Date.now()),
    };
}

class Platform {
    jobs: ConversationJob[] = [];
    answers: Array<{ jobUuid: string; body: any; status: number }> = [];
    approvals: Array<{ jobUuid: string; body: any }> = [];
    /** The `Last-Event-ID` of every stream opened, in order. */
    cursors: Array<string | null> = [];
    cancelled: string[] = [];
    detailReads = 0;
    /** What the list calls the conversation; the platform names it a moment after its first turn. */
    title = 'prompt of job-1';
    listReads = 0;
    updatedAt = iso(NOW - 60_000);
    mintStatus = 200;
    private entries: Entry[] = [];
    private readers = new Set<Reader>();
    private answered = new Set<string>();

    /** Append one entry, as the Orchestrator does, and hand it to whoever is reading. */
    publish(type: string, payload: Record<string, unknown> = {}, jobUuid = JOB, terminates = true) {
        // Redis never gives two entries one id; a millisecond apart is enough here.
        const last = this.entries[this.entries.length - 1]?.ms ?? 0;
        const entry: Entry = {
            ms: Math.max(Date.now(), last + 1),
            fields: {
                type, job_uuid: jobUuid, step_sequence: '1', payload_json: JSON.stringify(payload),
                ...(terminates ? {} : { terminates_stream: 'false' }),
            },
        };
        this.entries.push(entry);
        for (const reader of [...this.readers]) reader.deliver(entry);
    }

    /** What Redis does a day after the last entry. */
    deleteStream() {
        this.entries = [];
    }

    private get tail(): number {
        return this.entries[this.entries.length - 1]?.ms ?? 0;
    }

    private streamUrl(from: number) {
        return `https://edge.test/v1/stream?from=${from}`;
    }

    private openStream(url: string, cursor: string | null, signal?: AbortSignal | null): Response {
        this.cursors.push(cursor);
        const from = cursor
            ? Number(cursor.split('|')[0].split('=').pop()!.split('-')[0])
            : Number(new URL(url).searchParams.get('from'));
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
            start: controller => {
                const reader: Reader = {
                    deliver: ({ ms, fields }) => {
                        const id = `jobs:messages:${CONVERSATION}=${ms}-0|jobs:progress:${CONVERSATION}=${from}-0`;
                        controller.enqueue(encoder.encode(`id: ${id}\ndata: ${JSON.stringify(fields)}\n\n`));
                        // Any terminal entry closes the connection, whichever turn's it is.
                        if (['end', 'error'].includes(String(fields.type)) && fields.terminates_stream !== 'false') {
                            this.readers.delete(reader);
                            controller.close();
                        }
                    },
                };
                this.readers.add(reader);
                for (const entry of this.entries) {
                    if (entry.ms > from && this.readers.has(reader)) reader.deliver(entry);
                }
                signal?.addEventListener('abort', () => {
                    if (this.readers.delete(reader)) controller.error(new DOMException('aborted', 'AbortError'));
                });
            },
        });
        return { ok: true, status: 200, body } as Response;
    }

    fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const reply = (status: number, data?: unknown) =>
            ({ ok: status < 300, status, json: async () => ({ data }), text: async () => '' }) as Response;

        if (url.startsWith('https://edge.test/')) {
            const headers = (init?.headers ?? {}) as Record<string, string>;
            return this.openStream(url, headers['Last-Event-ID'] ?? null, init?.signal);
        }
        if (url === `${GATEWAY_URL}/v1/user/jobs`) {
            this.jobs.push(job(JOB));
            this.updatedAt = iso(Date.now());
            return reply(201, { job: { uuid: JOB, stream_url: this.streamUrl(this.tail) } });
        }
        if (url.endsWith('/stream-token')) {
            return reply(this.mintStatus, { stream: { job_uuid: JOB, stream_url: this.streamUrl(this.tail) } });
        }
        if (url.endsWith('/cancel')) {
            this.cancelled.push(url.split('/').slice(-2)[0]);
            return reply(202);
        }
        if (url.endsWith('/tool-results')) {
            const body = JSON.parse(String(init?.body));
            const status = this.answered.has(body.step_uuid) ? 409 : 202;
            this.answered.add(body.step_uuid);
            this.answers.push({ jobUuid: url.split('/').slice(-2)[0], body, status });
            if (status === 202) this.publish('tool_result', { ...body, tool_slug: 'any' });
            return reply(status);
        }
        if (url.endsWith('/tool-approvals')) {
            this.approvals.push({ jobUuid: url.split('/').slice(-2)[0], body: JSON.parse(String(init?.body)) });
            return reply(202);
        }
        if (url === `${GATEWAY_URL}/v1/user/conversations/${CONVERSATION}`) {
            this.detailReads += 1;
            return reply(200, {
                conversation: { uuid: CONVERSATION, title: 't', created_at: '', updated_at: this.updatedAt, jobs: structuredClone(this.jobs) },
            });
        }
        if (url.startsWith(`${GATEWAY_URL}/v1/user/conversations`)) {
            this.listReads += 1;
            const items = [{ uuid: CONVERSATION, title: this.title, created_at: iso(NOW), updated_at: this.updatedAt }];
            return reply(200, { conversations: { items, pagination: { total: 1, page: 1, per_page: 20, pages: 1 } } });
        }
        throw new Error(`unexpected request to ${url}`);
    };
}

let platform: Platform;

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** A tab that has nothing stored: another tab, browser or device. */
function newTab(tools: Record<string, ToolConfig> = {}, Client = GatewayStreamClient): GatewayStreamClient {
    const client = new Client({ gatewayUrl: GATEWAY_URL, token: 'user', conversationId: CONVERSATION });
    client.setTools(tools);
    return client;
}

/** Send the turn from one tab; it goes on reading until the turn ends. */
async function sendFrom(client: GatewayStreamClient) {
    const onComplete = vi.fn();
    const onError = vi.fn();
    void client.sendMessage('hello', () => {}, onComplete, onError);
    await pass(0);
    // What the next tab starts from: nothing this one stored.
    sessionStorage.clear();
    return { onComplete, onError };
}

/** Open the conversation in a tab that did not send the turn. */
function follow(client: GatewayStreamClient) {
    const events: StreamEvent[] = [];
    const onError = vi.fn();
    const turn = findTurnToFollow(platform.jobs, Date.now());
    expect(turn).not.toBeNull();
    const outcome = client.followStream(CONVERSATION, turn!, event => events.push(event), onError);
    const text = () => events.filter(event => event.type === 'token').map(event => event.data.content).join('');
    return { events, onError, outcome, text };
}

const clientCall = (stepUuid: string, slug: string) => ({ step_uuid: stepUuid, tool_slug: slug, tool_input: {} });

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    sessionStorage.clear();
    platform = new Platform();
    vi.stubGlobal('fetch', vi.fn(platform.fetch));
    vi.spyOn(console, 'debug').mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('followStream — the turn, from its start to its end', () => {
    it('delivers what the turn did before this tab opened, what it does next, and its end', async () => {
        // The turn before ended seconds earlier: inside the replay's margin.
        platform.publish('token', { text: 'old answer' }, EARLIER);
        platform.publish('end', {}, EARLIER);
        await pass(5000);
        const sender = await sendFrom(newTab());
        platform.publish('token', { text: 'Reading ' });
        await pass(60_000);

        const second = follow(newTab());
        await pass(2000);
        expect(second.text()).toBe('Reading ');

        platform.publish('token', { text: 'the file.' });
        platform.publish('end');
        expect(await second.outcome).toBe('completed');
        expect(second.text()).toBe('Reading the file.');
        expect(second.events.every(event => event.data.job_uuid === JOB)).toBe(true);
        expect(second.onError).not.toHaveBeenCalled();
        // From before the job's row, not from the tail its credential names.
        expect(platform.cursors[1]).toBe(`${NOW + 5000 - 60_000}-0`);
        await pass(0);
        expect(sender.onComplete).toHaveBeenCalledTimes(1);
    });

    it("reports the run's own failure, and a delegated child's end as no end", async () => {
        await sendFrom(newTab());
        const second = follow(newTab());
        platform.publish('sub_agent_started', { step_uuid: 's', child_job_uuid: 'child' });
        platform.publish('end', {}, 'child', false);
        await pass(0);
        expect(second.events.map(event => event.type)).toEqual(['sub_agent_started']);

        platform.publish('error', { error_message: 'The model refused.' });
        expect(await second.outcome).toBe('errored');
        expect(second.onError.mock.calls[0][0].message).toBe('The model refused.');
    });

    it('stores nothing a reload would take for its own turn', async () => {
        await sendFrom(newTab());
        const client = newTab();
        follow(client);
        await pass(0);
        client.setConversationId(CONVERSATION);
        expect(client.hasLiveTurn(CONVERSATION)).toBe(false);
        expect(JSON.parse(sessionStorage.getItem('chatbot-ui.active-session')!).liveTurns).toEqual({});
    });

    it('stops when the user leaves the conversation, and starts over when they come back', async () => {
        await sendFrom(newTab());
        platform.publish('token', { text: 'one ' });
        const client = newTab();
        const first = follow(client);
        await pass(0);
        client.parkStream(CONVERSATION);
        expect(await first.outcome).toBe('aborted');

        platform.publish('token', { text: 'two' });
        const again = follow(client);
        await pass(0);
        expect(first.text()).toBe('one ');
        expect(again.text()).toBe('one two');
    });

    it('has nothing to follow with when the gateway gives no credential', async () => {
        await sendFrom(newTab());
        platform.mintStatus = 404;
        expect(await follow(newTab()).outcome).toBe('expired');
    });
});

describe('followStream — what ends it when the stream does not', () => {
    it('leaves the history alone while the stream talks', async () => {
        await sendFrom(newTab());
        follow(newTab());
        for (let elapsed = 0; elapsed < 120_000; elapsed += 10_000) {
            platform.publish('token', { text: '.' });
            await pass(10_000);
        }
        expect(platform.detailReads).toBe(0);
        await pass(20_000);
        expect(platform.detailReads).toBe(1);
    });

    it('is settled once the history says the turn is over', async () => {
        await sendFrom(newTab());
        const second = follow(newTab());
        await pass(60_000);
        // Closed out where this conversation's stream does not carry the news.
        platform.jobs[0].status = 'expired';
        await pass(5 * 60_000);
        expect(await second.outcome).toBe('settled');
        expect(second.onError).not.toHaveBeenCalled();
    });

    it('is stalled when a lost run leaves its row "processing"', async () => {
        await sendFrom(newTab());
        platform.publish('token', { text: 'half an ans' });
        const second = follow(newTab());
        await pass(TURN_SILENCE_LIMIT_MS + 5 * 60_000);
        expect(await second.outcome).toBe('stalled');
        expect(second.onError).not.toHaveBeenCalled();
    });
});

describe('client tools with two tabs listening', () => {
    const tool = () => vi.fn(async () => ({ applied: true }));

    it('runs each call once, in the tab that sent the turn', async () => {
        const inSender = tool();
        const inSecond = tool();
        await sendFrom(newTab({ apply_change: { run: inSender } }));
        // One call from before the second tab opened, and one it sees live.
        inSender.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve({ applied: true }), 30_000)));
        platform.publish('client_tool_call', clientCall('step-1', 'apply_change'));
        const second = follow(newTab({ apply_change: { run: inSecond } }));
        await pass(31_000);
        platform.publish('client_tool_call', clientCall('step-2', 'apply_change'));
        await pass(10_000);

        expect(inSender).toHaveBeenCalledTimes(2);
        expect(inSecond).not.toHaveBeenCalled();
        expect(platform.answers.map(answer => [answer.body.step_uuid, answer.status])).toEqual([
            ['step-1', 202], ['step-2', 202],
        ]);
        // The second tab draws them all the same, and learns how they ended.
        const calls = second.events.filter(event => event.type === 'client_tool_call');
        expect(calls.map(event => event.data.runs_elsewhere)).toEqual([true, true]);
        expect(second.events.filter(event => event.type === 'tool_result')).toHaveLength(2);
    });

    it('asks a questionnaire in both, and answers it once', async () => {
        const inSender = vi.fn(() => new Promise(() => {}));
        const inSecond = vi.fn(async () => 'blue');
        await sendFrom(newTab({ ask_user_questions: { run: inSender } }));
        platform.publish('client_tool_call', clientCall('step-1', 'ask_user_questions'));
        follow(newTab({ ask_user_questions: { run: inSecond } }));
        await pass(5000);
        expect(inSender).toHaveBeenCalledTimes(1);
        expect(inSecond).toHaveBeenCalledTimes(1);
        expect(platform.answers).toMatchObject([{ jobUuid: JOB, status: 202, body: { tool_output: 'blue' } }]);
    });

    it('does not ask a questionnaire that was answered before the tab opened', async () => {
        const inSecond = vi.fn();
        await sendFrom(newTab({ ask_user_questions: { run: async () => 'blue' } }));
        platform.publish('client_tool_call', clientCall('step-1', 'ask_user_questions'));
        await pass(100);
        follow(newTab({ ask_user_questions: { run: inSecond } }));
        await pass(5000);
        expect(inSecond).not.toHaveBeenCalled();
    });

    it("leaves alone a call from a turn another tab sent, its sub-agents' included", async () => {
        const run = tool();
        await sendFrom(newTab({ apply_change: { run } }));
        platform.publish('sub_agent_started', { step_uuid: 's', child_job_uuid: 'other-child' }, 'other-job');
        platform.publish('client_tool_call', clientCall('step-1', 'apply_change'), 'other-job');
        platform.publish('client_tool_call', clientCall('step-2', 'apply_change'), 'other-child');
        await pass(100);
        expect(run).not.toHaveBeenCalled();

        // Its own sub-agent's calls are its own.
        platform.publish('sub_agent_started', { step_uuid: 's', child_job_uuid: 'child' });
        platform.publish('client_tool_call', clientCall('step-3', 'apply_change'), 'child');
        await pass(100);
        expect(platform.answers.map(answer => answer.jobUuid)).toEqual(['child']);
    });

    it('opens a preview by itself only in the tab that sent the turn', async () => {
        const inSender = vi.fn();
        const inSecond = vi.fn();
        await sendFrom(newTab({ report: { preview: inSender } }));
        const client = newTab({ report: { preview: inSecond } });
        follow(client);
        platform.publish('tool_result', { step_uuid: 'step-1', tool_slug: 'report', status: 'completed', tool_output: '{"rows":2}' });
        await pass(100);
        expect(inSender).toHaveBeenCalledTimes(1);
        expect(inSecond).not.toHaveBeenCalled();
        // The step's own action still has the result to open.
        expect(client.getStepOutput('step-1')).toEqual({ rows: 2 });
    });
});

describe('a copy of the tab that sent the turn', () => {
    /** The browser's locks, for pages that are copies of the module. */
    function shareLocks() {
        const taken = new Set<string>();
        const request = (name: string, { signal }: { signal: AbortSignal }, hold: () => Promise<void>) => {
            if (!taken.has(name)) {
                taken.add(name);
                return hold();
            }
            return new Promise((_, reject) => {
                signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
            });
        };
        vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { locks: { request } }));
        return { closePage: () => taken.clear() };
    }

    async function pageWith(stored: string, run: () => unknown) {
        sessionStorage.setItem('chatbot-ui.active-session', stored);
        vi.resetModules();
        const { GatewayStreamClient: PageClient } = await import('./GatewayStreamClient');
        return newTab({ apply_change: { run } }, PageClient as typeof GatewayStreamClient);
    }

    async function sendAndCopyStorage(run: () => unknown): Promise<string> {
        const sender = newTab({ apply_change: { run } });
        void sender.sendMessage('hello', () => {}, () => {}, () => {});
        await pass(0);
        return sessionStorage.getItem('chatbot-ui.active-session')!;
    }

    it('follows, although it holds the same credential, and runs nothing', async () => {
        shareLocks();
        const inSender = vi.fn(() => new Promise(() => {}));
        const inCopy = tool();
        const copy = await pageWith(await sendAndCopyStorage(inSender), inCopy);
        expect(copy.hasLiveTurn(CONVERSATION)).toBe(true);

        const events: StreamEvent[] = [];
        const outcome = copy.resumeStream(CONVERSATION, event => events.push(event), () => {});
        await pass(3000);
        platform.publish('client_tool_call', clientCall('step-1', 'apply_change'));
        await pass(5000);
        expect(inSender).toHaveBeenCalledTimes(1);
        expect(inCopy).not.toHaveBeenCalled();
        expect(events.map(event => event.type)).toEqual(['client_tool_call']);

        platform.publish('end');
        expect(await outcome).toBe('completed');
    });

    it('is the tab itself after a reload, and runs what is still waiting', async () => {
        const browser = shareLocks();
        const beforeReload = vi.fn(() => new Promise(() => {}));
        const stored = await sendAndCopyStorage(beforeReload);
        platform.publish('client_tool_call', clientCall('step-1', 'apply_change'));
        await pass(100);
        browser.closePage();

        const afterReload = tool();
        const reloaded = await pageWith(stored, afterReload);
        void reloaded.resumeStream(CONVERSATION, () => {}, () => {});
        await pass(5000);
        expect(afterReload).toHaveBeenCalledTimes(1);
        expect(platform.answers).toMatchObject([{ status: 202, body: { step_uuid: 'step-1' } }]);
    });

    const tool = () => vi.fn(async () => ({ applied: true }));
});

describe('ChatbotProvider — opening a conversation whose turn another tab sent', () => {
    let root: Root | null = null;
    let container: HTMLElement | null = null;
    let state: {
        isBusy: boolean; answer: any; count: number; questions: unknown; titles: string[]; isStale: boolean;
    };

    let actions: ReturnType<typeof useChatActions>;

    const Probe: React.FC = () => {
        actions = useChatActions();
        const messages = useChatState(s => s.messages);
        const isBusy = useChatState(s => s.isThinking || s.isResuming);
        const questions = useChatState(s => s.pendingQuestions);
        const conversations = useChatState(s => s.conversations);
        const titles = conversations.map(conversation => conversation.title);
        const isStale = useChatState(s => s.staleClientCall);
        const answer = messages[messages.length - 1];
        state = { isBusy, questions, titles, isStale, count: messages.length, answer };
        return null;
    };

    type ProviderProps = Partial<React.ComponentProps<typeof ChatbotProvider>>;

    async function openChat(tools: Record<string, ToolConfig> = {}, client = newTab(), props: ProviderProps = {}) {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        await act(async () => {
            root!.render(<ChatbotProvider client={client} tools={tools} {...props}><Probe /></ChatbotProvider>);
            await pass(0);
        });
    }

    const during = (work: () => void, ms = 0) => act(async () => {
        work();
        await pass(ms);
    });

    afterEach(() => {
        act(() => root?.unmount());
        container?.remove();
        root = null;
        container = null;
    });

    it('shows the running step, then the answer, and ends with the run', async () => {
        await sendFrom(newTab());
        platform.publish('tool_request', { step_uuid: 'step-1', tool_slug: 'analyze_file', tool_input: {} });
        platform.jobs[0].steps = [{
            ...llmStep('step-1', ''), step_type: 'tool_call', tool_slug: 'analyze_file', status: 'running', dispatch_mode: 'kafka',
        }];
        await openChat();
        expect(state.isBusy).toBe(true);
        expect(state.answer.steps).toMatchObject([{ toolSlug: 'analyze_file', toolStatus: 'running' }]);

        await during(() => {
            platform.publish('tool_result', { step_uuid: 'step-1', tool_slug: 'analyze_file', status: 'completed', tool_output: '{}' });
            platform.publish('token', { text: 'It is an invoice.' });
        });
        expect(state.answer).toMatchObject({ id: `${JOB}-assistant`, content: 'It is an invoice.' });
        expect(state.answer.steps[0].toolStatus).toBe('completed');
        expect(state.isBusy).toBe(true);

        await during(() => platform.publish('end'));
        expect(state.isBusy).toBe(false);
        // One question and one answer, and the history was read once.
        expect(state.count).toBe(2);
        expect(platform.detailReads).toBe(1);
    });

    it('reads the conversation again when the turn is over and its stream never said so', async () => {
        await sendFrom(newTab());
        await openChat();
        expect(state.isBusy).toBe(true);
        platform.jobs[0] = { ...platform.jobs[0], status: 'completed', steps: [llmStep('step-1', 'It is an invoice.')] };
        await during(() => {}, 21_000);
        expect(state.isBusy).toBe(false);
        expect(state.answer.content).toBe('It is an invoice.');
    });

    it('shows the title the conversation is given after its first turn', async () => {
        await sendFrom(newTab());
        await openChat();
        expect(state.titles).toEqual(['prompt of job-1']);
        await during(() => platform.publish('end'));
        // Named after the turn has ended, as the platform does it.
        platform.title = 'An invoice, read';
        await during(() => {}, 9_000);
        expect(state.titles).toEqual(['An invoice, read']);
    });

    it('reads the list once more, and no oftener, after a later turn', async () => {
        platform.jobs = [job(EARLIER, { status: 'completed' })];
        await sendFrom(newTab());
        await openChat();
        const before = platform.listReads;
        await during(() => platform.publish('end'), 9_000);
        // The list and its starred half.
        expect(platform.listReads - before).toBe(2);
    });

    describe('left open, with refreshIntervalSeconds', () => {
        const openAndRefresh = (props: ProviderProps = { refreshIntervalSeconds: 5 }) => openChat({}, newTab(), props);

        beforeEach(() => {
            platform.jobs = [job(EARLIER, { status: 'completed', steps: [llmStep('step-0', 'Hello.')] })];
        });

        it('shows a message another tab sends, follows its answer, and redraws nothing after it', async () => {
            await openAndRefresh();
            expect(state).toMatchObject({ isBusy: false, count: 2 });

            await during(() => { void sendFrom(newTab()); }, 1_000);
            expect(state.count).toBe(2);
            await during(() => {}, 5_000);
            expect(state.isBusy).toBe(true);

            await during(() => {
                platform.publish('token', { text: 'It is an invoice.' });
                platform.publish('end');
            });
            expect(state).toMatchObject({ isBusy: false, count: 4 });
            expect(state.answer.content).toBe('It is an invoice.');

            const reads = platform.detailReads;
            platform.jobs[1] = { ...platform.jobs[1], status: 'completed' };
            platform.updatedAt = iso(Date.now());
            const answered = state.answer;
            await during(() => {}, 30_000);
            // The turn it has just shown moved the conversation: one look, and no more.
            expect(platform.detailReads - reads).toBe(1);
            expect(state.answer).toBe(answered);
        });

        it('shows a turn that began and ended between two reads', async () => {
            await openAndRefresh();
            platform.jobs.push(job(JOB, { status: 'completed', steps: [llmStep('step-1', 'It is an invoice.')] }));
            platform.updatedAt = iso(Date.now() + 1);
            await during(() => {}, 5_000);
            expect(state).toMatchObject({ isBusy: false, count: 4 });
            expect(state.answer.content).toBe('It is an invoice.');
        });

        it('reads the list alone while nothing changes', async () => {
            await openAndRefresh();
            const [lists, details] = [platform.listReads, platform.detailReads];
            await during(() => {}, 20_000);
            expect(platform.listReads - lists).toBe(4);
            expect(platform.detailReads - details).toBe(0);
        });

        it('shows a title given elsewhere', async () => {
            await openAndRefresh();
            platform.title = 'Renamed on the phone';
            await during(() => {}, 5_000);
            expect(state.titles).toEqual(['Renamed on the phone']);
        });

        it.each<[string, ProviderProps]>([
            ['without it', {}],
            ['at 0', { refreshIntervalSeconds: 0 }],
            ['while the chat is closed', { refreshIntervalSeconds: 5, open: false }],
        ])('asks nothing %s', async (_when, props) => {
            await openAndRefresh(props);
            const lists = platform.listReads;
            await during(() => {}, 60_000);
            expect(platform.listReads).toBe(lists);
        });

        it('asks nothing in a hidden tab, and at once when it is shown', async () => {
            const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
            await openAndRefresh();
            const lists = platform.listReads;
            await during(() => {}, 60_000);
            expect(platform.listReads).toBe(lists);
            hidden.mockReturnValue(false);
            await during(() => { document.dispatchEvent(new Event('visibilitychange')); });
            expect(platform.listReads - lists).toBe(1);
        });
    });

    it('does not take an abandoned run for a running one', async () => {
        const longAgo = iso(NOW - TURN_SILENCE_LIMIT_MS - 60_000);
        platform.jobs = [job(JOB, { created_at: longAgo, updated_at: longAgo })];
        await openChat();
        expect(state.isBusy).toBe(false);
        expect(platform.cursors).toEqual([]);
    });

    it('takes the questionnaire down once it is answered in the other tab', async () => {
        let answer: (value: string) => void = () => {};
        await sendFrom(newTab({ ask_user_questions: { run: () => new Promise(resolve => { answer = resolve; }) } }));
        platform.publish('client_tool_call', {
            step_uuid: 'step-1', tool_slug: 'ask_user_questions', tool_input: { questions: [{ question: 'Which?' }] },
        });
        await openChat();
        await during(() => {}, 1500);
        expect(state.questions).toEqual([{ question: 'Which?' }]);
        await during(() => answer('blue'));
        expect(state.questions).toBeNull();
        expect(state.isBusy).toBe(true);
    });

    describe('a call still waiting', () => {
        const HOUR = 60 * 60_000;
        const QUESTIONS = { questions: [{ question: 'Which?' }] };

        function waitingStep(uuid: string, slug: string, at: number, overrides: Partial<ConversationStep> = {}): ConversationStep {
            return {
                ...llmStep(uuid, ''), step_type: 'tool_call', status: 'waiting', waiting_for: 'client_tool', dispatch_mode: 'client',
                tool_slug: slug, tool_input: slug === 'ask_user_questions' ? QUESTIONS : {}, response_payload: null,
                started_at: iso(at), completed_at: null, ...overrides,
            };
        }

        /** The turn's row and its stream, as the call left them `age` ago. */
        async function waitSince(age: number, waiting: (at: number) => ConversationStep) {
            const at = NOW - age;
            vi.setSystemTime(at);
            platform.jobs = [job(JOB, { steps: [llmStep('step-0', 'Let me ask.'), waiting(at)] })];
            platform.publish('token', { text: 'Let me ask.' });
            const { uuid, tool_slug, tool_input } = platform.jobs[0].steps[1];
            platform.publish('client_tool_call', { step_uuid: uuid, tool_slug, tool_input });
            vi.setSystemTime(NOW);
        }

        it('is a questionnaire answered from the history once its stream is gone, and the turn goes on', async () => {
            await waitSince(30 * HOUR, at => waitingStep('call-1', 'ask_user_questions', at));
            platform.deleteStream();
            await openChat();
            expect(state.answer.steps[1]).toMatchObject({ toolSlug: 'ask_user_questions', toolStatus: 'running' });
            await during(() => {}, 1500);
            expect(state.questions).toEqual(QUESTIONS.questions);

            await during(() => actions.submitQuestionnaire('blue'));
            expect(platform.answers).toMatchObject([{ jobUuid: JOB, status: 202, body: { step_uuid: 'call-1', tool_output: 'blue' } }]);
            expect(state.questions).toBeNull();

            // What came before the question is not on the stream any more: it stays.
            await during(() => {
                platform.publish('token', { text: 'Blue it is.' });
                platform.publish('end');
            });
            expect(state.answer.steps.map((row: any) => [row.type, row.toolStatus ?? row.content])).toEqual([
                ['text', 'Let me ask.'], ['tool-call', 'completed'], ['text', 'Blue it is.'],
            ]);
            expect(state.isBusy).toBe(false);
        });

        it('is asked once while the stream still has it, and shown once', async () => {
            const run = vi.fn(() => new Promise(() => {}));
            await waitSince(5 * HOUR, at => waitingStep('call-1', 'ask_user_questions', at));
            await openChat({ ask_user_questions: { run } });
            await during(() => {}, 5000);
            expect(run).toHaveBeenCalledTimes(1);
            expect(run).toHaveBeenCalledWith(QUESTIONS, { tool_slug: 'ask_user_questions', step_uuid: 'call-1', job_uuid: JOB });
            expect(state.answer.steps.map((row: any) => row.type)).toEqual(['text', 'tool-call']);
        });

        it.each([
            ['while the turn is followed', 60_000, false],
            ['once the turn is silent for too long', 5 * HOUR, true],
        ])("never runs a tool of the host's, %s", async (_when, age, isStale) => {
            const run = vi.fn(async () => ({ applied: true }));
            await waitSince(age, at => waitingStep('call-1', 'apply_change', at));
            await openChat({ apply_change: { run } });
            await during(() => {}, 5000);
            expect(run).not.toHaveBeenCalled();
            expect(platform.answers).toEqual([]);
            expect(state.answer.steps[1]).toMatchObject({ toolSlug: 'apply_change', toolStatus: 'running' });
            expect(state).toMatchObject({ isBusy: !isStale, isStale });
        });

        it("never runs a tool of the host's recorded as running, nor with a client that cannot follow", async () => {
            const run = vi.fn(async () => ({ applied: true }));
            await waitSince(5 * HOUR, at => waitingStep('call-1', 'apply_change', at, { status: 'running', waiting_for: null }));
            await openChat({ apply_change: { run } }, Object.assign(newTab(), { followStream: undefined }));
            await during(() => {}, 5000);
            expect(run).not.toHaveBeenCalled();
        });

        it('is asked by a client that cannot follow too', async () => {
            await waitSince(60_000, at => waitingStep('call-1', 'ask_user_questions', at));
            await openChat({}, Object.assign(newTab(), { followStream: undefined }));
            expect(state.questions).toEqual(QUESTIONS.questions);
            await during(() => actions.submitQuestionnaire('blue'));
            expect(platform.answers).toMatchObject([{ jobUuid: JOB, status: 202 }]);
        });

        it('is not asked for a turn the user has moved on from, nor for one that ended', async () => {
            await waitSince(30 * HOUR, at => waitingStep('call-1', 'ask_user_questions', at));
            platform.deleteStream();
            platform.jobs = [
                platform.jobs[0],
                { ...platform.jobs[0], uuid: 'later', status: 'cancelled' },
            ];
            await openChat();
            await during(() => {}, 5000);
            expect(state).toMatchObject({ questions: null, isBusy: false, isStale: false });
            expect(state.answer.steps[1].toolStatus).toBe('failed');
        });

        it("is a sub-agent's approval, decided from its card in the sub-agent's block", async () => {
            const pending = { approval_uuid: 'ap-1', tool_slug: 'analyze_file', tool_input: {}, dispatch_mode: 'kafka' };
            const child = job('child', {
                triggered_by_job_uuid: JOB,
                pending_approvals: [pending],
                steps: [waitingStep('call-2', 'analyze_file', NOW, { waiting_for: 'approval', waiting_ref: 'ap-1', dispatch_mode: 'kafka' })],
            });
            platform.jobs = [job(JOB, {
                steps: [{ ...llmStep('call-1', ''), step_type: 'run_sub_agent', status: 'running', child_job_uuid: 'child' }],
                sub_agent_jobs: [child],
            })];
            await openChat();
            const cards = () => state.answer.steps[0].subSteps.map((row: any) => [row.type, row.confirmStatus]);
            expect(cards()).toEqual([['confirm-request', 'pending']]);
            await during(() => actions.confirmApproval('ap-1'));
            expect(platform.approvals).toMatchObject([{ jobUuid: 'child', body: { approval_uuid: 'ap-1', decision: 'approved' } }]);
            expect(cards()).toEqual([['confirm-request', 'confirmed']]);
        });
    });

    it('stops the turn from here, and says so on that turn alone', async () => {
        await sendFrom(newTab());
        platform.publish('token', { text: 'It is' });
        await openChat();
        await during(() => { void actions.stopTurn(); });
        expect(platform.cancelled).toEqual([JOB]);
        expect(state.isBusy).toBe(true);
        await during(() => platform.publish('end'));
        expect(state.isBusy).toBe(false);
        expect(state.answer.content).toBe('It is\n\n_Stopped._');

        // The next turn is this tab's own, and nobody stopped it.
        await during(() => { void actions.sendMessage('go on'); });
        await during(() => {
            platform.publish('token', { text: 'An invoice.' });
            platform.publish('end');
        });
        expect(state.answer.content).toBe('An invoice.');
    });

    it('offers no Retry for a failed turn it did not send', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await sendFrom(newTab());
        await openChat();
        await during(() => platform.publish('error', { error_message: 'The model refused.' }));
        expect(state.isBusy).toBe(false);
        expect(state.answer.steps).toMatchObject([{ type: 'error', recovery: null }]);
    });

    it('offers Continue on a turn stopped for credits, in the words of the chat', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await sendFrom(newTab());
        platform.publish('token', { text: 'Two pages so far.' });
        await openChat();
        await during(() => platform.publish('error', { error_code: 'credits_exhausted', error_message: 'You have used all your credits.' }));
        const [stop] = state.answer.steps!.filter((step: { type: string }) => step.type === 'error');
        expect(stop).toMatchObject({ content: DEFAULT_LABELS.creditsStopped, recovery: 'continue', awaitsCredits: true });
    });
});
