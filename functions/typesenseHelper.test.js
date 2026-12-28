/**
 * Phase-1 dual-write contract (TYPESENSE_MIGRATION.md): the Typesense layer must be a
 * guaranteed no-op with no env configured, must never throw into its callers (a Typesense
 * outage cannot be allowed to fail an Algolia write or the Firestore trigger hosting it),
 * and must normalize Algolia-shaped records (objectID, mixed-type isPublicFor) into valid
 * Typesense documents.
 */
jest.mock('typesense', () => ({ Client: jest.fn() }))
jest.mock('./envFunctionsHelper', () => ({ getEnvFunctions: jest.fn() }))

const Typesense = require('typesense')
const { getEnvFunctions } = require('./envFunctionsHelper')

const {
    ALL_COLLECTIONS,
    COLLECTION_SCHEMAS,
    TASKS_COLLECTION,
    GOALS_COLLECTION,
    NOTES_COLLECTION,
    CONTACTS_COLLECTION,
    CHATS_COLLECTION,
    WIKI_COLLECTION,
    ARTIFACTS_COLLECTION,
    isTypesenseConfigured,
    generateTypesenseScopedSearchKey,
    normalizeDocumentForTypesense,
    adaptTypesenseSearchHit,
    searchTypesenseDocuments,
    hybridSearchTypesenseDocuments,
    upsertTypesenseDocument,
    deleteTypesenseDocument,
    importTypesenseDocuments,
    deleteTypesenseProjectRecords,
    __resetTypesenseCachesForTests,
} = require('./typesenseHelper')

const CONFIGURED_ENV = { TYPESENSE_HOST: 'abc.a1.typesense.net', TYPESENSE_ADMIN_API_KEY: 'admin-key' }

// Fake typesense client: collections() -> {create}, collections(name) -> {retrieve, documents}
const makeFakeClient = ({ collectionExists = true, retrievedFields = null } = {}) => {
    const upsert = jest.fn().mockResolvedValue({})
    const search = jest.fn().mockResolvedValue({ hits: [] })
    const importFn = jest.fn().mockImplementation(docs => Promise.resolve(docs.map(() => ({ success: true }))))
    const deleteByFilter = jest.fn().mockResolvedValue({})
    const deleteDoc = jest.fn().mockResolvedValue({})
    const create = jest.fn().mockResolvedValue({})
    const update = jest.fn().mockResolvedValue({})
    const multiSearchPerform = jest.fn().mockResolvedValue({ results: [{ hits: [] }] })
    const retrieve = collectionExists
        ? jest.fn().mockResolvedValue(retrievedFields ? { fields: retrievedFields } : {})
        : jest.fn().mockRejectedValue(Object.assign(new Error('Not Found'), { httpStatus: 404 }))
    const generateScopedSearchKey = jest.fn().mockReturnValue('generated-scoped-key')

    const client = {
        collections: name => {
            if (name === undefined) return { create }
            return {
                retrieve,
                update,
                documents: id => {
                    if (id === undefined) return { upsert, search, import: importFn, delete: deleteByFilter }
                    return { delete: deleteDoc }
                },
            }
        },
        multiSearch: { perform: multiSearchPerform },
        keys: () => ({ generateScopedSearchKey }),
    }
    return {
        client,
        upsert,
        search,
        importFn,
        deleteByFilter,
        deleteDoc,
        create,
        update,
        retrieve,
        multiSearchPerform,
        generateScopedSearchKey,
    }
}

beforeEach(() => {
    jest.clearAllMocks()
    __resetTypesenseCachesForTests()
})

describe('unconfigured environment', () => {
    beforeEach(() => {
        getEnvFunctions.mockReturnValue({ TYPESENSE_HOST: '', TYPESENSE_ADMIN_API_KEY: '' })
    })

    it('reports unconfigured and never constructs a client', async () => {
        expect(isTypesenseConfigured()).toBe(false)
        await upsertTypesenseDocument(TASKS_COLLECTION, { objectID: 'a1' })
        await deleteTypesenseDocument(TASKS_COLLECTION, 'a1')
        await importTypesenseDocuments(TASKS_COLLECTION, [{ objectID: 'a1' }])
        await deleteTypesenseProjectRecords('project-1')
        expect(Typesense.Client).not.toHaveBeenCalled()
    })
})

