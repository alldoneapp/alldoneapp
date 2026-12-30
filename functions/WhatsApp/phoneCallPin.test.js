'use strict'

const { createDb } = require('../IosWidget/testFirestore')
const {
    MAX_FAILED_ATTEMPTS,
    createPhoneCallPin,
    getPhoneCallPinStatus,
    isPhoneCallPinSet,
    managePhoneCallPin,
    verifyPhoneCallPin,
} = require('./phoneCallPin')

const wrong = pin => (pin === '00000000' ? '11111111' : '00000000')

describe('phone call PIN', () => {
    it('verifies its own account on every call, and is not stored in the clear', async () => {
        const db = createDb({})
        const pin = await createPhoneCallPin('u1', { db })
        await createPhoneCallPin('u2', { db })
        expect(pin).toMatch(/^\d{8}$/)
        expect(JSON.stringify([...db.store])).not.toContain(pin)
        expect(await verifyPhoneCallPin('u1', pin, { db })).toBe(true)
        expect(await verifyPhoneCallPin('u1', pin, { db })).toBe(true)
        expect(await verifyPhoneCallPin('u2', pin, { db })).toBe(false)
        expect(await verifyPhoneCallPin('u3', pin, { db })).toBe(false)
    })

    it('is locked after too many wrong attempts, until there is a new one', async () => {
        const db = createDb({})
        const pin = await createPhoneCallPin('u1', { db })
        for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
            expect(await getPhoneCallPinStatus('u1', { db })).toEqual({ active: true, locked: false })
            expect(await verifyPhoneCallPin('u1', wrong(pin), { db })).toBe(false)
        }
        expect(await getPhoneCallPinStatus('u1', { db })).toEqual({ active: true, locked: true })
        expect(await verifyPhoneCallPin('u1', pin, { db })).toBe(false)
        // The phone still sends the tones, so the call must still wait for them.
        expect(await isPhoneCallPinSet('u1', { db })).toBe(true)

        const next = await createPhoneCallPin('u1', { db })
        expect(await verifyPhoneCallPin('u1', next, { db })).toBe(true)
    })

    it('starts counting again after a right PIN, and does not count lost tones', async () => {
        const db = createDb({})
        const pin = await createPhoneCallPin('u1', { db })
        for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i++) await verifyPhoneCallPin('u1', wrong(pin), { db })
        for (const digits of ['', '1234', undefined, `${pin}0`]) {
            expect(await verifyPhoneCallPin('u1', digits, { db })).toBe(false)
        }
        expect(await verifyPhoneCallPin('u1', pin, { db })).toBe(true)
        await verifyPhoneCallPin('u1', wrong(pin), { db })
        expect(await verifyPhoneCallPin('u1', pin, { db })).toBe(true)
    })
})

describe('managing the PIN in the settings', () => {
    const setup = (user, owner = 'u1') => {
        const db = createDb({ 'users/u1': user })
        const manage = action =>
            managePhoneCallPin({ userId: 'u1', action }, { db, findUserByPhone: async () => owner })
        return { db, manage }
    }

    it('creates, reports and removes it, and shows the PIN only once', async () => {
        const { db, manage } = setup({ phone: '+491234' })
        expect(await manage('status')).toEqual({ active: false, locked: false })
        const { pin, dialString } = await manage('create')
        expect(dialString).toBe(`+493041735050,${pin}`)
        expect(await verifyPhoneCallPin('u1', pin, { db })).toBe(true)
        expect(await manage('status')).toEqual({ active: true, locked: false })
        expect(await manage('remove')).toEqual({ active: false, locked: false })
        expect(await verifyPhoneCallPin('u1', pin, { db })).toBe(false)
    })

    it.each([
        ['without a phone number', {}, 'u1'],
        ['with a number of several accounts', { phone: '+491234' }, null],
    ])('creates none %s', async (label, user, owner) => {
        const { db, manage } = setup(user, owner)
        await expect(manage('create')).rejects.toMatchObject({ code: 'failed-precondition', message: 'no_phone' })
        expect(await isPhoneCallPinSet('u1', { db })).toBe(false)
    })

    it('refuses anything else', async () => {
        const { manage } = setup({ phone: '+491234' })
        await expect(manage('verify')).rejects.toMatchObject({ code: 'invalid-argument' })
    })
})
