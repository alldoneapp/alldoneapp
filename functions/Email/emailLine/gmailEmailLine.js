'use strict'

const { google } = require('googleapis')
const { getAuthorizedOAuth2Client } = require('../../GoogleOAuth/googleOAuthHandler')
const { isExpiredAccessTokenError, runWithGoogleAuthRetry } = require('../../GoogleOAuth/googleAuthRetry')
const { parseListUnsubscribe, chunk } = require('./emailLineShared')
const { isAuthError } = require('./emailLineErrors')
const {
    buildLabelSummaryCacheKey,
    getCachedLabelSummary,
    isLabelSummaryInFlight,
    runLabelSummaryOnce,
} = require('./gmailLabelSummaryCache')
const {
    getCachedResolvedThreadIds,
    cacheResolvedThreadIds,
    invalidateResolvedThreadIds,
} = require('./gmailResolvedThreadCache')

const MESSAGES_PER_PAGE = 25
const NO_LABEL_ID = '__NO_LABEL__'
// The No-label bucket is the inbox threads carrying no user label on any message. We resolve
// it at the thread level as (inbox threads − has:userlabels threads) — the exact complement
// of Gmail's per-message has:nouserlabels, which leaked already-labeled threads that merely
// contained a later unlabeled reply. This is independent of MAX_LABELS_TO_INSPECT (it's one
// query, not per-label enumeration). See collectLabeledThreadIds.
const HAS_USER_LABELS_SEARCH_QUERY = 'has:userlabels'
// Hard cap on how many messages (mark-read) or threads (archive) a single sweep
// invocation touches.
const SWEEP_LIMIT = 500
const BATCH_MODIFY_CHUNK = 100
// Bounds for the read-state lookup behind the email-comment read sync (AT-2376). Gmail has no
// batch "get labels for these ids" call, so it is one get per message: cap how many a single call
// may ask for, and how many run concurrently, so a large unread backlog cannot hammer the API.
const MESSAGE_STATE_LIMIT = 200
const MESSAGE_STATE_CHUNK = 20
// threads.modify is one call per thread (unlike messages.batchModify); bound the
// concurrent calls so a large sweep doesn't trip Gmail's per-user rate limits.
const THREAD_MODIFY_CHUNK = 20
// A user label can sit on a message that is NOT in the inbox (a sent reply, an older
// archived message) while the thread still lives in the inbox via a different message.
// Gmail's labelIds filter matches per-message, so a [label, INBOX] query misses those
// threads entirely. We instead resolve "in the inbox AND carrying the label" at the
// thread level by intersecting the label's thread ids with the inbox's thread ids.
// Both scans are capped so a huge label or inbox can't run unbounded.
const INBOX_THREAD_ID_LIMIT = 1000
const LABEL_THREAD_ID_LIMIT = 1000
// Cap on the has:userlabels scan behind the No-label bucket. Only labeled threads that also
// sit in the inbox (≤ INBOX_THREAD_ID_LIMIT) matter and Gmail returns newest first, so this
// covers real mailboxes; beyond it the No-label count degrades gracefully — and identically
// across count/list/sweep, which all subtract the same set, so they never disagree.
const LABELED_THREAD_ID_LIMIT = 2000
// threads.list accepts up to 500 ids per page; the id scans are latency-bound by their
// sequential pagination, so fetching the caps above takes 2-4 round trips instead of 10-20.
const THREAD_ID_PAGE_SIZE = 500
const METADATA_HEADERS = ['Subject', 'From', 'Date', 'List-Unsubscribe', 'List-Unsubscribe-Post']
// getAuthorizedOAuth2Client reads the token document, may refresh it, and writes lastUsed. A
// merged-label modal can invoke several callables for the same account within a few seconds, so
// doing that work per section dominates the request time and creates unnecessary Firestore traffic.
// Cache the in-flight/resolved Gmail client briefly inside a warm function instance. Gmail access
// tokens live much longer than this; the short TTL also bounds how long a reconnect/revocation could
// be hidden. A forced rebuild after a 401 deliberately bypasses this cache.
const GMAIL_CLIENT_TTL_MS = 30 * 1000
const gmailClientCache = new Map()

// Gmail system labels we never surface as chips. Everything else that is a
// user label (type === 'user') or the INBOX is eligible.
const EXCLUDED_SYSTEM_LABEL_IDS = new Set([
    'SPAM',
    'TRASH',
    'DRAFT',
    'DRAFTS',
    'CHAT',
    'SENT',
    'IMPORTANT',
    'STARRED',
    'UNREAD',
    'CATEGORY_PERSONAL',
    'CATEGORY_SOCIAL',
    'CATEGORY_PROMOTIONS',
    'CATEGORY_UPDATES',
    'CATEGORY_FORUMS',
])

// Cap how many labels we fan out inbox count queries for. The eligible labels are sorted
// INBOX → Alldone/* → alphabetical and then truncated to this many, so the cap must comfortably
// exceed a realistic mailbox's label count — otherwise a label past the cut (e.g. one starting
// with "P") gets no thread count and therefore no chip at all, even with mail sitting in the
// inbox. Accounts that sync IMAP/Superhuman/Apple-Mail pseudo-folders as Gmail user labels can
// easily carry 30–40 labels, so 25 silently dropped real ones. Raising the ceiling is bounded by
// LABEL_DETAIL_CONCURRENCY below, which throttles the per-label fan-out so a label-heavy mailbox
// can't burst enough threads.list/messages.list calls at once to trip Gmail's per-user rate limit.
const MAX_LABELS_TO_INSPECT = 60
// Per-label detail lookups (countInboxThreads + countInboxUnread ≈ 15 Gmail quota units each) run
// in waves of this size rather than all at once. With the ceiling above a mailbox could otherwise
// fire ~60 label lookups concurrently (~900 units) and hit Gmail's ~250 unit/user/sec limit; a
// small wave keeps the instantaneous burst well under that while still counting labels in parallel.
const LABEL_DETAIL_CONCURRENCY = 8
const ALLDONE_LABEL_PREFIX = 'Alldone/'

