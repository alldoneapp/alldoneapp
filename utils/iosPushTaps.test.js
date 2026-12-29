/**
 * @jest-environment jsdom
 */
import watchIosPushTaps, { getPushedPath } from './iosPushTaps'
import { installAppResumeListener } from './appResume'
import { registerAnnaHome } from '../components/Anna/annaHomeBridge'

jest.mock('./LinkingHelper', () => ({ getAppLinkOrigin: () => 'https://preview.example' }))

let visibility = 'visible'
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
const flush = () => new Promise(resolve => setTimeout(resolve, 0))
const LINK = 'https://my.alldone.app/projects/p1/tasks/t1/chat'

const createPlugin = taps => {
    const listeners = []
    return {
        consumeTap: jest.fn(async () => taps.shift() || {}),
        addListener: jest.fn((_name, listener) => {
            listeners.push(listener)
            return { remove: () => listeners.splice(0) }
        }),
        tap: tap => {
            taps.push(tap)
            listeners.forEach(listener => listener())
        },
    }
}

installAppResumeListener()

let openPushedPath
let unregister
beforeEach(() => {
    visibility = 'visible'
    openPushedPath = jest.fn()
    unregister = registerAnnaHome({ openPushedPath })
})
afterEach(() => unregister())

describe('a tapped iOS notification', () => {
    it.each([
        ['production', LINK, '/projects/p1/tasks/t1/chat'],
        ['staging', 'https://mystaging.alldone.app/updates/followed', '/updates/followed'],
        ['the app’s own origin', 'https://preview.example/projects/chats/followed', '/projects/chats/followed'],
        ['another site', 'https://evil.example/projects/p1/tasks/t1/chat', ''],
        ['no link', 'nonsense', ''],
    ])('knows the route of %s', (_name, link, path) => expect(getPushedPath(link)).toBe(path))

    it('opens what started the app', async () => {
        const stop = watchIosPushTaps(createPlugin([{ link: LINK, ageMs: 4000 }]))
        await flush()
        expect(openPushedPath).toHaveBeenCalledTimes(1)
        expect(openPushedPath).toHaveBeenCalledWith('/projects/p1/tasks/t1/chat')
        stop()
    })

    it('opens what was tapped while the app was running, until it is stopped', async () => {
        const plugin = createPlugin([])
        const stop = watchIosPushTaps(plugin)
        await flush()
        plugin.tap({ link: LINK, ageMs: 10 })
        await flush()
        expect(openPushedPath).toHaveBeenCalledTimes(1)
        stop()
        await flush()
        plugin.tap({ link: LINK, ageMs: 10 })
        await flush()
        expect(openPushedPath).toHaveBeenCalledTimes(1)
    })

    it('waits until the page is on screen', async () => {
        visibility = 'hidden'
        const plugin = createPlugin([{ link: LINK, ageMs: 10 }])
        const stop = watchIosPushTaps(plugin)
        await flush()
        expect(plugin.consumeTap).not.toHaveBeenCalled()
        visibility = 'visible'
        document.dispatchEvent(new Event('visibilitychange'))
        await flush()
        expect(openPushedPath).toHaveBeenCalledTimes(1)
        stop()
    })

    it('forgets a tap from long ago', async () => {
        const stop = watchIosPushTaps(createPlugin([{ link: LINK, ageMs: 10 * 60 * 1000 }]))
        await flush()
        expect(openPushedPath).not.toHaveBeenCalled()
        stop()
    })
})
