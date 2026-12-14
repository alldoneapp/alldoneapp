const mockGlobalWatcherUnsub = {}
jest.mock('./firestore', () => ({ globalWatcherUnsub: mockGlobalWatcherUnsub }))

const { stopGlobalWatcher } = require('./stopGlobalWatcher')

describe('stopGlobalWatcher', () => {
    test('stops the listener and forgets its entry', () => {
        const unsubscribe = jest.fn()
        mockGlobalWatcherUnsub.k1 = unsubscribe
        stopGlobalWatcher('k1')
        expect(unsubscribe).toHaveBeenCalledTimes(1)
        expect('k1' in mockGlobalWatcherUnsub).toBe(false)
    })

    test('ignores a key that is not registered (any more)', () => {
        expect(() => stopGlobalWatcher('missing')).not.toThrow()
        const unsubscribe = jest.fn()
        mockGlobalWatcherUnsub.k2 = unsubscribe
        stopGlobalWatcher('k2')
        stopGlobalWatcher('k2')
        expect(unsubscribe).toHaveBeenCalledTimes(1)
    })
})
