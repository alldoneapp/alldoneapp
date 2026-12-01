'use strict'

// AT-3189 follow-up: removing a project member (optionally deleting their content) is one tracked
// server operation. Success is reported only after every cleanup step; pending, failure, retry,
// takeover of a crashed attempt and authorization are pinned here.

const { createFakeFirestore, fakeFieldValue } = require('../Tests/fakeFirestore')
const {
    OPERATIONS_COLLECTION,
    STEPS,
    LEASE_MS,
    MAX_AUTOMATIC_ATTEMPTS,
    ProjectMemberRemovalError,
    removeProjectMember,
    getProjectMemberRemovalStatus,
    resumeStalledOperations,
    isLastRealMember,
} = require('./projectMemberRemoval')

const P = 'project-1'
const CREATOR = 'creator'
const ACTOR = 'actor'
const REMOVED = 'removed'
const OUTSIDER = 'outsider'
const ADMIN = 'admin'
const OP = 'op-0000000001'
const NOW = 1_800_000_000_000

function seed(extra = {}) {
    return createFakeFirestore({
        'roles/administrator': { userId: ADMIN },
        [`projects/${P}`]: {
            creatorId: CREATOR,
            name: 'Shared',
            userIds: [CREATOR, ACTOR, REMOVED],
            usersData: { [REMOVED]: { x: 1 } },
            templateCreatorId: '',
            parentTemplateId: '',
        },
        [`projects/${REMOVED}-own`]: { creatorId: REMOVED, userIds: [REMOVED], created: 5, isTemplate: false },
        [`users/${REMOVED}`]: {
            projectIds: [P, `${REMOVED}-own`],
            archivedProjectIds: [],
            templateProjectIds: [],
            guideProjectIds: [],
            defaultProjectId: `${REMOVED}-own`,
            workflow: { [P]: { s1: { reviewerUid: CREATOR } } },
            workstreams: { [P]: ['ws@default'] },
            lastVisitBoard: { [P]: { [REMOVED]: 1 } },
        },
        [`users/${CREATOR}`]: {
            projectIds: [P],
            workflow: { [P]: { s1: { reviewerUid: REMOVED }, s2: { reviewerUid: ACTOR, addedById: REMOVED } } },
        },
        [`users/${ACTOR}`]: { projectIds: [P] },
        [`projectsWorkstreams/${P}/workstreams/ws@default`]: { userIds: [CREATOR, ACTOR, REMOVED] },
        ...extra,
    })
}

function makeDeps(overrides = {}) {
    let clock = NOW
    let lease = 0
    let projectIds = 0
    return {
        FieldValue: fakeFieldValue,
        now: () => clock,
        advance: ms => {
            clock += ms
        },
        newLeaseId: () => `lease-${++lease}`,
        newProjectId: () => `new-project-${++projectIds}`,
        isValidTimezone: zone => zone === 'Europe/Berlin',
        projectBuilders: () => require('../MCP/mcpWorkspaceSetupTools'),
        writeProjectCreatedFeed: jest.fn(async () => true),
        cleanupContent: jest.fn(async () => ({})),
        log: jest.fn(),
        ...overrides,
    }
}

const request = (extra = {}) => ({ projectId: P, userId: REMOVED, operationId: OP, ...extra })

async function expectRejection(promise, code, reason) {
    const error = await promise.then(
        () => null,
        e => e
    )
    expect(error).toBeInstanceOf(ProjectMemberRemovalError)
    expect(error).toMatchObject({ code, reason })
}