describe('document normalization', () => {
    it('maps objectID to a string id, stringifies isPublicFor, and drops undefined values', () => {
        const doc = normalizeDocumentForTypesense({
            objectID: 'task1project1',
            name: 'Do the thing',
            isPublicFor: [0, 'user-1', 'ws@default'],
            ghost: undefined,
        })
        expect(doc.id).toBe('task1project1')
        expect(doc.objectID).toBeUndefined()
        expect(doc.isPublicFor).toEqual(['0', 'user-1', 'ws@default'])
        expect('ghost' in doc).toBe(false)
        expect(doc.name).toBe('Do the thing')
    })

    it('rounds float timestamp fields so auto-typed int64 fields accept legacy documents', () => {
        const doc = normalizeDocumentForTypesense({
            objectID: 'a1',
            dueDate: 1754912345678.5,
            created: 1754912345678,
            progress: 62.5,
        })
        expect(doc.dueDate).toBe(1754912345679)
        expect(doc.created).toBe(1754912345678)
        expect(doc.progress).toBe(62.5)
    })

    it('drops non-numeric timestamp values (production corruption: a task object under dueDate)', () => {
        const doc = normalizeDocumentForTypesense({
            objectID: 'a1',
            dueDate: { name: 'whole task object stored under dueDate', dueDate: 1762414310979 },
            completed: null,
            lastEditionDate: NaN,
        })
        expect('dueDate' in doc).toBe(false)
        expect('lastEditionDate' in doc).toBe(false)
        expect(doc.completed).toBeNull()
    })
})

describe('search hit adaptation', () => {
    it('restores the numeric public sentinel while preserving ids and other audience values', () => {
        expect(
            adaptTypesenseSearchHit({
                document: {
                    id: 'goal-1project-1',
                    projectId: 'project-1',
                    isPublicFor: ['0', 'user-1', 'workstream@default'],
                },
            })
        ).toEqual({
            id: 'goal-1',
            objectID: 'goal-1project-1',
            projectId: 'project-1',
            isPublicFor: [0, 'user-1', 'workstream@default'],
        })
    })

    it('does not add isPublicFor when the indexed document has no audience field', () => {
        expect(adaptTypesenseSearchHit({ document: { id: 'task-1' } })).toEqual({
            id: 'task-1',
            objectID: 'task-1',
        })
    })
})

describe('server search ranking (AT-2663)', () => {
    it.each(ALL_COLLECTIONS)('uses the shared edit-date boost for %s before fetching hits', async collection => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, search } = makeFakeClient()
        Typesense.Client.mockImplementation(() => client)
        await expect(
            searchTypesenseDocuments(collection, 'roadmap', { filterBy: 'projectId:=p', perPage: 50 })
        ).resolves.toEqual({ hits: [] })
        const params = search.mock.calls[0][0]
        expect(params).toMatchObject({
            q: 'roadmap',
            filter_by: 'projectId:=p',
            per_page: 50,
            highlight_fields: 'none',
        })
        expect(params.sort_by).toMatch(/^_eval\(/)
        expect(params.sort_by).toContain('_text_match(bucket_size: 5):desc,lastEditionDate(missing_values: last):desc')
        expect(params.sort_by).not.toContain('created')
    })

    it('sorts match-all server searches by the last edit', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, search } = makeFakeClient()
        Typesense.Client.mockImplementation(() => client)
        await searchTypesenseDocuments(TASKS_COLLECTION, '*')
        expect(search.mock.calls[0][0].sort_by).toBe('lastEditionDate(missing_values: last):desc')
    })
})

