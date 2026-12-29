import {
    buildConnectionId,
    CONNECTION_SERVICE_EMAIL,
    PROVIDER_GOOGLE,
    PROVIDER_MICROSOFT,
} from '../IntegrationProviders'
import { getSafeNavigationUrl } from '../safeUrl'

export function getGmailTaskData(taskOrGmailData) {
    if (!taskOrGmailData) return null
    if ('gmailData' in Object(taskOrGmailData)) return taskOrGmailData.gmailData
    return taskOrGmailData
}

export function getEmailTaskArchiveData(taskOrGmailData) {
    const gmailData = getGmailTaskData(taskOrGmailData)
    if (!gmailData) return null

    const messageIds = [
        ...(Array.isArray(gmailData.messageIds) ? gmailData.messageIds : []),
        gmailData.messageId,
    ].reduce((ids, messageId) => {
        const normalizedId = typeof messageId === 'string' ? messageId.trim() : ''
        if (normalizedId && !ids.includes(normalizedId)) ids.push(normalizedId)
        return ids
    }, [])
    if (messageIds.length === 0) return null

    const storedConnectionId = [gmailData.connectionId, gmailData.connectionProjectId, gmailData.projectId].find(
        value => typeof value === 'string' && value.trim()
    )
    const emailAddress =
        typeof (gmailData.gmailEmail || gmailData.email) === 'string'
            ? (gmailData.gmailEmail || gmailData.email).trim()
            : ''
    const provider = gmailData.provider === PROVIDER_MICROSOFT ? PROVIDER_MICROSOFT : PROVIDER_GOOGLE
    const connectionProjectId = storedConnectionId
        ? storedConnectionId.trim()
        : emailAddress
          ? buildConnectionId(CONNECTION_SERVICE_EMAIL, provider, emailAddress)
          : ''

    return connectionProjectId ? { connectionProjectId, messageIds } : null
}

export function isEmailLinkedTask(taskOrGmailData) {
    return !!getEmailTaskArchiveData(taskOrGmailData)
}

export function isGmailLabelFollowUpTask(taskOrGmailData) {
    const gmailData = getGmailTaskData(taskOrGmailData)
    return gmailData?.origin === 'gmail_label_follow_up' && !!gmailData?.messageId
}

export function isInboxSummaryGmailTask(taskOrGmailData) {
    const gmailData = getGmailTaskData(taskOrGmailData)
    return !!gmailData && !isGmailLabelFollowUpTask(gmailData)
}

function getBrowserRuntime() {
    if (typeof navigator === 'undefined') return {}
    return {
        userAgent: navigator.userAgent || '',
        maxTouchPoints: navigator.maxTouchPoints || 0,
    }
}

// iPadOS reports a Mac user agent; only the touch points tell the two apart.
function isIosRuntime(runtime = {}) {
    const browserRuntime = getBrowserRuntime()
    const platform = runtime.platform || 'web'
    const userAgent = runtime.userAgent ?? browserRuntime.userAgent ?? ''
    const maxTouchPoints = runtime.maxTouchPoints ?? browserRuntime.maxTouchPoints ?? 0

    if (platform === 'ios') return true
    if (platform !== 'web') return false

    return /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)
}

function isAndroidRuntime(runtime = {}) {
    const platform = runtime.platform || 'web'
    const userAgent = runtime.userAgent ?? getBrowserRuntime().userAgent ?? ''

    return platform === 'android' || (platform === 'web' && /Android/i.test(userAgent))
}

export function shouldUseDirectGmailUrl(runtime = {}) {
    return isAndroidRuntime(runtime) || isIosRuntime(runtime)
}

function getDirectGmailUrl(url, gmailEmail) {
    let directUrl = url

    try {
        const parsedUrl = new URL(directUrl)
        if (parsedUrl.hostname === 'accounts.google.com' && parsedUrl.pathname === '/AccountChooser') {
            directUrl = parsedUrl.searchParams.get('continue') || directUrl
        }
    } catch (error) {
        return directUrl
    }

    if (!gmailEmail) return directUrl

    try {
        const parsedUrl = new URL(directUrl)
        if (parsedUrl.hostname !== 'mail.google.com') return directUrl
        parsedUrl.searchParams.set('authuser', gmailEmail)
        return parsedUrl.toString()
    } catch (error) {
        return directUrl
    }
}

// AT-3200: a task updated by a newer email links that email. The server keeps the newest linked
// email in `gmailData.latestMessage` (functions/Email/emailTaskLatestMessage.js) and never moves it
// back to an older one; `messageId` stays the email the task was created from.
export function getEmailTaskLinkMessage(taskOrGmailData) {
    const gmailData = getGmailTaskData(taskOrGmailData)
    if (!gmailData) return null
    const latest = gmailData.latestMessage
    const latestId = typeof latest?.messageId === 'string' ? latest.messageId.trim() : ''
    if (latestId) {
        return { messageId: latestId, threadId: latest.threadId, webUrl: getSafeNavigationUrl(latest.webUrl) }
    }
    return { messageId: gmailData.messageId, threadId: gmailData.threadId, webUrl: gmailData.webUrl }
}