describe('removeProjectMember: remove only (default)', () => {
    it('revokes membership and completes only after every cleanup step', async () => {
        const db = seed()
        const deps = makeDeps()
        const view = await removeProjectMember(db, ACTOR, request(), deps)

        expect(view).toMatchObject({ status: 'completed', deleteContent: false, completedSteps: STEPS, error: null })
        const project = db.docs.get(`projects/${P}`)
        expect(project.userIds).toEqual([CREATOR, ACTOR])
        expect(project.usersData).toEqual({})
        expect(project.memberRemoval).toEqual({
            userId: REMOVED,
            actorId: ACTOR,
            deleteContent: false,
            requestedAt: NOW,
            operationId: OP,
        })

        // Content: the non-destructive path, with who removed the member and the project after removal.
        expect(deps.cleanupContent).toHaveBeenCalledTimes(1)
        expect(deps.cleanupContent).toHaveBeenCalledWith({
            projectId: P,
            userId: REMOVED,
            actorId: ACTOR,
            deleteContent: false,
            project: expect.objectContaining({ id: P, userIds: [CREATOR, ACTOR] }),
        })

        // The removed user's own document.
        const removed = db.docs.get(`users/${REMOVED}`)
        expect(removed.projectIds).toEqual([`${REMOVED}-own`])
        expect(removed.workflow).toEqual({})
        expect(removed.workstreams).toEqual({})
        expect(removed.defaultProjectId).toBe(`${REMOVED}-own`)

        // Workstreams and the other members' workflows.
        expect(db.docs.get(`projectsWorkstreams/${P}/workstreams/ws@default`).userIds).toEqual([CREATOR, ACTOR])
        expect(db.docs.get(`users/${CREATOR}`).workflow[P]).toEqual({ s2: { reviewerUid: ACTOR, addedById: '' } })

        // Reloads for everybody who had the project, not for the caller whose dialog reports success.
        expect(db.docs.get(`userForceReloads/${REMOVED}`)).toEqual({ reload: true, projectId: P })
        expect(db.docs.get(`userForceReloads/${CREATOR}`)).toEqual({ reload: true, projectId: P })
        expect(db.docs.has(`userForceReloads/${ACTOR}`)).toBe(false)

        expect(db.docs.get(`${OPERATIONS_COLLECTION}/${OP}`)).toMatchObject({
            status: 'completed',
            actorId: ACTOR,
            attempts: 1,
            leaseId: null,
            completedAt: NOW,
        })
    })

    it('runs the content step after membership is gone and before reporting completion', async () => {
        const db = seed()
        const seen = []
        const deps = makeDeps({
            cleanupContent: jest.fn(async () => {
                seen.push({
                    members: db.docs.get(`projects/${P}`).userIds,
                    status: db.docs.get(`${OPERATIONS_COLLECTION}/${OP}`).status,
                })
            }),
        })
        await removeProjectMember(db, ACTOR, request(), deps)
        expect(seen).toEqual([{ members: [CREATOR, ACTOR], status: 'running' }])
    })

    it('treats an absent deleteContent as remove-only and never deletes', async () => {
        const db = seed()
        const deps = makeDeps()
        await removeProjectMember(db, CREATOR, request({ deleteContent: false, confirmDeletion: true }), deps)
        expect(deps.cleanupContent).toHaveBeenCalledWith(expect.objectContaining({ deleteContent: false }))
    })
})

describe('removeProjectMember: explicit content deletion', () => {
    it('deletes content for the project creator with confirmation', async () => {
        const db = seed()
        const deps = makeDeps()
        const view = await removeProjectMember(
            db,
            CREATOR,
            request({ deleteContent: true, confirmDeletion: true }),
            deps
        )
        expect(view).toMatchObject({ status: 'completed', deleteContent: true })
        expect(deps.cleanupContent).toHaveBeenCalledWith(expect.objectContaining({ deleteContent: true }))
        expect(db.docs.get(`projects/${P}`).memberRemoval).toMatchObject({ actorId: CREATOR, deleteContent: true })
    })

    it('lets a member leaving delete their own content, and reloads nobody else first', async () => {
        const db = seed()
        const deps = makeDeps()
        await removeProjectMember(db, REMOVED, request({ deleteContent: true, confirmDeletion: true }), deps)
        expect(deps.cleanupContent).toHaveBeenCalledWith(
            expect.objectContaining({ actorId: REMOVED, deleteContent: true })
        )
        expect(db.docs.has(`userForceReloads/${REMOVED}`)).toBe(false)
        expect(db.docs.get(`userForceReloads/${ACTOR}`)).toEqual({ reload: true, projectId: P })
    })

    it('refuses deletion by another member and changes nothing', async () => {
        const db = seed()
        const deps = makeDeps()
        await expectRejection(
            removeProjectMember(db, ACTOR, request({ deleteContent: true, confirmDeletion: true }), deps),
            'permission-denied',
            'delete_not_allowed'
        )
        expect(db.docs.get(`projects/${P}`).userIds).toEqual([CREATOR, ACTOR, REMOVED])
        expect(db.docs.has(`${OPERATIONS_COLLECTION}/${OP}`)).toBe(false)
        expect(deps.cleanupContent).not.toHaveBeenCalled()
    })

    it('refuses deletion without the explicit confirmation', async () => {
        const db = seed()
        await expectRejection(
            removeProjectMember(db, CREATOR, request({ deleteContent: true }), makeDeps()),
            'invalid-argument',
            'confirmation_required'
        )
        expect(db.docs.get(`projects/${P}`).userIds).toContain(REMOVED)
    })

    it('refuses a non-boolean deleteContent', async () => {
        await expectRejection(
            removeProjectMember(seed(), CREATOR, request({ deleteContent: 'true', confirmDeletion: true }), makeDeps()),
            'invalid-argument',
            'invalid_request'
        )
    })
})