async function getGmailClient(userId, projectId, { forceRefresh = false } = {}) {
    const key = `${userId}:${projectId}`
    // A forced rebuild is the recovery path after Gmail rejected the token, so it must not
    // be served the cached client that is holding exactly that rejected token.
    if (!forceRefresh) {
        const cached = gmailClientCache.get(key)
        if (cached && Date.now() - cached.cachedAt < GMAIL_CLIENT_TTL_MS) return cached.promise
    }

    const promise = (async () => {
        // Full credentials (refresh token + expiry), not a bare access token: the client can
        // then refresh on its own, and getAuthorizedOAuth2Client has already replaced a stored
        // token that was expired or of unknown age.
        const auth = await getAuthorizedOAuth2Client(userId, projectId, 'gmail', { forceRefresh })
        return google.gmail({ version: 'v1', auth })
    })()
    gmailClientCache.set(key, { cachedAt: Date.now(), promise })
    try {
        return await promise
    } catch (error) {
        // Authentication or transient setup failures must be retryable immediately.
        if (gmailClientCache.get(key)?.promise === promise) gmailClientCache.delete(key)
        throw error
    }
}

// Runs a Gmail operation, recovering once from a rejected access token (401) by
// force-refreshing and rebuilding the client. Wrap only idempotent/read-only work: `run` can
// execute twice. A dead refresh token throws GoogleAuthRevokedError out of the rebuild, so
// this never loops on a connection that genuinely needs reconnecting.
function withGmailClient(userId, projectId, run) {
    return runWithGoogleAuthRetry(forceRefresh => getGmailClient(userId, projectId, { forceRefresh }), run)
}

// A Gmail message that no longer exists (deleted, or purged from Trash) answers 404. googleapis
// surfaces that as `code`/`response.status` 404, and older wrappers only in the message text.
function isMessageNotFoundError(error) {
    if (error?.code === 404 || error?.response?.status === 404) return true
    const message = String(error?.message || '')
    return message.includes('Requested entity was not found') || message.includes('Not Found')
}

function stripLabelPrefix(name = '') {
    if (typeof name !== 'string') return ''
    if (name.startsWith(ALLDONE_LABEL_PREFIX)) return name.slice(ALLDONE_LABEL_PREFIX.length)
    // Nested user labels ("Clients/Acme") read better as just the leaf name.
    const parts = name.split('/')
    return parts[parts.length - 1] || name
}

function isEligibleLabel(label) {
    if (!label || !label.id) return false
    if (label.id === 'INBOX') return true
    if (EXCLUDED_SYSTEM_LABEL_IDS.has(label.id)) return false
    if (label.id.startsWith('CATEGORY_')) return false
    return label.type === 'user'
}

// INBOX first, then Alldone/* labels, then alphabetical by display name.
function compareLabels(a, b) {
    if (a.id === 'INBOX') return -1
    if (b.id === 'INBOX') return 1
    const aAlldone = (a.name || '').startsWith(ALLDONE_LABEL_PREFIX)
    const bAlldone = (b.name || '').startsWith(ALLDONE_LABEL_PREFIX)
    if (aAlldone !== bAlldone) return aAlldone ? -1 : 1
    return String(a.name || '').localeCompare(String(b.name || ''))
}

// Counts unread messages that are BOTH in the inbox AND carry the given label.
// We only ever consider inbox mail, so a label whose messages were auto-archived
// (e.g. Ads) contributes only the copies still sitting in the inbox — matching
// exactly what the label modal lists.
async function countInboxUnread(gmail, labelId) {
    const request = { labelIds: labelId === 'INBOX' ? ['INBOX', 'UNREAD'] : [labelId, 'INBOX', 'UNREAD'] }
    const response = await gmail.users.messages.list({ userId: 'me', ...request, maxResults: 100 })
    const messages = Array.isArray(response?.data?.messages) ? response.data.messages : []
    // Exact for the realistic inbox range; if a page overflows, fall back to the
    // estimate as a floor so a very large count isn't understated.
    if (response?.data?.nextPageToken) {
        return Math.max(messages.length, Number(response?.data?.resultSizeEstimate || messages.length))
    }
    return messages.length
}

// True for a normal user label (not the inbox itself, not the synthetic "no label"
// bucket) — the case where the label and the inbox status can live on different
// messages of the same thread, so thread-level resolution is required.
function isUserLabelBucket(labelId) {
    return !!labelId && labelId !== 'INBOX' && !isNoLabelId(labelId)
}

// The list paginates a user label's inbox threads over the resolved id set (see
// listMessagesForLabel), so its page token just carries the next offset.
const INBOX_LABEL_PAGE_TOKEN_PREFIX = 'inbox-label:'

function parseInboxLabelPageToken(pageToken) {
    if (typeof pageToken !== 'string' || !pageToken.startsWith(INBOX_LABEL_PAGE_TOKEN_PREFIX)) return 0
    const offset = Number.parseInt(pageToken.slice(INBOX_LABEL_PAGE_TOKEN_PREFIX.length), 10)
    return Number.isFinite(offset) && offset > 0 ? offset : 0
}

// Thread ids currently in the inbox (ids only, no per-message fetch). Reused across a
// summary's label counts and by the sweep, so we compute it once and intersect.
async function collectInboxThreadIds(gmail, limit = INBOX_THREAD_ID_LIMIT) {
    const ids = new Set()
    let pageToken
    do {
        const response = await gmail.users.threads.list({
            userId: 'me',
            labelIds: ['INBOX'],
            maxResults: THREAD_ID_PAGE_SIZE,
            pageToken,
        })
        const threads = Array.isArray(response?.data?.threads) ? response.data.threads : []
        for (const thread of threads) {
            if (thread?.id) ids.add(thread.id)
        }
        pageToken = response?.data?.nextPageToken || null
    } while (pageToken && ids.size < limit)
    return ids
}

// Thread ids that carry the given user label on ANY message (ids only). A sent reply
// tagged with the label keeps its thread in this set even though the reply is not in
// the inbox — which is exactly the case the old [label, INBOX] query dropped.
async function collectLabelThreadIds(gmail, labelId, limit = LABEL_THREAD_ID_LIMIT) {
    const ids = []
    let pageToken
    do {
        const response = await gmail.users.threads.list({
            userId: 'me',
            labelIds: [labelId],
            maxResults: THREAD_ID_PAGE_SIZE,
            pageToken,
        })
        const threads = Array.isArray(response?.data?.threads) ? response.data.threads : []
        for (const thread of threads) {
            if (thread?.id) ids.push(thread.id)
        }
        pageToken = response?.data?.nextPageToken || null
    } while (pageToken && ids.length < limit)
    return { ids, hasMore: !!pageToken }
}

