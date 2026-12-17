// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayStreamClient } from './GatewayStreamClient';
import { LEGACY_HOST_REQUEST_SLUG } from '../common/metaTools';
import type { ToolConfig } from '../common/toolConfig';

/**
 * Client tool calls end to end: a job is created, its stream delivers a
 * ``client_tool_call``, and what matters is what the client POSTs back to
 * ``tool-results``. (Until 5.0 this file also covered host requests, which
 * platform ADR-024 removed.)
 *
 * The fetch mock plays the three parties: the Gateway's job endpoint, Stream
 * Edge (an SSE body built from the frames a test lists), and the Gateway's
 * tool-result endpoint (which records each answer and replies with whatever
 * status the test chose).
 */

const GATEWAY_URL = 'https://gateway.test';
const STREAM_URL = 'https://edge.test/v1/stream?token=t';
const JOB = 'job-1';

const schema = { type: 'object', properties: { id: { type: 'string' } } };

interface Posted {
    url: string;
    body: any;
}

type Frame = Record<string, unknown>;

let posts: Posted[];

/** A stream frame as the orchestrator writes it: the payload is a JSON string. */
function frame(type: string, payload: Record<string, unknown>, jobUuid: string = JOB): Frame {
    return { type, job_uuid: jobUuid, payload_json: JSON.stringify(payload) };
}

function legacyHostRequest(stepUuid: string, toolInput: unknown): Frame {
    return frame('client_tool_call', { step_uuid: stepUuid, tool_slug: LEGACY_HOST_REQUEST_SLUG, tool_input: toolInput });
}

function clientCall(stepUuid: string, toolSlug: string, toolInput: unknown = {}): Frame {
    return frame('client_tool_call', { step_uuid: stepUuid, tool_slug: toolSlug, tool_input: toolInput });
}

const END: Frame = { type: 'end', job_uuid: JOB };

/**
 * An SSE body carrying ``frames``. Left open when ``close`` is false — a turn
 * suspended on the browser sends nothing more until it is answered — and
 * errored when the reader is aborted, as a real fetch body is.
 */
function sseBody(frames: Frame[], close: boolean, signal?: AbortSignal | null): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
        start(controller) {
            frames.forEach((event, index) => {
                controller.enqueue(encoder.encode(`id: ${index + 1}-0\ndata: ${JSON.stringify(event)}\n\n`));
            });
            if (close) controller.close();
            signal?.addEventListener('abort', () => {
                try { controller.error(new DOMException('aborted', 'AbortError')); } catch { /* closed */ }
            });
        },
    });
}

interface GatewayOptions {
    frames: Frame[];
    /** Whether Stream Edge closes the connection after the frames. Default true. */
    close?: boolean;
    /** Runs when the stream is opened — between job creation and the first frame. */
    onStreamOpen?: () => void;
    /** The status the n-th tool-result POST (1-based) is answered with. Default 202. */
    answerStatus?: (n: number) => number;
}

