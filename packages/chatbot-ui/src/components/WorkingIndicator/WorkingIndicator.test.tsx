// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { StreamChatClient, StreamEvent } from '../../api/StreamClient';
import { DEFAULT_LABELS, type ChatTranslations } from '../../common/labels';
import { WORKING_WORDS_INTERVAL_MS, nextPhraseIndex, splitWorkingWords } from '../../common/workingWords';
import { ChatbotProvider } from '../../context/ChatbotContext';
import { useChatActions } from '../../store/hooks';
import { MainChat } from '../MainChat/MainChat';
import { WorkingIndicator } from './WorkingIndicator';

// The attachment viewer's PDF library needs DOMMatrix, which jsdom lacks.
vi.mock('react-pdf', () => ({
    Document: () => null,
    Page: () => null,
    pdfjs: { GlobalWorkerOptions: {}, version: 'test' },
}));

/** The moving mark and its phrases: there for as long as a turn runs, whatever it is doing. */

const ENGLISH = splitWorkingWords(DEFAULT_LABELS.workingWords);

let root: Root;
let container: HTMLElement;

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    // Neither is in jsdom, and the transcript uses both.
    (globalThis as any).ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} };
});

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const render = (element: React.ReactElement) => act(() => root.render(element));
const mark = () => container.querySelector('.cb-thinking-container');
const phrase = () => container.querySelector('.cb-thinking-words')?.textContent;

describe('the phrases', () => {
    it('are the parts of one label', () => {
        expect(splitWorkingWords(' Working… | Thinking…||')).toEqual(['Working…', 'Thinking…']);
        expect(ENGLISH.length).toBeGreaterThan(5);
        expect(new Set(ENGLISH).size).toBe(ENGLISH.length);
    });

    it('come in any order, and never the same one twice running', () => {
        for (const random of [0, 0.5, 0.999]) {
            for (let current = 0; current < 4; current += 1) {
                const next = nextPhraseIndex(4, current, () => random);
                expect(next).not.toBe(current);
                expect(next).toBeGreaterThanOrEqual(0);
                expect(next).toBeLessThan(4);
            }
        }
        expect(nextPhraseIndex(4, null, () => 0.999)).toBe(3);
        expect(nextPhraseIndex(1, 0)).toBe(0);
        expect(nextPhraseIndex(0, null)).toBe(0);
    });
});

describe('the indicator', () => {
    const show = (language: string, translations: ChatTranslations = {}) =>
        render(<ChatbotProvider config={{ language, translations }}><WorkingIndicator /></ChatbotProvider>);

    it('says another phrase every few seconds, and a screen reader hears one name', () => {
        vi.useFakeTimers();
        show('en');
        for (let turn = 0; turn < 5; turn += 1) {
            const before = phrase();
            expect(ENGLISH).toContain(before);
            act(() => { vi.advanceTimersByTime(WORKING_WORDS_INTERVAL_MS); });
            expect(phrase()).not.toBe(before);
        }
        expect(mark()?.getAttribute('aria-label')).toBe(DEFAULT_LABELS.thinking);
        expect(container.querySelector('.cb-thinking-words')?.getAttribute('aria-hidden')).toBe('true');
    });

    it('speaks the language in force, a switch while it runs included', () => {
        const translations = { de: { workingWords: 'Arbeitet…|Überlegt…' }, ar: { workingWords: 'جارٍ العمل…' } };
        show('de', translations);
        expect(['Arbeitet…', 'Überlegt…']).toContain(phrase());
        show('ar', translations);
        expect(phrase()).toBe('جارٍ العمل…');
    });

    it('is the mark alone when a host leaves the label empty', () => {
        show('de', { de: { workingWords: '|' } });
        expect(mark()).not.toBeNull();
        expect(phrase()).toBeUndefined();
    });
});

describe('in the transcript', () => {
    let deliver: (event: StreamEvent) => void;
    let finish: () => void;
    let send: (text: string) => void;

    const client: StreamChatClient = {
        sendMessage: (_text, onEvent, onComplete) => new Promise(resolve => {
            deliver = event => act(() => onEvent(event));
            finish = () => { onComplete(); resolve(); };
        }),
    };
    const Sender = () => {
        const actions = useChatActions();
        send = text => { void actions.sendMessage(text); };
        return null;
    };
    const event = (type: string, payload: Record<string, unknown>): StreamEvent => ({ type, data: { job_uuid: 'job-1', payload } });

    beforeEach(async () => {
        render(<ChatbotProvider config={{ language: 'en' }} client={client}><Sender /><MainChat /></ChatbotProvider>);
        expect(mark()).toBeNull();
        await act(async () => send('hi'));
    });

    it('stays from the message being sent to the end of the turn, an answer half written included', async () => {
        expect(ENGLISH).toContain(phrase());
        deliver({ type: 'token', data: { job_uuid: 'job-1', text: 'Let me look.' } });
        expect(container.textContent).toContain('Let me look.');
        expect(mark()).not.toBeNull();
        deliver(event('tool_call', { step_uuid: 's1', tool_slug: 'research_web', tool_input: {} }));
        expect(mark()).not.toBeNull();
        await act(async () => finish());
        expect(mark()).toBeNull();
    });

    it.each([
        ['credits', { limited_level: 'credits', retry_after_seconds: 0 }],
        ['capacity', { retry_after_seconds: 12 }],
    ])('says nothing else while the run waits for %s', (_what, payload) => {
        const before = container.querySelector('.cb-main-chat')?.textContent;
        deliver(event('rate_limited', payload));
        expect(container.querySelector('.cb-main-chat')?.textContent).toBe(before);
        expect(container.querySelector('.cb-step-notice')).toBeNull();
        expect(mark()).not.toBeNull();
    });

    it('is away while the turn waits for the user, and back once they answered', () => {
        deliver(event('approval_request', { approval_uuid: 'ap', tool_slug: 'research_web', tool_input: {}, dispatch_mode: 'kafka' }));
        expect(mark()).toBeNull();
        deliver(event('approval_resolved', { approval_uuid: 'ap', decision: 'approved' }));
        expect(mark()).not.toBeNull();
    });
});
