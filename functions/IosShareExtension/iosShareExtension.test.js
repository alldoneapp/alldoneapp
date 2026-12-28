'use strict'

const {
    buildTaskEndpointUrl,
    createIosShareTask,
    mintIosShareExtensionToken,
    normalizeInstallationId,
    normalizeTaskName,
    revokeIosShareExtensionToken,
    __private__: { uploadSharedAttachments },
} = require('./iosShareExtension')

const createDb = existing => {
    const store = new Map(Object.entries(existing || {}))
    const doc = path => ({
        path,
        get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
        set: async (value, options) => {
            store.set(path, options?.merge ? { ...(store.get(path) || {}), ...value } : value)
        },
    })
    return {
        store,
        doc,
        runTransaction: async callback =>
            callback({
                get: async ref => ({ exists: store.has(ref.path), data: () => store.get(ref.path) }),
                set: (ref, value, options) => {
                    store.set(ref.path, options?.merge ? { ...(store.get(ref.path) || {}), ...value } : value)
                },
                delete: ref => store.delete(ref.path),
            }),
    }
}

describe('iOS share extension backend', () => {
    it('validates installation IDs and shared task names', () => {
        expect(normalizeInstallationId('3EA4AE5E-2B7B-4BC8-86DE-19BA8D72C7D8')).toBe(
            '3EA4AE5E-2B7B-4BC8-86DE-19BA8D72C7D8'
        )
        expect(normalizeInstallationId('../bad')).toBe('')
        expect(normalizeTaskName('  https://example.com  ')).toBe('https://example.com')
        expect(normalizeTaskName('x'.repeat(501))).toBe('')
    })

    it('builds the environment-specific HTTPS endpoint', () => {
        expect(buildTaskEndpointUrl('alldonestaging')).toBe(
            'https://europe-west1-alldonestaging.cloudfunctions.net/iosShareTask'
        )
    })

    it('stores only hashed, rotatable credentials and revokes them on logout', async () => {
        const db = createDb({ 'users/user-1': { displayName: 'User' } })
        const randomBytes = jest.fn().mockReturnValueOnce(Buffer.alloc(32, 1)).mockReturnValueOnce(Buffer.alloc(32, 2))
        const installationId = '3EA4AE5E-2B7B-4BC8-86DE-19BA8D72C7D8'
        const deps = { db, now: 1000, projectId: 'alldonestaging', randomBytes }

        const first = await mintIosShareExtensionToken('user-1', installationId, deps)
        const second = await mintIosShareExtensionToken('user-1', installationId, { ...deps, now: 2000 })
        const tokenEntries = [...db.store.entries()].filter(([path]) => path.startsWith('iosShareExtensionTokens/'))

        expect(first.token).toMatch(/^adshare_[a-f0-9]{64}$/)
        expect(second.token).not.toBe(first.token)
        expect([...db.store.keys()].join('\n')).not.toContain(first.token)
        expect(tokenEntries).toHaveLength(2)
        expect(tokenEntries.map(([, value]) => value.revoked)).toEqual(expect.arrayContaining([true, false]))

        await expect(revokeIosShareExtensionToken('user-1', installationId, { db, now: 3000 })).resolves.toEqual({
            success: true,
        })
        expect(
            [...db.store.values()].filter(value => value?.appId === 'ios-share-extension').every(value => value.revoked)
        ).toBe(true)
        expect([...db.store.keys()].some(path => path.startsWith('iosShareExtensionInstallations/'))).toBe(false)
    })

    it('creates one automatically routed task and reuses its idempotent result', async () => {
        const db = createDb()
        const persistTask = jest.fn(async ({ taskName, userId }) => ({
            taskId: 'task-1',
            projectId: 'project-1',
            taskName,
            userId,
        }))
        const deps = {
            db,
            now: 1000,
            resolveToken: jest.fn(async () => ({ userId: 'user-1', userData: { defaultProjectId: 'project-1' } })),
            persistTask,
        }
        const request = { token: 'token', taskName: 'https://example.com', requestId: 'request-123' }

        await expect(createIosShareTask(request, deps)).resolves.toMatchObject({
            taskId: 'task-1',
            projectId: 'project-1',
        })
        await expect(createIosShareTask(request, deps)).resolves.toMatchObject({ taskId: 'task-1' })
        expect(persistTask).toHaveBeenCalledTimes(1)
        expect(persistTask).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'user-1', taskName: 'https://example.com' })
        )
    })

    it('rejects missing credentials before attempting persistence', async () => {
        const persistTask = jest.fn()
        await expect(
            createIosShareTask(
                { token: 'bad', taskName: 'Task', requestId: 'request-123' },
                { db: createDb(), resolveToken: async () => null, persistTask }
            )
        ).rejects.toMatchObject({ status: 401 })
        expect(persistTask).not.toHaveBeenCalled()
    })

    describe('notes and attachments', () => {
        const user = { userId: 'user-1', userData: { defaultProjectId: 'project-1' } }
        const file = (over = {}) => ({
            fileName: 'Offer 2026.pdf',
            mimeType: 'application/pdf',
            dataBase64: Buffer.from('pdf').toString('base64'),
            ...over,
        })
        const setup = () => {
            const persistTask = jest.fn(async () => ({ taskId: 'task-1', projectId: 'project-1' }))
            const uploadAttachments = jest.fn(async attachments => attachments.map(({ fileName }) => `<${fileName}>`))
            const deps = { db: createDb(), now: 1000, resolveToken: async () => user, persistTask, uploadAttachments }
            const share = (body, over) =>
                createIosShareTask(
                    { token: 'token', taskName: 'Read this', requestId: 'request-123', ...body },
                    { ...deps, ...over }
                )
            return { persistTask, uploadAttachments, share, deps }
        }

        it('puts the note and the uploaded files into the task description', async () => {
            const { share, persistTask, uploadAttachments } = setup()
            await share({
                description: '  Before Friday\r\nplease ',
                attachments: [file(), file({ fileName: 'a.jpg', mimeType: 'image/jpeg' })],
            })
            expect(uploadAttachments).toHaveBeenCalledWith(
                [
                    expect.objectContaining({ fileName: 'Offer 2026.pdf', mimeType: 'application/pdf' }),
                    expect.objectContaining({ fileName: 'a.jpg' }),
                ],
                'user-1'
            )
            expect(persistTask).toHaveBeenCalledWith(
                expect.objectContaining({ description: 'Before Friday\nplease\n\n<Offer 2026.pdf> <a.jpg>' })
            )
        })

        it('uploads nothing and leaves the description empty for a plain link', async () => {
            const { share, persistTask, uploadAttachments } = setup()
            await share({})
            expect(uploadAttachments).not.toHaveBeenCalled()
            expect(persistTask).toHaveBeenCalledWith(expect.objectContaining({ description: '' }))
        })

        it('refuses unreadable, too many and too large attachments before anything is stored', async () => {
            const { share, persistTask, uploadAttachments, deps } = setup()
            const large = file({ dataBase64: Buffer.alloc(9 * 1000 * 1000).toString('base64') })
            await expect(share({ attachments: 'x' })).rejects.toMatchObject({ status: 400 })
            await expect(share({ attachments: [null] })).rejects.toMatchObject({ status: 400 })
            await expect(share({ attachments: [file({ dataBase64: '%%' })] })).rejects.toMatchObject({ status: 400 })
            await expect(share({ attachments: Array(11).fill(file()) })).rejects.toMatchObject({ status: 413 })
            await expect(share({ attachments: [large, large, large] })).rejects.toMatchObject({ status: 413 })
            await expect(share({ description: 'x'.repeat(10001) })).rejects.toMatchObject({ status: 400 })
            expect(uploadAttachments).not.toHaveBeenCalled()
            expect(persistTask).not.toHaveBeenCalled()
            expect(deps.db.store.size).toBe(0)
        })

        it('does not read attachments of a caller without a valid token', async () => {
            const { share } = setup()
            await expect(share({ attachments: 'x' }, { resolveToken: async () => null })).rejects.toMatchObject({
                status: 401,
            })
        })

        it('creates the task on a retry after a failed upload', async () => {
            const { share, persistTask } = setup()
            const uploadAttachments = jest
                .fn()
                .mockRejectedValueOnce(new Error('storage down'))
                .mockResolvedValueOnce(['<file>'])
            await expect(share({ attachments: [file()] }, { uploadAttachments })).rejects.toThrow('storage down')
            await expect(share({ attachments: [file()] }, { uploadAttachments })).resolves.toMatchObject({
                taskId: 'task-1',
            })
            expect(persistTask).toHaveBeenCalledTimes(1)
        })
    })

    it('writes the media tokens the task editor reads and binds each file to its uploader', async () => {
        const save = jest.fn(async () => {})
        const admin = require('firebase-admin')
        const storage = jest
            .spyOn(admin, 'storage')
            .mockReturnValue({ bucket: () => ({ name: 'bucket', file: () => ({ save }) }) })
        const { extractMediaContextFromText } = require('../Utils/parseTextUtils')
        try {
            const tokens = await uploadSharedAttachments(
                [
                    { fileName: 'My photo.jpg', mimeType: 'image/jpeg', data: Buffer.from('a') },
                    { fileName: 'Offer.pdf', mimeType: 'application/pdf', data: Buffer.from('b') },
                ],
                'user-1'
            )
            expect(extractMediaContextFromText(tokens.join(' '))).toEqual([
                expect.objectContaining({ kind: 'image', fileName: 'My_photo.jpg' }),
                expect.objectContaining({ kind: 'file', fileName: 'Offer.pdf' }),
            ])
            expect(save.mock.calls[0][1].metadata.metadata).toMatchObject({ uploaderId: 'user-1' })
        } finally {
            storage.mockRestore()
        }
    })
})
