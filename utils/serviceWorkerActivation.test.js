import { activateWaitingServiceWorker, reloadIntoLatestBundle } from './serviceWorkerActivation'

const createTarget = (properties = {}) => {
    const listeners = {}
    return Object.assign(properties, {
        addEventListener: jest.fn((type, fn) => (listeners[type] = [...(listeners[type] || []), fn])),
        dispatch: type => (listeners[type] || []).forEach(fn => fn()),
    })
}

const instantTimer = jest.fn((fn, ms) => setTimeout(fn, Math.min(ms, 5)))

const createNavigator = registration => {
    const container = createTarget({ getRegistration: jest.fn(() => Promise.resolve(registration)) })
    return { serviceWorker: container }
}

describe('activateWaitingServiceWorker', () => {
    it('asks the waiting worker to take over and waits for it', async () => {
        const waiting = { postMessage: jest.fn() }
        const navigatorObject = createNavigator({ waiting, installing: null })
        waiting.postMessage.mockImplementation(() => navigatorObject.serviceWorker.dispatch('controllerchange'))

        await expect(activateWaitingServiceWorker({ navigatorObject, setTimer: instantTimer })).resolves.toBe(true)
        expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    })

    it('lets a worker that is still installing finish first', async () => {
        const registration = { waiting: null, installing: null }
        const installing = createTarget({ state: 'installing' })
        registration.installing = installing
        const navigatorObject = createNavigator(registration)
        const waiting = { postMessage: jest.fn(() => navigatorObject.serviceWorker.dispatch('controllerchange')) }

        const result = activateWaitingServiceWorker({ navigatorObject, timeoutMs: 1000, setTimer: setTimeout })
        await new Promise(resolve => setImmediate(resolve))
        installing.state = 'installed'
        registration.waiting = waiting
        installing.dispatch('statechange')

        await expect(result).resolves.toBe(true)
    })

    it('gives up after the timeout when the worker never takes over', async () => {
        const navigatorObject = createNavigator({ waiting: { postMessage: jest.fn() }, installing: null })
        await expect(activateWaitingServiceWorker({ navigatorObject, setTimer: instantTimer })).resolves.toBe(false)
    })

    it('does nothing without a waiting worker or service worker support', async () => {
        await expect(activateWaitingServiceWorker({ navigatorObject: createNavigator({}) })).resolves.toBe(false)
        await expect(activateWaitingServiceWorker({ navigatorObject: {} })).resolves.toBe(false)
        await expect(
            activateWaitingServiceWorker({
                navigatorObject: { serviceWorker: { getRegistration: () => Promise.reject(new Error('denied')) } },
            })
        ).resolves.toBe(false)
    })
})

describe('reloadIntoLatestBundle', () => {
    it('reloads after the activation attempt, whatever its outcome', async () => {
        const order = []
        const windowObject = { location: { reload: jest.fn(() => order.push('reload')) } }
        await reloadIntoLatestBundle({
            windowObject,
            activate: () => {
                order.push('activate')
                return Promise.resolve(false)
            },
        })
        expect(order).toEqual(['activate', 'reload'])
    })
})