function stubGateway({ frames, close = true, onStreamOpen, answerStatus }: GatewayOptions) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === `${GATEWAY_URL}/v1/user/jobs`) {
            return {
                ok: true,
                status: 201,
                json: async () => ({ data: { job: { uuid: JOB, stream_url: STREAM_URL } } }),
            };
        }
        if (url === STREAM_URL) {
            onStreamOpen?.();
            return { ok: true, status: 200, body: sseBody(frames, close, init?.signal) };
        }
        if (url.endsWith('/tool-results')) {
            posts.push({ url, body: JSON.parse(String(init?.body)) });
            const status = answerStatus?.(posts.length) ?? 202;
            return { ok: status >= 200 && status < 300, status };
        }
        throw new Error(`unexpected request to ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

/** Send one message and wait until the client has posted ``count`` answers. */
async function sendAndCollect(client: GatewayStreamClient, count: number, onEvent = vi.fn()): Promise<Posted[]> {
    const onError = vi.fn();
    await client.sendMessage('hello', onEvent, () => {}, onError);
    expect(onError).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(posts).toHaveLength(count));
    // A further answer would be a bug (a retry, a second dispatch); give it the
    // chance to show up before the caller asserts on the list.
    await new Promise(resolve => setTimeout(resolve, 0));
    return posts;
}

function tools(): Record<string, ToolConfig> {
    return {
        ask_user_questions: { run: vi.fn(), show: false },
        list_assets: {
            run: vi.fn(() => ({ rows: [] })),
            definition: { description: 'List assets.', input_schema: schema },
        },
        validate_checklist: {
            run: vi.fn(() => ({ is_valid: true })),
            definition: { description: 'Validate.', input_schema: schema, share_with_sub_agents: true },
        },
        read_page_context: { run: vi.fn(() => ({ page: 'Assets' })) },
        generate_structured_output: { preview: vi.fn() },
    };
}

function centralClient(registry: Record<string, ToolConfig> = tools()): GatewayStreamClient {
    const client = new GatewayStreamClient({ gatewayUrl: GATEWAY_URL });
    client.setTools(registry);
    return client;
}

beforeEach(() => {
    sessionStorage.clear();
    posts = [];
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
});


describe('client tool calls — a slug nothing here handles', () => {
    it('is answered with an error, not a fake success', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        stubGateway({ frames: [clientCall('step-gone', 'gone_tool', { id: 'a1' }), END] });

        const [answer] = await sendAndCollect(centralClient(), 1);

        expect(answer.body).toEqual({
            step_uuid: 'step-gone',
            status: 'completed',
            tool_output: { error: "No handler for 'gone_tool' is registered in this application right now." },
        });
    });

    it('a server tool called as a client tool gets the same error', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        stubGateway({ frames: [clientCall('step-server', 'generate_structured_output'), END] });

        const [answer] = await sendAndCollect(centralClient(), 1);

        expect(answer.body.tool_output).toEqual({
            error: "No handler for 'generate_structured_output' is registered in this application right now.",
        });
    });

    it('a registered tool still runs and its result is posted', async () => {
        const registry = tools();
        stubGateway({ frames: [clientCall('step-read', 'read_page_context', { scope: 'page' }), END] });

        const [answer] = await sendAndCollect(centralClient(registry), 1);

        expect((registry.read_page_context as any).run).toHaveBeenCalledWith(
            { scope: 'page' },
            { tool_slug: 'read_page_context', step_uuid: 'step-read', job_uuid: JOB },
        );
        expect(answer.body.tool_output).toEqual({ page: 'Assets' });
    });

    it('a tool returning nothing is still acked as previewed', async () => {
        const registry: Record<string, ToolConfig> = { open_panel: { run: vi.fn() } };
        stubGateway({ frames: [clientCall('step-open', 'open_panel'), END] });

        const [answer] = await sendAndCollect(centralClient(registry), 1);

        expect(answer.body.tool_output).toEqual({ status: 'previewed' });
    });
});

describe('client tool calls — a handler that throws', () => {
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    function throwing(run: () => unknown): Record<string, ToolConfig> {
        return { read_page_context: { run: vi.fn(run) } };
    }

    it('is answered with an error, not a fake success', async () => {
        const registry = throwing(() => { throw new Error('The asset list is gone.'); });
        stubGateway({ frames: [clientCall('step-read', 'read_page_context'), END] });

        const [answer] = await sendAndCollect(centralClient(registry), 1);

        expect(answer.body).toEqual({
            step_uuid: 'step-read',
            status: 'completed',
            tool_output: { error: "'read_page_context' failed in this application: The asset list is gone." },
        });
    });

    it('a rejected promise is answered the same way', async () => {
        const registry = throwing(() => Promise.reject('timed out'));
        stubGateway({ frames: [clientCall('step-read', 'read_page_context'), END] });

        const [answer] = await sendAndCollect(centralClient(registry), 1);

        expect(answer.body.tool_output).toEqual({ error: "'read_page_context' failed in this application: timed out" });
    });

    it('says only that it failed when there is no message', async () => {
        const registry = throwing(() => { throw new Error(''); });
        stubGateway({ frames: [clientCall('step-read', 'read_page_context'), END] });

        const [answer] = await sendAndCollect(centralClient(registry), 1);

        expect(answer.body.tool_output).toEqual({ error: "'read_page_context' failed in this application." });
    });

    it('repeats at most 500 characters of the message to the model', async () => {
        const registry = throwing(() => { throw new Error(`<html>${'x'.repeat(5000)}</html>`); });
        stubGateway({ frames: [clientCall('step-read', 'read_page_context'), END] });

        const [answer] = await sendAndCollect(centralClient(registry), 1);

        const prefix = "'read_page_context' failed in this application: ";
        const error: string = answer.body.tool_output.error;
        expect(error.startsWith(`${prefix}<html>xxx`)).toBe(true);
        expect(error).toHaveLength(prefix.length + 500 + 1);
        expect(error.endsWith('…')).toBe(true);
    });
});


describe('client tool calls — a host request from before 5.0', () => {
    it('is neither answered nor run: the platform no longer waits on one', async () => {
        const registry = tools();
        stubGateway({ frames: [legacyHostRequest('step-old', { op: 'catalogue' }), clientCall('step-read', 'read_page_context'), END] });

        const [answer] = await sendAndCollect(centralClient(registry), 1);

        expect(answer.body.step_uuid).toBe('step-read');
        expect(posts.map(post => post.body.step_uuid)).toEqual(['step-read']);
    });
});

