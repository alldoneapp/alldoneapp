jest.mock('firebase-admin', () => ({
    firestore: {
        Timestamp: { now: jest.fn(() => 'timestamp-now') },
        FieldValue: { increment: jest.fn(value => ({ increment: value })) },
    },
}))

jest.mock('../Firestore/generalFirestoreCloud', () => ({
    getId: jest.fn(() => 'comment-1'),
}))

jest.mock('../Utils/HelperFunctionsCloud', () => ({
    FEED_PUBLIC_FOR_ALL: 0,
    STAYWARD_COMMENT: 2,
    getBaseUrl: jest.fn(() => 'https://my.alldone.app'),
}))

const { TaskCommentService, normalizeTaskComment } = require('./TaskCommentService')

describe('TaskCommentService', () => {
    test('email comments are idempotent and atomically extend the current task message IDs', async () => {
        const docs = new Map([
            [
                'items/project-1/tasks/task-1',
                {
                    name: 'Original title',
                    userId: 'user-1',
                    isPublicFor: [0],
                    inDone: true,
                    suggestedBy: 'assistant-1',
                    gmailData: {
                        gmailEmail: 'me@example.com',
                        threadId: 'thread-1',
                        messageId: 'first',
                        messageIds: ['another'],
                        archiveStatus: 'archived',
                    },
                },
            ],
        ])
        const database = {
            doc: path => ({ path }),
            runTransaction: async callback =>
                callback({
                    get: async ref => ({ exists: docs.has(ref.path), data: () => docs.get(ref.path) }),
                    set: (ref, data, options) =>
                        docs.set(ref.path, options?.merge ? { ...docs.get(ref.path), ...data } : data),
                    update: (ref, data) => docs.set(ref.path, { ...docs.get(ref.path), ...data }),
                }),
        }
        const service = new TaskCommentService({ database })
        service.notifyFollowers = jest.fn().mockResolvedValue()
        const params = {
            projectId: 'project-1',
            taskId: 'task-1',
            comment: 'New email',
            commentId: 'email_message-2',
            actor: { uid: 'assistant-1' },
            fromAssistant: true,
            gmailData: {
                accountUserId: 'user-1',
                gmailEmail: 'me@example.com',
                messageId: 'message-2',
                threadId: 'thread-1',
            },
            linkEmail: true,
        }
        expect((await service.addComment(params)).existing).toBe(false)
        expect((await service.addComment(params)).existing).toBe(true)
        expect(service.notifyFollowers).toHaveBeenCalledTimes(1)
        expect(docs.get('items/project-1/tasks/task-1')).toEqual(
            expect.objectContaining({
                name: 'Original title',
                inDone: true,
                suggestedBy: 'assistant-1',
                gmailData: {
                    gmailEmail: 'me@example.com',
                    threadId: 'thread-1',
                    messageId: 'first',
                    messageIds: ['another', 'first', 'message-2'],
                    archiveStatus: null,
                },
                commentsData: expect.objectContaining({ amount: 1 }),
            })
        )
        expect(docs.get('chatComments/project-1/tasks/task-1/comments/email_message-2').gmailData).toEqual(
            params.gmailData
        )
        await expect(
            service.addComment({
                ...params,
                commentId: 'different-comment',
                gmailData: { ...params.gmailData, gmailEmail: 'other@example.com' },
            })
        ).rejects.toThrow('does not match')
        expect(docs.get('items/project-1/tasks/task-1').commentsData.amount).toBe(1)
    })

    test('validates and trims task comments', () => {
        expect(normalizeTaskComment('  Useful context  ')).toBe('Useful context')
        expect(() => normalizeTaskComment(' ')).toThrow('cannot be empty')
        expect(() => normalizeTaskComment('x'.repeat(5001))).toThrow('cannot exceed 5000')
    })

    test('writes the task comment, synchronized metadata, and follower notifications', async () => {
        const refs = new Map()
        const taskData = {
            id: 'task-1',
            name: 'Launch',
            extendedName: 'Launch',
            userId: 'user-1',
            creatorId: 'user-1',
            created: 1,
            isPublicFor: [0, 'user-1'],
            commentsData: { amount: 2, retained: true },
        }
        const getSnapshot = path => {
            if (path === 'items/project-1/tasks/task-1') {
                return { exists: true, data: () => taskData }
            }
            if (path === 'projects/project-1') {
                return { exists: true, data: () => ({ name: 'Product', userIds: ['user-1', 'user-2'] }) }
            }
            if (path === 'followers/project-1/tasks/task-1') {
                return { exists: true, data: () => ({ usersFollowing: ['user-2'] }) }
            }
            return { exists: false, data: () => ({}) }
        }
        const doc = jest.fn(path => {
            if (!refs.has(path)) refs.set(path, { path, get: jest.fn(() => Promise.resolve(getSnapshot(path))) })
            return refs.get(path)
        })
        const transaction = {
            get: jest.fn(ref => ref.get()),
            set: jest.fn(),
            update: jest.fn(),
        }
        const batch = { set: jest.fn(), commit: jest.fn(() => Promise.resolve()) }
        const database = {
            doc,
            runTransaction: jest.fn(callback => callback(transaction)),
            batch: jest.fn(() => batch),
        }
        const service = new TaskCommentService({ database })

        const result = await service.addComment({
            projectId: 'project-1',
            taskId: 'task-1',
            task: taskData,
            comment: '  This blocks the launch.  ',
            actor: { uid: 'assistant-1', displayName: 'Anna' },
            fromAssistant: true,
        })

        expect(result).toEqual(
            expect.objectContaining({
                success: true,
                commentId: 'comment-1',
                commentText: 'This blocks the launch.',
                fromAssistant: true,
                notifiedFollowers: 2,
            })
        )
        expect(transaction.set).toHaveBeenCalledWith(
            expect.objectContaining({
                path: 'chatComments/project-1/tasks/task-1/comments/comment-1',
            }),
            expect.objectContaining({
                creatorId: 'assistant-1',
                fromAssistant: true,
                commentText: 'This blocks the launch.',
            })
        )
        expect(transaction.update).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'items/project-1/tasks/task-1' }),
            {
                commentsData: expect.objectContaining({
                    lastCommentOwnerId: 'assistant-1',
                    amount: 3,
                    retained: true,
                }),
            }
        )
        expect(transaction.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'followers/project-1/tasks/task-1' }),
            { usersFollowing: ['user-2', 'user-1', 'assistant-1'] },
            { merge: true }
        )
        expect(batch.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'chatNotifications/project-1/user-1/comment-1' }),
            expect.objectContaining({ creatorId: 'assistant-1', creatorType: 'assistant' })
        )
        expect(batch.commit).toHaveBeenCalled()
    })

    test('silent comments write the comment/chat metadata but skip follower notifications', async () => {
        const refs = new Map()
        const taskData = {
            id: 'task-1',
            assistantId: 'configured-assistant',
            name: 'Launch',
            extendedName: 'Launch',
            userId: 'user-1',
            creatorId: 'user-1',
            created: 1,
            isPublicFor: [0, 'user-1'],
            commentsData: { amount: 2 },
        }
        const getSnapshot = path => {
            if (path === 'items/project-1/tasks/task-1') return { exists: true, data: () => taskData }
            if (path === 'projects/project-1')
                return { exists: true, data: () => ({ name: 'Product', userIds: ['user-1', 'user-2'] }) }
            if (path === 'followers/project-1/tasks/task-1') {
                return { exists: true, data: () => ({ usersFollowing: ['user-2'] }) }
            }
            return { exists: false, data: () => ({}) }
        }
        const doc = jest.fn(path => {
            if (!refs.has(path)) refs.set(path, { path, get: jest.fn(() => Promise.resolve(getSnapshot(path))) })
            return refs.get(path)
        })
        const transaction = { get: jest.fn(ref => ref.get()), set: jest.fn(), update: jest.fn() }
        const batch = { set: jest.fn(), commit: jest.fn(() => Promise.resolve()) }
        const database = {
            doc,
            runTransaction: jest.fn(callback => callback(transaction)),
            batch: jest.fn(() => batch),
        }
        const service = new TaskCommentService({ database })

        const result = await service.addComment({
            projectId: 'project-1',
            taskId: 'task-1',
            task: taskData,
            comment: 'This blocks the launch.',
            actor: { uid: 'assistant-1', displayName: 'Anna' },
            fromAssistant: true,
            silent: true,
            requestUserId: 'user-1',
            suppressAssistantReply: true,
        })

        // The comment itself (the feed/chat entry) is still written inside the transaction.
        expect(transaction.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'chatComments/project-1/tasks/task-1/comments/comment-1' }),
            expect.objectContaining({
                commentText: 'This blocks the launch.',
                fromAssistant: true,
                requestUserId: 'user-1',
                suppressAssistantReply: true,
            })
        )
        expect(transaction.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'chatObjects/project-1/chats/task-1' }),
            expect.objectContaining({ assistantId: 'configured-assistant' }),
            { merge: true }
        )
        // But no unread markers / push / email are created.
        expect(database.batch).not.toHaveBeenCalled()
        expect(batch.set).not.toHaveBeenCalled()
        expect(batch.commit).not.toHaveBeenCalled()
        expect(result).toEqual(expect.objectContaining({ success: true, silent: true, notifiedFollowers: 0 }))
    })

    describe('AT-3212 follow-up reminder reference', () => {
        const addSilentComment = async emailFollowUpReminder => {
            const taskData = { name: 'Reply', userId: 'user-1', isPublicFor: ['user-1'], commentsData: {} }
            const refs = new Map()
            const doc = jest.fn(path => {
                if (!refs.has(path)) {
                    const exists = path === 'items/project-1/tasks/task-1'
                    refs.set(path, {
                        path,
                        get: jest.fn(async () => ({ exists, data: () => (exists ? taskData : {}) })),
                    })
                }
                return refs.get(path)
            })
            const transaction = { get: jest.fn(ref => ref.get()), set: jest.fn(), update: jest.fn() }
            const database = { doc, runTransaction: jest.fn(callback => callback(transaction)) }
            await new TaskCommentService({ database }).addComment({
                projectId: 'project-1',
                taskId: 'task-1',
                comment: 'Anna hat geantwortet. Die Nachfass-Erinnerung für diese E-Mail ist erledigt.',
                actor: { uid: 'user-1' },
                silent: true,
                ...(emailFollowUpReminder !== undefined ? { emailFollowUpReminder } : {}),
            })
            const call = transaction.set.mock.calls.find(([ref]) => ref.path.startsWith('chatComments/'))
            return call[1]
        }

        test('stores exactly the reminder task it is given', async () => {
            const comment = await addSilentComment({ projectId: 'project-1', taskId: 'task-1', extra: 'x' })
            expect(comment.emailFollowUpReminder).toEqual({ projectId: 'project-1', taskId: 'task-1' })
        })

        test.each([
            ['no reference', undefined],
            ['null', null],
            ['a list (ambiguous)', [{ projectId: 'project-1', taskId: 'task-1' }]],
            ['a missing task id', { projectId: 'project-1' }],
            ['a path in an id', { projectId: 'project-1', taskId: '../other/tasks/x' }],
            ['a non-string id', { projectId: 'project-1', taskId: 42 }],
        ])('%s: the comment carries no reference', async (_case, reference) => {
            const comment = await addSilentComment(reference)
            expect(comment).not.toHaveProperty('emailFollowUpReminder')
        })
    })

    test('attributes assistant-less comments to the authenticated user', async () => {
        const refs = new Map()
        const taskData = {
            name: 'Launch',
            userId: 'user-1',
            creatorId: 'user-1',
            isPublicFor: [0, 'user-1'],
        }
        const doc = jest.fn(path => {
            if (!refs.has(path)) {
                refs.set(path, {
                    path,
                    get: jest
                        .fn()
                        .mockResolvedValue(
                            path === 'items/project-1/tasks/task-1'
                                ? { exists: true, data: () => taskData }
                                : path === 'projects/project-1'
                                  ? { exists: true, data: () => ({ name: 'Product', userIds: ['user-1', 'user-2'] }) }
                                  : { exists: false, data: () => ({}) }
                        ),
                })
            }
            return refs.get(path)
        })
        const transaction = {
            get: jest.fn(ref => ref.get()),
            set: jest.fn(),
            update: jest.fn(),
        }
        const batch = { set: jest.fn(), commit: jest.fn().mockResolvedValue() }
        const service = new TaskCommentService({
            database: {
                doc,
                runTransaction: jest.fn(callback => callback(transaction)),
                batch: jest.fn(() => batch),
            },
        })

        const result = await service.addComment({
            projectId: 'project-1',
            taskId: 'task-1',
            comment: 'User-authored MCP comment',
            actor: { uid: 'user-1', displayName: 'Karsten' },
        })

        expect(result.fromAssistant).toBe(false)
        expect(transaction.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'chatComments/project-1/tasks/task-1/comments/comment-1' }),
            expect.objectContaining({ creatorId: 'user-1', fromAssistant: false })
        )
    })

    test('an MCP client comment is labelled and notifies the user it was written for', async () => {
        const refs = new Map()
        const taskData = {
            name: 'Launch',
            extendedName: 'Launch',
            userId: 'user-1',
            creatorId: 'user-1',
            isPublicFor: [0, 'user-1'],
        }
        const doc = jest.fn(path => {
            if (!refs.has(path)) {
                refs.set(path, {
                    path,
                    get: jest
                        .fn()
                        .mockResolvedValue(
                            path === 'items/project-1/tasks/task-1'
                                ? { exists: true, data: () => taskData }
                                : path === 'projects/project-1'
                                  ? { exists: true, data: () => ({ name: 'Product', userIds: ['user-1', 'user-2'] }) }
                                  : path === 'followers/project-1/tasks/task-1'
                                    ? { exists: true, data: () => ({ usersFollowing: ['user-2'] }) }
                                    : { exists: false, data: () => ({}) }
                        ),
                })
            }
            return refs.get(path)
        })
        const transaction = { get: jest.fn(ref => ref.get()), set: jest.fn(), update: jest.fn() }
        const batch = { set: jest.fn(), commit: jest.fn().mockResolvedValue() }
        const service = new TaskCommentService({
            database: {
                doc,
                runTransaction: jest.fn(callback => callback(transaction)),
                batch: jest.fn(() => batch),
            },
        })

        const result = await service.addComment({
            projectId: 'project-1',
            taskId: 'task-1',
            comment: 'Opened the merge request.',
            actor: { uid: 'user-1', displayName: 'Karsten Wysk', via: 'mcp', viaClient: 'Claude' },
        })

        // The user stays the author; the comment says it came through their MCP client.
        expect(transaction.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'chatComments/project-1/tasks/task-1/comments/comment-1' }),
            expect.objectContaining({ creatorId: 'user-1', fromAssistant: false, via: 'mcp', viaClient: 'Claude' })
        )
        // The actor is notified too, not only the other followers.
        expect(result.notifiedFollowers).toBe(2)
        expect(batch.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'chatNotifications/project-1/user-1/comment-1' }),
            expect.objectContaining({ creatorId: 'user-1', via: 'mcp', viaClient: 'Claude' })
        )
        expect(batch.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'chatNotifications/project-1/user-2/comment-1' }),
            expect.anything()
        )
        expect(batch.set).toHaveBeenCalledWith(
            expect.objectContaining({ path: 'pushNotifications/comment-1' }),
            expect.objectContaining({
                userIds: ['user-2', 'user-1'],
                initiatorId: 'user-1',
                initiatorVia: 'mcp',
                body: expect.stringContaining('Karsten Wysk (via Claude) commented: Opened the merge request.'),
            })
        )
    })

    test('a comment the user wrote themselves still notifies only the others', async () => {
        const refs = new Map()
        const taskData = { name: 'Launch', userId: 'user-1', creatorId: 'user-1', isPublicFor: [0, 'user-1'] }
        const doc = jest.fn(path => {
            if (!refs.has(path)) {
                refs.set(path, {
                    path,
                    get: jest
                        .fn()
                        .mockResolvedValue(
                            path === 'items/project-1/tasks/task-1'
                                ? { exists: true, data: () => taskData }
                                : path === 'projects/project-1'
                                  ? { exists: true, data: () => ({ name: 'Product', userIds: ['user-1', 'user-2'] }) }
                                  : path === 'followers/project-1/tasks/task-1'
                                    ? { exists: true, data: () => ({ usersFollowing: ['user-2'] }) }
                                    : { exists: false, data: () => ({}) }
                        ),
                })
            }
            return refs.get(path)
        })
        const transaction = { get: jest.fn(ref => ref.get()), set: jest.fn(), update: jest.fn() }
        const batch = { set: jest.fn(), commit: jest.fn().mockResolvedValue() }
        const service = new TaskCommentService({
            database: {
                doc,
                runTransaction: jest.fn(callback => callback(transaction)),
                batch: jest.fn(() => batch),
            },
        })

        await service.addComment({
            projectId: 'project-1',
            taskId: 'task-1',
            comment: 'Done.',
            actor: { uid: 'user-1', displayName: 'Karsten Wysk' },
        })

        const commentData = transaction.set.mock.calls.find(([ref]) => ref.path.includes('/comments/'))[1]
        expect(commentData).not.toHaveProperty('via')
        const notifiedPaths = batch.set.mock.calls.map(([ref]) => ref.path)
        expect(notifiedPaths).toContain('chatNotifications/project-1/user-2/comment-1')
        expect(notifiedPaths).not.toContain('chatNotifications/project-1/user-1/comment-1')
        const push = batch.set.mock.calls.find(([ref]) => ref.path === 'pushNotifications/comment-1')[1]
        expect(push).not.toHaveProperty('initiatorVia')
        expect(push.body).toContain('Karsten Wysk commented: Done.')
    })

    // Security audit 2026-11 (#11): follower lists are member-writable and outlive membership.
    test('notifies only current project members, whatever the follower lists say', async () => {
        const taskData = { name: 'Launch', userId: 'user-1', creatorId: 'user-1', isPublicFor: [0] }
        const snapshots = {
            'items/project-1/tasks/task-1': taskData,
            'projects/project-1': { name: 'Product', userIds: ['user-1', 'user-2'] },
            'followers/project-1/tasks/task-1': { usersFollowing: ['user-2', 'removed-member', 'stranger'] },
            'chatObjects/project-1/chats/task-1': { followerIds: ['removed-member'] },
        }
        const doc = path => ({
            path,
            get: async () => ({ exists: !!snapshots[path], data: () => snapshots[path] }),
        })
        const transaction = { get: ref => ref.get(), set: jest.fn(), update: jest.fn() }
        const batch = { set: jest.fn(), commit: jest.fn().mockResolvedValue() }
        const service = new TaskCommentService({
            database: { doc, runTransaction: callback => callback(transaction), batch: () => batch },
        })

        const result = await service.addComment({
            projectId: 'project-1',
            taskId: 'task-1',
            task: taskData,
            comment: 'Confidential update',
            actor: { uid: 'assistant-1', displayName: 'Anna' },
            fromAssistant: true,
        })

        const notified = batch.set.mock.calls
            .map(([ref]) => ref.path)
            .filter(path => path.startsWith('chatNotifications/'))
            .sort()
        expect(notified).toEqual([
            'chatNotifications/project-1/user-1/comment-1',
            'chatNotifications/project-1/user-2/comment-1',
        ])
        const push = batch.set.mock.calls.find(([ref]) => ref.path === 'pushNotifications/comment-1')[1]
        const email = batch.set.mock.calls.find(([ref]) => ref.path === 'emailNotifications/task-1')[1]
        expect(push.userIds.sort()).toEqual(['user-1', 'user-2'])
        expect(email.userIds.sort()).toEqual(['user-1', 'user-2'])
        expect(result.notifiedFollowers).toBe(2)
    })
})