describe('removeProjectMember: authorization and preconditions', () => {
    it('requires a signed-in caller who is a member of the project', async () => {
        await expectRejection(
            removeProjectMember(seed(), '', request(), makeDeps()),
            'unauthenticated',
            'unauthenticated'
        )
        const db = seed()
        await expectRejection(
            removeProjectMember(db, OUTSIDER, request(), makeDeps()),
            'permission-denied',
            'not_a_member'
        )
        expect(db.docs.get(`projects/${P}`).userIds).toContain(REMOVED)
    })

    it('reports a member who is already gone instead of pretending success', async () => {
        const db = seed()
        await removeProjectMember(db, ACTOR, request(), makeDeps())
        await expectRejection(
            removeProjectMember(db, CREATOR, request({ operationId: 'op-0000000002' }), makeDeps()),
            'failed-precondition',
            'already_removed'
        )
    })

    it('refuses to remove the last member (the client deletes the project instead)', async () => {
        const db = seed({ [`projects/${P}`]: { creatorId: REMOVED, userIds: [REMOVED] } })
        await expectRejection(
            removeProjectMember(db, REMOVED, request(), makeDeps()),
            'failed-precondition',
            'last_member'
        )
    })

    it('refuses an unknown project and invalid ids', async () => {
        await expectRejection(
            removeProjectMember(seed(), ACTOR, request({ projectId: 'missing' }), makeDeps()),
            'not-found',
            'project_not_found'
        )
        await expectRejection(
            removeProjectMember(seed(), ACTOR, request({ operationId: 'short' }), makeDeps()),
            'invalid-argument',
            'invalid_request'
        )
        await expectRejection(
            removeProjectMember(seed(), ACTOR, request({ projectId: 'a/b' }), makeDeps()),
            'invalid-argument',
            'invalid_request'
        )
    })

    it('does not let an operation id be reused for another request or by another caller', async () => {
        const db = seed()
        await removeProjectMember(db, ACTOR, request(), makeDeps())
        await expectRejection(
            removeProjectMember(db, CREATOR, request(), makeDeps()),
            'already-exists',
            'operation_mismatch'
        )
        await expectRejection(
            removeProjectMember(db, ACTOR, request({ deleteContent: true, confirmDeletion: true }), makeDeps()),
            'already-exists',
            'operation_mismatch'
        )
    })

    it('hands a template to the administrator when its creator is removed', async () => {
        const db = seed()
        db.docs.get(`projects/${P}`).templateCreatorId = REMOVED
        await removeProjectMember(db, ACTOR, request(), makeDeps())
        expect(db.docs.get(`projects/${P}`).templateCreatorId).toBe(ADMIN)
    })

    it('ignores the template creator and administrator when deciding the last member of a guide', () => {
        const guide = { parentTemplateId: 't', creatorId: 'author', userIds: ['author', ADMIN, 'student'] }
        expect(isLastRealMember(guide, 'student', ADMIN)).toBe(true)
        expect(isLastRealMember({ ...guide, userIds: [...guide.userIds, 'other'] }, 'student', ADMIN)).toBe(false)
        expect(isLastRealMember({ userIds: ['a', 'b'] }, 'a')).toBe(false)
    })
})

