'use strict'

// AT-3189: "Remove from project" revokes what membership granted and keeps the member's
// contributions. Private items stay private: nothing is made visible to anyone new.

const { createFakeFirestore, fakeFieldValue } = require('../Tests/fakeFirestore')
const {
    revokeProjectMemberAccess,
    isPrivateToRemovedMember,
    resolveAssigneeTarget,
} = require('./revokeProjectMemberAccess')

const P = 'project-1'
const CREATOR = 'creator'
const ACTOR = 'actor'
const REMOVED = 'removed'
const TEAMMATE = 'teammate'
const NOW = 1_800_000_000_000

const project = { id: P, creatorId: CREATOR, userIds: [CREATOR, ACTOR, TEAMMATE] }

const task = (id, data) => [`items/${P}/tasks/${id}`, { creatorId: REMOVED, done: false, inDone: false, ...data }]
const goal = (id, data) => [`goals/${P}/items/${id}`, { creatorId: REMOVED, progress: 20, ...data }]

function seed() {
    return createFakeFirestore(
        Object.fromEntries([
            task('open-public', {
                userId: REMOVED,
                userIds: [REMOVED],
                stepHistory: [-1],
                currentReviewerId: REMOVED,
                estimations: { [-1]: 3 },
                isPublicFor: [0, REMOVED],
                lastEditorId: REMOVED,
                suggestedBy: REMOVED,
            }),
            task('done-public', {
                userId: REMOVED,
                userIds: [REMOVED],
                done: true,
                inDone: true,
                completed: 123,
                currentReviewerId: -2,
                isPublicFor: [0, REMOVED],
            }),
            task('private-only', { userId: REMOVED, userIds: [REMOVED], isPublicFor: [REMOVED] }),
            task('private-with-assistant', {
                userId: REMOVED,
                userIds: [REMOVED],
                isPublicFor: [REMOVED, 'assistant-1'],
            }),
            task('shared-with-teammate', { userId: REMOVED, userIds: [REMOVED], isPublicFor: [REMOVED, TEAMMATE] }),
            task('shared-with-actor', { userId: REMOVED, userIds: [REMOVED], isPublicFor: [REMOVED, ACTOR] }),
            task('workflow-review', {
                creatorId: TEAMMATE,
                userId: TEAMMATE,
                userIds: [TEAMMATE, REMOVED],
                stepHistory: [-1, 'step-1'],
                currentReviewerId: REMOVED,
                estimations: { [-1]: 2, 'step-1': 1 },
                isPublicFor: [0],
            }),
            task('observed', {
                creatorId: TEAMMATE,
                userId: TEAMMATE,
                userIds: [TEAMMATE],
                observersIds: [REMOVED, ACTOR],
                dueDateByObserversIds: { [REMOVED]: 1, [ACTOR]: 2 },
                isPublicFor: [0],
            }),
            task('created-for-teammate', { userId: TEAMMATE, userIds: [TEAMMATE], isPublicFor: [0, TEAMMATE] }),
            task('private-parent', {
                userId: REMOVED,
                userIds: [REMOVED],
                isPublicFor: [REMOVED],
                subtaskIds: ['shared-subtask'],
            }),
            task('shared-subtask', {
                creatorId: TEAMMATE,
                userId: TEAMMATE,
                userIds: [TEAMMATE],
                parentId: 'private-parent',
                isSubtask: true,
                isPublicFor: [REMOVED, TEAMMATE],
            }),
            goal('open-sole', {
                assigneesIds: [REMOVED],
                assigneesCapacity: { [REMOVED]: 'CAPACITY_M' },
                isPublicFor: [0],
            }),
            goal('open-shared', { assigneesIds: [REMOVED, TEAMMATE], isPublicFor: [0] }),
            goal('open-hidden-from-actor', { assigneesIds: [REMOVED], isPublicFor: [REMOVED, TEAMMATE] }),
            goal('done', { assigneesIds: [REMOVED], progress: 100, isPublicFor: [0] }),
            goal('dynamic-done', {
                assigneesIds: [REMOVED],
                progress: 'DYNAMIC_PERCENT',
                dynamicProgress: 100,
                isPublicFor: [0],
            }),
            goal('private', { assigneesIds: [REMOVED], isPublicFor: [REMOVED] }),
            [
                `noteItems/${P}/notes/public`,
                {
                    creatorId: REMOVED,
                    lastEditorId: REMOVED,
                    isPublicFor: [0, REMOVED],
                    followersIds: [REMOVED, TEAMMATE],
                    isVisibleInFollowedFor: [REMOVED, TEAMMATE],
                },
            ],
            [`noteItems/${P}/notes/private`, { creatorId: REMOVED, isPublicFor: [REMOVED] }],
            [
                `chatObjects/${P}/chats/public`,
                { creatorId: REMOVED, isPublicFor: [0], members: [REMOVED, TEAMMATE], usersFollowing: [REMOVED] },
            ],
            [`chatObjects/${P}/chats/private`, { creatorId: REMOVED, isPublicFor: [REMOVED] }],
            [`projectsContacts/${P}/contacts/public`, { recorderUserId: REMOVED, isPublicFor: [0, REMOVED] }],
            [`projectsContacts/${P}/contacts/private`, { recorderUserId: REMOVED, isPublicFor: [REMOVED] }],
            [`skills/${P}/items/private`, { userId: REMOVED, isPublicFor: [REMOVED] }],
            [`assistants/${P}/items/assistant-1`, { creatorId: REMOVED, lastEditorId: REMOVED }],
            [`chatComments/${P}/tasks/created-for-teammate/comments/c1`, { creatorId: REMOVED, commentText: 'hi' }],
        ])
    )
}

