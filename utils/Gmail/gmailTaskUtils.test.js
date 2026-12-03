import {
    getEmailTaskArchiveData,
    getEmailTaskLinkMessage,
    getGmailTaskWebUrl,
    getGmailThreadLinkData,
    isEmailLinkedTask,
} from './gmailTaskUtils'

describe('email task archive data', () => {
    test('resolves the connection and all linked message ids from an email task', () => {
        const task = {
            gmailData: {
                connectionId: 'email_google_12345678',
                messageId: 'message-1',
                messageIds: ['message-1', 'message-2', ''],
            },
        }

        expect(getEmailTaskArchiveData(task)).toEqual({
            connectionProjectId: 'email_google_12345678',
            messageIds: ['message-1', 'message-2'],
        })
        expect(isEmailLinkedTask(task)).toBe(true)
    })

    test('does not treat a regular task or an inbox summary as a linked email task', () => {
        expect(getEmailTaskArchiveData({ name: 'Regular task' })).toBeNull()
        expect(getEmailTaskArchiveData({ gmailData: { gmailEmail: 'me@example.com', unreadMails: 3 } })).toBeNull()
        expect(isEmailLinkedTask({ name: 'Regular task' })).toBe(false)
    })

    test('builds a provider connection id for legacy linked email data', () => {
        const data = getEmailTaskArchiveData({
            gmailData: { provider: 'microsoft', email: 'Me@Example.com', messageId: 'message-1' },
        })

        expect(data.connectionProjectId).toMatch(/^email_microsoft_[0-9a-f]{8}$/)
        expect(data.messageIds).toEqual(['message-1'])
    })
})

describe('Gmail task links', () => {
    const gmailData = {
        gmailEmail: 'person@example.com',
        messageId: 'message-1',
    }
    const directMessageUrl = 'https://mail.google.com/mail/u/0/?authuser=person%40example.com#all/message-1'

    test('uses a direct HTTPS Gmail message link on Android', () => {
        expect(
            getGmailTaskWebUrl(gmailData, {
                platform: 'web',
                userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126 Mobile',
            })
        ).toBe(directMessageUrl)
    })

    test('uses a direct HTTPS Gmail message link on iOS', () => {
        expect(
            getGmailTaskWebUrl(gmailData, {
                platform: 'web',
                userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile',
            })
        ).toBe(directMessageUrl)
    })

    test('keeps the account chooser on non-mobile browsers', () => {
        expect(
            getGmailTaskWebUrl(gmailData, {
                platform: 'web',
                userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126',
            })
        ).toBe(
            'https://accounts.google.com/AccountChooser?Email=person%40example.com&continue=https%3A%2F%2Fmail.google.com%2Fmail%2Fu%2F0%2F%3Fauthuser%3Dperson%2540example.com%23all%2Fmessage-1&service=mail'
        )
    })

    test('unwraps stored account-chooser links on mobile and preserves authuser', () => {
        expect(
            getGmailTaskWebUrl(
                {
                    gmailEmail: 'person@example.com',
                    webUrl: 'https://accounts.google.com/AccountChooser?Email=person%40example.com&continue=https%3A%2F%2Fmail.google.com%2Fmail%2Fu%2F0%2F%23inbox&service=mail',
                },
                { platform: 'ios' }
            )
        ).toBe('https://mail.google.com/mail/u/0/?authuser=person%40example.com#inbox')
    })
})

describe('the newest linked email (AT-3200)', () => {
    const task = {
        gmailData: {
            gmailEmail: 'person@example.com',
            messageId: 'message-a',
            webUrl: 'https://mail.google.com/mail/u/0/#all/message-a',
            latestMessage: { messageId: 'message-b', webUrl: 'https://mail.google.com/mail/u/0/#all/message-b' },
        },
    }

    test('the badge opens the newest email, not the one the task was created from', () => {
        expect(getEmailTaskLinkMessage(task)).toEqual({
            messageId: 'message-b',
            webUrl: 'https://mail.google.com/mail/u/0/#all/message-b',
        })
        expect(getGmailTaskWebUrl(task, { platform: 'ios' })).toBe(
            'https://mail.google.com/mail/u/0/?authuser=person%40example.com#all/message-b'
        )
        expect(getGmailTaskWebUrl(task, { platform: 'web', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toContain(
            '%23all%2Fmessage-b'
        )
    })

    test('without a newer email the origin email stays the target', () => {
        const { latestMessage, ...origin } = task.gmailData
        expect(getGmailTaskWebUrl(origin, { platform: 'ios' })).toMatch(/#all\/message-a$/)
        expect(getGmailTaskWebUrl({ ...origin, latestMessage: { messageId: ' ' } }, { platform: 'ios' })).toMatch(
            /#all\/message-a$/
        )
    })

    test('Outlook opens the newest email’s link, and never an unsafe one', () => {
        const outlook = {
            provider: 'microsoft',
            email: 'me@example.com',
            messageId: 'm-a',
            webUrl: 'https://outlook.office.com/mail/a',
            latestMessage: { messageId: 'm-b', webUrl: 'https://outlook.office.com/mail/b' },
        }
        expect(getGmailTaskWebUrl(outlook)).toBe('https://outlook.office.com/mail/b')
        expect(
            getGmailTaskWebUrl({ ...outlook, latestMessage: { messageId: 'm-b', webUrl: 'javascript:alert(1)' } })
        ).toBe('https://outlook.office.com/mail/a')
    })
})

describe('email conversation topics', () => {
    test('link to the whole Gmail thread', () => {
        const data = getGmailThreadLinkData({ threadId: 'thread-1', gmailEmail: 'me@example.com', provider: 'google' })
        expect(data).toEqual({ gmailEmail: 'me@example.com', messageId: 'thread-1' })
        expect(getGmailTaskWebUrl(data, { platform: 'web' })).toMatch(/all(\/|%2F)thread-1/)
    })

    test('need a thread and a Google mailbox', () => {
        expect(getGmailThreadLinkData(undefined)).toBeNull()
        expect(getGmailThreadLinkData({ gmailEmail: 'me@example.com' })).toBeNull()
        expect(getGmailThreadLinkData({ threadId: 't', gmailEmail: 'me@x.com', provider: 'microsoft' })).toBeNull()
    })
})
