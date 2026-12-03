'use strict'

/**
 * AT-3209 — an assistant answer can be a chat card and little or no text. Search reads a chat's
 * recent comments into `cleanComments` (two builders: the bulk reindex in searchHelper and the
 * per-chat trigger in AlgoliaGlobalSearchHelper); both count a card's fallback text as text, as far
 * as the readers of the chat may see it. A tool card's fallback names an object read with the
 * asker's access, so it is indexed only for a chat private to that person.
 */

jest.mock('firebase-admin', () => ({
    firestore: () => ({}),
    storage: () => ({ bucket: () => ({ file: () => ({ exists: async () => [false] }) }) }),
}))
jest.mock('firebase-functions/params', () => ({ defineString: () => ({ value: () => 'test-bucket' }) }))
jest.mock('./typesenseHelper', () => ({
    upsertTypesenseDocument: jest.fn(async () => {}),
    deleteTypesenseDocument: jest.fn(async () => {}),
    importTypesenseDocuments: jest.fn(async () => {}),
    deleteTypesenseProjectRecords: jest.fn(async () => {}),
}))

const { processObject, CHATS_OBJECTS_TYPE } = require('./searchHelper')
const { createRecord } = require('./AlgoliaGlobalSearchHelper')
const { upsertTypesenseDocument } = require('./typesenseHelper')

const CATALOG = 'https://alldone.app/a2ui/catalogs/chat/v1'
const card = (surfaceId, fallbackText, extra = {}) => ({
    catalogId: CATALOG,
    fallbackText,
    surface: { createSurface: { surfaceId, catalogId: CATALOG, components: [{ id: 'root', component: 'Text' }] } },
    ...extra,
})

const COMMENTS = [
    {
        commentText: '',
        fromAssistant: true,
        assistantRun: { requestUserId: 'karsten' },
        ui: card('card_1', 'Which project? Quokka or Privat'),
        toolCards: [card('tool_a', 'Salary plan 2027', { source: { tool: 'create_artifact' } })],
    },
    { commentText: 'Plan the offsite', fromAssistant: false },
]

const makeDb = comments => {
    const docs = comments.map((data, index) => ({ id: `c${index}`, data: () => data }))
    const snapshot = { docs, empty: docs.length === 0, forEach: callback => docs.forEach(callback) }
    const query = { where: () => query, orderBy: () => query, limit: () => query, get: async () => snapshot }
    return { collection: jest.fn(() => query) }
}

describe('the chat search digest counts chat cards', () => {
    test('bulk reindex: a shared chat indexes the model’s card, never a tool card', async () => {
        const chat = { title: 'Offsite', type: 'topics', isPublicFor: [0] }
        const record = await processObject('P1', 'C1', CHATS_OBJECTS_TYPE, chat, {}, true, makeDb(COMMENTS))
        expect(record.cleanComments).toContain('Which project? Quokka or Privat')
        expect(record.cleanComments).toContain('Plan the offsite')
        expect(record.cleanComments).not.toContain('Salary plan')
    })

    test('bulk reindex keeps the digest and the last comment (they were mapped away before)', async () => {
        const chat = {
            title: 'Offsite',
            type: 'topics',
            isPublicFor: [0],
            commentsData: { lastComment: 'Which project? Quokka or Privat' },
        }
        const record = await processObject('P1', 'C1', CHATS_OBJECTS_TYPE, chat, {}, true, makeDb(COMMENTS))
        expect(record).toMatchObject({
            objectID: 'C1P1',
            name: 'Offsite',
            type: 'topics',
            isPublicFor: [0],
            cleanLastComment: 'Which project? Quokka or Privat',
        })
        expect(record.cleanComments).not.toBe('')
    })

    test('bulk reindex: a chat private to the asker indexes the tool card too', async () => {
        const chat = { title: 'Offsite', type: 'topics', isPublicFor: ['karsten'] }
        const record = await processObject('P1', 'C1', CHATS_OBJECTS_TYPE, chat, {}, true, makeDb(COMMENTS))
        expect(record.cleanComments).toContain('Salary plan 2027')
    })

    test('per-chat trigger: the same rules', async () => {
        await createRecord(
            'P1',
            'C1',
            { title: 'Offsite', type: 'topics', isPublicFor: ['karsten', 'tina'] },
            'chats',
            makeDb(COMMENTS)
        )
        const shared = upsertTypesenseDocument.mock.calls.at(-1)[1]
        expect(shared.cleanComments).toContain('Which project? Quokka or Privat')
        expect(shared.cleanComments).not.toContain('Salary plan')

        await createRecord(
            'P1',
            'C1',
            { title: 'Offsite', type: 'topics', isPublicFor: ['karsten'] },
            'chats',
            makeDb(COMMENTS)
        )
        expect(upsertTypesenseDocument.mock.calls.at(-1)[1].cleanComments).toContain('Salary plan 2027')
    })
})