// Inbox thread ids that carry the given user label on ANY message (label ∩ inbox),
// resolved at the thread level so a label living only on a sent/archived message of an
// inbox thread still counts. Backs a label's chip count.
async function collectInboxLabelThreadIds(gmail, labelId, inboxThreadIds) {
    if (!inboxThreadIds || inboxThreadIds.size === 0) return []
    const { ids: labelThreadIds } = await collectLabelThreadIds(gmail, labelId)
    return labelThreadIds.filter(id => inboxThreadIds.has(id))
}

// Unread inbox thread ids (ids only, no per-message fetch). Used to count the unread
// "no label" threads by set difference, the same thread-level way the total is counted.
async function collectUnreadInboxThreadIds(gmail, limit = INBOX_THREAD_ID_LIMIT) {
    const ids = new Set()
    let pageToken
    do {
        const response = await gmail.users.threads.list({
            userId: 'me',
            labelIds: ['INBOX', 'UNREAD'],
            maxResults: THREAD_ID_PAGE_SIZE,
            pageToken,
        })
        const threads = Array.isArray(response?.data?.threads) ? response.data.threads : []
        for (const thread of threads) {
            if (thread?.id) ids.add(thread.id)
        }
        pageToken = response?.data?.nextPageToken || null
    } while (pageToken && ids.size < limit)
    return ids
}

// Thread ids anywhere in the mailbox that carry a user label on ANY message (ids only) —
// Gmail's has:userlabels set, the exact complement of the has:nouserlabels bucket. Resolved
// at the thread level (no labelIds filter) so a thread labeled only on a sent/archived
// message is still included; subtracting it from the inbox yields the No-label bucket,
// independent of how many label chips we inspect (MAX_LABELS_TO_INSPECT).
async function collectLabeledThreadIds(gmail, limit = LABELED_THREAD_ID_LIMIT) {
    const ids = new Set()
    let pageToken
    do {
        const response = await gmail.users.threads.list({
            userId: 'me',
            q: HAS_USER_LABELS_SEARCH_QUERY,
            maxResults: THREAD_ID_PAGE_SIZE,
            pageToken,
        })
        const threads = Array.isArray(response?.data?.threads) ? response.data.threads : []
        for (const thread of threads) {
            if (thread?.id) ids.add(thread.id)
        }
        pageToken = response?.data?.nextPageToken || null
    } while (pageToken && ids.size < limit)
    return ids
}

// The members of a thread-id set that carry no user label, preserving the set's iteration
// order (newest first) so list/sweep can paginate the result by offset. `.length` gives the
// No-label count.
function filterUnlabeledThreadIds(threadIds, labeledThreadIds) {
    const result = []
    if (!threadIds) return result
    for (const id of threadIds) {
        if (!labeledThreadIds.has(id)) result.push(id)
    }
    return result
}

// Counts threads (conversations) sitting in the inbox that carry the given label,
// read or unread — the number a user thinks of as "emails left to deal with".
// `inboxThreadIds` is the shared inbox thread-id set (see collectInboxThreadIds);
// a user-label thread counts when it appears in that set (thread-level match).
async function countInboxThreads(gmail, labelId, inboxThreadIds, { userId, projectId } = {}) {
    if (labelId === 'INBOX') {
        return inboxThreadIds ? inboxThreadIds.size : 0
    }
    const threadIds = await collectInboxLabelThreadIds(gmail, labelId, inboxThreadIds)
    // This is the exact set (same intersection, same order) the label modal paginates over,
    // so warm its resolved-set cache — opening a label right after the chips load skips the
    // inbox+label rescans.
    if (userId && projectId) cacheResolvedThreadIds(userId, projectId, labelId, threadIds)
    return threadIds.length
}

async function getGmailLabelSummaryImpl(gmail, userId, projectId) {
    const listResponse = await gmail.users.labels.list({ userId: 'me' })
    const rawLabels = Array.isArray(listResponse?.data?.labels) ? listResponse.data.labels : []

    const eligible = rawLabels.filter(isEligibleLabel).sort(compareLabels).slice(0, MAX_LABELS_TO_INSPECT)

    // Resolve the inbox thread-id set once and intersect every user label against it,
    // so labels whose only inbox presence is via a non-inbox (sent) message still count.
    const inboxThreadIds = await collectInboxThreadIds(gmail)

    // Fan out per-label counts in bounded waves (see LABEL_DETAIL_CONCURRENCY) so a mailbox with
    // many labels doesn't burst dozens of Gmail list calls at once and trip the per-user rate
    // limit. chunk() preserves order, and Promise.all preserves order within each wave, so the
    // resulting array stays in the sorted eligible order.
    const detailed = []
    for (const labelWave of chunk(eligible, LABEL_DETAIL_CONCURRENCY)) {
        const waveResults = await Promise.all(
            labelWave.map(async label => {
                try {
                    const [threadCount, unreadCount] = await Promise.all([
                        countInboxThreads(gmail, label.id, inboxThreadIds, { userId, projectId }),
                        countInboxUnread(gmail, label.id),
                    ])
                    return {
                        labelId: label.id,
                        name: label.name || label.id,
                        displayName: label.id === 'INBOX' ? 'Inbox' : stripLabelPrefix(label.name),
                        threadCount,
                        unreadCount,
                        kind: label.id === 'INBOX' ? 'inbox' : 'user',
                    }
                } catch (error) {
                    return null
                }
            })
        )
        detailed.push(...waveResults)
    }
    // No-label = inbox threads minus the has:userlabels set (see buildNoLabelSummary),
    // resolved at the thread level independently of the top-N labels inspected above.
    const noLabel = await buildNoLabelSummary(gmail, inboxThreadIds, { userId, projectId })

    // Keep only labels with inbox threads, but always keep INBOX so the line
    // can render its Inbox Zero state.
    const labels = detailed.filter(Boolean).filter(label => label.threadCount > 0 || label.labelId === 'INBOX')
    if (noLabel.threadCount > 0) labels.push(noLabel)

    const inboxUnread = labels.find(label => label.labelId === 'INBOX')?.unreadCount || 0

    return {
        labels,
        inboxUnread,
    }
}

