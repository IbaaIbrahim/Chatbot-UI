import { act } from 'react';

/**
 * The composer on the page, as a user has it: typed into, moved through and read. For the
 * suites of its menus, `/` and `@`.
 */

export const textarea = (): HTMLTextAreaElement => document.querySelector('textarea')!;
export const listbox = (): HTMLElement | null => document.querySelector('[role="listbox"]');
export const options = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
/** The row Enter would choose, which the text field names. */
export const activeOption = (): HTMLElement | null => {
    const id = textarea().getAttribute('aria-activedescendant');
    return id ? document.getElementById(id) : null;
};

/** Types `value`, the caret at its `|`, or at its end without one. */
export async function type(value: string): Promise<void> {
    const text = value.replace('|', '');
    const caret = value.includes('|') ? value.indexOf('|') : text.length;
    await act(async () => {
        const field = textarea();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
        field.setSelectionRange(caret, caret);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

export async function press(key: string): Promise<void> {
    await act(async () => {
        textarea().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
}

/** Moves the caret without typing, as the arrows or a click do. */
export async function moveCaret(position: number): Promise<void> {
    await act(async () => {
        const field = textarea();
        field.focus();
        field.setSelectionRange(position, position);
        field.dispatchEvent(new Event('select', { bubbles: true }));
        document.dispatchEvent(new Event('selectionchange'));
        field.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
    });
}

/** The text with a `|` at the caret. */
export const written = (): string => {
    const { value, selectionStart } = textarea();
    return `${value.slice(0, selectionStart)}|${value.slice(selectionStart)}`;
};

/** What is marked in the composer's text: the skill the message will run, the chats it names. */
export const marked = (): string[] => Array.from(document.querySelectorAll('.cb-composer-highlights .cb-skill-mention'))
    .map(mark => mark.textContent ?? '');

export async function click(element: Element): Promise<void> {
    await act(async () => {
        (element as HTMLElement).click();
    });
}
