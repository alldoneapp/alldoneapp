const { SearchService, ENTITY_TYPES, SEARCH_INDICES } = require('./SearchService')

describe('SearchService metadata extraction', () => {
    test('does not throw for malformed task date fields', () => {
        const service = new SearchService()

        expect(
            service.extractMetadata(
                {
                    done: false,
                    userId: 'user-1',
                    lastEditionDate: 'not-a-date',
                    created: {},
                    dueDate: 'also-not-a-date',
                },
                ENTITY_TYPES.TASKS
            )
        ).toEqual({
            lastModified: null,
            created: null,
            completed: false,
            assignee: 'user-1',
            dueDate: null,
        })
    })

    test('normalizes common Algolia and Firestore date shapes', () => {
        const service = new SearchService()

        expect(service.toIsoDateOrNull('1781676500000')).toBe('2026-06-17T06:08:20.000Z')
        expect(service.toIsoDateOrNull({ seconds: 1781676500, nanoseconds: 250000000 })).toBe(
            '2026-06-17T06:08:20.250Z'
        )
        expect(service.toIsoDateOrNull({ _seconds: 1781676500, _nanoseconds: 500000000 })).toBe(
            '2026-06-17T06:08:20.500Z'
        )
    })
})

describe('SearchService direct note lookup', () => {
    test('uses the caller userId when checking direct note access', async () => {
        const get = jest.fn().mockResolvedValue({
            exists: true,
            data: () => ({
                title: 'Direct note',
                isPublicFor: ['user-1'],
            }),
        })
        const doc = jest.fn(() => ({ get }))
        const service = new SearchService({
            database: { doc },
        })

        await expect(
            service.findNoteById('note-1', [{ id: 'project-1', name: 'Project 1' }], 'user-1')
        ).resolves.toEqual({
            note: {
                title: 'Direct note',
                isPublicFor: ['user-1'],
                id: 'note-1',
            },
            projectId: 'project-1',
            projectName: 'Project 1',
        })

        expect(doc).toHaveBeenCalledWith('noteItems/project-1/notes/note-1')
    })
})

// get_notes must never hand a model a placeholder or an empty string as a note's text (AT-3159).
describe('SearchService getNote content loading', () => {
    const { NoteService } = require('./NoteService')

    const buildService = () => {
        const service = new SearchService({
            database: {
                doc: jest.fn(() => ({
                    get: jest.fn().mockResolvedValue({
                        exists: true,
                        data: () => ({ title: 'Spec', isPublicFor: [0], lastEditionDate: 5 }),
                    }),
                })),
            },
            enableNoteContent: true,
        })
        service.initialized = true
        jest.spyOn(service, 'getUserProjects').mockResolvedValue([{ id: 'project-1', name: 'Product' }])
        return service
    }

    afterEach(() => jest.restoreAllMocks())

    test('returns the loaded text and the project name', async () => {
        jest.spyOn(NoteService.prototype, 'initialize').mockResolvedValue(undefined)
        jest.spyOn(NoteService.prototype, 'getStorageContent').mockResolvedValue('Full text')

        const note = await buildService().getNote('user-1', 'note-1', 'project-1')

        expect(note).toEqual(
            expect.objectContaining({
                content: 'Full text',
                contentUnavailable: false,
                projectName: 'Product',
            })
        )
    })

    test('marks the content unavailable when no loader could read it', async () => {
        jest.spyOn(NoteService.prototype, 'initialize').mockResolvedValue(undefined)
        jest.spyOn(NoteService.prototype, 'getStorageContent').mockRejectedValue(new Error('bucket down'))

        const note = await buildService().getNote('user-1', 'note-1', 'project-1')

        expect(note.contentUnavailable).toBe(true)
    })
})