function getHeader(headers, name) {
    if (!Array.isArray(headers)) return ''
    const lower = name.toLowerCase()
    const match = headers.find(header => String(header.name || '').toLowerCase() === lower)
    return match ? match.value || '' : ''
}

function decodeBase64Url(data = '') {
    if (!data) return ''
    return Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
}

// Walks a Gmail payload tree for the first text/plain part.
function extractPlainTextBody(payload) {
    if (!payload) return ''
    if (payload.mimeType === 'text/plain' && payload.body?.data) return decodeBase64Url(payload.body.data)
    if (Array.isArray(payload.parts)) {
        for (const part of payload.parts) {
            const text = extractPlainTextBody(part)
            if (text) return text
        }
    }
    return ''
}

// Fetches the subject/from/body of a message so a reply can be composed.
async function getMessageContextImpl(gmail, userId, projectId, messageId) {
    const detail = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' })
    const data = detail?.data || {}
    const headers = data.payload?.headers || []
    const body = extractPlainTextBody(data.payload) || data.snippet || ''
    return {
        subject: getHeader(headers, 'Subject'),
        from: getHeader(headers, 'From'),
        snippet: data.snippet || '',
        body: body.slice(0, 4000),
        bodyText: body,
        date: getHeader(headers, 'Date'),
        threadId: data.threadId || '',
    }
}

// Deep link that opens a specific message in Gmail for the connected account.
function buildGmailMessageUrl(emailAddress, messageId) {
    const continueUrl = `https://mail.google.com/mail/u/0/${
        emailAddress ? `?authuser=${encodeURIComponent(emailAddress)}` : ''
    }#all/${encodeURIComponent(messageId)}`
    if (!emailAddress) return continueUrl
    return `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(
        emailAddress
    )}&continue=${encodeURIComponent(continueUrl)}&service=mail`
}

function isNoLabelId(labelId) {
    return labelId === NO_LABEL_ID
}

function listParamsForLabel(labelId) {
    if (!labelId || labelId === 'INBOX') return { labelIds: ['INBOX'] }
    return { labelIds: [labelId, 'INBOX'] }
}

// The no-label bucket is the inbox threads that carry no user label on any message.
// Both counts subtract the has:userlabels thread set from the inbox (total) and
// unread-inbox (unread) thread sets, so a thread already filed under a label — even via a
// sent/archived message — never leaks in, and the result doesn't depend on how many label
// chips the summary inspected.
async function buildNoLabelSummary(gmail, inboxThreadIds, { userId, projectId } = {}) {
    try {
        const [labeledThreadIds, unreadInboxThreadIds] = await Promise.all([
            collectLabeledThreadIds(gmail),
            collectUnreadInboxThreadIds(gmail),
        ])
        const unlabeledThreadIds = filterUnlabeledThreadIds(inboxThreadIds, labeledThreadIds)
        // Same set (and order) the No-label modal paginates over — warm its cache too.
        if (userId && projectId) cacheResolvedThreadIds(userId, projectId, NO_LABEL_ID, unlabeledThreadIds)
        const threadCount = unlabeledThreadIds.length
        const unreadCount = filterUnlabeledThreadIds(unreadInboxThreadIds, labeledThreadIds).length
        return {
            labelId: NO_LABEL_ID,
            name: 'No label',
            displayName: 'No label',
            threadCount,
            unreadCount,
            kind: 'no_label',
        }
    } catch (error) {
        return {
            labelId: NO_LABEL_ID,
            name: 'No label',
            displayName: 'No label',
            threadCount: 0,
            unreadCount: 0,
            kind: 'no_label',
        }
    }
}

function getMessageTimestamp(message = {}) {
    const internalDate = Number(message.internalDate || 0)
    if (Number.isFinite(internalDate) && internalDate > 0) return internalDate
    const headerDate = Date.parse(getHeader(message.payload?.headers || [], 'Date'))
    return Number.isFinite(headerDate) ? headerDate : 0
}

function pickThreadDisplayMessage(messages = [], labelId) {
    const sorted = [...messages].sort((a, b) => getMessageTimestamp(b) - getMessageTimestamp(a))
    const hasLabel = message => {
        const labelIds = Array.isArray(message.labelIds) ? message.labelIds : []
        return labelId === 'INBOX' ? labelIds.includes('INBOX') : labelIds.includes(labelId)
    }
    const isInbox = message => (Array.isArray(message.labelIds) ? message.labelIds : []).includes('INBOX')

    return (
        sorted.find(message => hasLabel(message) && isInbox(message)) ||
        sorted.find(isInbox) ||
        sorted.find(hasLabel) ||
        sorted[0] ||
        null
    )
}

function buildThreadRow(thread = {}, threadRef = {}, labelId, emailAddress) {
    const threadMessages = Array.isArray(thread.messages) ? thread.messages : []
    const messageIds = threadMessages.map(message => message.id).filter(Boolean)
    const displayMessage = pickThreadDisplayMessage(threadMessages, labelId)
    if (!displayMessage) return null

    const headers = displayMessage.payload?.headers || []
    const unsubscribeSource =
        threadMessages.find(message => getHeader(message.payload?.headers || [], 'List-Unsubscribe')) || displayMessage

    return {
        messageId: displayMessage.id || threadRef.id,
        messageIds,
        threadId: thread.id || displayMessage.threadId || threadRef.id || '',
        subject: getHeader(headers, 'Subject'),
        from: getHeader(headers, 'From'),
        date: getHeader(headers, 'Date'),
        snippet: displayMessage.snippet || thread.snippet || '',
        isUnread: threadMessages.some(message =>
            (Array.isArray(message.labelIds) ? message.labelIds : []).includes('UNREAD')
        ),
        webUrl: buildGmailMessageUrl(emailAddress, displayMessage.id || threadRef.id),
        needsReply: false,
        unsubscribe: parseListUnsubscribe(getHeader(unsubscribeSource.payload?.headers || [], 'List-Unsubscribe')),
    }
}