describe('removeProjectMember: idempotency, pending, failure and retry', () => {
    it('returns the finished operation again without repeating any cleanup', async () => {
        const db = seed()
        const deps = makeDeps()
        await removeProjectMember(db, ACTOR, request(), deps)
        const writes = db.writes.length
        const again = await removeProjectMember(db, ACTOR, request(), deps)
        expect(again.status).toBe('completed')
        expect(deps.cleanupContent).toHaveBeenCalledTimes(1)
        expect(db.writes.length).toBe(writes)
    })

    it('reports a live attempt as running and does not start a second one', async () => {
        const db = seed({
            [`${OPERATIONS_COLLECTION}/${OP}`]: {
                operationId: OP,
                projectId: P,
                userId: REMOVED,
                actorId: ACTOR,
                deleteContent: false,
                status: 'running',
                leaseId: 'other',
                leaseExpiresAt: NOW + 60_000,
                attempts: 1,
                completedSteps: ['memberProfile'],
            },
        })
        const deps = makeDeps()
        const view = await removeProjectMember(db, ACTOR, request(), deps)
        expect(view).toMatchObject({ status: 'running', completedSteps: ['memberProfile'], error: null })
        expect(deps.cleanupContent).not.toHaveBeenCalled()
    })

    it('reports a failed cleanup as a retryable failure, and a retry finishes it without redoing steps', async () => {
        const db = seed()
        const failing = makeDeps({
            cleanupContent: jest.fn(async () => {
                throw new Error('deadline exceeded')
            }),
        })
        const failed = await removeProjectMember(db, ACTOR, request(), failing)
        expect(failed).toMatchObject({
            status: 'failed',
            retryable: true,
            error: { reason: 'cleanup_failed' },
            completedSteps: ['memberProfile', 'workstreams', 'memberWorkflows'],
        })
        // The membership is gone either way; the failure is about the cleanup.
        expect(db.docs.get(`projects/${P}`).userIds).toEqual([CREATOR, ACTOR])
        expect(db.docs.get(`${OPERATIONS_COLLECTION}/${OP}`)).toMatchObject({
            status: 'failed',
            errorMessage: 'deadline exceeded',
            leaseId: null,
        })

        const userWritesBefore = db.writes.filter(w => w.path === `users/${REMOVED}`).length
        const retry = makeDeps()
        const done = await removeProjectMember(db, ACTOR, request(), retry)
        expect(done).toMatchObject({ status: 'completed', attempts: 2 })
        expect(retry.cleanupContent).toHaveBeenCalledTimes(1)
        expect(db.writes.filter(w => w.path === `users/${REMOVED}`).length).toBe(userWritesBefore)
    })

    it('takes over an attempt whose lease ran out (crash or timeout) and completes it', async () => {
        const db = seed()
        const deps = makeDeps({
            cleanupContent: jest.fn(async () => {
                throw new Error('instance died')
            }),
        })
        await removeProjectMember(db, ACTOR, request(), deps)
        // Simulate a crash: the attempt never released its lease.
        Object.assign(db.docs.get(`${OPERATIONS_COLLECTION}/${OP}`), {
            status: 'running',
            leaseId: 'crashed',
            leaseExpiresAt: NOW + 1000,
        })
        const early = makeDeps()
        expect((await removeProjectMember(db, ACTOR, request(), early)).status).toBe('running')
        expect(early.cleanupContent).not.toHaveBeenCalled()

        const late = makeDeps({ now: () => NOW + LEASE_MS + 5000 })
        expect((await removeProjectMember(db, ACTOR, request(), late)).status).toBe('completed')
        expect(late.cleanupContent).toHaveBeenCalledTimes(1)
    })

    it('stops a stale attempt from marking the operation done after another attempt took over', async () => {
        const db = seed()
        let takeover
        const deps = makeDeps({
            cleanupContent: jest.fn(async () => {
                // Another invocation took the lease while this one was still working.
                db.docs.get(`${OPERATIONS_COLLECTION}/${OP}`).leaseId = 'newer'
                takeover = true
            }),
        })
        const view = await removeProjectMember(db, ACTOR, request(), deps)
        expect(takeover).toBe(true)
        expect(view.status).toBe('running')
        expect(db.docs.get(`${OPERATIONS_COLLECTION}/${OP}`)).toMatchObject({ status: 'running', leaseId: 'newer' })
    })
})

