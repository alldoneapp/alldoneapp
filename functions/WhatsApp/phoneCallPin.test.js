'use strict'

const { createDb } = require('../IosWidget/testFirestore')
const { MAX_FAILED_ATTEMPTS, getPhoneCallNumber, isPhoneCallPinSet, verifyPhoneCallPin } = require('./phoneCallPin')

const PHONES = { '+491': 'u1', '+492': 'u2', '+493': null }
const setup = () => {
    const db = createDb({
        'users/u1': { phone: '+491' },
        'users/u2': { phone: '+492' },
        'users/shared': { phone: '+493' },
        'users/none': {},
    })
    const options = { db, findUserByPhone: async phone => PHONES[phone] }
    return {
        db,
        number: (userId, action) => getPhoneCallNumber({ userId, action }, options),
        verify: (userId, digits) => verifyPhoneCallPin(userId, digits, { db }),
    }
}
const wrong = pin => (pin === '00000000' ? '11111111' : '00000000')

describe('phone call PIN', () => {
    it('is created with the first look at the number and stays the same', async () => {
        const { db, number } = setup()
        expect(await isPhoneCallPinSet('u1', { db })).toBe(false)
        const first = await number('u1')
        expect(first).toEqual({
            status: 'active',
            phoneNumber: '+493041735050',
            pin: expect.stringMatching(/^\d{8}$/),
        })
        expect(await number('u1')).toEqual(first)
        expect(await isPhoneCallPinSet('u1', { db })).toBe(true)
    })

    it('verifies its own account on every call', async () => {
        const { number, verify } = setup()
        const { pin } = await number('u1')
        await number('u2')
        expect(await verify('u1', pin)).toBe(true)
        expect(await verify('u1', pin)).toBe(true)
        expect(await verify('u2', pin)).toBe(false)
        expect(await verify('none', pin)).toBe(false)
    })

    it('is locked after too many wrong attempts, until there is a new one', async () => {
        const { db, number, verify } = setup()
        const { pin } = await number('u1')
        for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
            expect((await number('u1')).status).toBe('active')
            expect(await verify('u1', wrong(pin))).toBe(false)
        }
        expect(await number('u1')).toMatchObject({ status: 'locked', pin: null })
        expect(await verify('u1', pin)).toBe(false)
        // The phone still sends the tones, so the call must still wait for them.
        expect(await isPhoneCallPinSet('u1', { db })).toBe(true)

        const renewed = await number('u1', 'renew')
        expect(renewed.status).toBe('active')
        expect(await verify('u1', renewed.pin)).toBe(true)
    })

    it('starts counting again after a right PIN, and does not count lost tones', async () => {
        const { number, verify } = setup()
        const { pin } = await number('u1')
        for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i++) await verify('u1', wrong(pin))
        for (const digits of ['', '1234', undefined, `${pin}0`]) expect(await verify('u1', digits)).toBe(false)
        expect(await verify('u1', pin)).toBe(true)
        await verify('u1', wrong(pin))
        expect(await verify('u1', pin)).toBe(true)
    })

    it.each(['none', 'shared'])('needs a phone number that belongs to this account only: %s', async userId => {
        const { db, number } = setup()
        for (const action of ['get', 'renew']) {
            expect(await number(userId, action)).toMatchObject({ status: 'no_phone', pin: null })
        }
        expect(await isPhoneCallPinSet(userId, { db })).toBe(false)
    })

    it('refuses anything else', async () => {
        await expect(setup().number('u1', 'verify')).rejects.toMatchObject({ code: 'invalid-argument' })
    })
})