// Fetches the given threads (metadata) and builds a display row for each. A thread whose
// fetch throws (rate limit, transient Gmail error) is dropped from the rows but counted in
// `failedCount`, so the caller can tell "the label really has no inbox mail" apart from
// "every thread fetch failed" — both of which otherwise produce zero rows and no error.
async function fetchThreadRows(gmail, threadIds, labelId, emailAddress) {
    let failedCount = 0
    const rows = await Promise.all(
        threadIds.map(async id => {
            try {
                const detail = await gmail.users.threads.get({
                    userId: 'me',
                    id,
                    format: 'metadata',
                    metadataHeaders: METADATA_HEADERS,
                })
                return buildThreadRow(detail?.data || {}, { id }, labelId, emailAddress)
            } catch (error) {
                failedCount += 1
                return null
            }
        })
    )
    return { rows: rows.filter(Boolean), failedCount }
}

async function listMessagesForLabelImpl(
    gmail,
    userId,
    projectId,
    labelId,
    { pageToken, emailAddress } = {},
    timing = {}
) {
    const startedAt = timing.startedAt || Date.now()
    const clientReadyAt = Date.now()

    // A user label's inbox threads can carry the label on a non-inbox (sent) message and
    // can be old enough to fall outside the most-recent page of the label. A single
    // [label, INBOX] page both misses split-label threads and only sees the newest ones,
    // so it disagreed with the chip count. Instead resolve the full "in the inbox AND
    // carrying the label" set the same way the count does (thread-level intersection) and
    // paginate over it by offset — so the modal shows exactly what the chip counts.
    if (isUserLabelBucket(labelId)) {
        let targetThreadIds = getCachedResolvedThreadIds(userId, projectId, labelId)
        const cacheHit = !!targetThreadIds
        if (!targetThreadIds) {
            const [inboxThreadIds, { ids: labelThreadIds }] = await Promise.all([
                collectInboxThreadIds(gmail),
                collectLabelThreadIds(gmail, labelId),
            ])
            targetThreadIds = labelThreadIds.filter(id => inboxThreadIds.has(id))
            cacheResolvedThreadIds(userId, projectId, labelId, targetThreadIds)
        }
        const threadSetReadyAt = Date.now()
        const offset = parseInboxLabelPageToken(pageToken)
        const pageIds = targetThreadIds.slice(offset, offset + MESSAGES_PER_PAGE)
        const { rows: messages, failedCount } = await fetchThreadRows(gmail, pageIds, labelId, emailAddress)
        const rowsReadyAt = Date.now()
        const nextOffset = offset + MESSAGES_PER_PAGE
        const nextPageToken =
            nextOffset < targetThreadIds.length ? `${INBOX_LABEL_PAGE_TOKEN_PREFIX}${nextOffset}` : null
        console.log('[emailLineTiming] gmailLabelList', {
            bucket: 'label',
            cacheHit,
            clientMs: clientReadyAt - startedAt,
            resolveThreadSetMs: threadSetReadyAt - clientReadyAt,
            fetchRowsMs: rowsReadyAt - threadSetReadyAt,
            totalMs: rowsReadyAt - startedAt,
            targetThreadCount: targetThreadIds.length,
            rowCount: messages.length,
            failedCount,
            page: pageToken ? 'next' : 'first',
        })
        return {
            messages,
            nextPageToken,
            totalCount: targetThreadIds.length,
            failedCount,
            partialFailure: failedCount > 0,
        }
    }

    if (isNoLabelId(labelId)) {
        // No-label = inbox threads carrying no user label anywhere, resolved at the thread
        // level as (inbox − has:userlabels). This excludes a thread filed under a label even
        // when the label sits on a sent/archived message, is independent of the top-N labels
        // the chip summary inspects, and paginates by offset exactly like the label buckets —
        // so the modal shows exactly what the chip counts.
        let targetThreadIds = getCachedResolvedThreadIds(userId, projectId, labelId)
        const cacheHit = !!targetThreadIds
        if (!targetThreadIds) {
            const [inboxThreadIds, labeledThreadIds] = await Promise.all([
                collectInboxThreadIds(gmail),
                collectLabeledThreadIds(gmail),
            ])
            targetThreadIds = filterUnlabeledThreadIds(inboxThreadIds, labeledThreadIds)
            cacheResolvedThreadIds(userId, projectId, labelId, targetThreadIds)
        }
        const threadSetReadyAt = Date.now()
        const offset = parseInboxLabelPageToken(pageToken)
        const pageIds = targetThreadIds.slice(offset, offset + MESSAGES_PER_PAGE)
        const { rows: messages, failedCount } = await fetchThreadRows(gmail, pageIds, labelId, emailAddress)
        const rowsReadyAt = Date.now()
        const nextOffset = offset + MESSAGES_PER_PAGE
        const nextPageToken =
            nextOffset < targetThreadIds.length ? `${INBOX_LABEL_PAGE_TOKEN_PREFIX}${nextOffset}` : null
        console.log('[emailLineTiming] gmailLabelList', {
            bucket: 'no-label',
            cacheHit,
            clientMs: clientReadyAt - startedAt,
            resolveThreadSetMs: threadSetReadyAt - clientReadyAt,
            fetchRowsMs: rowsReadyAt - threadSetReadyAt,
            totalMs: rowsReadyAt - startedAt,
            targetThreadCount: targetThreadIds.length,
            rowCount: messages.length,
            failedCount,
            page: pageToken ? 'next' : 'first',
        })
        return {
            messages,
            nextPageToken,
            totalCount: targetThreadIds.length,
            failedCount,
            partialFailure: failedCount > 0,
        }
    }

    // The inbox itself is already inbox-scoped by its Gmail query, so a single paged
    // threads.list is exact.
    const listResponse = await gmail.users.threads.list({
        userId: 'me',
        ...listParamsForLabel(labelId),
        maxResults: MESSAGES_PER_PAGE,
        pageToken: pageToken || undefined,
    })
    const threadsListedAt = Date.now()
    const threadRefs = Array.isArray(listResponse?.data?.threads) ? listResponse.data.threads : []
    const nextPageToken = listResponse?.data?.nextPageToken || null
    const estimatedTotal = Number(listResponse?.data?.resultSizeEstimate)
    // A terminal page gives us an exact total. For a paginated inbox Gmail only exposes
    // resultSizeEstimate, which is still the provider's best count for the exact query.
    const totalCount = nextPageToken
        ? Number.isFinite(estimatedTotal)
            ? Math.max(threadRefs.length, estimatedTotal)
            : null
        : threadRefs.length
    const threadIds = threadRefs.map(ref => ref.id).filter(Boolean)
    const { rows: messages, failedCount } = await fetchThreadRows(gmail, threadIds, labelId, emailAddress)
    const rowsReadyAt = Date.now()
    console.log('[emailLineTiming] gmailLabelList', {
        bucket: 'inbox',
        cacheHit: false,
        clientMs: clientReadyAt - startedAt,
        listThreadsMs: threadsListedAt - clientReadyAt,
        fetchRowsMs: rowsReadyAt - threadsListedAt,
        totalMs: rowsReadyAt - startedAt,
        rowCount: messages.length,
        failedCount,
        page: pageToken ? 'next' : 'first',
    })
    return { messages, nextPageToken, totalCount, failedCount, partialFailure: failedCount > 0 }
}

