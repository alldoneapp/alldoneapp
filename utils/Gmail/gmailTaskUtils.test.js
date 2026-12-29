import {
    getEmailTaskArchiveData,
    getEmailTaskLinkMessage,
    getGmailAndroidAppUrl,
    getGmailIosAppUrl,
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
        expect(data).toEqual({ gmailEmail: 'me@example.com', messageId: 'thread-1', threadId: 'thread-1' })
        expect(getGmailTaskWebUrl(data, { platform: 'web' })).toMatch(/all(\/|%2F)thread-1/)
    })

    test('need a thread and a Google mailbox', () => {
        expect(getGmailThreadLinkData(undefined)).toBeNull()
        expect(getGmailThreadLinkData({ gmailEmail: 'me@example.com' })).toBeNull()
        expect(getGmailThreadLinkData({ threadId: 't', gmailEmail: 'me@x.com', provider: 'microsoft' })).toBeNull()
    })
})

describe('the conversation in the Gmail app on iPhone and iPad (AT-3400)', () => {
    const IPHONE = { platform: 'web', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile' }
    const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
    const gmailData = {
        provider: 'google',
        gmailEmail: 'first+last@example.com',
        messageId: '1a2a33f55d3c6e10',
        threadId: '1a2a317272a8bf36',
    }
    const appUrl =
        'googlegmail://conversation/?conversationID=thread-f:1885373761627668278&account=first%2Blast%40example.com'

    test('takes the thread id as an exact decimal and names the account', () => {
        expect(getGmailIosAppUrl(gmailData, IPHONE)).toBe(appUrl)
        expect(getGmailIosAppUrl({ gmailData }, { platform: 'ios' })).toBe(appUrl)
        expect(getGmailIosAppUrl(gmailData, { platform: 'web', userAgent: MAC_UA, maxTouchPoints: 5 })).toBe(appUrl)
    })

    test('is for iOS only', () => {
        for (const runtime of [
            { platform: 'web', userAgent: MAC_UA, maxTouchPoints: 0 },
            {
                platform: 'web',
                userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 10) Chrome/140 Mobile',
                maxTouchPoints: 5,
            },
            { platform: 'android' },
        ]) {
            expect(getGmailIosAppUrl(gmailData, runtime)).toBeNull()
        }
    })

    test('opens the thread of the newest email, never the thread of an older one', () => {
        const latest = { messageId: '1a2c02e20658cf35', threadId: '1a2c02e20658cf35' }
        expect(getGmailIosAppUrl({ ...gmailData, latestMessage: latest }, IPHONE)).toContain(
            'thread-f:1885885513753743157&'
        )
        expect(getGmailIosAppUrl({ ...gmailData, latestMessage: { messageId: '1a2c02e20658cf35' } }, IPHONE)).toBeNull()
    })

    test('needs a Gmail mailbox and a real thread id', () => {
        expect(getGmailIosAppUrl(null, IPHONE)).toBeNull()
        expect(getGmailIosAppUrl({ ...gmailData, provider: 'microsoft' }, IPHONE)).toBeNull()
        expect(getGmailIosAppUrl({ ...gmailData, gmailEmail: '' }, IPHONE)).toBeNull()
        for (const threadId of [undefined, '', 'thread-1', '1a2a&account=x', '1a2a317272a8bf3600']) {
            expect(getGmailIosAppUrl({ ...gmailData, threadId }, IPHONE)).toBeNull()
        }
    })

    test('a conversation topic links its thread', () => {
        const data = getGmailThreadLinkData({ threadId: '1a2a317272a8bf36', gmailEmail: 'me@example.com' })
        expect(getGmailIosAppUrl(data, IPHONE)).toContain('thread-f:1885373761627668278&account=me%40example.com')
    })
})

describe('the conversation in the Gmail app on Android (AT-3400)', () => {
    const ANDROID = { platform: 'web', userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 10) Chrome/148 Mobile' }
    const gmailData = {
        provider: 'google',
        gmailEmail: 'first+last@example.com',
        messageId: '1a2a33f55d3c6e10',
        threadId: '1a2a317272a8bf36',
    }

    // Reads the link the way the Gmail app does (TrampolineActivity, 2026.05.11).
    const readLikeGmail = intentUrl => {
        const [target, extras] = intentUrl.split('#Intent;')
        const params = new URL(target.replace(/^intent:/, 'https:')).searchParams
        const wrapped = params.get('link')
        return {
            extras: extras.split(';'),
            host: new URL(wrapped).host,
            tf: params.get('tf'),
            account: params.get('account'),
            conversationId: decodeURIComponent(wrapped.split('#')[1].split('th=')[1].split('&')[0]),
        }
    }

    test('the exact link that the Gmail app accepted', () => {
        expect(getGmailAndroidAppUrl({ ...gmailData, gmailEmail: 'nobody@example.com' }, ANDROID)).toBe(
            'intent://gmail.app.goo.gl/?link=https%3A%2F%2Fmail.google.com%2Fmail%2Fmu%2Fmp%2F%3Ftf%3Dcv%23cv%2Fth%3D' +
                '%2523thread-f%253A1885373761627668278&tf=cv&account=nobody%40example.com' +
                '#Intent;scheme=https;package=com.google.android.gm;S.browser_fallback_url=' +
                encodeURIComponent(
                    'https://mail.google.com/mail/u/0/?authuser=nobody%40example.com#all/1a2a33f55d3c6e10'
                ) +
                ';end'
        )
    })

    test('names the Gmail app, the account and the conversation, and falls back to the web link', () => {
        const { extras, ...link } = readLikeGmail(getGmailAndroidAppUrl(gmailData, ANDROID))
        expect(link).toEqual({
            host: 'mail.google.com',
            tf: 'cv',
            account: 'first+last@example.com',
            conversationId: '#thread-f:1885373761627668278',
        })
        expect(extras).toEqual([
            'scheme=https',
            'package=com.google.android.gm',
            `S.browser_fallback_url=${encodeURIComponent(getGmailTaskWebUrl(gmailData, ANDROID))}`,
            'end',
        ])
    })

    test('is for Android only, and each phone gets one app link', () => {
        const iphone = { platform: 'web', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)' }
        const desktop = { platform: 'web', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 }
        expect(getGmailAndroidAppUrl(gmailData, iphone)).toBeNull()
        expect(getGmailAndroidAppUrl(gmailData, desktop)).toBeNull()
        expect(getGmailIosAppUrl(gmailData, ANDROID)).toBeNull()
    })

    test('needs a Gmail mailbox and the linked email’s own thread', () => {
        expect(getGmailAndroidAppUrl(null, ANDROID)).toBeNull()
        expect(getGmailAndroidAppUrl({ ...gmailData, provider: 'microsoft' }, ANDROID)).toBeNull()
        expect(getGmailAndroidAppUrl({ ...gmailData, gmailEmail: '' }, ANDROID)).toBeNull()
        expect(getGmailAndroidAppUrl({ ...gmailData, threadId: '1a2a;package=x' }, ANDROID)).toBeNull()
        expect(
            getGmailAndroidAppUrl({ ...gmailData, latestMessage: { messageId: '1a2c02e20658cf35' } }, ANDROID)
        ).toBeNull()
    })
})
