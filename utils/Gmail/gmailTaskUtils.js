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

export function shouldUseDirectGmailUrl(runtime = {}) {
    const browserRuntime = getBrowserRuntime()
    const platform = runtime.platform || 'web'
    const userAgent = runtime.userAgent ?? browserRuntime.userAgent ?? ''
    const maxTouchPoints = runtime.maxTouchPoints ?? browserRuntime.maxTouchPoints ?? 0

    if (platform === 'android' || platform === 'ios') return true
    if (platform !== 'web') return false

    return /Android|iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)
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
        return { messageId: latestId, webUrl: getSafeNavigationUrl(latest.webUrl) }
    }
    return { messageId: gmailData.messageId, webUrl: gmailData.webUrl }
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

// The Gmail data a chip needs to open an email conversation topic's whole thread. Gmail's
// `#all/<id>` route accepts a thread id as well as a message id, so the regular message URL works.
export function getGmailThreadLinkData(emailThread) {
    const threadId = typeof emailThread?.threadId === 'string' ? emailThread.threadId.trim() : ''
    const gmailEmail = typeof emailThread?.gmailEmail === 'string' ? emailThread.gmailEmail.trim() : ''
    if (!threadId || !gmailEmail || (emailThread.provider && emailThread.provider !== 'google')) return null
    return { gmailEmail, messageId: threadId }
}
