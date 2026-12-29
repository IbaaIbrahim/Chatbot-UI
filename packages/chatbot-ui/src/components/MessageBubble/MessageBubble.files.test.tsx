// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MessageBubble, type MessageProps } from './MessageBubble';
import { ChatbotProvider } from '../../context/ChatbotContext';

// The attachment viewer's PDF library needs DOMMatrix, which jsdom lacks; no file is opened here.
vi.mock('react-pdf', () => ({
    Document: () => null,
    Page: () => null,
    pdfjs: { GlobalWorkerOptions: {}, version: 'test' },
}));

/** A user's message with files: the files, then a bubble for their words when there are any. */

const REPORT = { id: 'f1', type: 'file' as const, url: '', name: 'report.docx', size: 129_638 };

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
});

function render(props: Partial<MessageProps>): HTMLElement {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
        root!.render(
            <ChatbotProvider config={{}}>
                <MessageBubble id="user-1" role="user" attachments={[REPORT]} {...props} />
            </ChatbotProvider>
        );
    });
    return container;
}

describe('MessageBubble: a message with files', () => {
    it('draws files sent without a word and no empty bubble under them', () => {
        const page = render({ content: '' });

        expect(page.querySelector('.cb-att-list')?.textContent).toContain('report.docx');
        expect(page.querySelector('.cb-message-bubble')).toBeNull();
    });

    it('draws the words under the files when there are any', () => {
        const page = render({ content: 'What is this?' });

        expect(page.querySelector('.cb-att-list')?.textContent).toContain('report.docx');
        expect(page.querySelector('.cb-message-bubble.user')?.textContent).toContain('What is this?');
    });
});
