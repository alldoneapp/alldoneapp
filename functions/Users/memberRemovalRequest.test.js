'use strict'

// AT-3189: only an explicit request, written with the removal by the member themselves or the
// project creator, deletes a removed member's content. Everything else keeps it.

const {
    attachMemberRemoval,
    buildMemberRemovalRequest,
    canDeleteMemberContent,
    resolveMemberRemoval,
} = require('./memberRemovalRequest')
const { mapProjectData } = require('../Utils/MapDataFuncions')

const oldProject = { creatorId: 'creator', userIds: ['creator', 'actor', 'removed'] }
const after = memberRemoval => ({ ...oldProject, userIds: ['creator', 'actor'], memberRemoval })
const request = (actorId, deleteContent, extra = {}) => ({
    userId: 'removed',
    actorId,
    deleteContent,
    requestedAt: 5,
    ...extra,
})

describe('resolveMemberRemoval', () => {
    it('keeps content when the removal carries no request (older clients, other paths)', () => {
        expect(resolveMemberRemoval(oldProject, after(undefined), 'removed')).toEqual({
            deleteContent: false,
            actorId: null,
            reason: 'no_request',
        })
    })

    it('keeps content for a plain remove and remembers who removed', () => {
        expect(resolveMemberRemoval(oldProject, after(request('actor', false)), 'removed')).toEqual({
            deleteContent: false,
            actorId: 'actor',
            reason: 'remove_only',
        })
    })

    it('deletes content when the project creator explicitly asks', () => {
        expect(resolveMemberRemoval(oldProject, after(request('creator', true)), 'removed')).toMatchObject({
            deleteContent: true,
            actorId: 'creator',
        })
    })

    it('deletes content when the member leaving asks for it', () => {
        expect(resolveMemberRemoval(oldProject, after(request('removed', true)), 'removed')).toMatchObject({
            deleteContent: true,
            actorId: 'removed',
        })
    })

    it('refuses deletion requested by a member who is neither the creator nor the removed member', () => {
        expect(resolveMemberRemoval(oldProject, after(request('actor', true)), 'removed')).toEqual({
            deleteContent: false,
            actorId: 'actor',
            reason: 'delete_not_allowed',
        })
    })

    it('refuses an actor who was not a member before the write', () => {
        expect(resolveMemberRemoval(oldProject, after(request('outsider', true)), 'removed')).toMatchObject({
            deleteContent: false,
            actorId: null,
            reason: 'actor_not_member',
        })
    })

    it('ignores a request left over from an earlier removal', () => {
        const stale = request('creator', true)
        expect(resolveMemberRemoval({ ...oldProject, memberRemoval: stale }, after(stale), 'removed')).toMatchObject({
            deleteContent: false,
            reason: 'stale_request',
        })
    })

    it('ignores a request that names another user', () => {
        expect(
            resolveMemberRemoval(oldProject, after(request('creator', true, { userId: 'actor' })), 'removed')
        ).toMatchObject({ deleteContent: false, reason: 'other_user' })
    })

    it('accepts only a literal true', () => {
        expect(resolveMemberRemoval(oldProject, after(request('creator', 'true')), 'removed').deleteContent).toBe(false)
        expect(resolveMemberRemoval(oldProject, after(request('creator', 1)), 'removed').deleteContent).toBe(false)
    })
})

describe('canDeleteMemberContent / buildMemberRemovalRequest', () => {
    it('allows the member themselves and the project creator only', () => {
        expect(canDeleteMemberContent(oldProject, 'removed', 'removed')).toBe(true)
        expect(canDeleteMemberContent(oldProject, 'creator', 'removed')).toBe(true)
        expect(canDeleteMemberContent(oldProject, 'actor', 'removed')).toBe(false)
        expect(canDeleteMemberContent({}, 'actor', 'removed')).toBe(false)
    })

    it('builds a remove-only request unless deletion is literally true', () => {
        expect(buildMemberRemovalRequest({ userId: 'u', actorId: 'a', requestedAt: 1 })).toEqual({
            userId: 'u',
            actorId: 'a',
            deleteContent: false,
            requestedAt: 1,
        })
        expect(
            buildMemberRemovalRequest({ userId: 'u', actorId: 'u', deleteContent: true, requestedAt: 1 })
        ).toMatchObject({ deleteContent: true })
    })
})

describe('attachMemberRemoval (onUpdateProjectSecondGen mapping)', () => {
    it('keeps the request that mapProjectData drops, so a destructive request reaches the trigger', () => {
        const raw = { creatorId: 'creator', userIds: ['creator', 'actor'], memberRemoval: request('creator', true) }
        expect(mapProjectData('p', raw).memberRemoval).toBeUndefined()
        const mapped = attachMemberRemoval(mapProjectData('p', raw), raw)
        expect(mapped.memberRemoval).toEqual(request('creator', true))
        expect(
            resolveMemberRemoval(attachMemberRemoval(mapProjectData('p', oldProject), oldProject), mapped, 'removed')
        ).toMatchObject({ deleteContent: true, actorId: 'creator', reason: 'delete_requested' })
    })

    it('adds nothing when there is no request', () => {
        const mapped = mapProjectData('p', oldProject)
        expect(attachMemberRemoval(mapped, oldProject)).toBe(mapped)
    })
})

describe('server operation marker', () => {
    it('hands a removal with an operationId to its server operation instead of cleaning up', () => {
        expect(
            resolveMemberRemoval(oldProject, after(request('creator', true, { operationId: 'op-12345678' })), 'removed')
        ).toEqual({ deleteContent: false, actorId: null, reason: 'server_operation', serverOperation: true })
    })
})
