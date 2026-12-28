jest.mock('../envFunctionsHelper', () => ({ getEnvFunctions: jest.fn() }))
jest.mock('../typesenseHelper', () => ({
    formatTypesenseFilterValue: value => '`' + String(value).replace(/`/g, '') + '`',
    generateTypesenseScopedSearchKey: jest.fn(),
    getTypesenseClient: jest.fn(),
    ALL_COLLECTIONS: [
        'dev_tasks',
        'dev_goals',
        'dev_notes',
        'dev_contacts',
        'dev_updates',
        'dev_artifacts',
        'dev_wiki',
    ],
}))

const { getEnvFunctions } = require('../envFunctionsHelper')
const { ALL_COLLECTIONS, generateTypesenseScopedSearchKey, getTypesenseClient } = require('../typesenseHelper')
const {
    __resetScopedSearchParentKeyCacheForTests,
    deriveScopedSearchParentKeyValue,
} = require('./scopedSearchParentKey')
const {
    SCOPED_KEY_TTL_SECONDS,
    TypesenseSearchCredentialsError,
    buildEmbeddedAccessFilter,
    createTypesenseScopedSearchCredentials,
    normalizeTypesenseOrigin,
} = require('./scopedSearchCredentials')

const makeSnapshot = ids => ({ docs: ids.map(id => ({ id })) })

const makeDb = ({ projectIds = [], workstreamsByProject = {} } = {}) => {
    const get = jest.fn(path => {
        if (path === 'projects') return Promise.resolve(makeSnapshot(projectIds))
        const projectId = path.split('/')[1]
        return Promise.resolve(makeSnapshot(workstreamsByProject[projectId] || []))
    })

    return {
        get,
        collection: path => ({
            where: (field, operator, value) => {
                expect(field).toBe('userIds')
                expect(operator).toBe('array-contains')
                expect(value).toBe('user-1')
                return {
                    select: () => ({ get: () => get(path) }),
                }
            },
        }),
    }
}

beforeEach(() => {
    jest.clearAllMocks()
    __resetScopedSearchParentKeyCacheForTests()
    // No admin client: the configured parent key is used, as before AT-2905.
    getTypesenseClient.mockReturnValue(null)
    getEnvFunctions.mockReturnValue({
        TYPESENSE_HOST: 'search.example.com',
        TYPESENSE_SCOPED_SEARCH_PARENT_API_KEY: 'parent-search-key',
    })
    generateTypesenseScopedSearchKey.mockReturnValue('scoped-key')
})

describe('buildEmbeddedAccessFilter', () => {
    test('pins normal users to authoritative projects and audience ids', () => {
        expect(
            buildEmbeddedAccessFilter({
                projectIds: ['project-1', 'project-2'],
                userId: 'user-1',
                isAnonymous: false,
            })
        ).toBe('projectId:=[`project-1`,`project-2`,`globalProject`] && isPublicFor:=[`0`,`user-1`]')
    })

    test('never admits workstream ids, which Firestore readerIds never honoured (NV-40)', () => {
        const filter = buildEmbeddedAccessFilter({
            projectIds: ['project-1'],
            userId: 'user-1',
            isAnonymous: false,
            workstreamIds: ['ws@custom'],
        })
        expect(filter).not.toMatch(/ws@/)
    })

    test('anonymous users get public records only', () => {
        expect(
            buildEmbeddedAccessFilter({
                projectIds: ['project-1'],
                userId: 'user-1',
                isAnonymous: true,
                workstreamIds: ['must-not-leak'],
            })
        ).toBe('projectId:=[`project-1`,`globalProject`] && isPublicFor:=[`0`]')
    })

    test('strips filter syntax delimiters from ids', () => {
        expect(
            buildEmbeddedAccessFilter({
                projectIds: ['project`-1'],
                userId: 'user`-1',
                isAnonymous: false,
            })
        ).toBe('projectId:=[`project-1`,`globalProject`] && isPublicFor:=[`0`,`user-1`]')
    })
})

describe('createTypesenseScopedSearchCredentials', () => {
    test('derives the scope from project membership stored by the server', async () => {
        const db = makeDb({
            projectIds: ['project-1', 'project-2'],
            workstreamsByProject: { 'project-1': ['ws@one'], 'project-2': ['ws@two'] },
        })

        await expect(createTypesenseScopedSearchCredentials({ db, userId: 'user-1', now: 1_000_000 })).resolves.toEqual(
            {
                userId: 'user-1',
                origin: 'https://search.example.com',
                apiKey: 'scoped-key',
                expiresAt: 1000 + SCOPED_KEY_TTL_SECONDS,
            }
        )

        expect(db.get).toHaveBeenCalledTimes(1)
        expect(generateTypesenseScopedSearchKey).toHaveBeenCalledWith('parent-search-key', {
            filter_by: 'projectId:=[`project-1`,`project-2`,`globalProject`] && isPublicFor:=[`0`,`user-1`]',
            exclude_fields: 'content,cleanComments,embedding',
            limit_multi_searches: 8,
            per_page: 20,
            expires_at: 1000 + SCOPED_KEY_TTL_SECONDS,
        })
    })

    test('does not query workstreams for anonymous users', async () => {
        const db = makeDb({ projectIds: ['project-1'], workstreamsByProject: { 'project-1': ['ws@one'] } })

        await createTypesenseScopedSearchCredentials({
            db,
            userId: 'user-1',
            isAnonymous: true,
            now: 1_000_000,
        })

        expect(db.get).toHaveBeenCalledTimes(1)
        expect(generateTypesenseScopedSearchKey).toHaveBeenCalledWith(
            'parent-search-key',
            expect.objectContaining({
                filter_by: 'projectId:=[`project-1`,`globalProject`] && isPublicFor:=[`0`]',
            })
        )
    })

    test('fails closed when the parent search key is missing', async () => {
        getEnvFunctions.mockReturnValue({ TYPESENSE_HOST: 'search.example.com' })

        await expect(createTypesenseScopedSearchCredentials({ db: makeDb(), userId: 'user-1' })).rejects.toEqual(
            expect.objectContaining({
                name: 'TypesenseSearchCredentialsError',
                code: 'failed-precondition',
            })
        )
        expect(generateTypesenseScopedSearchKey).not.toHaveBeenCalled()
    })

    test('derives browser keys from a provisioned parent that covers artifacts and wiki (AT-2905)', async () => {
        const create = jest.fn().mockResolvedValue({})
        getTypesenseClient.mockReturnValue({ keys: () => ({ create }) })
        getEnvFunctions.mockReturnValue({
            TYPESENSE_HOST: 'search.example.com',
            TYPESENSE_ADMIN_API_KEY: 'admin-key',
            TYPESENSE_SCOPED_SEARCH_PARENT_API_KEY: 'parent-search-key',
        })

        await createTypesenseScopedSearchCredentials({ db: makeDb({ projectIds: ['project-1'] }), userId: 'user-1' })

        expect(create).toHaveBeenCalledWith(
            expect.objectContaining({
                actions: ['documents:search'],
                collections: expect.arrayContaining(['dev_artifacts', 'dev_wiki']),
            })
        )
        expect(generateTypesenseScopedSearchKey).toHaveBeenCalledWith(
            deriveScopedSearchParentKeyValue('admin-key', ALL_COLLECTIONS),
            expect.any(Object)
        )
    })

    test('keeps search working on the configured parent when provisioning fails', async () => {
        const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
        getTypesenseClient.mockReturnValue({ keys: () => ({ create: jest.fn().mockRejectedValue(new Error('down')) }) })
        getEnvFunctions.mockReturnValue({
            TYPESENSE_HOST: 'search.example.com',
            TYPESENSE_ADMIN_API_KEY: 'admin-key',
            TYPESENSE_SCOPED_SEARCH_PARENT_API_KEY: 'parent-search-key',
        })

        await createTypesenseScopedSearchCredentials({ db: makeDb(), userId: 'user-1' })

        expect(generateTypesenseScopedSearchKey).toHaveBeenCalledWith('parent-search-key', expect.any(Object))
        expect(consoleError).toHaveBeenCalled()
        consoleError.mockRestore()
    })

    test('requires authentication', async () => {
        await expect(createTypesenseScopedSearchCredentials({ db: makeDb() })).rejects.toBeInstanceOf(
            TypesenseSearchCredentialsError
        )
    })
})

describe('normalizeTypesenseOrigin', () => {
    test.each([
        ['search.example.com', 'https://search.example.com'],
        ['https://search.example.com:8443/path', 'https://search.example.com:8443'],
    ])('normalizes %s', (host, expected) => {
        expect(normalizeTypesenseOrigin(host)).toBe(expected)
    })

    test('rejects invalid hosts', () => {
        expect(() => normalizeTypesenseOrigin('not a valid host')).toThrow(TypesenseSearchCredentialsError)
    })
})
