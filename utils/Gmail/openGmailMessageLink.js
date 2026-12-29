import { Platform } from 'react-native'

import store from '../../redux/store'
import { fetchEmailLineMessageStates } from '../backends/EmailLine/emailLineBackend'
import { listEmailConnections, PROVIDER_GOOGLE } from '../IntegrationProviders'
import { shouldUseDirectGmailUrl } from './gmailTaskUtils'
import { openEmailLink } from './openEmailLink'

// Android only follows an app link within about five seconds of the tap.
export const THREAD_LOOKUP_TIMEOUT_MS = 4000

const pendingLinks = new Set()

const navigateTo = url => {
    window.location.href = url
}

const parseUrl = value => {
    try {
        return new URL(value)
    } catch (error) {
        return null
    }
}

/**
 * The mailbox and message of a web link to one Gmail message, or null for every other link. These are
 * the links Alldone writes: `…/mail/u/0/?authuser=<address>#all/<id>`, also inside Google's account
 * chooser. `gmailEmail` is empty when the link names no address. The ids Gmail itself puts in its address
 * bar (`#inbox/FMfcg…`) are different ones that the Gmail API does not know.
 */
export function parseGmailMessageLink(value) {
    let url = parseUrl(value)
    let chosenEmail = ''
    if (url?.hostname === 'accounts.google.com' && url.pathname === '/AccountChooser') {
        chosenEmail = url.searchParams.get('Email') || ''
        url = parseUrl(url.searchParams.get('continue'))
    }
    if (url?.protocol !== 'https:' || url.hostname !== 'mail.google.com') return null

    const messageId = url.hash.match(/^#(?:all|inbox)\/([0-9a-f]{10,16})$/i)?.[1]
    if (!messageId) return null
    // `authuser` may also be the position of the account in the browser ("0"), which names no mailbox.
    const gmailEmail = [url.searchParams.get('authuser'), chosenEmail].find(email => email?.includes('@')) || ''
    return { gmailEmail: gmailEmail.trim().toLowerCase(), messageId }
}

const findMailboxes = gmailEmail =>
    listEmailConnections(store.getState().loggedUser || {}).filter(
        ({ provider, email }) =>
            provider === PROVIDER_GOOGLE && email && (!gmailEmail || email.trim().toLowerCase() === gmailEmail)
    )

// The message's conversation, from the mailbox that holds it, or null when no mailbox could say.
async function findConversation(mailboxes, messageId) {
    const lookups = mailboxes.map(async ({ connectionId, email }) => {
        const states = await fetchEmailLineMessageStates(connectionId, [messageId]).catch(() => [])
        const threadId = states.find(state => state?.messageId === messageId)?.threadId
        return threadId ? { gmailEmail: email, messageId, threadId } : null
    })
    let timer
    const timeout = new Promise(resolve => {
        timer = setTimeout(() => resolve([]), THREAD_LOOKUP_TIMEOUT_MS)
    })
    const found = await Promise.race([Promise.all(lookups), timeout])
    clearTimeout(timer)
    return found.find(Boolean) || null
}

/**
 * Opens a web link to a Gmail message in the Gmail app (AT-3400). Returns false when the link is not such
 * a link, this is not a phone or tablet, or the mailbox is not one of the user's: the caller then opens it
 * as usual. The link names the message but the app needs the conversation, so the mailbox is asked first;
 * without an answer the web link opens in place, because a new tab is refused that long after the tap.
 */
export function openGmailMessageLink(url, { navigate = navigateTo } = {}) {
    const runtime = { platform: Platform.OS }
    if (typeof url !== 'string' || !shouldUseDirectGmailUrl(runtime) || navigator.onLine === false) return false

    const link = parseGmailMessageLink(url)
    const mailboxes = link ? findMailboxes(link.gmailEmail) : []
    if (mailboxes.length === 0) return false

    // The answer takes a moment, and nothing visible happens until then: ignore a second tap.
    if (pendingLinks.has(url)) return true
    pendingLinks.add(url)
    findConversation(mailboxes, link.messageId)
        .then(email => (email ? openEmailLink(email, { navigate }) : navigate(url)))
        .finally(() => pendingLinks.delete(url))
    return true
}
