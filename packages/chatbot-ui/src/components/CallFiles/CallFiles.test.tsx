// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { StreamChatClient } from '../../api/StreamClient';
import { ChatbotProvider } from '../../context/ChatbotContext';
import { useChatActions } from '../../store/hooks';
import type { ChatActions } from '../../store/types';
import { MainChat } from '../MainChat/MainChat';
import { MessageBubble, type MessageStep } from '../MessageBubble/MessageBubble';
import { RECORDING_RETRIES_MS } from './CallFiles';

// The attachment viewer's PDF library needs DOMMatrix, which jsdom lacks.
vi.mock('react-pdf', () => ({
    Document: () => null,
    Page: () => null,
    pdfjs: { GlobalWorkerOptions: {}, version: 'test' },
}));

/** The files a turn's calls made or show the user, drawn in its message under those calls. */

const STORAGE = 'https://storage.test';
const JOB = 'job-1';
const urlOf = (uuid: string) => `${STORAGE}/api/v1/attachments/jobs/${JOB}/files/${uuid}`;

let root: Root | null = null;
let container: HTMLElement | null = null;
/** How the storage API answers the downloads to come, in turn; 200 once empty. */
let statuses: number[] = [];
let requests: Array<{ url: string; authorization?: string }> = [];

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
    vi.useFakeTimers();
    statuses = [];
    requests = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        requests.push({ url, authorization: (init?.headers as Record<string, string>)?.Authorization });
        const status = statuses.shift() ?? 200;
        return { ok: status === 200, status, blob: async () => new Blob(['bytes']) } as unknown as Response;
    });
    let made = 0;
    (URL as any).createObjectURL = vi.fn(() => `blob:${++made}`);
    (URL as any).revokeObjectURL = vi.fn();
});

afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const client = {
    sendMessage: async () => undefined,
    getConversationId: () => null,
    setConversationId: () => undefined,
    reset: () => undefined,
} as unknown as StreamChatClient;

async function mount(page: JSX.Element, chatClient = client, storageApiUrl = STORAGE): Promise<HTMLElement> {
    if (!container) {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    }
    await act(async () => {
        root!.render(
            <ChatbotProvider client={chatClient} storageApiUrl={storageApiUrl} accessToken="token">{page}</ChatbotProvider>
        );
    });
    await wait(0);
    return container;
}

function render(steps: MessageStep[], props: { isTurnComplete?: boolean; storageApiUrl?: string } = {}): Promise<HTMLElement> {
    const { isTurnComplete = true, storageApiUrl } = props;
    return mount(
        <MessageBubble id="m1" role="assistant" steps={steps} shouldAnimate={false} isTurnComplete={isTurnComplete} />,
        client,
        storageApiUrl,
    );
}

/** Let `ms` pass, and what then arrives be drawn. */
const wait = (ms: number) => act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
});

function entry(uuid: string, filename = `${uuid}.png`, contentType = 'image/png') {
    return { attachment_uuid: uuid, job_uuid: JOB, bucket: 'files', object_key: 'k', filename, content_type: contentType, size_bytes: 2048 };
}

/** A finished call whose result, JSON text as a worker's is, names these files. */
function call(id: string, ...files: unknown[]): MessageStep {
    return {
        id,
        type: 'tool-call',
        toolSlug: 'generate_image',
        toolStatus: 'completed',
        toolResult: JSON.stringify({ success: true, generated_files: files }),
    };
}

const thought = (id: string): MessageStep => ({ id, type: 'thinking', content: 'pondering', isFinished: true });
const answer: MessageStep = { id: 'answer', type: 'text', content: 'Here it is.' };
const images = () => Array.from(container!.querySelectorAll<HTMLImageElement>('.cb-call-image img'));

