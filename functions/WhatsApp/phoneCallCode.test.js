'use strict'

const { createDb } = require('../IosWidget/testFirestore')
const { createPhoneCallCode, isPhoneCallCodeExpected, redeemPhoneCallCode } = require('./phoneCallCode')

const NOW = 1000000
const LATER = NOW + 3 * 60 * 1000

describe('phone call code', () => {
    it('verifies its own account once, and is not stored in the clear', async () => {
        const db = createDb({})
        const code = await createPhoneCallCode('u1', { db, now: NOW })
        expect(code).toMatch(/^\d{8}$/)
        expect(JSON.stringify([...db.store])).not.toContain(code)
        await createPhoneCallCode('u2', { db, now: NOW })
        expect(await redeemPhoneCallCode('u2', code, { db, now: NOW })).toBe(false)
        expect(await redeemPhoneCallCode('u1', code, { db, now: NOW })).toBe(true)
        expect(await redeemPhoneCallCode('u1', code, { db, now: NOW })).toBe(false)
    })

    it('is gone after a wrong attempt', async () => {
        const db = createDb({})
        const code = await createPhoneCallCode('u1', { db, now: NOW })
        expect(await redeemPhoneCallCode('u1', `${code}0`, { db, now: NOW })).toBe(false)
        expect(await isPhoneCallCodeExpected('u1', { db, now: NOW })).toBe(false)
        expect(await redeemPhoneCallCode('u1', code, { db, now: NOW })).toBe(false)
    })

    it('expires', async () => {
        const db = createDb({})
        expect(await isPhoneCallCodeExpected('u1', { db, now: NOW })).toBe(false)
        const code = await createPhoneCallCode('u1', { db, now: NOW })
        expect(await isPhoneCallCodeExpected('u1', { db, now: LATER - 1 })).toBe(true)
        expect(await isPhoneCallCodeExpected('u1', { db, now: LATER })).toBe(false)
        expect(await redeemPhoneCallCode('u1', code, { db, now: LATER })).toBe(false)
    })
})
