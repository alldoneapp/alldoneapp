import { fetchEmailLineMessageStates } from '../backends/EmailLine/emailLineBackend'
import { openEmailLink } from './openEmailLink'
import { openGmailMessageLink, parseGmailMessageLink, THREAD_LOOKUP_TIMEOUT_MS } from './openGmailMessageLink'

const mockState = { loggedUser: {} }
jest.mock('../../redux/store', () => ({ __esModule: true, default: { getState: () => mockState } }))
jest.mock('../backends/EmailLine/emailLineBackend', () => ({ fetchEmailLineMessageStates: jest.fn() }))
jest.mock('./openEmailLink', () => ({ openEmailLink: jest.fn() }))

const MESSAGE = '19b6a1c2d3e4f506'
const THREAD = '19b6a1c2d3e4f500'
const LINK = `https://mail.google.com/mail/u/0/?authuser=me%40example.com#all/${MESSAGE}`
const chooser = link =>
    `https://accounts.google.com/AccountChooser?Email=me%40example.com&continue=${encodeURIComponent(link)}&service=mail`

describe('parseGmailMessageLink', () => {
    test.each([
        ['a message link', LINK, 'me@example.com'],
        [
            'the follow-up form',
            `https://mail.google.com/mail/?authuser=Me%40example.com#all/${MESSAGE}`,
            'me@example.com',
        ],
        ['a link in the account chooser', chooser(LINK), 'me@example.com'],
        [
            'the chooser naming the address',
            chooser(`https://mail.google.com/mail/u/0/#all/${MESSAGE}`),
            'me@example.com',
        ],
        ['no address', `https://mail.google.com/mail/u/0/#all/${MESSAGE}`, ''],
        ['an account position', `https://mail.google.com/mail/u/0/?authuser=0#all/${MESSAGE}`, ''],
    ])('reads %s', (_name, link, gmailEmail) => {
        expect(parseGmailMessageLink(link)).toEqual({ gmailEmail, messageId: MESSAGE })
    })

    test.each([
        'https://mail.google.com/mail/u/0/?authuser=me%40example.com',
        'https://mail.google.com/mail/u/0/#inbox/FMfcgzQcqtXlrjZVbTnMkLpQwRsTvWxY',
        'https://mail.google.com/mail/u/0/#search/491701234567',
        `https://mail.google.com/mail/u/0/#drafts?compose=${MESSAGE}`,
        `https://mail.google.com.evil.example/mail/u/0/#all/${MESSAGE}`,
        `http://mail.google.com/mail/u/0/#all/${MESSAGE}`,
        'https://outlook.office.com/mail/',
        '/projects/p1/tasks/open',
        '',
    ])('leaves %p alone', link => {
        expect(parseGmailMessageLink(link)).toBeNull()
    })
})

describe('openGmailMessageLink', () => {
    const runOn = userAgent => jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    const settle = async () => {
        for (let i = 0; i < 12; i++) await Promise.resolve()
    }
    let navigate
    beforeEach(() => {
        jest.useFakeTimers()
        jest.clearAllMocks()
        navigate = jest.fn()
        mockState.loggedUser = {
            emailConnections: {
                mine: { provider: 'google', emailAddress: 'me@example.com' },
                work: { provider: 'google', emailAddress: 'me@work.example' },
                outlook: { provider: 'microsoft', emailAddress: 'me@outlook.example' },
            },
        }
        fetchEmailLineMessageStates.mockImplementation(async key =>
            key === 'mine' ? [{ messageId: MESSAGE, threadId: THREAD, exists: true }] : []
        )
        runOn('Mozilla/5.0 (iPhone; CPU iPhone OS 27_4 like Mac OS X)')
    })
    afterEach(() => {
        jest.restoreAllMocks()
        jest.useRealTimers()
    })

    test('opens the conversation the message belongs to, not the message id', async () => {
        expect(openGmailMessageLink(LINK, { navigate })).toBe(true)
        await settle()
        expect(fetchEmailLineMessageStates.mock.calls).toEqual([['mine', [MESSAGE]]])
        expect(openEmailLink).toHaveBeenCalledWith(
            { gmailEmail: 'me@example.com', messageId: MESSAGE, threadId: THREAD },
            { navigate }
        )
        expect(navigate).not.toHaveBeenCalled()
    })

    test('a link without an address is looked up in every Gmail mailbox of the user', async () => {
        openGmailMessageLink(`https://mail.google.com/mail/u/0/#all/${MESSAGE}`, { navigate })
        await settle()
        expect(fetchEmailLineMessageStates.mock.calls.map(([key]) => key)).toEqual(['mine', 'work'])
        expect(openEmailLink.mock.calls[0][0].gmailEmail).toBe('me@example.com')
    })

    test.each([
        ['the message is gone', async () => [{ messageId: MESSAGE, threadId: '', exists: false }]],
        ['the server does not send threads yet', async () => [{ messageId: MESSAGE, exists: true }]],
        ['the lookup fails', () => Promise.reject(new Error('EMAIL_AUTH_EXPIRED'))],
    ])('the web link opens when %s', async (_name, lookup) => {
        fetchEmailLineMessageStates.mockImplementation(lookup)
        expect(openGmailMessageLink(LINK, { navigate })).toBe(true)
        await settle()
        expect(navigate.mock.calls).toEqual([[LINK]])
        expect(openEmailLink).not.toHaveBeenCalled()
    })

    test('the web link opens when the mailbox does not answer in time', async () => {
        fetchEmailLineMessageStates.mockReturnValue(new Promise(() => {}))
        openGmailMessageLink(LINK, { navigate })
        await settle()
        expect(navigate).not.toHaveBeenCalled()
        jest.advanceTimersByTime(THREAD_LOOKUP_TIMEOUT_MS)
        await settle()
        expect(navigate.mock.calls).toEqual([[LINK]])
    })

    test('a second tap while waiting is ignored, a later one works again', async () => {
        openGmailMessageLink(LINK, { navigate })
        expect(openGmailMessageLink(LINK, { navigate })).toBe(true)
        await settle()
        expect(openEmailLink).toHaveBeenCalledTimes(1)
        openGmailMessageLink(LINK, { navigate })
        await settle()
        expect(openEmailLink).toHaveBeenCalledTimes(2)
    })

    test('everything else opens as before', () => {
        expect(openGmailMessageLink('https://example.com', { navigate })).toBe(false)
        expect(openGmailMessageLink(undefined, { navigate })).toBe(false)
        // Somebody else's mailbox.
        expect(openGmailMessageLink(LINK.replace('me%40', 'other%40'), { navigate })).toBe(false)
        jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
        expect(openGmailMessageLink(LINK, { navigate })).toBe(false)
        jest.restoreAllMocks()
        // The desktop.
        expect(openGmailMessageLink(LINK, { navigate })).toBe(false)
        expect(fetchEmailLineMessageStates).not.toHaveBeenCalled()
        expect(navigate).not.toHaveBeenCalled()
    })
})