describe('the files of a call', () => {
    it('draws an image under its closed section and above the answer, fetched with the token', async () => {
        const page = await render([thought('t1'), call('c1', entry('lake')), answer]);

        expect(requests).toEqual([{ url: urlOf('lake'), authorization: 'Bearer token' }]);
        expect(images().map(image => [image.getAttribute('src'), image.alt])).toEqual([['blob:1', 'lake.png']]);
        expect(page.querySelector('.cb-activity-items')).toBeNull();
        expect(Array.from(page.querySelector('.cb-steps-container')!.children).map(child => child.className.split(' ')[0]))
            .toEqual(['cb-activity', 'cb-call-files', 'cb-message-bubble']);
    });

    it('opens the image in the viewer', async () => {
        const page = await render([call('c1', entry('lake'))]);

        await act(async () => page.querySelector<HTMLButtonElement>('.cb-call-image')!.click());

        const viewer = document.querySelector('[role="dialog"]')!;
        expect(viewer.getAttribute('aria-label')).toBe('lake.png');
        expect(viewer.querySelector('.cb-attachment-viewer-download')).not.toBeNull();
    });

    it('asks again for a file the platform has not recorded yet', async () => {
        statuses = [404, 404];
        const page = await render([call('c1', entry('lake'))]);
        expect(page.querySelector('.cb-call-image.is-loading')).not.toBeNull();

        await wait(RECORDING_RETRIES_MS[0]);
        expect(images()).toHaveLength(0);
        await wait(RECORDING_RETRIES_MS[1]);
        expect(images()).toHaveLength(1);
        expect(requests).toHaveLength(3);
    });

    it('says the image is unavailable once every wait is over, and at once for any other failure', async () => {
        statuses = Array(RECORDING_RETRIES_MS.length + 1).fill(404);
        const page = await render([call('c1', entry('gone'))]);
        for (const delay of RECORDING_RETRIES_MS) {
            expect(page.textContent).not.toContain('Image unavailable');
            await wait(delay);
        }
        expect(page.textContent).toContain('Image unavailable');

        statuses = [503];
        requests = [];
        await render([call('c2', entry('refused'))]);
        expect(page.textContent).toContain('Image unavailable');
        await wait(60_000);
        expect(requests).toHaveLength(1);
    });

    it('keeps the image as it is while the turn goes on, and its section live', async () => {
        const made = call('c1', entry('lake'));
        const page = await render([made], { isTurnComplete: false });
        const [before] = images();

        await render([made, thought('t1')], { isTurnComplete: false });

        expect(images()[0]).toBe(before);
        expect(requests).toHaveLength(1);
        expect(page.querySelector('.cb-activity.is-running')).not.toBeNull();
    });

    it('draws it in a running turn as soon as the call ends, and keeps it to the end', async () => {
        vi.stubGlobal('ResizeObserver', class {
            observe() { /* no layout in jsdom */ }
            disconnect() { /* no layout in jsdom */ }
        });
        let say: (type: string, payload: Record<string, unknown>) => Promise<void> = async () => undefined;
        let end = () => undefined as void;
        const live = {
            ...client,
            sendMessage: (_text: string, onEvent: (event: unknown) => void, onComplete: () => void) => {
                say = (type, payload) => act(async () => onEvent({ type, data: { type, job_uuid: JOB, step_sequence: '4', payload, content: payload.text } }));
                end = onComplete;
                return new Promise<void>(() => undefined);
            },
        } as unknown as StreamChatClient;
        let actions: ChatActions | null = null;
        const Probe = () => {
            actions = useChatActions();
            return null;
        };
        const page = await mount(<><Probe /><MainChat /></>, live);
        await act(async () => { void actions!.sendMessage('Draw a lake'); });

        await say('tool_request', { step_uuid: 'c1', tool_slug: 'generate_image', tool_input: { prompt: 'a lake' } });
        expect(page.querySelector('.cb-call-files')).toBeNull();

        // The platform records the file after the chat has heard of it.
        statuses = [404];
        await say('tool_result', { step_uuid: 'c1', status: 'completed', tool_output: call('c1', entry('lake')).toolResult });
        await wait(RECORDING_RETRIES_MS[0]);
        const [drawn] = images();
        expect(drawn.alt).toBe('lake.png');

        await say('token', { text: 'Here it is.' });
        await act(async () => end());
        expect(page.textContent).toContain('Here it is.');
        expect(images()[0]).toBe(drawn);
        expect(requests).toHaveLength(2);
    });

    it('draws any other file as its row, with its download', async () => {
        const page = await render([call('c1', entry('report', 'report.pdf', 'application/pdf'), entry('a'), entry('b'))]);

        expect(page.querySelector('.cb-call-files .cb-file-title')?.textContent).toBe('report.pdf');
        expect(page.querySelector('[aria-label="Download: report.pdf"]')).not.toBeNull();
        expect(images().map(image => image.alt)).toEqual(['a.png', 'b.png']);
        expect(page.querySelector('.cb-call-images.is-several')).not.toBeNull();
    });

    it('draws the files `send_user_file` shows, and one named twice in an answer once', async () => {
        const { attachment_uuid: file_id, ...stored } = entry('lake');
        const shown = (id: string): MessageStep => ({
            id,
            type: 'tool-call',
            toolSlug: 'send_user_file',
            toolStatus: 'completed',
            // An object, as the platform's own tools answer.
            toolResult: { message: 'The user now sees this file.', sent_files: [{ ...stored, file_id }] },
        });
        const page = await render([shown('c1'), answer, call('c2', entry('lake'), entry('hill'))]);

        expect(page.querySelector('.cb-modern-tool-call')?.textContent).toBe('RanShow file');
        expect(images().map(image => image.alt)).toEqual(['lake.png', 'hill.png']);
        expect(requests.map(request => request.url)).toEqual([urlOf('lake'), urlOf('hill')]);
        expect(Array.from(page.querySelector('.cb-steps-container')!.children).map(child => child.className.split(' ')[0]))
            .toEqual(['cb-modern-tool-call', 'cb-call-files', 'cb-message-bubble', 'cb-modern-tool-call', 'cb-call-files']);
    });

    it("shows a project's file from the project, as it belongs to no turn", async () => {
        const page = await render([{
            id: 'c1', type: 'tool-call', toolSlug: 'send_user_file', toolStatus: 'completed',
            toolResult: { sent_files: [{
                file_id: 'plan', project_uuid: 'p-1', filename: 'plan.png', content_type: 'image/png', size_bytes: 9,
            }] },
        }]);

        expect(page.querySelector('.cb-call-files')).not.toBeNull();
        expect(requests.map(request => request.url)).toEqual([`${STORAGE}/api/v1/projects/p-1/files/plan`]);
    });

    it('draws nothing for a failed call, a result that names no file, or a chat without the storage API', async () => {
        const failed: MessageStep = { ...call('c1', entry('lake')), toolStatus: 'failed' };
        const named = { id: 'c3', type: 'tool-call', toolSlug: 'x', toolStatus: 'completed' } as const;
        const page = await render([
            failed,
            call('c2', 'not a file', { filename: 'no-id.png' }),
            { ...named, toolResult: { generated_files: 'three' } },
            { ...named, id: 'c4', toolResult: 'Read about generated_files.' },
            { ...named, id: 'c5' },
        ]);
        expect(page.querySelector('.cb-call-files')).toBeNull();

        await render([call('c1', entry('lake'))], { storageApiUrl: '' });
        expect(page.querySelector('.cb-call-files')).toBeNull();
        expect(requests).toEqual([]);
    });
});
