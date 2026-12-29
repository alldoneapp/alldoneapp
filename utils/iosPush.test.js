import { getIosPushPermission, refreshIosPush, registerIosPush, releaseIosPush } from './iosPush'

const createPlugin = (answer = { permission: 'granted', token: 'abc', sandbox: true }) => ({
    getPermission: jest.fn(async () => ({ permission: answer.permission })),
    requestPermission: jest.fn(async () => ({ permission: answer.permission })),
    register: jest.fn(async () => answer),
    unregister: jest.fn(async () => {}),
})

const settle = () => new Promise(resolve => setTimeout(resolve))

let callFunction
beforeEach(async () => {
    callFunction = jest.fn(async () => {})
    await releaseIosPush(callFunction, createPlugin())
    callFunction.mockClear()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

describe('iOS push registration', () => {
    it('stores the device token on the server once the person allows notifications', async () => {
        expect(await registerIosPush(callFunction, createPlugin())).toBe(true)
        await settle()
        expect(callFunction).toHaveBeenCalledWith('registerIosPushToken', { token: 'abc', sandbox: true })
    })

    it('stores nothing when the person says no', async () => {
        const plugin = createPlugin({ permission: 'denied' })
        expect(await registerIosPush(callFunction, plugin)).toBe(false)
        await settle()
        expect(plugin.register).not.toHaveBeenCalled()
        expect(callFunction).not.toHaveBeenCalled()
    })

    it('counts as allowed when only the server could not be reached', async () => {
        callFunction.mockRejectedValue(new Error('offline'))
        expect(await registerIosPush(callFunction, createPlugin())).toBe(true)
        await settle()
        expect(callFunction).toHaveBeenCalledTimes(1)
    })

    it('answers without waiting for the token, which iOS does not get offline', async () => {
        const plugin = createPlugin()
        plugin.register.mockReturnValue(new Promise(() => {}))
        expect(await registerIosPush(callFunction, plugin)).toBe(true)
        expect(callFunction).not.toHaveBeenCalled()
    })

    it('does nothing outside the iOS app', async () => {
        expect(await registerIosPush(callFunction, null)).toBe(false)
        expect(await getIosPushPermission(null)).toBe('')
        await releaseIosPush(callFunction, null)
        expect(callFunction).not.toHaveBeenCalled()
    })

    it('asks on start only somebody who has push switched on', async () => {
        const plugin = createPlugin()
        await refreshIosPush({ enabled: false, callFunction }, plugin)
        expect(plugin.requestPermission).not.toHaveBeenCalled()
        await refreshIosPush({ enabled: true, callFunction }, plugin)
        expect(plugin.register).toHaveBeenCalledTimes(1)
    })
})

describe('iOS push at logout', () => {
    it('ends the registration on the phone and on the server', async () => {
        const plugin = createPlugin()
        await registerIosPush(callFunction, plugin)
        await settle()
        await releaseIosPush(callFunction, plugin)
        expect(plugin.unregister).toHaveBeenCalledTimes(1)
        expect(callFunction).toHaveBeenLastCalledWith('unregisterIosPushToken', { token: 'abc' })
    })

    it('ends it on the phone when the server cannot be reached', async () => {
        const plugin = createPlugin()
        await registerIosPush(callFunction, plugin)
        await settle()
        callFunction.mockRejectedValue(new Error('offline'))
        await expect(releaseIosPush(callFunction, plugin)).rejects.toThrow('offline')
        expect(plugin.unregister).toHaveBeenCalledTimes(1)
    })

    it('does not register an account that signed out while iOS was asking', async () => {
        let answer
        const plugin = createPlugin()
        plugin.requestPermission.mockReturnValue(new Promise(resolve => (answer = resolve)))
        const registration = registerIosPush(callFunction, plugin)
        await releaseIosPush(callFunction, plugin)
        answer({ permission: 'granted' })
        await registration
        await settle()
        expect(plugin.register).not.toHaveBeenCalled()
        expect(callFunction).not.toHaveBeenCalled()
    })

    it('does not send a token that arrives after the logout', async () => {
        let answer
        const plugin = createPlugin()
        plugin.register.mockReturnValue(new Promise(resolve => (answer = resolve)))
        await registerIosPush(callFunction, plugin)
        await releaseIosPush(callFunction, plugin)
        answer({ token: 'abc', sandbox: false })
        await settle()
        expect(callFunction).not.toHaveBeenCalled()
    })
})
