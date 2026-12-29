import { installAppResumeListener } from '../appResume'
import { openEmailLink } from './openEmailLink'
import { APP_LINK_FALLBACK_DELAY_MS, openAppLinkWithFallback } from './openAppLinkWithFallback'
import { openUrlInNewTab } from '../../components/TaskListView/EmailLine/emailLineHelper'

jest.mock('../../components/TaskListView/EmailLine/emailLineHelper', () => ({ openUrlInNewTab: jest.fn() }))

let visibility = 'visible'
let uninstallAppResume
const setVisibility = state => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
    jest.useFakeTimers()
    visibility = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
    // AppNavigator installs this in the app; it is what reports that the page was hidden.
    uninstallAppResume = installAppResumeListener()
})

afterEach(() => {
    uninstallAppResume()
    jest.useRealTimers()
    delete document.visibilityState
})

describe('openAppLinkWithFallback', () => {
    let navigate, fallback, stop
    beforeEach(() => {
        navigate = jest.fn()
        fallback = jest.fn()
        stop = openAppLinkWithFallback('other-app://x', fallback, { navigate })
    })
    afterEach(() => stop())

    test('opens the app link at once, inside the tap', () => {
        expect(navigate).toHaveBeenCalledWith('other-app://x')
        expect(fallback).not.toHaveBeenCalled()
    })

    test('falls back once when nothing happened (the shell without the app)', () => {
        jest.advanceTimersByTime(APP_LINK_FALLBACK_DELAY_MS * 5)
        expect(fallback).toHaveBeenCalledTimes(1)
    })

    test('does nothing more once the app took over, also after coming back', () => {
        setVisibility('hidden')
        jest.advanceTimersByTime(APP_LINK_FALLBACK_DELAY_MS * 2)
        setVisibility('visible')
        window.dispatchEvent(new Event('focus'))
        jest.advanceTimersByTime(APP_LINK_FALLBACK_DELAY_MS * 2)
        expect(fallback).not.toHaveBeenCalled()
    })

    test('waits while a Safari dialog covers the page, however long it stays', () => {
        window.dispatchEvent(new Event('blur'))
        jest.advanceTimersByTime(60000)
        expect(fallback).not.toHaveBeenCalled()

        // "Open": the focus returns for a moment, then the app takes over.
        window.dispatchEvent(new Event('focus'))
        jest.advanceTimersByTime(APP_LINK_FALLBACK_DELAY_MS - 1)
        setVisibility('hidden')
        jest.advanceTimersByTime(APP_LINK_FALLBACK_DELAY_MS)
        expect(fallback).not.toHaveBeenCalled()
    })

    test('falls back after the dialog was closed without opening the app', () => {
        window.dispatchEvent(new Event('blur'))
        jest.advanceTimersByTime(60000)
        window.dispatchEvent(new Event('focus'))
        jest.advanceTimersByTime(APP_LINK_FALLBACK_DELAY_MS)
        expect(fallback).toHaveBeenCalledTimes(1)
    })
})

describe('openEmailLink', () => {
    const EMAIL = { gmailEmail: 'me@example.com', messageId: '1a2b', threadId: '1a2b' }
    const runOn = userAgent => jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    let navigate
    beforeEach(() => {
        navigate = jest.fn()
        openUrlInNewTab.mockClear()
    })
    afterEach(() => jest.restoreAllMocks())

    test('on the desktop the email opens as a web link in a new tab', () => {
        openEmailLink(EMAIL, { navigate })
        expect(openUrlInNewTab).toHaveBeenCalledWith(expect.stringContaining('mail.google.com'))
        expect(navigate).not.toHaveBeenCalled()
    })

    test('on Android the browser gets one link and handles the missing app itself', () => {
        runOn('Mozilla/5.0 (Linux; Android 16; Pixel 10) Chrome/148 Mobile')
        openEmailLink(EMAIL, { navigate })
        jest.advanceTimersByTime(APP_LINK_FALLBACK_DELAY_MS * 2)
        expect(navigate.mock.calls).toEqual([[expect.stringMatching(/^intent:.*package=com\.google\.android\.gm;/)]])
        expect(openUrlInNewTab).not.toHaveBeenCalled()
    })

    test('on the iPhone the Gmail app, then the web link when it did not take over', () => {
        runOn('Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)')
        openEmailLink(EMAIL, { navigate })
        expect(navigate.mock.calls).toEqual([[expect.stringMatching(/^googlegmail:/)]])
        jest.advanceTimersByTime(APP_LINK_FALLBACK_DELAY_MS)
        expect(navigate).toHaveBeenLastCalledWith(expect.stringMatching(/^https:\/\/mail\.google\.com/))
    })

    describe('in the iOS app', () => {
        const inShell = isInstalled => {
            runOn('Mozilla/5.0 (iPhone; CPU iPhone OS 27_4 like Mac OS X)')
            window.Capacitor = {
                isNativePlatform: () => true,
                getPlatform: () => 'ios',
                Plugins: isInstalled ? { GmailApp: { isInstalled } } : {},
            }
        }
        const settle = async () => {
            for (let i = 0; i < 5; i++) await Promise.resolve()
        }
        afterEach(() => delete window.Capacitor)

        test('with Gmail, Safari never opens over the question iOS asks, however long it stays', async () => {
            inShell(() => Promise.resolve({ installed: true }))
            openEmailLink(EMAIL, { navigate })
            await settle()
            jest.advanceTimersByTime(60000)
            expect(navigate.mock.calls).toEqual([[expect.stringMatching(/^googlegmail:/)]])
        })

        test('without Gmail the web link opens at once', async () => {
            inShell(() => Promise.resolve({ installed: false }))
            openEmailLink(EMAIL, { navigate })
            await settle()
            expect(navigate.mock.calls).toEqual([[expect.stringMatching(/^https:\/\/mail\.google\.com/)]])
        })

        test.each([
            ['an older shell', undefined],
            ['a failed check', () => Promise.reject(new Error('x'))],
        ])('%s waits and falls back as in Safari', async (_name, isInstalled) => {
            inShell(isInstalled)
            openEmailLink(EMAIL, { navigate })
            await settle()
            expect(navigate.mock.calls).toEqual([[expect.stringMatching(/^googlegmail:/)]])
            jest.advanceTimersByTime(APP_LINK_FALLBACK_DELAY_MS)
            expect(navigate).toHaveBeenLastCalledWith(expect.stringMatching(/^https:\/\/mail\.google\.com/))
        })
    })

    test('a phone without a thread id still gets the web link', () => {
        runOn('Mozilla/5.0 (Linux; Android 16; Pixel 10) Chrome/148 Mobile')
        openEmailLink({ ...EMAIL, threadId: undefined }, { navigate })
        expect(openUrlInNewTab).toHaveBeenCalledWith(expect.stringContaining('mail.google.com'))
    })

    test('nothing to open, nothing opened', () => {
        openEmailLink({}, { navigate })
        expect(openUrlInNewTab).not.toHaveBeenCalled()
        expect(navigate).not.toHaveBeenCalled()
    })
})
