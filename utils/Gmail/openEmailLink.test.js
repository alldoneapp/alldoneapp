import { openEmailLink } from './openEmailLink'
import { APP_LINK_FALLBACK_DELAY_MS, openAppLinkWithFallback } from './openAppLinkWithFallback'
import { openUrlInNewTab } from '../../components/TaskListView/EmailLine/emailLineHelper'

jest.mock('../../components/TaskListView/EmailLine/emailLineHelper', () => ({ openUrlInNewTab: jest.fn() }))

let visibility = 'visible'
const setVisibility = state => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
    jest.useFakeTimers()
    visibility = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})

afterEach(() => {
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
    test('away from iOS the email opens as a web link in a new tab', () => {
        openEmailLink({ gmailEmail: 'me@example.com', messageId: '1a2b', threadId: '1a2b' })
        expect(openUrlInNewTab).toHaveBeenCalledWith(expect.stringContaining('mail.google.com'))
    })

    test('nothing to open, nothing opened', () => {
        openUrlInNewTab.mockClear()
        openEmailLink({})
        expect(openUrlInNewTab).not.toHaveBeenCalled()
    })
})
