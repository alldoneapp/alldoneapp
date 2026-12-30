const moment = require('moment-timezone')

const { UpdateRetrievalService } = require('./UpdateRetrievalService')

function createSnapshot(rows) {
    const docs = rows.map(row => ({
        id: row.id,
        exists: true,
        data: () => row.data,
    }))

    return {
        docs,
        empty: docs.length === 0,
        size: docs.length,
        forEach: callback => docs.forEach(callback),
    }
}

class FakeQuery {
    constructor(rows) {
        this.rows = rows
        this.filters = []
        this.sort = null
        this.limitValue = null
    }

    where(field, operator, value) {
        this.filters.push({ field, operator, value })
        return this
    }

    orderBy(field, direction = 'asc') {
        this.sort = { field, direction }
        return this
    }

    limit(value) {
        this.limitValue = value
        return this
    }

    async get() {
        let results = [...this.rows]

        for (const filter of this.filters) {
            results = results.filter(row => {
                const fieldValue = row.data[filter.field]

                switch (filter.operator) {
                    case '==':
                        return fieldValue === filter.value
                    case '>=':
                        return Number(fieldValue) >= Number(filter.value)
                    case '<=':
                        return Number(fieldValue) <= Number(filter.value)
                    case 'array-contains-any':
                        return (
                            Array.isArray(fieldValue) &&
                            Array.isArray(filter.value) &&
                            fieldValue.some(item => filter.value.includes(item))
                        )
                    default:
                        throw new Error(`Unsupported operator: ${filter.operator}`)
                }
            })
        }

        if (this.sort) {
            const multiplier = this.sort.direction === 'desc' ? -1 : 1
            results.sort((a, b) => {
                const aValue = a.data[this.sort.field]
                const bValue = b.data[this.sort.field]
                if (aValue === bValue) return 0
                return aValue > bValue ? multiplier : -multiplier
            })
        }

        if (typeof this.limitValue === 'number') {
            results = results.slice(0, this.limitValue)
        }

        return createSnapshot(results)
    }
}

function createFakeDb({
    userProjects,
    archivedProjectIds = [],
    templateProjectIds = [],
    projects,
    feedsByProject,
    states,
    users,
}) {
    return {
        collection(path) {
            if (path === 'users') {
                return {
                    doc(userId) {
                        return {
                            async get() {
                                const user = users[userId]
                                if (userId === 'user-1') {
                                    return {
                                        exists: true,
                                        data: () => ({
                                            projectIds: userProjects,
                                            archivedProjectIds,
                                            templateProjectIds,
                                            guideProjectIds: [],
                                            ...(user || {}),
                                        }),
                                    }
                                }

                                return user
                                    ? {
                                          exists: true,
                                          data: () => user,
                                      }
                                    : { exists: false, data: () => ({}) }
                            },
                        }
                    },
                }
            }

            if (path === 'projects') {
                return {
                    doc(projectId) {
                        return {
                            async get() {
                                const project = projects[projectId]
                                return project
                                    ? {
                                          id: projectId,
                                          exists: true,
                                          data: () => project,
                                      }
                                    : { exists: false, data: () => ({}) }
                            },
                        }
                    },
                }
            }

            const feedMatch = path.match(/^feedsStore\/([^/]+)\/all$/)
            if (feedMatch) {
                return new FakeQuery(feedsByProject[feedMatch[1]] || [])
            }

            return new FakeQuery([])
        },

        doc(path) {
            return {
                path,
                async get() {
                    const data = states[path]
                    return data
                        ? {
                              exists: true,
                              data: () => data,
                          }
                        : { exists: false, data: () => ({}) }
                },
            }
        },

        async getAll(...refs) {
            return Promise.all(refs.map(ref => ref.get()))
        },
    }
}

function fixedMomentFactory(nowIso) {
    return (...args) => (args.length > 0 ? moment(...args) : moment(nowIso))
}