const doc = (db, path) => db.docs.get(path)
const run = (db, overrides = {}) =>
    revokeProjectMemberAccess({
        db,
        FieldValue: fakeFieldValue,
        projectId: P,
        userId: REMOVED,
        actorId: ACTOR,
        project,
        now: NOW,
        ...overrides,
    })

describe('revokeProjectMemberAccess (AT-3189 remove only)', () => {
    it('keeps shared contributions and their attribution', async () => {
        const db = seed()
        await run(db)

        expect(doc(db, `items/${P}/tasks/created-for-teammate`)).toMatchObject({ creatorId: REMOVED, userId: TEAMMATE })
        expect(doc(db, `items/${P}/tasks/open-public`)).toMatchObject({
            creatorId: REMOVED,
            lastEditorId: REMOVED,
            suggestedBy: REMOVED,
        })
        expect(doc(db, `noteItems/${P}/notes/public`)).toMatchObject({ creatorId: REMOVED, lastEditorId: REMOVED })
        expect(doc(db, `chatObjects/${P}/chats/public`)).toMatchObject({ creatorId: REMOVED })
        expect(doc(db, `projectsContacts/${P}/contacts/public`)).toMatchObject({ recorderUserId: REMOVED })
        expect(doc(db, `assistants/${P}/items/assistant-1`)).toEqual({ creatorId: REMOVED, lastEditorId: REMOVED })
        expect(doc(db, `chatComments/${P}/tasks/created-for-teammate/comments/c1`)).toEqual({
            creatorId: REMOVED,
            commentText: 'hi',
        })
    })

    it('leaves done tasks and completed goals exactly as they were', async () => {
        const db = seed()
        const before = [
            'items/' + P + '/tasks/done-public',
            `goals/${P}/items/done`,
            `goals/${P}/items/dynamic-done`,
        ].map(path => [path, JSON.parse(JSON.stringify(doc(db, path)))])
        await run(db)
        before.forEach(([path, data]) => expect(doc(db, path)).toEqual(data))
    })

    it('reassigns open, visible assignments to the member who removed them', async () => {
        const db = seed()
        const result = await run(db)

        expect(doc(db, `items/${P}/tasks/open-public`)).toMatchObject({
            userId: ACTOR,
            userIds: [ACTOR],
            stepHistory: [-1],
            currentReviewerId: ACTOR,
            estimations: { [-1]: 3 },
            completed: null,
            isPublicFor: [0, REMOVED],
        })
        expect(doc(db, `items/${P}/tasks/shared-with-actor`)).toMatchObject({ userId: ACTOR })
        expect(doc(db, `goals/${P}/items/open-sole`)).toMatchObject({
            assigneesIds: [ACTOR],
            assigneesCapacity: { [ACTOR]: 'CAPACITY_NONE' },
            assigneesReminderDate: { [ACTOR]: NOW },
        })
        expect(doc(db, `goals/${P}/items/open-sole`).assigneesCapacity[REMOVED]).toBeUndefined()
        expect(doc(db, `goals/${P}/items/open-shared`).assigneesIds).toEqual([TEAMMATE])
        expect(result.targetId).toBe(ACTOR)
        expect(result.tasks.reassigned.sort()).toEqual(['open-public', 'shared-with-actor'])
    })

    it('never shows a private item to someone new: an item the remover cannot see keeps its assignee', async () => {
        const db = seed()
        const visibility = new Map(
            [...db.docs.entries()]
                .filter(([, data]) => data.isPublicFor)
                .map(([path, data]) => [path, data.isPublicFor])
        )
        const result = await run(db)

        expect(doc(db, `items/${P}/tasks/shared-with-teammate`)).toMatchObject({
            userId: REMOVED,
            isPublicFor: [REMOVED, TEAMMATE],
        })
        expect(doc(db, `goals/${P}/items/open-hidden-from-actor`).assigneesIds).toEqual([REMOVED])
        expect(result.tasks.keptAssigned).toEqual(['shared-with-teammate'])
        expect(result.goals.keptAssigned).toEqual(['open-hidden-from-actor'])
        // Every surviving document keeps exactly the visibility it had.
        visibility.forEach((isPublicFor, path) => {
            if (db.docs.has(path)) expect([path, doc(db, path).isPublicFor]).toEqual([path, isPublicFor])
        })
    })

    it('deletes items only the removed member could see, and keeps a subtask others can see', async () => {
        const db = seed()
        const result = await run(db)

        for (const path of [
            `items/${P}/tasks/private-only`,
            `items/${P}/tasks/private-with-assistant`,
            `items/${P}/tasks/private-parent`,
            `goals/${P}/items/private`,
            `noteItems/${P}/notes/private`,
            `chatObjects/${P}/chats/private`,
            `projectsContacts/${P}/contacts/private`,
            `skills/${P}/items/private`,
        ]) {
            expect([path, db.docs.has(path)]).toEqual([path, false])
        }
        // Detached before the parent's delete trigger could take it along; visibility unchanged.
        expect(doc(db, `items/${P}/tasks/shared-subtask`)).toMatchObject({
            parentId: null,
            isSubtask: false,
            isPublicFor: [REMOVED, TEAMMATE],
        })
        const parentUpdate = db.writes.find(w => w.type === 'update' && w.path === `items/${P}/tasks/private-parent`)
        expect(parentUpdate.data).toEqual({ subtaskIds: [] })
        expect(result.tasks.deleted.sort()).toEqual(['private-only', 'private-parent', 'private-with-assistant'])
    })

    it('revokes membership-derived roles: workflow steps, observer, follower and chat entries', async () => {
        const db = seed()
        await run(db)

        const workflow = doc(db, `items/${P}/tasks/workflow-review`)
        expect(workflow).toMatchObject({ userIds: [TEAMMATE], stepHistory: [-1], currentReviewerId: TEAMMATE })
        expect(workflow.estimations).toEqual({ [-1]: 2 })
        expect(doc(db, `items/${P}/tasks/observed`)).toMatchObject({
            observersIds: [ACTOR],
            dueDateByObserversIds: { [ACTOR]: 2 },
        })
        expect(doc(db, `noteItems/${P}/notes/public`)).toMatchObject({
            followersIds: [TEAMMATE],
            isVisibleInFollowedFor: [TEAMMATE],
        })
        expect(doc(db, `chatObjects/${P}/chats/public`)).toMatchObject({ members: [TEAMMATE], usersFollowing: [] })
    })

    it('hands open assignments to the project creator when the member leaves on their own', async () => {
        const db = seed()
        const result = await run(db, { actorId: REMOVED })
        expect(result.targetId).toBe(CREATOR)
        expect(doc(db, `items/${P}/tasks/open-public`).userId).toBe(CREATOR)
        // The creator cannot see this one, so it stays with the former member.
        expect(doc(db, `items/${P}/tasks/shared-with-actor`).userId).toBe(REMOVED)
    })
})