// Ids of the newest unread inbox messages — a single list call, no per-message fetches.
async function getUnreadInboxMessageIdsImpl(gmail, userId, projectId, limit = 100) {
    const listResponse = await gmail.users.messages.list({
        userId: 'me',
        labelIds: ['INBOX', 'UNREAD'],
        maxResults: limit,
    })
    const refs = Array.isArray(listResponse?.data?.messages) ? listResponse.data.messages : []
    return refs.map(ref => ref.id).filter(Boolean)
}

// Newest unread inbox messages (subject/from/snippet only) for the needs-reply scan.
async function getUnreadInboxMessagesImpl(gmail, userId, projectId, limit = 15) {
    const listResponse = await gmail.users.messages.list({
        userId: 'me',
        labelIds: ['INBOX', 'UNREAD'],
        maxResults: limit,
    })
    const refs = Array.isArray(listResponse?.data?.messages) ? listResponse.data.messages : []
    const messages = await Promise.all(
        refs.map(async ref => {
            try {
                const detail = await gmail.users.messages.get({
                    userId: 'me',
                    id: ref.id,
                    format: 'metadata',
                    metadataHeaders: ['Subject', 'From'],
                })
                const data = detail?.data || {}
                const headers = data.payload?.headers || []
                return {
                    messageId: data.id || ref.id,
                    subject: getHeader(headers, 'Subject'),
                    from: getHeader(headers, 'From'),
                    snippet: data.snippet || '',
                }
            } catch (error) {
                return null
            }
        })
    )
    return messages.filter(Boolean)
}

// Reads the CURRENT mailbox state of specific messages: is it still unread, is it still in the
// inbox, does it still exist. This is the inbound half of the email-comment read sync (AT-2376) —
// Alldone chat comments created from emails have to follow what the user does in Gmail itself, and
// Gmail state is only ever discovered by asking for it (there is no push channel here).
//
// `format: 'minimal'` returns labelIds without the payload, which is the cheapest way to read both
// flags at once (1 quota unit per message, same as a list call). A message the user deleted in
// Gmail answers 404: that is reported as `exists: false` rather than swallowed, because "the mail
// is gone" is a definite state the caller can act on. Any OTHER failure is left OUT of the result
// entirely — an unknown state must never be mistaken for "handled", which would silently clear an
// unread comment the user has not seen.
async function getMessageStatesImpl(gmail, userId, projectId, messageIds) {
    const uniqueIds = [...new Set((messageIds || []).map(id => String(id || '').trim()).filter(Boolean))].slice(
        0,
        MESSAGE_STATE_LIMIT
    )
    const states = []

    for (const ids of chunk(uniqueIds, MESSAGE_STATE_CHUNK)) {
        const results = await Promise.all(
            ids.map(async id => {
                try {
                    const detail = await gmail.users.messages.get({ userId: 'me', id, format: 'minimal' })
                    const labelIds = Array.isArray(detail?.data?.labelIds) ? detail.data.labelIds : []
                    return {
                        messageId: id,
                        // The Gmail app opens conversations, not messages (AT-3400).
                        threadId: detail?.data?.threadId || '',
                        exists: true,
                        unread: labelIds.includes('UNREAD'),
                        inInbox: labelIds.includes('INBOX'),
                    }
                } catch (error) {
                    if (isMessageNotFoundError(error)) {
                        return { messageId: id, exists: false, unread: false, inInbox: false }
                    }
                    // Auth failures must still reach withGmailClient's one-shot retry (AT-2195).
                    if (error?.code === 401 || error?.response?.status === 401) throw error
                    console.warn('[emailLine] Could not read Gmail message state', {
                        messageId: id,
                        error: error?.message,
                    })
                    return null
                }
            })
        )
        results.filter(Boolean).forEach(state => states.push(state))
    }

    return { states }
}

async function batchModifyMessages(gmail, messageIds, requestBody) {
    for (const ids of chunk(messageIds, BATCH_MODIFY_CHUNK)) {
        await gmail.users.messages.batchModify({
            userId: 'me',
            requestBody: { ids, ...requestBody },
        })
    }
}

// Archiving happens at the THREAD level (threads.modify), never by batch-stripping INBOX
// from individual messages. Production karsten@alldone.app showed Gmail "ghost" inbox
// threads: no message carried INBOX anymore, yet the thread kept appearing in the inbox —
// in the Gmail UI, in in:inbox search, and in threads.list({labelIds:['INBOX']}). Against
// those, messages.batchModify(removeLabelIds:['INBOX']) is a successful no-op (nothing to
// remove), so "Archive all" reported processed>0 while the threads never left.
// threads.modify updates the thread's own inbox membership as well as its messages and
// verifiably dislodged the stuck threads where two message-level sweeps had failed.
async function archiveThreads(gmail, threadIds) {
    for (const ids of chunk(threadIds, THREAD_MODIFY_CHUNK)) {
        await Promise.all(
            ids.map(id =>
                gmail.users.threads.modify({
                    userId: 'me',
                    id,
                    requestBody: { removeLabelIds: ['INBOX'] },
                })
            )
        )
    }
}