describe('configured environment', () => {
    it('generates a scoped key locally from the restricted parent search key', () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, generateScopedSearchKey: generate } = makeFakeClient()
        Typesense.Client.mockImplementation(() => client)

        const parameters = { filter_by: 'projectId:=[`project-1`]', expires_at: 1234 }
        expect(generateTypesenseScopedSearchKey('parent-search-key', parameters)).toBe('generated-scoped-key')
        expect(generate).toHaveBeenCalledWith('parent-search-key', parameters)
    })

    it('parses a full-origin TYPESENSE_HOST and a bare host', async () => {
        getEnvFunctions.mockReturnValue({ ...CONFIGURED_ENV, TYPESENSE_HOST: 'https://abc.a1.typesense.net:8443' })
        const { client } = makeFakeClient()
        Typesense.Client.mockImplementation(() => client)
        await upsertTypesenseDocument(TASKS_COLLECTION, { objectID: 'a1' })
        expect(Typesense.Client).toHaveBeenCalledWith(
            expect.objectContaining({
                nodes: [{ host: 'abc.a1.typesense.net', port: 8443, protocol: 'https' }],
            })
        )
    })

    it('upserts the normalized document into the named collection', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, upsert } = makeFakeClient()
        Typesense.Client.mockImplementation(() => client)

        await upsertTypesenseDocument(TASKS_COLLECTION, { objectID: 'a1', isPublicFor: [0] })
        expect(upsert).toHaveBeenCalledWith({ id: 'a1', isPublicFor: ['0'] })
    })

    it('creates a missing collection from its schema before the first write', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, create, upsert } = makeFakeClient({ collectionExists: false })
        Typesense.Client.mockImplementation(() => client)

        await upsertTypesenseDocument(TASKS_COLLECTION, { objectID: 'a1' })
        expect(create).toHaveBeenCalledWith(COLLECTION_SCHEMAS[TASKS_COLLECTION])
        expect(upsert).toHaveBeenCalled()
    })

    it('never throws into the caller when the write fails', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, upsert } = makeFakeClient()
        upsert.mockRejectedValue(new Error('cluster down'))
        Typesense.Client.mockImplementation(() => client)

        await expect(upsertTypesenseDocument(TASKS_COLLECTION, { objectID: 'a1' })).resolves.toBeUndefined()
    })

    it('swallows 404 on delete (document never indexed)', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, deleteDoc } = makeFakeClient()
        deleteDoc.mockRejectedValue(Object.assign(new Error('Not Found'), { httpStatus: 404 }))
        Typesense.Client.mockImplementation(() => client)

        await expect(deleteTypesenseDocument(TASKS_COLLECTION, 'gone')).resolves.toBeUndefined()
    })

    it('recovers per-document outcomes when the client throws ImportError', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, importFn } = makeFakeClient()
        // typesense-js throws when any doc in the batch fails; successes are already applied.
        importFn.mockRejectedValue(
            Object.assign(new Error('1 documents failed'), {
                importResults: [{ success: true }, { success: false, error: 'field done: expected bool' }],
            })
        )
        Typesense.Client.mockImplementation(() => client)
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

        const result = await importTypesenseDocuments(TASKS_COLLECTION, [{ objectID: 'a1' }, { objectID: 'a2' }])
        expect(result).toEqual({ imported: 1, failed: 1 })
        expect(errorSpy.mock.calls.join(' ')).toContain('a2: field done: expected bool')
        errorSpy.mockRestore()
    })

    it('imports in upsert mode and reports per-document failures without throwing', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, importFn } = makeFakeClient()
        importFn.mockResolvedValue([{ success: true }, { success: false, error: 'bad type' }])
        Typesense.Client.mockImplementation(() => client)
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

        await importTypesenseDocuments(TASKS_COLLECTION, [{ objectID: 'a1' }, { objectID: 'a2' }])
        expect(importFn).toHaveBeenCalledWith(
            [expect.objectContaining({ id: 'a1' }), expect.objectContaining({ id: 'a2' })],
            { action: 'upsert' }
        )
        expect(errorSpy).toHaveBeenCalled()
        errorSpy.mockRestore()
    })

    it('removes a deleted project from every collection with an exact projectId filter', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, deleteByFilter } = makeFakeClient()
        Typesense.Client.mockImplementation(() => client)

        await deleteTypesenseProjectRecords('project-1')
        expect(deleteByFilter).toHaveBeenCalledTimes(ALL_COLLECTIONS.length)
        expect(deleteByFilter).toHaveBeenCalledWith({ filter_by: 'projectId:="project-1"' })
    })
})