describe('removed member’s default project', () => {
    it('picks their oldest own active project when the default was this project', async () => {
        const db = seed({
            [`projects/older-own`]: { creatorId: REMOVED, userIds: [REMOVED], created: 1, isTemplate: false },
            [`projects/foreign`]: { creatorId: CREATOR, userIds: [CREATOR, REMOVED], created: 0 },
        })
        Object.assign(db.docs.get(`users/${REMOVED}`), {
            projectIds: [P, `${REMOVED}-own`, 'older-own', 'foreign'],
            defaultProjectId: P,
        })
        await removeProjectMember(db, ACTOR, request(), makeDeps())
        expect(db.docs.get(`users/${REMOVED}`).defaultProjectId).toBe('older-own')
    })

    it('creates their default projects when this was their only active project, once', async () => {
        const db = seed()
        Object.assign(db.docs.get(`users/${REMOVED}`), {
            projectIds: [P, 'archived'],
            archivedProjectIds: ['archived'],
            defaultProjectId: P,
            preferredTimezone: 'Europe/Berlin',
        })
        const deps = makeDeps({
            cleanupContent: jest.fn(async () => {
                throw new Error('later step failed')
            }),
        })
        await removeProjectMember(db, ACTOR, request(), deps)

        const privateLife = db.docs.get('projects/new-project-1')
        const work = db.docs.get('projects/new-project-2')
        expect(privateLife).toMatchObject({ name: 'Private life', creatorId: REMOVED, userIds: [REMOVED] })
        expect(work).toMatchObject({ name: 'Work', creatorId: REMOVED, userIds: [REMOVED] })
        expect(privateLife.createdVia).toBeUndefined()
        expect(db.docs.get('projectsWorkstreams/new-project-1/workstreams/ws@default').userIds).toEqual([REMOVED])
        const user = db.docs.get(`users/${REMOVED}`)
        expect(user.projectIds).toEqual(['archived', 'new-project-1', 'new-project-2'])
        expect(user.defaultProjectId).toBe('new-project-1')
        expect(deps.writeProjectCreatedFeed).toHaveBeenCalledTimes(2)

        // A retry neither creates a second pair nor touches them again.
        const retry = makeDeps()
        expect((await removeProjectMember(db, ACTOR, request(), retry)).status).toBe('completed')
        expect([...db.docs.keys()].filter(key => /^projects\/new-project-\d+$/.test(key))).toEqual([
            'projects/new-project-1',
            'projects/new-project-2',
        ])
        expect(retry.writeProjectCreatedFeed).not.toHaveBeenCalled()
    })

    it('creates the projects even when a crash hit between reserving them and creating them', async () => {
        const db = seed()
        Object.assign(db.docs.get(`users/${REMOVED}`), { projectIds: [P], defaultProjectId: P })
        let calls = 0
        const crashing = makeDeps({
            projectBuilders: () => {
                calls += 1
                throw new Error('crash after the user update')
            },
        })
        expect((await removeProjectMember(db, ACTOR, request(), crashing)).status).toBe('failed')
        expect(calls).toBe(1)
        expect(db.docs.get(`users/${REMOVED}`).projectIds).toEqual([])

        await removeProjectMember(db, ACTOR, request(), makeDeps())
        expect(db.docs.get(`users/${REMOVED}`)).toMatchObject({
            projectIds: ['new-project-1', 'new-project-2'],
            defaultProjectId: 'new-project-1',
        })
    })
})

describe('getProjectMemberRemovalStatus', () => {
    it('shows the operation to its caller only, and flags a stalled attempt', async () => {
        const db = seed({
            [`${OPERATIONS_COLLECTION}/${OP}`]: {
                projectId: P,
                userId: REMOVED,
                actorId: ACTOR,
                status: 'running',
                leaseExpiresAt: 1,
                attempts: 1,
                completedSteps: [],
            },
        })
        expect(await getProjectMemberRemovalStatus(db, ACTOR, { operationId: OP })).toMatchObject({
            status: 'running',
            stalled: true,
        })
        await expectRejection(
            getProjectMemberRemovalStatus(db, CREATOR, { operationId: OP }),
            'not-found',
            'operation_not_found'
        )
        await expectRejection(
            getProjectMemberRemovalStatus(db, ACTOR, { operationId: 'op-missing-1' }),
            'not-found',
            'operation_not_found'
        )
    })
})

describe('resumeStalledOperations', () => {
    it('finishes failed and crashed operations nobody waits for, up to the attempt limit', async () => {
        const db = seed()
        await removeProjectMember(
            db,
            ACTOR,
            request(),
            makeDeps({
                cleanupContent: jest.fn(async () => {
                    throw new Error('boom')
                }),
            })
        )
        db.docs.set(`${OPERATIONS_COLLECTION}/op-exhausted-1`, {
            ...db.docs.get(`${OPERATIONS_COLLECTION}/${OP}`),
            operationId: 'op-exhausted-1',
            attempts: MAX_AUTOMATIC_ATTEMPTS,
        })
        db.docs.set(`${OPERATIONS_COLLECTION}/op-live-0001`, {
            ...db.docs.get(`${OPERATIONS_COLLECTION}/${OP}`),
            operationId: 'op-live-0001',
            status: 'running',
            leaseExpiresAt: NOW + 60_000,
        })

        const deps = makeDeps()
        const result = await resumeStalledOperations(db, deps)
        expect(result.resumed).toEqual([{ operationId: OP, status: 'completed' }])
        expect(deps.cleanupContent).toHaveBeenCalledTimes(1)
        expect(db.docs.get(`${OPERATIONS_COLLECTION}/op-exhausted-1`).status).toBe('failed')
    })
})