describe('helpers', () => {
    it('treats an item as private only when no remaining member and no public marker is listed', () => {
        const members = [CREATOR, ACTOR]
        expect(isPrivateToRemovedMember({ isPublicFor: [REMOVED] }, REMOVED, members)).toBe(true)
        expect(isPrivateToRemovedMember({ isPublicFor: [REMOVED, 'former'] }, REMOVED, members)).toBe(true)
        expect(isPrivateToRemovedMember({ isPublicFor: [REMOVED, ACTOR] }, REMOVED, members)).toBe(false)
        expect(isPrivateToRemovedMember({ isPublicFor: [0, REMOVED] }, REMOVED, members)).toBe(false)
        expect(isPrivateToRemovedMember({ isPublicFor: ['0', REMOVED] }, REMOVED, members)).toBe(false)
        expect(isPrivateToRemovedMember({ isPublicFor: [ACTOR] }, REMOVED, members)).toBe(false)
        expect(isPrivateToRemovedMember({}, REMOVED, members)).toBe(false)
    })

    it('targets the remover, else the project creator, else nobody', () => {
        expect(resolveAssigneeTarget({ actorId: ACTOR, userId: REMOVED, project })).toBe(ACTOR)
        expect(resolveAssigneeTarget({ actorId: null, userId: REMOVED, project })).toBe(CREATOR)
        expect(resolveAssigneeTarget({ actorId: 'outsider', userId: REMOVED, project })).toBe(CREATOR)
        expect(
            resolveAssigneeTarget({
                actorId: CREATOR,
                userId: CREATOR,
                project: { creatorId: CREATOR, userIds: [ACTOR] },
            })
        ).toBeNull()
    })
})