describe('hybrid search for Notes, Wiki, Artifacts, Chats, Contacts and Goals', () => {
    const vector = Array.from({ length: 512 }, () => 0.05)

    it('declares an optional 512-dim embedding field on all hybrid collections and excludes dev_tasks', () => {
        const hasEmbedding = name =>
            COLLECTION_SCHEMAS[name].fields.some(
                field =>
                    field.name === 'embedding' && field.type === 'float[]' && field.num_dim === 512 && field.optional
            )
        expect(hasEmbedding(NOTES_COLLECTION)).toBe(true)
        expect(hasEmbedding(WIKI_COLLECTION)).toBe(true)
        expect(hasEmbedding(ARTIFACTS_COLLECTION)).toBe(true)
        expect(hasEmbedding(CHATS_COLLECTION)).toBe(true)
        expect(hasEmbedding(CONTACTS_COLLECTION)).toBe(true)
        expect(hasEmbedding(GOALS_COLLECTION)).toBe(true)
        expect(hasEmbedding(TASKS_COLLECTION)).toBe(false)
    })

    it('auto-adds the embedding field to an existing dev_notes collection when missing', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, update } = makeFakeClient({
            collectionExists: true,
            retrievedFields: [{ name: 'title', type: 'string' }],
        })
        Typesense.Client.mockImplementation(() => client)

        await searchTypesenseDocuments(NOTES_COLLECTION, 'roadmap', { filterBy: 'projectId:=`p1`' })
        expect(update).toHaveBeenCalledWith({
            fields: [{ name: 'embedding', type: 'float[]', num_dim: 512, optional: true }],
        })
    })

    it('runs hybrid search over POST multiSearch with exclude_fields=embedding and falls back cleanly on error', async () => {
        getEnvFunctions.mockReturnValue(CONFIGURED_ENV)
        const { client, multiSearchPerform, search } = makeFakeClient()
        multiSearchPerform.mockResolvedValueOnce({
            results: [
                {
                    hits: [
                        {
                            document: { id: 'n1p1', projectId: 'p1', title: 'Termination Policy', isPublicFor: ['0'] },
                            vector_distance: 0.21,
                            hybrid_search_info: { rank_fusion_score: 0.88 },
                        },
                    ],
                },
            ],
        })
        Typesense.Client.mockImplementation(() => client)

        const res = await hybridSearchTypesenseDocuments(NOTES_COLLECTION, 'Kündigungsfrist', {
            filterBy: 'projectId:=`p1`',
            perPage: 10,
            embedding: vector,
        })
        expect(res.hybrid).toBe(true)
        expect(res.hits[0]).toMatchObject({ id: 'n1', title: 'Termination Policy', _vectorDistance: 0.21 })
        expect(multiSearchPerform).toHaveBeenCalledWith(
            {
                searches: [
                    expect.objectContaining({
                        collection: NOTES_COLLECTION,
                        q: 'Kündigungsfrist',
                        exclude_fields: 'embedding',
                        vector_query: expect.stringContaining('embedding:(['),
                    }),
                ],
            },
            {}
        )

        // Falls back seamlessly to lexical search if Typesense rejects vector_query
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
        multiSearchPerform.mockResolvedValueOnce({ results: [{ error: 'embedding field missing' }] })
        search.mockResolvedValueOnce({
            hits: [{ document: { id: 'n2p1', projectId: 'p1', title: 'Fallback', isPublicFor: ['0'] } }],
        })
        const fallback = await hybridSearchTypesenseDocuments(NOTES_COLLECTION, 'Kündigungsfrist', {
            filterBy: 'projectId:=`p1`',
            embedding: vector,
        })
        expect(fallback.hits).toHaveLength(1)
        expect(fallback.hits[0].id).toBe('n2')
        warnSpy.mockRestore()
    })
})
