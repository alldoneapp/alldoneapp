'use strict'

const {
    loadRambleCleanupContext,
    buildProjectDescriptionContextMessage,
    buildUserDescriptionContextMessage,
    MAX_PROJECT_DESCRIPTION_CHARS,
    MAX_USER_DESCRIPTION_CHARS,
} = require('./ramblerContext')

function createMockDb({ docs = {}, collections = {} } = {}) {
    const getSnapshot = path => {
        if (Object.prototype.hasOwnProperty.call(docs, path)) {
            const id = path.split('/').pop()
            return { exists: true, id, data: () => docs[path] }
        }
        return { exists: false, id: path.split('/').pop(), data: () => undefined }
    }

    const db = {
        doc: jest.fn(path => ({
            path,
            get: jest.fn(async () => getSnapshot(path)),
        })),
        getAll: jest.fn(async (...refs) => refs.map(ref => getSnapshot(ref.path))),
        collection: jest.fn(path => ({
            where: jest.fn(() => ({
                limit: jest.fn(() => ({
                    get: jest.fn(async () => ({
                        docs: (collections[`${path}:default`] || []).map(item => ({
                            id: item.uid,
                            data: () => item,
                        })),
                    })),
                })),
            })),
            limit: jest.fn(() => ({
                get: jest.fn(async () => ({
                    docs: (collections[path] || []).map(item => ({
                        id: item.uid,
                        data: () => item,
                    })),
                })),
            })),
        })),
    }

    return db
}

describe('ramblerContext', () => {
    test('prefers the project assistant override over the global assistant in one batched getAll', async () => {
        const db = createMockDb({
            docs: {
                'assistants/p1/items/a1': { displayName: 'Project Anna', instructions: 'Project rules' },
                'assistants/globalProject/items/a1': { displayName: 'Global Anna', instructions: 'Global rules' },
                'assistantProfiles/u1': {
                    enabled: true,
                    text: 'Works on Alldone dictation',
                    textUpdatedAt: Date.UTC(2026, 11, 8),
                },
            },
        })

        const context = await loadRambleCleanupContext({
            db,
            userId: 'u1',
            projectId: 'p1',
            userData: { displayName: 'Karsten', description: 'Founder', defaultAssistantId: 'a2' },
            projectData: {
                name: 'Alldone',
                description: 'Main app',
                assistantId: 'a1',
                usersData: { u1: { description: 'Product lead' } },
            },
        })

        expect(db.getAll).toHaveBeenCalledTimes(1)
        expect(context.assistant).toMatchObject({ uid: 'a1', displayName: 'Project Anna' })
        expect(context.projectContext).toContain('- Project: Alldone')
        expect(context.projectContext).toContain('Main app')
        expect(context.userContext).toContain('- User: Karsten')
        expect(context.userContext).toContain('Founder')
        expect(context.userContext).toContain('Product lead')
        // The 4,000-char nightly private profile is intentionally omitted on dictation cleanup
        // to keep input tokens small and avoid an extra Firestore read.
        expect(context.userContext).not.toContain('Works on Alldone dictation')
        expect(db.doc).not.toHaveBeenCalledWith('assistantProfiles/u1')
    })

    test('truncates oversized project and user descriptions to keep cleanup prompts lean', () => {
        const longProject = buildProjectDescriptionContextMessage('p1', {
            name: 'Demo',
            description: 'p'.repeat(MAX_PROJECT_DESCRIPTION_CHARS + 200),
        })
        const longUser = buildUserDescriptionContextMessage(
            'p1',
            'u1',
            { name: 'Ada', extendedDescription: 'u'.repeat(MAX_USER_DESCRIPTION_CHARS + 200) },
            { name: 'Demo', usersData: { u1: { description: 'm'.repeat(MAX_USER_DESCRIPTION_CHARS + 200) } } }
        )

        expect(longProject).not.toContain('p'.repeat(MAX_PROJECT_DESCRIPTION_CHARS + 1))
        expect(longProject).toContain('…')
        expect(longUser).not.toContain('u'.repeat(MAX_USER_DESCRIPTION_CHARS + 1))
        expect(longUser).not.toContain('m'.repeat(MAX_USER_DESCRIPTION_CHARS + 1))
    })

    test('falls back to user defaultAssistantId and then project/global fallback assistants', async () => {
        const dbWithUserDefault = createMockDb({
            docs: {
                'assistants/globalProject/items/user-a': { displayName: 'User Default' },
            },
        })

        const userDefaultContext = await loadRambleCleanupContext({
            db: dbWithUserDefault,
            userId: 'u1',
            projectId: 'p1',
            userData: { displayName: 'Karsten', defaultAssistantId: 'user-a' },
            projectData: { name: 'Alldone', assistantId: 'missing-a' },
        })
        expect(userDefaultContext.assistant).toMatchObject({ uid: 'user-a', displayName: 'User Default' })

        const dbWithGlobalFallback = createMockDb({
            collections: {
                'assistants/globalProject/items:default': [{ uid: 'global-default', displayName: 'Fallback Anna' }],
            },
        })

        const fallbackContext = await loadRambleCleanupContext({
            db: dbWithGlobalFallback,
            userId: 'u1',
            projectId: 'p1',
            userData: { displayName: 'Karsten' },
            projectData: { name: 'Alldone' },
        })
        expect(fallbackContext.assistant).toMatchObject({ uid: 'global-default', displayName: 'Fallback Anna' })
    })

    test('degrades cleanly without throwing when Firestore fails', async () => {
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const brokenDb = {
                doc: () => {
                    throw new Error('firestore down')
                },
                collection: () => {
                    throw new Error('firestore down')
                },
            }

            const context = await loadRambleCleanupContext({
                db: brokenDb,
                userId: 'u1',
                projectId: 'p1',
                userData: { displayName: 'Karsten' },
                projectData: { name: 'Alldone' },
            })

            expect(context.assistant).toBeNull()
            expect(context.projectContext).toContain('- Project: Alldone')
            expect(context.userContext).toContain('- User: Karsten')
        } finally {
            errorSpy.mockRestore()
        }
    })

    test('formats empty descriptions identically to assistantHelper', () => {
        expect(buildProjectDescriptionContextMessage('p1', { name: 'Demo' })).toContain('(empty)')
        expect(buildUserDescriptionContextMessage('p1', 'u1', { name: 'Ada' }, { name: 'Demo' })).toContain('(empty)')
    })
})
