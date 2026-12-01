'use strict'

// AT-3189: onUpdateProject used to delete everything a removed member had created, whatever the
// dialog showed. It now keeps their content unless the removal explicitly and authorizedly asked.

jest.mock('firebase-admin', () => ({ firestore: () => ({}) }))
jest.mock('firebase-admin/firestore', () => ({ FieldValue: {} }))
jest.mock('../Payment/QuotaWarnings', () => ({ generateProjectWarnings: jest.fn() }))
jest.mock('../Firestore/generalFirestoreCloud', () => ({ getTemplateGuideIds: jest.fn() }))
jest.mock('../Tasks/tasksFirestoreCloud', () => ({ deleteTasksFromAssignee: jest.fn() }))
jest.mock('../Backlinks/backlinksHelper', () => ({ removeObjectFromBacklinks: jest.fn() }))
jest.mock('../Notes/notesFirestoreCloud', () => ({ deleteNote: jest.fn(), getNoteByParentId: jest.fn() }))
jest.mock('../Firestore/assistantsFirestore', () => ({ getGlobalAssistants: jest.fn() }))
jest.mock('../Chats/chatsFirestoreCloud', () => ({ deleteChat: jest.fn() }))
jest.mock('./projectsFirestore', () => ({ setProjectAssistant: jest.fn() }))
jest.mock('../Assistant/assistantHeartbeatSchedule', () => ({
    safelySyncHeartbeatSchedules: jest.fn(async () => {}),
    syncHeartbeatSchedulesForProject: jest.fn(),
}))
jest.mock('../Users/onKickUserFromProject', () => ({
    removeUserDataFromProject: jest.fn(async () => {}),
    revokeMemberAccessFromProject: jest.fn(async () => {}),
}))

const { removeUserDataFromProject, revokeMemberAccessFromProject } = require('../Users/onKickUserFromProject')
const { onUpdateProject } = require('./onUpdateProjectFunctions')

const before = { id: 'p', creatorId: 'creator', userIds: ['creator', 'actor', 'removed'] }
const removal = memberRemoval => ({ ...before, userIds: ['creator', 'actor'], memberRemoval })

beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(console, 'log').mockImplementation(() => {})
})

describe('onUpdateProject member removal', () => {
    it('keeps content by default and passes who removed the member', async () => {
        await onUpdateProject(
            'p',
            before,
            removal({ userId: 'removed', actorId: 'actor', deleteContent: false, requestedAt: 1 })
        )
        expect(removeUserDataFromProject).not.toHaveBeenCalled()
        expect(revokeMemberAccessFromProject).toHaveBeenCalledWith(
            'p',
            'removed',
            { actorId: 'actor', project: expect.objectContaining({ id: 'p', userIds: ['creator', 'actor'] }) },
            expect.anything()
        )
    })

    it('keeps content when an older client removes without a request', async () => {
        await onUpdateProject('p', before, { ...before, userIds: ['creator', 'actor'] })
        expect(removeUserDataFromProject).not.toHaveBeenCalled()
        expect(revokeMemberAccessFromProject).toHaveBeenCalledWith(
            'p',
            'removed',
            expect.objectContaining({ actorId: null }),
            expect.anything()
        )
    })

    it('deletes content only on an explicit request by the project creator', async () => {
        await onUpdateProject(
            'p',
            before,
            removal({ userId: 'removed', actorId: 'creator', deleteContent: true, requestedAt: 1 })
        )
        expect(removeUserDataFromProject).toHaveBeenCalledWith('p', 'removed', expect.anything(), expect.anything())
        expect(revokeMemberAccessFromProject).not.toHaveBeenCalled()
    })

    it('deletes content when the member leaving (or deleting the account) asks for it', async () => {
        await onUpdateProject(
            'p',
            before,
            removal({ userId: 'removed', actorId: 'removed', deleteContent: true, requestedAt: 1 })
        )
        expect(removeUserDataFromProject).toHaveBeenCalled()
    })

    it('does not delete when another member asks for deletion', async () => {
        await onUpdateProject(
            'p',
            before,
            removal({ userId: 'removed', actorId: 'actor', deleteContent: true, requestedAt: 1 })
        )
        expect(removeUserDataFromProject).not.toHaveBeenCalled()
        expect(revokeMemberAccessFromProject).toHaveBeenCalled()
    })

    it('leaves a removal made by removeProjectMemberSecondGen to its server operation', async () => {
        await onUpdateProject(
            'p',
            before,
            removal({
                userId: 'removed',
                actorId: 'creator',
                deleteContent: true,
                requestedAt: 1,
                operationId: 'op-12345678',
            })
        )
        expect(removeUserDataFromProject).not.toHaveBeenCalled()
        expect(revokeMemberAccessFromProject).not.toHaveBeenCalled()
    })

    it('still cleans up a later legacy removal when an old server request is left on the project', async () => {
        const serverRequest = {
            userId: 'gone',
            actorId: 'creator',
            deleteContent: false,
            requestedAt: 1,
            operationId: 'op-1',
        }
        await onUpdateProject(
            'p',
            { ...before, memberRemoval: serverRequest },
            { ...before, userIds: ['creator', 'actor'], memberRemoval: serverRequest }
        )
        expect(revokeMemberAccessFromProject).toHaveBeenCalledWith(
            'p',
            'removed',
            expect.objectContaining({ actorId: null }),
            expect.anything()
        )
    })
})
