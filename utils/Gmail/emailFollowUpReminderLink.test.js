import { canViewerOpenTask, readEmailFollowUpReminder, resolveEmailFollowUpReminder } from './emailFollowUpReminderLink'

const REFERENCE = { projectId: 'project-1', taskId: 'task-1' }
const OWNER = { uid: 'owner', isAnonymous: false }

describe('AT-3212 readEmailFollowUpReminder', () => {
    test('reads the reference the server stored', () => {
        expect(readEmailFollowUpReminder({ emailFollowUpReminder: { ...REFERENCE, extra: 1 } })).toEqual(REFERENCE)
    })

    test.each([
        ['an older comment without a reference', { commentText: 'Anna hat geantwortet. …' }],
        ['no comment', null],
        ['a list (ambiguous)', { emailFollowUpReminder: [REFERENCE, { projectId: 'p', taskId: 't2' }] }],
        ['a missing task id', { emailFollowUpReminder: { projectId: 'project-1' } }],
        ['an empty task id', { emailFollowUpReminder: { projectId: 'project-1', taskId: '' } }],
        ['a path in an id', { emailFollowUpReminder: { projectId: 'project-1', taskId: 'x/../y' } }],
        ['a string', { emailFollowUpReminder: 'project-1/task-1' }],
    ])('%s gives no reference', (_case, comment) => {
        expect(readEmailFollowUpReminder(comment)).toBeNull()
    })

    test('never infers a reference from the comment text', () => {
        expect(
            readEmailFollowUpReminder({
                commentText: 'Anna replied. The follow-up reminder for this email is cleared. /projects/p/tasks/t',
            })
        ).toBeNull()
    })
})

describe('AT-3212 canViewerOpenTask', () => {
    test.each([
        ['the owner of a private task', { userId: 'owner', isPublicFor: ['owner'] }, 'owner', true],
        ['a member of a project-public task', { userId: 'owner', isPublicFor: [0] }, 'other', true],
        ['a viewer the private task names', { userId: 'owner', isPublicFor: ['owner', 'other'] }, 'other', true],
        ['another member of a private task', { userId: 'owner', isPublicFor: ['owner'] }, 'other', false],
        ['a task without isPublicFor', { userId: 'owner' }, 'other', false],
        ['no task', null, 'owner', false],
    ])('%s: %s', (_case, task, viewerId, expected) => {
        expect(canViewerOpenTask(task, viewerId)).toBe(expected)
    })
})

describe('AT-3212 resolveEmailFollowUpReminder', () => {
    const resolve = (overrides = {}) =>
        resolveEmailFollowUpReminder({
            reference: REFERENCE,
            viewer: OWNER,
            isMember: true,
            loadTask: jest.fn(async () => ({ userId: 'owner', isPublicFor: ['owner'], done: true, inDone: true })),
            ...overrides,
        })

    test('a done reminder task still resolves: the link opens it', async () => {
        await expect(resolve()).resolves.toEqual(REFERENCE)
    })

    test('an open reminder task resolves', async () => {
        await expect(resolve({ loadTask: async () => ({ userId: 'owner', isPublicFor: [0] }) })).resolves.toEqual(
            REFERENCE
        )
    })

    test('a task that no longer resolves gives no link', async () => {
        await expect(resolve({ loadTask: async () => null })).resolves.toBeNull()
    })

    test('a denied or failed read gives no link', async () => {
        const error = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })
        await expect(
            resolve({
                loadTask: async () => {
                    throw error
                },
            })
        ).resolves.toBeNull()
    })

    test('a member who may not see the private task gets no link', async () => {
        await expect(resolve({ viewer: { uid: 'teammate', isAnonymous: false } })).resolves.toBeNull()
    })

    test('a non-member and an anonymous visitor never read the task', async () => {
        const loadTask = jest.fn()
        await expect(resolve({ isMember: false, loadTask })).resolves.toBeNull()
        await expect(resolve({ viewer: { uid: 'anon', isAnonymous: true }, loadTask })).resolves.toBeNull()
        expect(loadTask).not.toHaveBeenCalled()
    })

    test('no reference (older or ambiguous comment) gives no link and no read', async () => {
        const loadTask = jest.fn()
        await expect(resolve({ reference: null, loadTask })).resolves.toBeNull()
        expect(loadTask).not.toHaveBeenCalled()
    })
})