// The email line lists threads, so the row-level archive must archive the row's whole
// conversation (like Gmail's own archive button) — and only thread-level modify can clear
// a ghost inbox thread (see archiveThreads). Resolve each message to its thread first.
async function archiveMessagesImpl(gmail, userId, projectId, messageIds) {
    const threadIds = []
    const seen = new Set()
    for (const ids of chunk(messageIds, BATCH_MODIFY_CHUNK)) {
        const details = await Promise.all(
            ids.map(id => gmail.users.messages.get({ userId: 'me', id, format: 'minimal' }))
        )
        for (const detail of details) {
            const threadId = detail?.data?.threadId
            if (threadId && !seen.has(threadId)) {
                seen.add(threadId)
                threadIds.push(threadId)
            }
        }
    }
    await archiveThreads(gmail, threadIds)
    invalidateResolvedThreadIds(userId, projectId)
    return { processed: messageIds.length }
}

async function markMessagesReadImpl(gmail, userId, projectId, messageIds) {
    await batchModifyMessages(gmail, messageIds, { removeLabelIds: ['UNREAD'] })
    return { processed: messageIds.length }
}

// The email line lists Gmail threads, not individual messages. Gmail can return a
// thread for [label, INBOX] even when one message has the user label and a newer
// sibling has INBOX, so sweeps must mutate inbox/unread messages across the
// whole visible thread.
async function collectThreadMessageIds(gmail, listParams, shouldModifyMessage) {
    const ids = []
    const seen = new Set()
    let pageToken
    let stoppedAtLimit = false

    do {
        const response = await gmail.users.threads.list({
            userId: 'me',
            ...listParams,
            maxResults: BATCH_MODIFY_CHUNK,
            pageToken,
        })
        const refs = Array.isArray(response?.data?.threads) ? response.data.threads : []
        const nextPageToken = response?.data?.nextPageToken || null
        const threads = await Promise.all(
            refs.map(async ref => {
                try {
                    const detail = await gmail.users.threads.get({
                        userId: 'me',
                        id: ref.id,
                        format: 'minimal',
                    })
                    return detail?.data || null
                } catch (error) {
                    return null
                }
            })
        )

        for (const thread of threads) {
            const messages = Array.isArray(thread?.messages) ? thread.messages : []
            for (const message of messages) {
                if (ids.length >= SWEEP_LIMIT) {
                    stoppedAtLimit = true
                    break
                }
                const id = message?.id
                if (!id || seen.has(id) || !shouldModifyMessage(message)) continue
                seen.add(id)
                ids.push(id)
            }
            if (stoppedAtLimit) break
        }

        pageToken = nextPageToken
    } while (!stoppedAtLimit && pageToken && ids.length < SWEEP_LIMIT)

    return { ids, hasMore: stoppedAtLimit || !!pageToken }
}

// Fetches the given threads (minimal) and collects the ids of their messages that pass
// the predicate, capped at SWEEP_LIMIT. Threads are fetched in batches to bound the
// number of concurrent Gmail calls.
async function collectMessageIdsFromThreads(gmail, threadIds, shouldModifyMessage) {
    const ids = []
    const seen = new Set()
    for (const batch of chunk(threadIds, BATCH_MODIFY_CHUNK)) {
        if (ids.length >= SWEEP_LIMIT) break
        const threads = await Promise.all(
            batch.map(async id => {
                try {
                    const detail = await gmail.users.threads.get({ userId: 'me', id, format: 'minimal' })
                    return detail?.data || null
                } catch (error) {
                    return null
                }
            })
        )
        for (const thread of threads) {
            const messages = Array.isArray(thread?.messages) ? thread.messages : []
            for (const message of messages) {
                if (ids.length >= SWEEP_LIMIT) break
                const id = message?.id
                if (!id || seen.has(id) || !shouldModifyMessage(message)) continue
                seen.add(id)
                ids.push(id)
            }
            if (ids.length >= SWEEP_LIMIT) break
        }
    }
    return ids
}

// Archive sweeps work on THREADS (threads.modify per target thread, see archiveThreads):
// the target set is resolved at the thread level anyway, and only a thread-level modify
// dislodges a ghost inbox thread whose messages carry no INBOX — the state that made
// message-level sweeps report processed>0 while nothing left the inbox. Mark-read sweeps
// stay message-level: they collect the target threads' UNREAD messages and batch-clear
// them, matching the message-level unread counts on the chip.
async function sweepLabelImpl(gmail, userId, projectId, labelId, action) {
    const isArchive = action === 'archiveAll'
    const matchesUnread = message => (Array.isArray(message?.labelIds) ? message.labelIds : []).includes('UNREAD')

    // Archives threads (archive) or clears UNREAD from the threads' messages (mark-read),
    // given the full resolved target set; caps at SWEEP_LIMIT threads per round. Archived
    // threads leave the inbox, so a follow-up round re-scans a smaller set and converges.
    const sweepThreads = async targetThreadIds => {
        const cappedThreadIds = targetThreadIds.slice(0, SWEEP_LIMIT)
        if (isArchive) {
            await archiveThreads(gmail, cappedThreadIds)
            return { processed: cappedThreadIds.length, remaining: targetThreadIds.length > cappedThreadIds.length }
        }
        const ids = await collectMessageIdsFromThreads(gmail, cappedThreadIds, matchesUnread)
        if (ids.length > 0) await batchModifyMessages(gmail, ids, { removeLabelIds: ['UNREAD'] })
        const remaining = ids.length >= SWEEP_LIMIT || targetThreadIds.length > cappedThreadIds.length
        return { processed: ids.length, remaining }
    }

    if (isNoLabelId(labelId)) {
        // Sweep only genuinely-unlabeled inbox threads, resolved at the thread level as
        // (inbox − has:userlabels). This mirrors the user-label sweep below and guarantees
        // an "Archive all" / "Mark all read" on No-label never touches mail already filed
        // under a label (even one on a sent/archived message).
        const [inboxThreadIds, labeledThreadIds] = await Promise.all([
            collectInboxThreadIds(gmail),
            collectLabeledThreadIds(gmail),
        ])
        const result = await sweepThreads(filterUnlabeledThreadIds(inboxThreadIds, labeledThreadIds))
        if (isArchive) invalidateResolvedThreadIds(userId, projectId)
        return result
    }

    // The inbox itself is defined by being in the inbox, so its scoped [INBOX] query
    // already selects the right threads.
    if (!isUserLabelBucket(labelId)) {
        if (isArchive) {
            const result = await sweepThreads([...(await collectInboxThreadIds(gmail))])
            invalidateResolvedThreadIds(userId, projectId)
            return result
        }
        const { ids, hasMore } = await collectThreadMessageIds(gmail, listParamsForLabel(labelId), matchesUnread)
        if (ids.length > 0) await batchModifyMessages(gmail, ids, { removeLabelIds: ['UNREAD'] })
        return { processed: ids.length, remaining: hasMore }
    }

    // A user label can sit on a non-inbox message (a sent reply), so resolve the threads
    // that are BOTH in the inbox and carry the label (thread-level intersection). This is
    // what makes "Archive all" work on conversation threads whose label is only on a
    // sent reply.
    const [inboxThreadIds, { ids: labelThreadIds }] = await Promise.all([
        collectInboxThreadIds(gmail),
        collectLabelThreadIds(gmail, labelId),
    ])
    const result = await sweepThreads(labelThreadIds.filter(id => inboxThreadIds.has(id)))
    if (isArchive) invalidateResolvedThreadIds(userId, projectId)
    return result
}

