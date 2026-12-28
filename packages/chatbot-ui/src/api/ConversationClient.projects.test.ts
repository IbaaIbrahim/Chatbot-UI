import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationClient } from './ConversationClient';

/** What the client asks of the platform about projects (6.0, platform ADR-026 §8). */

let reply: { status: number; data?: unknown };
let fetchMock: ReturnType<typeof vi.fn>;
const client = new ConversationClient('https://gateway.test/', 'token');

beforeEach(() => {
    fetchMock = vi.fn(async () => ({
        ok: reply.status < 300, status: reply.status, json: async () => ({ data: reply.data }),
        text: async () => JSON.stringify({ code: 'PROJECT_NOT_FOUND' }),
    }));
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

/** The last request: its method, its path, and its body. */
const asked = () => {
    const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    return [`${init.method} ${String(url).replace('https://gateway.test/v1/user', '')}`, init.body && JSON.parse(init.body)];
};

describe('ConversationClient — projects', () => {
    it('lists, reads, makes, changes and deletes them', async () => {
        const project = { uuid: 'p-1', title: 'Steel' };
        reply = { status: 200, data: { projects: { items: [project], pagination: { total: 1 } } } };
        expect((await client.listProjects(20, 100)).items).toEqual([project]);
        expect(asked()).toEqual(['GET /projects?offset=20&limit=100', undefined]);

        reply = { status: 200, data: { project } };
        expect(await client.getProject('p-1')).toEqual(project);
        expect(asked()).toEqual(['GET /projects/p-1', undefined]);
        await client.createProject({ title: 'Steel', description: null });
        expect(asked()).toEqual(['POST /projects', { title: 'Steel', description: null }]);
        await client.updateProject('p-1', { instructions: 'Per tonne.' });
        expect(asked()).toEqual(['PATCH /projects/p-1', { instructions: 'Per tonne.' }]);

        reply = { status: 204 };
        await client.deleteProject('p-1');
        expect(asked()).toEqual(['DELETE /projects/p-1', undefined]);
    });

    it("lists a project's chats, or those in none, and moves a chat into one and out of it", async () => {
        reply = { status: 200, data: { conversations: { items: [], pagination: {} }, conversation: { uuid: 'c-1' } } };
        await client.getConversations(20, 0, { project: 'p-1' });
        expect(asked()[0]).toBe('GET /conversations?limit=20&offset=0&project_id=p-1');
        await client.getConversations(20, 0, { title: 'offers', project: null });
        expect(asked()[0]).toBe('GET /conversations?limit=20&offset=0&title=offers&project_id=none');
        await client.getConversations(20, 0);
        expect(asked()[0]).toBe('GET /conversations?limit=20&offset=0');

        await client.moveConversation('c-1', 'p-1');
        expect(asked()).toEqual(['PATCH /conversations/c-1', { project_id: 'p-1' }]);
        await client.moveConversation('c-1', null);
        expect(asked()).toEqual(['PATCH /conversations/c-1', { project_id: null }]);
    });

    it('says why it was refused', async () => {
        reply = { status: 404 };
        await expect(client.getProject('p-2')).rejects.toMatchObject({ status: 404, code: 'PROJECT_NOT_FOUND' });
    });
});
