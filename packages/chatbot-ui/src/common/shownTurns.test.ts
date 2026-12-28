import { describe, expect, it } from 'vitest';
import type { MessageProps } from '../components/MessageBubble/MessageBubble';
import { keepingIds } from './shownTurns';

const message = (id: string, role: MessageProps['role'], jobUuid?: string): MessageProps => ({ id, role, content: id, jobUuid });
const turn = (job: string) => [message(job, 'user', job), message(`${job}-assistant`, 'assistant', job)];
const ids = (messages: MessageProps[]) => messages.map(({ id }) => id);

describe('keepingIds', () => {
    it('leaves the turns of the page under the ids they have, and adds the others', () => {
        const live = [message('sent', 'user'), message('answer', 'assistant', 'job-1')];
        const note = message('job-2-message-0', 'system', 'job-2');

        const next = keepingIds([...turn('job-1'), note, ...turn('job-2').slice(1), ...turn('job-3')], [...live, ...turn('job-3')]);

        expect(ids(next)).toEqual(['sent', 'answer', 'job-2-message-0', 'job-2-assistant', 'job-3', 'job-3-assistant']);
        // As read, all the same.
        expect(next[1].content).toBe('job-1-assistant');
    });

    it('takes the message before an answer for its question only when the user wrote it', () => {
        const live = [message('note', 'system', 'job-1'), message('answer', 'assistant', 'job-1')];

        expect(ids(keepingIds(turn('job-1'), live))).toEqual(['job-1', 'answer']);
    });

    it('is the conversation as read when the page shows another, or none', () => {
        expect(ids(keepingIds(turn('job-1'), turn('job-9')))).toEqual(['job-1', 'job-1-assistant']);
        expect(ids(keepingIds(turn('job-1'), []))).toEqual(['job-1', 'job-1-assistant']);
    });
});
