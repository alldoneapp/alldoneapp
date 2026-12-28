/** @jest-environment jsdom */

import {
    NATIVE_STATUS_COLUMN_TOP_GLOBAL,
    NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL,
    STATUS_COLUMN_TOP_CHANGE_EVENT,
} from '../components/TopBar/StatusColumn/statusColumnLayout'
import { installAppResumeListener } from './appResume'
import { applyNativeStatusColumnTop, syncNativeStatusColumnTop, watchNativeStatusColumnTop } from './nativeStatusColumn'

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const installShell = getStatusColumnTop => {
    window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
        Plugins: getStatusColumnTop ? { AppAppearance: { getStatusColumnTop } } : {},
    }
}

describe('nativeStatusColumn', () => {
    afterEach(() => {
        delete window.Capacitor
        delete window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]
        delete window[NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL]
    })

    it('does nothing outside the iOS shell or on shells built before getStatusColumnTop', async () => {
        await expect(syncNativeStatusColumnTop()).resolves.toBe(false)
        installShell(null)
        await expect(syncNativeStatusColumnTop()).resolves.toBe(false)
        expect(window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]).toBeUndefined()
    })

    it('pulls the live top from AppAppearance and dispatches the change event only when it changes', async () => {
        const listener = jest.fn()
        window.addEventListener(STATUS_COLUMN_TOP_CHANGE_EVENT, listener)
        const getStatusColumnTop = jest
            .fn()
            .mockResolvedValueOnce({ top: 210 })
            .mockResolvedValueOnce({ top: 210 })
            .mockResolvedValueOnce({ top: null })
        installShell(getStatusColumnTop)

        await expect(syncNativeStatusColumnTop()).resolves.toBe(true)
        expect(window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]).toBe(210)
        expect(listener).toHaveBeenCalledTimes(1)

        await expect(syncNativeStatusColumnTop()).resolves.toBe(false)
        expect(listener).toHaveBeenCalledTimes(1)

        await expect(syncNativeStatusColumnTop()).resolves.toBe(true)
        expect(window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]).toBeNull()
        expect(listener).toHaveBeenCalledTimes(2)

        window.removeEventListener(STATUS_COLUMN_TOP_CHANGE_EVENT, listener)
    })

    it('pulls the width a Live Activity leaves in the top strip (AT-3377), null on older shells', async () => {
        const listener = jest.fn()
        window.addEventListener(STATUS_COLUMN_TOP_CHANGE_EVENT, listener)
        installShell(
            jest
                .fn()
                .mockResolvedValueOnce({ top: null, rowSystemWidth: 219 })
                .mockResolvedValueOnce({ top: null, rowSystemWidth: 219 })
                .mockResolvedValueOnce({ top: null })
        )

        await expect(syncNativeStatusColumnTop()).resolves.toBe(true)
        expect(window[NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL]).toBe(219)
        expect(window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]).toBeNull()
        await expect(syncNativeStatusColumnTop()).resolves.toBe(false)
        expect(listener).toHaveBeenCalledTimes(1)
        await expect(syncNativeStatusColumnTop()).resolves.toBe(true)
        expect(window[NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL]).toBeNull()

        window.removeEventListener(STATUS_COLUMN_TOP_CHANGE_EVENT, listener)
    })

    it('swallows bridge errors without clobbering an existing reading', async () => {
        applyNativeStatusColumnTop(174)
        installShell(jest.fn().mockRejectedValueOnce(new Error('bridge')))
        await expect(syncNativeStatusColumnTop()).resolves.toBe(false)
        expect(window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]).toBe(174)
    })

    it('re-syncs on start and when the page becomes visible again', async () => {
        const getStatusColumnTop = jest.fn().mockResolvedValueOnce({ top: 120 }).mockResolvedValueOnce({ top: 212 })
        installShell(getStatusColumnTop)

        const stopResume = installAppResumeListener()
        const stop = watchNativeStatusColumnTop()
        await flush()
        expect(window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]).toBe(120)

        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
        document.dispatchEvent(new Event('visibilitychange'))
        await flush()
        expect(window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]).toBe(212)

        stop()
        stopResume()
    })
})
