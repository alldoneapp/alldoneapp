import { resetNativeStatusBarForTests, syncNativeStatusBar } from './nativeStatusBar'

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const installShell = setMode => {
    window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
        Plugins: setMode ? { AppAppearance: { setMode } } : {},
    }
}

describe('syncNativeStatusBar', () => {
    beforeEach(() => resetNativeStatusBarForTests())
    afterEach(() => {
        delete window.Capacitor
    })

    it('does nothing outside the iOS shell', async () => {
        expect(() => syncNativeStatusBar('dark')).not.toThrow()
        await flush()
    })

    it('does nothing on a shell built before the plugin', async () => {
        installShell(null)
        expect(() => syncNativeStatusBar('dark')).not.toThrow()
        await flush()
    })

    it('sends each mode change once', async () => {
        const setMode = jest.fn(() => Promise.resolve())
        installShell(setMode)
        syncNativeStatusBar('dark')
        syncNativeStatusBar('dark')
        syncNativeStatusBar('light')
        await flush()
        expect(setMode.mock.calls).toEqual([[{ mode: 'dark' }], [{ mode: 'light' }]])
    })

    it('retries a mode after a failed call', async () => {
        const setMode = jest.fn().mockRejectedValueOnce(new Error('bridge')).mockResolvedValue(undefined)
        installShell(setMode)
        syncNativeStatusBar('dark')
        await flush()
        syncNativeStatusBar('dark')
        await flush()
        expect(setMode).toHaveBeenCalledTimes(2)
    })
})
