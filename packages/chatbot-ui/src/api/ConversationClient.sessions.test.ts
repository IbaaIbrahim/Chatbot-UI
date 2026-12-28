import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationClient } from './ConversationClient';

/** What the client asks of the platform about sessions, and what it makes of the replies. */

let reply: { status: number; data?: unknown };
let fetchMock: ReturnType<typeof vi.fn>;
const client = new ConversationClient('https://gateway.test/', 'token');

beforeEach(() => {
    fetchMock = vi.fn(async () => ({
        ok: reply.status < 300, status: reply.status, json: async () => ({ data: reply.data }),
        text: async () => JSON.stringify({ code: 'INSUFFICIENT_CREDITS' }),
    }));
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

const asked = () => fetchMock.mock.calls.map(([url, init]) => `${init.method} ${url}`);

describe('ConversationClient — sessions', () => {
    it("reads a conversation's sessions and newest turns", async () => {
        const data = { sessions: [{ step_uuid: 's' }], turns: ['job-1'], turn_expected: true };
        reply = { status: 200, data };

        expect(await client.getSessions('conv-1')).toEqual(data);
        expect(asked()).toEqual(['GET https://gateway.test/v1/user/conversations/conv-1/sessions']);
    });

    it('expects no turn of a platform that does not speak of any', async () => {
        reply = { status: 200, data: { sessions: [] } };

        expect(await client.getSessions('conv-1')).toEqual({ sessions: [], turns: [], turn_expected: false });
    });

    it('starts a suggested session by its step alone, and says when it was refused', async () => {
        reply = { status: 202, data: {} };
        await client.startSuggestedSession('step-1');
        expect(asked()).toEqual(['POST https://gateway.test/v1/user/session-suggestions/step-1/start']);
        expect(fetchMock.mock.calls[0][1].body).toBeUndefined();

        reply = { status: 422 };
        await expect(client.startSuggestedSession('step-1')).rejects.toMatchObject({ status: 422, code: 'INSUFFICIENT_CREDITS' });
    });
});