// An update_note in production took ~50s per call (2026-09-28): the note was found by reading
// every one of the user's ~190 projects, then every project's note path, one await at a time.
describe('SearchService note lookup cost', () => {
    const makeDatabase = ({ projectIds, notesByPath = {}, projects = {} }) => {
        const reads = []
        const snapshot = data => ({ exists: data !== undefined, data: () => data })
        const database = {
            collection: name => ({
                doc: id => ({
                    get: async () => {
                        reads.push(`${name}/${id}`)
                        if (name === 'users') return snapshot({ projectIds })
                        if (name === 'projects')
                            return snapshot(projects[id] || { name: `Project ${id}`, userIds: ['user-1'] })
                        return snapshot(undefined)
                    },
                }),
            }),
            doc: path => ({
                get: async () => {
                    reads.push(path)
                    return snapshot(notesByPath[path])
                },
            }),
        }
        return { database, reads }
    }

    test('resolves a note in its known project without listing every project', async () => {
        const projectIds = Array.from({ length: 190 }, (_, i) => `p${i}`)
        const { database, reads } = makeDatabase({
            projectIds,
            notesByPath: { 'noteItems/p150/notes/note-1': { title: 'Meeting', isPublicFor: ['user-1'] } },
        })
        const service = new SearchService({ database })
        service.ensureInitialized = async () => {}

        const result = await service.findNotesBySearchCriteria('user-1', { noteId: 'note-1', projectId: 'p150' })

        expect(result.matches).toEqual([
            expect.objectContaining({
                projectId: 'p150',
                matchType: 'direct_id',
                note: expect.objectContaining({ id: 'note-1' }),
            }),
        ])
        expect(reads).toHaveLength(2)
    })

    test('does not let the fast path bypass project membership', async () => {
        const { database } = makeDatabase({
            projectIds: ['p1'],
            projects: { p9: { name: 'Foreign', userIds: ['victim'] } },
            notesByPath: { 'noteItems/p9/notes/note-1': { title: 'Foreign', isPublicFor: [0] } },
        })
        const service = new SearchService({ database })

        await expect(service.findNoteInProject('note-1', 'p9', 'user-1')).resolves.toBeNull()
    })

    test('checks the preferred project first and otherwise keeps the first hit in project order', async () => {
        const { database, reads } = makeDatabase({
            projectIds: [],
            notesByPath: {
                'noteItems/p2/notes/note-1': { title: 'In p2', isPublicFor: ['user-1'] },
                'noteItems/p3/notes/note-1': { title: 'In p3', isPublicFor: ['user-1'] },
            },
        })
        const service = new SearchService({ database })
        const projects = ['p1', 'p2', 'p3'].map(id => ({ id, name: id }))

        await expect(service.findNoteById('note-1', projects, 'user-1', 'p3')).resolves.toMatchObject({
            projectId: 'p3',
        })
        expect(reads).toEqual(['noteItems/p3/notes/note-1'])

        await expect(service.findNoteById('note-1', projects, 'user-1')).resolves.toMatchObject({ projectId: 'p2' })
    })

    // security audit 2026-11: the owner can write users/{uid}.projectIds, so listing a project
    // there is not membership. projects/{pid}.userIds decides, for every lookup path.
    test('ignores a project the user document lists but whose userIds omit the user', async () => {
        const { database } = makeDatabase({
            projectIds: ['own', 'foreign'],
            projects: { foreign: { name: 'Foreign', userIds: ['victim'] } },
            notesByPath: { 'noteItems/foreign/notes/note-1': { title: 'Foreign', isPublicFor: [0] } },
        })
        const service = new SearchService({ database })

        await expect(service.getUserProjects('user-1')).resolves.toEqual([expect.objectContaining({ id: 'own' })])
        await expect(service.findNoteInProject('note-1', 'foreign', 'user-1')).resolves.toBeNull()
        await expect(service.userBelongsToProject('user-1', 'foreign')).resolves.toBe(false)
        await expect(service.userBelongsToProject('user-1', 'own')).resolves.toBe(true)
    })

    test('lists projects concurrently but returns them in the user’s order', async () => {
        const { database } = makeDatabase({ projectIds: ['a', 'b', 'c'] })
        const service = new SearchService({ database })

        await expect(service.getUserProjects('user-1')).resolves.toEqual([
            expect.objectContaining({ id: 'a' }),
            expect.objectContaining({ id: 'b' }),
            expect.objectContaining({ id: 'c' }),
        ])
    })
})

