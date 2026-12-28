import type { MessageProps } from '../components/MessageBubble/MessageBubble';

/**
 * A conversation read again, its messages under the ids they have on the page.
 *
 * A turn this page sent has ids of its own, and the same turn read back has the
 * platform's. Drawn under those, every row would be a new one: it would fade in again,
 * and close what the user had opened in it, each time a turn is added.
 */
export function keepingIds(read: MessageProps[], shown: MessageProps[]): MessageProps[] {
    const idsOf = new Map<string, Partial<Record<MessageProps['role'], string>>>();
    shown.forEach(({ id, role, jobUuid }, index) => {
        if (role !== 'assistant' || !jobUuid) return;
        // The user's message is not told its turn while that turn is live: it is the one before.
        const before = shown[index - 1];
        idsOf.set(jobUuid, { assistant: id, user: before?.role === 'user' ? before.id : undefined });
    });
    return read.map(message => {
        const id = idsOf.get(message.jobUuid ?? '')?.[message.role];
        return id && id !== message.id ? { ...message, id } : message;
    });
}