export function getGmailTaskWebUrl(taskOrGmailData, runtime = {}) {
    const gmailData = getGmailTaskData(taskOrGmailData)
    const linkMessage = getEmailTaskLinkMessage(gmailData)
    if (gmailData?.provider === 'microsoft') {
        return linkMessage?.webUrl || gmailData.webUrl || 'https://outlook.office.com/mail/'
    }
    const gmailEmail = gmailData?.gmailEmail || gmailData?.email
    const messageId = linkMessage?.messageId
    let continueUrl = null

    if (gmailEmail && messageId) {
        continueUrl = `https://mail.google.com/mail/u/0/?authuser=${encodeURIComponent(
            gmailEmail
        )}#all/${encodeURIComponent(messageId)}`
    } else if (linkMessage?.webUrl || gmailData?.webUrl) {
        continueUrl = linkMessage?.webUrl || gmailData.webUrl
    } else if (gmailEmail) {
        continueUrl = `https://mail.google.com/mail/u/0/?authuser=${encodeURIComponent(gmailEmail)}`
    }

    if (!continueUrl) return null
    if (!gmailEmail) return continueUrl
    if (shouldUseDirectGmailUrl(runtime)) return getDirectGmailUrl(continueUrl, gmailEmail)

    return `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(
        gmailEmail
    )}&continue=${encodeURIComponent(continueUrl)}&service=mail`
}

// The Gmail API's thread id is hexadecimal; the Gmail app takes the same number as a decimal.
function toGmailAppThreadNumber(threadId) {
    const id = typeof threadId === 'string' ? threadId.trim() : ''
    return /^[0-9a-f]{1,16}$/i.test(id) ? BigInt(`0x${id}`).toString(10) : ''
}

// The mailbox and conversation behind an email, in the form the Gmail app takes, or null. The thread must
// be the linked message's own: a collection to-do (AT-3135) holds emails of several threads.
function getGmailAppConversation(taskOrGmailData) {
    const gmailData = getGmailTaskData(taskOrGmailData)
    if (!gmailData || gmailData.provider === PROVIDER_MICROSOFT) return null

    const gmailEmail = String(gmailData.gmailEmail || gmailData.email || '').trim()
    const thread = toGmailAppThreadNumber(getEmailTaskLinkMessage(gmailData).threadId)
    return gmailEmail && thread ? { account: encodeURIComponent(gmailEmail), thread: `thread-f:${thread}` } : null
}

// AT-3400: the link that opens the email's conversation in the Gmail app on iPhone and iPad, or null.
// The app claims no https://mail.google.com links, so those open Gmail's mobile website, which shows
// the inbox. Google does not document this format; `thread-f:` plus the account address was confirmed
// on a real iPhone (12/2026). It opens the conversation, not one message in it.
export function getGmailIosAppUrl(taskOrGmailData, runtime = {}) {
    const conversation = isIosRuntime(runtime) ? getGmailAppConversation(taskOrGmailData) : null
    if (!conversation) return null

    return `googlegmail://conversation/?conversationID=${conversation.thread}&account=${conversation.account}`
}

// AT-3400: the same for Android. The Gmail app claims no https://mail.google.com links there either, but
// it does take gmail.app.goo.gl links, and reads `account` and the `th` of the wrapped link when `tf` is
// `cv`. Undocumented; read from the app itself (2026.05.11). The intent must name the Gmail app: Play
// services claims *.app.goo.gl too and hands the link to the browser. The browser opens the web link on
// its own when the Gmail app is missing.
export function getGmailAndroidAppUrl(taskOrGmailData, runtime = {}) {
    const conversation = isAndroidRuntime(runtime) ? getGmailAppConversation(taskOrGmailData) : null
    if (!conversation) return null

    const wrapped = `https://mail.google.com/mail/mu/mp/?tf=cv#cv/th=${encodeURIComponent(`#${conversation.thread}`)}`
    const webUrl = getGmailTaskWebUrl(taskOrGmailData, runtime)
    return (
        `intent://gmail.app.goo.gl/?link=${encodeURIComponent(wrapped)}&tf=cv&account=${conversation.account}` +
        '#Intent;scheme=https;package=com.google.android.gm;' +
        `S.browser_fallback_url=${encodeURIComponent(webUrl)};end`
    )
}

// The Gmail data a chip needs to open an email conversation topic's whole thread. Gmail's
// `#all/<id>` route accepts a thread id as well as a message id, so the regular message URL works.
export function getGmailThreadLinkData(emailThread) {
    const threadId = typeof emailThread?.threadId === 'string' ? emailThread.threadId.trim() : ''
    const gmailEmail = typeof emailThread?.gmailEmail === 'string' ? emailThread.gmailEmail.trim() : ''
    if (!threadId || !gmailEmail || (emailThread.provider && emailThread.provider !== 'google')) return null
    return { gmailEmail, messageId: threadId, threadId }
}