describe('UpdateRetrievalService', () => {
    const nowFactory = fixedMomentFactory('2026-04-14T12:00:00Z')
    const baseFeedsByProject = {
        'project-1': [
            {
                id: 'feed-task-new',
                data: {
                    type: 'FEED_TASK_UPDATED',
                    entryText: 'updated task',
                    objectId: 'task-1',
                    creatorId: 'creator-1',
                    lastChangeDate: Date.UTC(2026, 3, 14, 10, 0, 0),
                    isPublicFor: [0],
                },
            },
            {
                id: 'feed-hidden',
                data: {
                    type: 'FEED_NOTE_UPDATED',
                    entryText: 'updated note',
                    objectId: 'note-hidden',
                    creatorId: 'creator-1',
                    lastChangeDate: Date.UTC(2026, 3, 14, 9, 0, 0),
                    isPublicFor: ['someone-else'],
                },
            },
        ],
        'project-2': [
            {
                id: 'feed-note',
                data: {
                    type: 'FEED_NOTE_UPDATED',
                    entryText: 'updated note',
                    objectId: 'note-1',
                    creatorId: 'creator-2',
                    lastChangeDate: Date.UTC(2026, 3, 13, 9, 0, 0),
                    isPublicFor: [0, 'user-1'],
                },
            },
            {
                id: 'feed-old',
                data: {
                    type: 'UNKNOWN_EVENT',
                    entryText: 'changed something',
                    objectId: 'task-old',
                    creatorId: 'creator-1',
                    lastChangeDate: Date.UTC(2026, 2, 31, 9, 0, 0),
                    isPublicFor: [0],
                },
            },
        ],
    }

    function createService(overrides = {}) {
        return new UpdateRetrievalService({
            database: createFakeDb({
                userProjects: overrides.userProjects || ['project-1', 'project-2'],
                archivedProjectIds: overrides.archivedProjectIds || [],
                templateProjectIds: overrides.templateProjectIds || [],
                projects: {
                    'project-1': { name: 'Operations', userIds: ['user-1'] },
                    'project-2': { name: 'Marketing', userIds: ['user-1'] },
                    ...(overrides.projects || {}),
                },
                feedsByProject: overrides.feedsByProject || baseFeedsByProject,
                states: {
                    'feedsObjectsLastStates/project-1/tasks/task-1': { name: 'Launch checklist' },
                    'feedsObjectsLastStates/project-2/notes/note-1': { name: 'Campaign notes' },
                    ...(overrides.states || {}),
                },
                users: {
                    'creator-1': { displayName: 'Alice Example' },
                    'creator-2': { displayName: 'Bob Example' },
                    ...(overrides.users || {}),
                },
            }),
            moment: nowFactory,
        })
    }

    // AT-3408: a project recap says what happened around the projects too; "what did I do?" does not.
    test('adds the external news of the queried member projects for the same period, only to a recap', async () => {
        const externalNews = { external: true, projects: [] }
        const loadExternalNews = jest.fn().mockResolvedValue(externalNews)
        const service = createService({
            userProjects: ['project-1', 'project-2', 'project-left'],
            projects: { 'project-left': { name: 'Left', userIds: ['someone-else'] } },
        })
        service.options.loadExternalNews = loadExternalNews

        const recap = await service.getUpdates({ userId: 'user-1', recentHours: 24 })
        expect(recap.externalNews).toBe(externalNews)
        const { projects, start, end } = loadExternalNews.mock.calls[0][0]
        expect(projects.map(project => project.id).sort()).toEqual(['project-1', 'project-2'])
        expect(end - start).toBe(24 * 60 * 60 * 1000)

        loadExternalNews.mockClear()
        const own = await service.getUpdates({ userId: 'user-1', actor: 'current_user' })
        const tasksOnly = await service.getUpdates({ userId: 'user-1', objectTypes: ['tasks'] })
        expect(loadExternalNews).not.toHaveBeenCalled()
        expect(own).not.toHaveProperty('externalNews')
        expect(tasksOnly).not.toHaveProperty('externalNews')
    })

    test('returns visible updates across projects sorted globally with titles and creators', async () => {
        const service = createService()

        const result = await service.getUpdates({
            userId: 'user-1',
            date: 'last 7 days',
            limit: 10,
        })

        expect(result.count).toBe(2)
        expect(result.updates).toEqual([
            {
                projectId: 'project-1',
                projectName: 'Operations',
                objectType: 'tasks',
                objectId: 'task-1',
                objectTitle: 'Launch checklist',
                eventText: 'updated task',
                creatorName: 'Alice Example',
                creatorIsRequestingUser: false,
                updatedAt: Date.UTC(2026, 3, 14, 10, 0, 0),
            },
            {
                projectId: 'project-2',
                projectName: 'Marketing',
                objectType: 'notes',
                objectId: 'note-1',
                objectTitle: 'Campaign notes',
                eventText: 'updated note',
                creatorName: 'Bob Example',
                creatorIsRequestingUser: false,
                updatedAt: Date.UTC(2026, 3, 13, 9, 0, 0),
            },
        ])
        expect(result.appliedFilters).toMatchObject({
            allProjects: true,
            date: 'last 7 days',
            recentHours: null,
            actor: 'all',
            limit: 10,
        })
        expect(result.queriedProjects.map(project => project.id)).toEqual(['project-1', 'project-2'])
        expect(result).toMatchObject({ totalCount: 2, totalCountIsExact: true, hasMore: false })
    })

    // 2026-12-30: an overview was one row per event, so busy projects pushed quiet ones out of the limit
    // and Anna asked again for every project.
    test('returns one entry per object and represents every project within the limit', async () => {
        const event = (id, objectId, minute, creatorId, entryText) => ({
            id,
            data: {
                type: 'FEED_TASK_UPDATED',
                entryText,
                objectId,
                creatorId,
                lastChangeDate: Date.UTC(2026, 3, 14, 11, minute, 0),
                isPublicFor: [0],
            },
        })
        const service = createService({
            feedsByProject: {
                'project-1': [
                    event('e1', 'busy', 1, 'creator-1', 'created task'),
                    event('e2', 'busy', 2, 'user-1', 'commented'),
                    event('e3', 'busy', 3, 'user-1', 'commented'),
                    event('e4', 'busy', 4, 'creator-1', 'checked task as Done'),
                    ...[5, 6, 7, 8, 9].map(minute => event(`f${minute}`, `t${minute}`, minute, 'creator-1', 'x')),
                ],
                'project-2': [baseFeedsByProject['project-2'][0]],
            },
            states: { 'feedsObjectsLastStates/project-1/tasks/busy': { name: 'Busy task' } },
            users: { 'user-1': { displayName: 'Requester' } },
        })

        const all = await service.getUpdates({ userId: 'user-1', limit: 50 })
        expect(all.updates.filter(update => update.objectId === 'busy')).toEqual([
            expect.objectContaining({
                objectTitle: 'Busy task',
                eventText: 'checked task as Done',
                creatorName: 'Alice Example',
                creatorIsRequestingUser: false,
                eventCount: 4,
                earlierEvents: [
                    { eventText: 'commented', creatorName: 'Requester', creatorIsRequestingUser: true },
                    { eventText: 'created task', creatorName: 'Alice Example' },
                ],
            }),
        ])
        expect(all.queriedProjects.map(project => project.updatedObjects)).toEqual([6, 1])

        const few = await service.getUpdates({ userId: 'user-1', limit: 4 })
        expect(few.updates.map(update => update.projectId)).toEqual([
            'project-1',
            'project-1',
            'project-1',
            'project-2',
        ])
        expect(few).toMatchObject({ count: 4, totalCount: 7, totalCountIsExact: true, hasMore: true })

        // The call of 2026-12-30, 14:08: with limit 1 only three events per project are read, and Anna
        // reported the objects among them as the total.
        const one = await service.getUpdates({ userId: 'user-1', limit: 1 })
        expect(one).toMatchObject({ count: 1, totalCount: 4, totalCountIsExact: false, hasMore: true })
        expect(one.queriedProjects).toEqual([
            expect.objectContaining({ id: 'project-1', updatedObjects: 3, mayHaveMore: true }),
            expect.not.objectContaining({ mayHaveMore: true }),
        ])
    })

    test('filters updates to the requesting actor and flags ownership', async () => {
        const service = createService({
            feedsByProject: {
                'project-1': [
                    {
                        id: 'feed-requester',
                        data: {
                            type: 'FEED_TASK_UPDATED',
                            entryText: 'checked task as Done',
                            objectId: 'task-1',
                            creatorId: 'user-1',
                            lastChangeDate: Date.UTC(2026, 3, 14, 11, 0, 0),
                            isPublicFor: [0, 'user-1'],
                        },
                    },
                    {
                        id: 'feed-other',
                        data: {
                            type: 'FEED_TASK_UPDATED',
                            entryText: 'checked task as Done',
                            objectId: 'task-2',
                            creatorId: 'creator-2',
                            lastChangeDate: Date.UTC(2026, 3, 14, 10, 0, 0),
                            isPublicFor: [0, 'user-1'],
                        },
                    },
                ],
                'project-2': [],
            },
            users: {
                'user-1': { displayName: 'Requester User' },
            },
        })

        const result = await service.getUpdates({
            userId: 'user-1',
            actor: 'current_user',
            limit: 10,
        })

        expect(result.updates).toEqual([
            expect.objectContaining({
                objectId: 'task-1',
                creatorName: 'Requester User',
                creatorIsRequestingUser: true,
            }),
        ])
        expect(result.appliedFilters).toMatchObject({
            actor: 'current_user',
        })
    })

    test('resolves project name and applies object type filters', async () => {
        const service = createService()

        const result = await service.getUpdates({
            userId: 'user-1',
            projectName: 'Marketing',
            objectTypes: ['notes'],
            limit: 10,
        })

        expect(result.updates.map(update => update.objectId)).toEqual(['note-1', 'task-old'])
        expect(result.updates[0]).toMatchObject({
            projectId: 'project-2',
            objectType: 'notes',
            objectTitle: 'Campaign notes',
        })
        expect(result.updates[1]).toMatchObject({
            projectId: 'project-2',
            objectType: null,
            objectTitle: '',
        })
        expect(result.appliedFilters).toMatchObject({
            allProjects: false,
            projectId: 'project-2',
            projectName: 'Marketing',
            objectTypes: ['notes'],
        })
    })

    // An artifact keeps no last-state copy (Artifacts/artifactFeeds.js): its title comes from itself.
    test('returns artifact changes, titled from the artifact, and filters by them', async () => {
        const service = createService({
            feedsByProject: {
                'project-1': [
                    {
                        id: 'artifact_a1_version-v2',
                        data: {
                            type: 'FEED_ARTIFACT_VERSION_SAVED',
                            entryText: 'saved version 2 • Adds Q3',
                            objectId: 'a1',
                            creatorId: 'creator-1',
                            lastChangeDate: Date.UTC(2026, 3, 14, 11, 0, 0),
                            isPublicFor: [0, 'creator-1'],
                            via: 'mcp',
                            viaClient: 'Claude',
                        },
                    },
                    ...baseFeedsByProject['project-1'],
                ],
            },
            states: { 'artifactItems/project-1/artifacts/a1': { title: 'Sales dashboard' } },
        })

        const result = await service.getUpdates({ userId: 'user-1', objectTypes: ['artifacts'], limit: 10 })

        expect(result.updates).toEqual([
            expect.objectContaining({
                objectType: 'artifacts',
                objectId: 'a1',
                objectTitle: 'Sales dashboard',
                eventText: 'saved version 2 • Adds Q3',
            }),
        ])
    })

    test('filters by recent hours and applies global limit', async () => {
        const service = createService()

        const result = await service.getUpdates({
            userId: 'user-1',
            recentHours: 4,
            limit: 1,
        })

        expect(result.updates.map(update => update.objectId)).toEqual(['task-1'])
        expect(result.appliedFilters).toMatchObject({
            date: null,
            recentHours: 4,
            limit: 1,
        })
    })

    test('supports current-project scope when allProjects is false', async () => {
        const service = createService()

        const result = await service.getUpdates({
            userId: 'user-1',
            currentProjectId: 'project-1',
            allProjects: false,
            limit: 10,
        })

        expect(result.updates.map(update => update.objectId)).toEqual(['task-1'])
        expect(result.appliedFilters).toMatchObject({
            allProjects: false,
            projectId: 'project-1',
            projectName: null,
        })
    })

    test('can include archived projects when requested', async () => {
        const service = createService({
            userProjects: ['project-1'],
            archivedProjectIds: ['archived-project'],
            projects: {
                'archived-project': { name: 'Archive', userIds: ['user-1'] },
            },
            feedsByProject: {
                ...baseFeedsByProject,
                'archived-project': [
                    {
                        id: 'feed-archive',
                        data: {
                            type: 'FEED_TASK_UPDATED',
                            entryText: 'updated task',
                            objectId: 'archived-task',
                            creatorId: 'creator-1',
                            lastChangeDate: Date.UTC(2026, 3, 14, 11, 0, 0),
                            isPublicFor: [0],
                        },
                    },
                ],
            },
        })

        const result = await service.getUpdates({
            userId: 'user-1',
            includeArchived: true,
            limit: 10,
        })

        expect(result.updates.map(update => update.objectId)).toContain('archived-task')
        expect(result.queriedProjects).toEqual([
            { id: 'project-1', name: 'Operations', type: 'regular', updatedObjects: 1 },
            { id: 'archived-project', name: 'Archive', type: 'archived', updatedObjects: 1 },
        ])
    })

    test('rejects ambiguous project name matches and invalid recentHours', async () => {
        const service = createService({
            userProjects: ['project-1', 'project-2', 'project-3'],
            projects: {
                'project-3': { name: 'Marketing Team', userIds: ['user-1'] },
            },
        })

        await expect(
            service.getUpdates({
                userId: 'user-1',
                projectName: 'Market',
            })
        ).rejects.toThrow('Multiple projects partially match')

        await expect(
            service.getUpdates({
                userId: 'user-1',
                recentHours: -1,
            })
        ).rejects.toThrow('recentHours must be a positive number')
    })
})