// ---------------------------------------------------------------------------
// Public entry points.
//
// Each one runs through withGmailClient, so a Gmail call that fails purely because the
// access token was rejected (401) is retried exactly once on a force-refreshed token
// instead of surfacing as EMAIL_AUTH_EXPIRED (AT-2195). Every operation below is
// read-only or an idempotent label mutation — archiving an already-archived thread and
// clearing an already-cleared UNREAD are both no-ops — so running twice is safe. Gold-
// spending or comment-posting work (draftReply, createTask) lives in emailLineService and
// is deliberately NOT wrapped; it only reaches Gmail through getMessageContext, which is.
// ---------------------------------------------------------------------------

// The mailbox's current historyId, or null when it cannot be read (the summary is then
// computed without the cache). A rejected token still throws so withGmailClient can refresh it.
async function readMailboxHistoryId(gmail) {
    try {
        const response = await gmail.users.getProfile({ userId: 'me' })
        const historyId = response?.data?.historyId
        return historyId ? String(historyId) : null
    } catch (error) {
        if (isExpiredAccessTokenError(error) || isAuthError(error)) throw error
        return null
    }
}

// Reuses a summary while the mailbox is unchanged (see gmailLabelSummaryCache.js). `mailboxKey`
// names the mailbox, normally its address, so the project key and the connection key the app
// both ask with share one entry; without it the request key is used.
async function getCachedGmailLabelSummaryImpl(gmail, userId, projectId, mailboxKey) {
    const startedAt = Date.now()
    const historyId = await readMailboxHistoryId(gmail)
    let cache = 'uncached'
    let summary
    if (!historyId) {
        summary = await getGmailLabelSummaryImpl(gmail, userId, projectId)
    } else {
        const key = buildLabelSummaryCacheKey(userId, mailboxKey || projectId)
        summary = getCachedLabelSummary(key, historyId)
        if (summary) {
            cache = 'hit'
        } else {
            cache = isLabelSummaryInFlight(key, historyId) ? 'joined' : 'miss'
            summary = await runLabelSummaryOnce(key, historyId, () =>
                getGmailLabelSummaryImpl(gmail, userId, projectId)
            )
        }
    }
    console.log('[emailLine] label summary', {
        cache,
        labels: summary.labels.length,
        durationMs: Date.now() - startedAt,
    })
    return summary
}

function getGmailLabelSummary(userId, projectId, { mailboxKey } = {}) {
    return withGmailClient(userId, projectId, gmail =>
        getCachedGmailLabelSummaryImpl(gmail, userId, projectId, mailboxKey)
    )
}

function getMessageContext(userId, projectId, messageId) {
    return withGmailClient(userId, projectId, gmail => getMessageContextImpl(gmail, userId, projectId, messageId))
}

function listMessagesForLabel(userId, projectId, labelId, options = {}) {
    // The timing log measures the whole call, including a token refresh and any retry.
    const startedAt = Date.now()
    return withGmailClient(userId, projectId, gmail =>
        listMessagesForLabelImpl(gmail, userId, projectId, labelId, options, { startedAt })
    )
}

function getUnreadInboxMessageIds(userId, projectId, limit = 100) {
    return withGmailClient(userId, projectId, gmail => getUnreadInboxMessageIdsImpl(gmail, userId, projectId, limit))
}

function getUnreadInboxMessages(userId, projectId, limit = 15) {
    return withGmailClient(userId, projectId, gmail => getUnreadInboxMessagesImpl(gmail, userId, projectId, limit))
}

function archiveMessages(userId, projectId, messageIds) {
    if (!Array.isArray(messageIds) || messageIds.length === 0) return Promise.resolve({ processed: 0 })
    return withGmailClient(userId, projectId, gmail => archiveMessagesImpl(gmail, userId, projectId, messageIds))
}

function markMessagesRead(userId, projectId, messageIds) {
    if (!Array.isArray(messageIds) || messageIds.length === 0) return Promise.resolve({ processed: 0 })
    return withGmailClient(userId, projectId, gmail => markMessagesReadImpl(gmail, userId, projectId, messageIds))
}

function sweepLabel(userId, projectId, labelId, action) {
    return withGmailClient(userId, projectId, gmail => sweepLabelImpl(gmail, userId, projectId, labelId, action))
}

function getMessageStates(userId, projectId, messageIds) {
    if (!Array.isArray(messageIds) || messageIds.length === 0) return Promise.resolve({ states: [] })
    return withGmailClient(userId, projectId, gmail => getMessageStatesImpl(gmail, userId, projectId, messageIds))
}

module.exports = {
    getGmailClient,
    withGmailClient,
    getGmailLabelSummary,
    listMessagesForLabel,
    archiveMessages,
    markMessagesRead,
    sweepLabel,
    getMessageContext,
    getMessageStates,
    getUnreadInboxMessageIds,
    getUnreadInboxMessages,
    stripLabelPrefix,
    buildGmailMessageUrl,
    NO_LABEL_ID,
    EXCLUDED_SYSTEM_LABEL_IDS,
    MAX_LABELS_TO_INSPECT,
    SWEEP_LIMIT,
    invalidateResolvedThreadIds,
}