describe('SearchService explicit project scope', () => {
    // buildTypesenseFilters narrows to projectId exactly as given, so an id the caller does not
    // belong to must be refused before any search pass runs.
    const buildService = () => {
        // The user document claims both projects; only project-1 lists the user in its userIds.
        const docs = {
            users: { 'user-1': { projectIds: ['project-1', 'project-foreign'] } },
            projects: { 'project-1': { userIds: ['user-1'] }, 'project-foreign': { userIds: ['victim'] } },
        }
        const service = new SearchService({
            database: {
                collection: jest.fn(name => ({
                    doc: jest.fn(id => ({
                        get: jest.fn().mockResolvedValue({
                            exists: !!docs[name]?.[id],
                            data: () => docs[name]?.[id],
                        }),
                    })),
                })),
            },
        })
        service.initialized = true
        service.searchWithOptimization = jest.fn().mockResolvedValue({ results: {}, totalResults: 0 })
        return service
    }

    test('refuses a projectId outside the caller projects without searching', async () => {
        const service = buildService()

        await expect(service.search('user-1', { query: 'launch plan', projectId: 'project-foreign' })).resolves.toEqual(
            {
                results: {},
                query: 'launch plan',
                totalResults: 0,
                message: 'Target project not found or not accessible: "project-foreign"',
            }
        )
        expect(service.searchWithOptimization).not.toHaveBeenCalled()
    })

    test('searches a project the caller belongs to', async () => {
        const service = buildService()

        await service.search('user-1', { query: 'launch plan', projectId: 'project-1' })

        expect(service.searchWithOptimization).toHaveBeenCalledWith(
            'user-1',
            expect.objectContaining({ projectId: 'project-1' })
        )
    })
})

describe('SearchService artifacts support', () => {
    test('registers dev_artifacts index, metadata extraction and snippet generation', () => {
        expect(ENTITY_TYPES.ARTIFACTS).toBe('artifacts')
        expect(SEARCH_INDICES.ARTIFACTS).toBe('dev_artifacts')

        const service = new SearchService()
        expect(
            service.extractMetadata(
                {
                    isPrivate: true,
                    userId: 'owner-1',
                    kind: 'web',
                    entryPath: 'index.html',
                    versionCount: 3,
                    lastEditionDate: 1781676500000,
                    created: 1781600000000,
                },
                ENTITY_TYPES.ARTIFACTS
            )
        ).toEqual({
            lastModified: '2026-06-17T06:08:20.000Z',
            created: '2026-06-16T08:53:20.000Z',
            private: true,
            owner: 'owner-1',
            kind: 'web',
            entryPath: 'index.html',
            versionCount: 3,
        })

        const snippet = service.generateSnippet(
            {
                title: 'Churn dashboard',
                description: 'Monthly plan overview',
                content: 'Enterprise churn dropped to 1.8% in Q3.',
            },
            { keywords: ['churn'] },
            ENTITY_TYPES.ARTIFACTS
        )
        expect(snippet).toContain('Enterprise churn dropped to 1.8%')
    })

    test('includes artifacts in executeSearch when type is all or artifacts', async () => {
        const service = new SearchService()
        service.initialized = true
        jest.spyOn(service, 'getUserProjects').mockResolvedValue([{ id: 'p1', name: 'Growth', active: true }])
        jest.spyOn(service, 'parseSearchQuery').mockResolvedValue({
            originalQuery: 'churn',
            keywords: ['churn'],
            dateFilter: null,
            mentions: [],
            projects: [],
        })
        const spy = jest.spyOn(service, 'searchEntityType').mockImplementation(async entityType => {
            if (entityType === ENTITY_TYPES.ARTIFACTS) {
                return [{ id: 'a1', type: 'artifacts', projectId: 'p1', title: 'Churn dashboard' }]
            }
            return []
        })

        const allResult = await service.executeSearch('user-1', { query: 'churn', type: 'all' })
        expect(spy).toHaveBeenCalledWith(
            ENTITY_TYPES.ARTIFACTS,
            expect.anything(),
            expect.anything(),
            undefined,
            50,
            'user-1',
            undefined
        )
        expect(allResult.results.artifacts).toHaveLength(1)
        expect(allResult.totalResults).toBe(1)
    })
})
