'use strict'

// reconcileDayRateDaysSecondGen acts as request.auth.uid on that member's own days only.

const { createFakeFirestore } = require('../Tests/fakeFirestore')
const { resolveDayRateRequest } = require('./dayRateAccess')

const seed = () =>
    createFakeFirestore({
        'projects/p1': { userIds: ['member'], dayRateTimeLog: { enabled: true } },
        'projects/p2': { userIds: ['member'], dayRateTimeLog: { enabled: false } },
    })
const request = (uid, data) => ({ auth: uid ? { uid } : null, data })

describe('resolveDayRateRequest', () => {
    test('binds a catch-up to the signed-in member', async () => {
        await expect(
            resolveDayRateRequest(seed(), request('member', { projectId: 'p1', action: 'catchUp', userId: 'other' }))
        ).resolves.toEqual({ userId: 'member', projectId: 'p1', action: 'catchUp', dateKey: null })
    })

    test('turns the chosen day of markWorked into the statistics key', async () => {
        await expect(
            resolveDayRateRequest(
                seed(),
                request('member', { projectId: 'p1', action: 'markWorked', day: '2026-12-01' })
            )
        ).resolves.toEqual({ userId: 'member', projectId: 'p1', action: 'markWorked', dateKey: '01122026' })
    })

    test('rejects an unauthenticated call', async () => {
        await expect(
            resolveDayRateRequest(seed(), request(null, { projectId: 'p1', action: 'catchUp' }))
        ).rejects.toMatchObject({ code: 'unauthenticated' })
    })

    test.each([
        ['outsider', 'p1'],
        ['member', 'missing'],
    ])('rejects %s on project %s', async (uid, projectId) => {
        await expect(
            resolveDayRateRequest(seed(), request(uid, { projectId, action: 'catchUp' }))
        ).rejects.toMatchObject({ code: 'permission-denied' })
    })

    test('rejects a project without day-rate logging', async () => {
        await expect(
            resolveDayRateRequest(seed(), request('member', { projectId: 'p2', action: 'reset' }))
        ).rejects.toMatchObject({ code: 'failed-precondition' })
    })

    test.each([
        [{ projectId: 'p1', action: 'delete' }],
        [{ projectId: '', action: 'catchUp' }],
        [{ projectId: 'p1/../p2', action: 'catchUp' }],
        [{ projectId: 'p1', action: 'markWorked' }],
        [{ projectId: 'p1', action: 'markWorked', day: '01.12.2026' }],
        [{ projectId: 'p1', action: 'markWorked', day: '2026-02-30' }],
    ])('rejects malformed input %j', async data => {
        await expect(resolveDayRateRequest(seed(), request('member', data))).rejects.toMatchObject({
            code: 'invalid-argument',
        })
    })
})
