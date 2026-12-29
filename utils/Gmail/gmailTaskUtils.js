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

export function shouldUseDirectGmailUrl(runtime = {}) {
    const platform = runtime.platform || 'web'
    const userAgent = runtime.userAgent ?? getBrowserRuntime().userAgent ?? ''

    if (platform === 'android' || isIosRuntime(runtime)) return true
    return platform === 'web' && /Android/i.test(userAgent)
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

// AT-3400: the link that opens the email's conversation in the Gmail app on iPhone and iPad, or null.
// The app claims no https://mail.google.com links, so those open Gmail's mobile website, which shows
// the inbox. Google does not document this format; `thread-f:` plus the account address was confirmed
// on a real iPhone (12/2026). It opens the conversation, not one message in it. The thread must be the
// linked message's own: a collection to-do (AT-3135) holds emails of several threads.
export function getGmailIosAppUrl(taskOrGmailData, runtime = {}) {
    const gmailData = getGmailTaskData(taskOrGmailData)
    if (!gmailData || gmailData.provider === PROVIDER_MICROSOFT || !isIosRuntime(runtime)) return null

    const gmailEmail = String(gmailData.gmailEmail || gmailData.email || '').trim()
    const thread = toGmailAppThreadNumber(getEmailTaskLinkMessage(gmailData).threadId)
    if (!gmailEmail || !thread) return null

    return `googlegmail://conversation/?conversationID=thread-f:${thread}&account=${encodeURIComponent(gmailEmail)}`
}

// The Gmail data a chip needs to open an email conversation topic's whole thread. Gmail's
// `#all/<id>` route accepts a thread id as well as a message id, so the regular message URL works.
export function getGmailThreadLinkData(emailThread) {
    const threadId = typeof emailThread?.threadId === 'string' ? emailThread.threadId.trim() : ''
    const gmailEmail = typeof emailThread?.gmailEmail === 'string' ? emailThread.gmailEmail.trim() : ''
    if (!threadId || !gmailEmail || (emailThread.provider && emailThread.provider !== 'google')) return null
    return { gmailEmail, messageId: threadId, threadId }
}
