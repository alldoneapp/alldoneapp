/**
 * @jest-environment jsdom
 *
 * AT-3316 - in the iOS app, tapping the task chip after "Antworte im Task-Chat:" in Anna's chat did
 * nothing (reported on the iPhone Duo).
 *
 * The Capacitor shell serves the app from `capacitor://localhost`. An internal chip keeps only the
 * route (`/projects/p/tasks/t/chat`), and `getSafeNavigationUrl` resolves a route against the
 * page: `capacitor:` is not a navigable scheme, so the chip rendered without an href. Anna's
 * click interception (AnnaShell.interceptLink) only looks at `a[href]`, so it never saw the tap and
 * the chip's own handler navigated the app hidden behind Anna instead of opening the task's chat
 * popup (AT-3244).
 *
 * jsdom cannot serve a page from `capacitor://localhost` (its `location` cannot be replaced), so
 * the safe-URL check is given the shell's page origin here; everything else is the real code.
 */
const SHELL_ORIGIN = 'capacitor://localhost'

jest.mock('../../utils/safeUrl', () => {
    const actual = jest.requireActual('../../utils/safeUrl')
    const NAVIGABLE = new Set(['http:', 'https:', 'mailto:', 'tel:', 'blob:'])
    return {
        ...actual,
        // utils/safeUrl.js resolves against `window.location.origin`, which is the shell's origin there.
        getSafeNavigationUrl: value => {
            try {
                return NAVIGABLE.has(new URL(String(value).trim(), 'capacitor://localhost').protocol)
                    ? String(value).trim()
                    : ''
            } catch (error) {
                return ''
            }
        },
    }
})
jest.mock('../../utils/backends/firestore', () => ({
    ...jest.requireActual('../../utils/backends/firestore'),
    getAppUrlHost: () => 'my.alldone.app',
    getHostingUrl: () => 'https://my.alldone.app/',
}))
jest.mock('../../i18n/TranslationService', () => ({
    ...jest.requireActual('../../i18n/TranslationService'),
    translate: text => text,
}))

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Provider } from 'react-redux'

import { nodeMockOptions } from '../../testUtils/domNodeStub'
import LinkTag, { getLinkTagHref } from './LinkTag'
import { seedLoggedUser, seedProjects } from '../../testUtils/seedStore'
import store from '../../redux/store'
import { storeCurrentUser } from '../../redux/actions'
import Backend from '../../utils/BackendBridge'
import NavigationService from '../../utils/NavigationService'
import URLTrigger from '../../URLSystem/URLTrigger'
import { resolveAnnaLink } from '../Anna/annaNavigation'
import { getAnnaChatPopupTarget, getAnnaReplyPath } from '../Anna/annaReplyTarget'

const PROJECT_ID = 'seeded-project-0'
const TASK_ID = 'task-3314'
const USER_ID = 'user-1'
const TASK_CHAT = `/projects/${PROJECT_ID}/tasks/${TASK_ID}/chat`
const TASK = { id: TASK_ID, name: 'Alle Texteingabefelder mit Ein-Klick-Löschen ausstatten', userId: USER_ID }

const mounted = []
const renderChip = async link => {
    let tree
    await act(async () => {
        tree = renderer.create(
            <Provider store={store}>
                <LinkTag link={link} useCommentTagStyle={true} />
            </Provider>,
            nodeMockOptions
        )
    })
    mounted.push(tree)
    return tree
}
const anchorOf = tree => tree.root.findAll(node => node.type === 'a', { deep: false })[0]

describe('AT-3316 - a task chip in Anna inside the iOS shell', () => {
    beforeEach(() => {
        jest.restoreAllMocks()
        window.Capacitor = { isNativePlatform: () => true }
        store.dispatch([
            ...seedProjects([{ id: PROJECT_ID }]),
            seedLoggedUser({ uid: USER_ID, projectIds: [PROJECT_ID] }),
            storeCurrentUser({ uid: USER_ID }),
        ])
        jest.spyOn(Backend, 'getId').mockReturnValue('watch-id')
        jest.spyOn(Backend, 'unwatchObjectLTag').mockImplementation(() => {})
        jest.spyOn(Backend, 'watchObjectLTag').mockImplementation((type, path, id, callback) => callback(TASK))
    })
    afterEach(async () => {
        delete window.Capacitor
        while (mounted.length) {
            const tree = mounted.pop()
            await act(async () => tree.unmount())
        }
    })

    it('gives the chip an href that Anna recognises, pointing at the hosting URL', async () => {
        const tree = await renderChip(`https://my.alldone.app${TASK_CHAT}`)
        const href = anchorOf(tree).props.href

        // Before the fix: undefined, so `closest('a[href]')` found nothing.
        expect(href).toBe(`https://my.alldone.app${TASK_CHAT}`)
        // The page origin AnnaShell passes inside the shell.
        expect(resolveAnnaLink(href, SHELL_ORIGIN)).toBe(TASK_CHAT)
    })

    it('opens the task chat popup when the chip sits in the notice that names the task as its reply target', async () => {
        const tree = await renderChip(`https://my.alldone.app${TASK_CHAT}`)
        const path = resolveAnnaLink(anchorOf(tree).props.href, SHELL_ORIGIN)
        const replyPath = getAnnaReplyPath({
            replyTarget: { projectId: PROJECT_ID, objectType: 'tasks', objectId: TASK_ID, reason: 'vm_input' },
        })

        expect(getAnnaChatPopupTarget(path, { replyPath })).toEqual({
            projectId: PROJECT_ID,
            objectType: 'tasks',
            objectId: TASK_ID,
        })
        // An ordinary task chip (no reply target) still opens the task, not the popup.
        expect(getAnnaChatPopupTarget(path, {})).toBeNull()
    })

    it('keeps opening the task in the app when the chip is used outside Anna', async () => {
        const processUrl = jest.spyOn(URLTrigger, 'processUrl').mockResolvedValue(undefined)
        const tree = await renderChip(`capacitor://localhost${TASK_CHAT}`)

        expect(anchorOf(tree).props.href).toBe(`https://my.alldone.app${TASK_CHAT}`)
        await act(async () => {
            await anchorOf(tree).props.onClick({ stopPropagation: () => {}, preventDefault: () => {} })
        })
        expect(processUrl).toHaveBeenCalledWith(NavigationService, TASK_CHAT)
    })
})

describe('getLinkTagHref', () => {
    afterEach(() => {
        delete window.Capacitor
    })

    it('anchors an app route at the hosting URL in the shell', () => {
        window.Capacitor = { isNativePlatform: () => true }
        expect(getLinkTagHref(TASK_CHAT)).toBe(`https://my.alldone.app${TASK_CHAT}`)
    })

    it('leaves external links as they are and still refuses unsafe ones', () => {
        window.Capacitor = { isNativePlatform: () => true }
        expect(getLinkTagHref('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
        expect(getLinkTagHref('javascript:alert(1)')).toBeUndefined()
        expect(getLinkTagHref('//evil.test/projects/p/tasks/t/chat')).toBeUndefined()
        expect(getLinkTagHref('')).toBeUndefined()
    })
})
