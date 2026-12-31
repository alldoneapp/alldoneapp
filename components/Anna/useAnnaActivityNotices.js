import { useEffect, useMemo, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { getFollowedFeedAmount, getRedChatNotifications } from '../../utils/notificationBadges'
import { annaActivityHistory } from './annaActivityHistory'
import { getAnnaActivitySourceChat, getAnnaThreadKey } from './annaActivityPlacement'
import { annaActivitySync } from './annaActivitySync'

const EMPTY = {}
// Visible messages can be acknowledged as read just after the unread snapshot arrives.
// Let that local reconciliation finish before turning a fleeting badge into permanent history.
const CHAT_NOTICE_SETTLE_MS = 300
// AT-3442: unread messages from before this session wait for the account's shared timeline, which may
// already hold their cards. Offline or without access they are filed after this time anyway.
export const ANNA_BACKLOG_SYNC_WAIT_MS = 3000
// The newest unread chats a session catches up on; one card each.
export const ANNA_BACKLOG_MAX_CHATS = 100
// All chat ids in one snapshot share a deadline. A read or a copy from another device
// removes only that id. The remaining messages still settle at the original deadline.
function cancelPending(pending, id) {
    const batch = pending.get(id)
    if (!batch) return
    pending.delete(id)
    batch.ids.delete(id)
    if (!batch.ids.size) clearTimeout(batch.timer)
}

const timestamp = value => {
    const number = value?.toMillis ? value.toMillis() : Number(value)
    return Number.isFinite(number) ? number : 0
}

// Read the same followed (red) activity that drives the app badges. A notice is
// only a local navigation hint: it neither reads the item nor messages Anna.
export function collectAnnaActivity({ user, projects, feeds, feedAmount, chats, activeChat }) {
    const events = []
    const names = new Map(projects.map(project => [project.id, project.name || '']))
    // The global feed watcher already applies membership/privacy and followed filtering.
    // Use its committed badge count too, rather than interpreting leftover payloads as new red activity.
    if (feedAmount > 0)
        Object.entries(feeds).forEach(([projectId, projectFeeds]) => {
            projectFeeds.forEach(feed => {
                if (!feed.id) return
                events.push({
                    id: `feed/${projectId}/${feed.objectTypes}/${feed.objectId}/${feed.id}`,
                    kind: 'feed',
                    occurredAt: timestamp(feed.lastChangeDate),
                    sourceProjectId: projectId,
                    path: `/projects/${projectId}/user/${user.uid}/updates/followed`,
                    projectName: names.get(projectId) || '',
                    entryText: feed.entryText || '',
                    source: feed,
                })
            })
        })
    const redChats = getRedChatNotifications(chats, activeChat, user)
    Object.entries(redChats).forEach(([projectId, projectChats]) => {
        Object.entries(projectChats).forEach(([chatId, chat]) => {
            if (!(chat?.totalFollowed > 0)) return
            const notifications = chat.followedNotifications || []
            notifications.forEach(notification => {
                if (!notification.commentId) return
                events.push({
                    id: `chat/${projectId}/${chatId}/${notification.commentId}`,
                    kind: 'chat',
                    occurredAt: timestamp(notification.date),
                    sourceProjectId: projectId,
                    path: `/projects/${projectId}/user/${user.uid}/chats/followed`,
                    projectName: names.get(projectId) || '',
                    source: notification,
                })
            })
        })
    })
    return events.sort((a, b) => a.occurredAt - b.occurredAt || a.id.localeCompare(b.id))
}

const NO_IDS = new Set()

// The ids of activity rows that are still unread: the same followed (red) activity that drives
// the app badges and created the rows. Opening the item (or reading it elsewhere) clears its
// badge and so turns its row's blue edge grey (AT-3046). Computed once per conversation, not per row.
export function useAnnaUnreadActivityIds() {
    const user = useSelector(state => state.loggedUser)
    const projects = useSelector(state => state.loggedUserProjects)
    const feeds = useSelector(state => state.followedFeedsData || EMPTY)
    const feedAmount = useSelector(getFollowedFeedAmount)
    const chats = useSelector(state => state.projectChatNotifications || EMPTY)
    const activeChat = useSelector(state => state.activeChatData)
    return useMemo(() => {
        if (!user?.uid) return NO_IDS
        const events = collectAnnaActivity({ user, projects: projects || [], feeds, feedAmount, chats, activeChat })
        return events.length ? new Set(events.map(event => event.id)) : NO_IDS
    }, [user, projects, feeds, feedAmount, chats, activeChat])
}

const mergeNotices = (notices, updates) => {
    const byId = new Map(notices.map(notice => [notice.id, notice]))
    updates.forEach(update => {
        const previous = byId.get(update.id)
        // The shared copy decides placement; a live `source` this session already holds is kept.
        byId.set(update.id, previous?.source && !update.source ? { ...update, source: previous.source } : update)
    })
    return [...byId.values()]
}

// AT-3442: messages that were unread before this session watched, wherever they were written (a thread
// started in another project, a reply while the app was closed). One per chat, its newest: the card
// stands for the chat, and marking it read reads the whole chat. A chat whose newest unread message is
// known already has its card.
export function getAnnaUnreadBacklog(events, { since, seen, conversation }) {
    const newest = new Map()
    events.forEach(event => {
        if (event.kind === 'chat') newest.set(getAnnaActivitySourceChat(event), event) // oldest first
    })
    newest.delete(getAnnaThreadKey(conversation)) // the open thread shows its own messages
    return [...newest.values()]
        .filter(event => event.occurredAt < since && !seen.has(event.id))
        .slice(-ANNA_BACKLOG_MAX_CHATS)
}

// AT-3239: the time a card is filed under. The item's own time when this session saw it late
// (it was elsewhere in the app, or the conversation was still loading), so a caught-up card sorts
// where it happened; never before this session's baseline or after now (another clock may be ahead).
const arrivalTime = (event, since, now) =>
    event.occurredAt > 0 ? Math.min(now, Math.max(since, event.occurredAt)) : now

export default function useAnnaActivityNotices(
    userId,
    conversation,
    enabled,
    { history = annaActivityHistory, sync = annaActivitySync } = {}
) {
    const user = useSelector(state => state.loggedUser)
    const projects = useSelector(state => state.loggedUserProjects)
    const feeds = useSelector(state => state.followedFeedsData || EMPTY)
    const feedAmount = useSelector(getFollowedFeedAmount)
    const chats = useSelector(state => state.projectChatNotifications || EMPTY)
    const activeChat = useSelector(state => state.activeChatData)
    const saved = useMemo(() => history.read(userId), [userId, history])
    const [state, setState] = useState({ userId, notices: saved })
    const tracker = useRef(null)
    const latest = useRef(null)
    // AT-3239: ids the account-wide timeline already holds (written by any session).
    const shared = useRef({ userId: null, ids: new Set() })
    // AT-3442: the account whose shared timeline this session has heard from (or stopped waiting for).
    const [syncedUserId, setSyncedUserId] = useState(null)
    latest.current = { user, projects: projects || [], feeds, feedAmount, chats, activeChat }
    const signedIn = !!userId && user?.uid === userId

    useEffect(
        () => () => {
            tracker.current?.pending.forEach(batch => clearTimeout(batch.timer))
            tracker.current = null
        },
        []
    )

    // AT-3239: every session of the account listens to the shared timeline, also while it is
    // elsewhere in the app, so a card recorded on another computer is here without a reload.
    useEffect(() => {
        if (!signedIn) return
        shared.current = { userId, ids: new Set() }
        const current = shared.current
        const wait = setTimeout(() => setSyncedUserId(userId), ANNA_BACKLOG_SYNC_WAIT_MS)
        const unsubscribe = sync.subscribe(userId, (notices, { synced = true } = {}) => {
            if (shared.current !== current) return
            if (synced) {
                clearTimeout(wait)
                setSyncedUserId(userId)
            }
            const adopted = notices.map(notice => history.adopt(userId, notice)).filter(Boolean)
            if (!adopted.length) return
            adopted.forEach(notice => {
                current.ids.add(notice.id)
                const local = tracker.current
                if (local?.userId !== userId) return
                // Recorded elsewhere: this session must not file a second copy of it.
                local.seen.add(notice.id)
                cancelPending(local.pending, notice.id)
            })
            setState(previous => {
                const base = previous.userId === userId ? previous.notices : history.read(userId)
                const known = new Map(base.map(({ source, ...notice }) => [notice.id, JSON.stringify(notice)]))
                // Most snapshots repeat what this session already shows: keep the same state then.
                if (
                    previous.userId === userId &&
                    adopted.every(notice => known.get(notice.id) === JSON.stringify(notice))
                )
                    return previous
                return { userId, notices: mergeNotices(base, adopted) }
            })
        })
        return () => {
            clearTimeout(wait)
            setSyncedUserId(null)
            if (shared.current === current) shared.current = { userId: null, ids: new Set() }
            unsubscribe?.()
        }
    }, [signedIn, userId, sync, history])

    useEffect(() => {
        if (!enabled || !signedIn) {
            const current = tracker.current
            if (current && current.userId === userId && signedIn) {
                // AT-3239: elsewhere in the app (App view). Keep the baseline so what arrives meanwhile
                // and is still unread on return becomes a card then, instead of being swallowed by a
                // new baseline. Unconfirmed chat arrivals are reconsidered on return.
                current.pending.forEach((batch, id) => {
                    clearTimeout(batch.timer)
                    current.seen.delete(id)
                })
                current.pending.clear()
                return
            }
            current?.pending.forEach(batch => clearTimeout(batch.timer))
            tracker.current = null
            return
        }
        const events = collectAnnaActivity({
            user,
            projects: projects || [],
            feeds,
            feedAmount,
            chats,
            activeChat,
        })
        if (!tracker.current || tracker.current.userId !== userId) {
            // Baseline existing unread updates. Also ignore old ones arriving in a delayed first
            // snapshot, instead of replaying the inbox. Unread messages are caught up on below.
            tracker.current?.pending.forEach(batch => clearTimeout(batch.timer))
            const known = shared.current.userId === userId ? [...shared.current.ids] : []
            tracker.current = {
                userId,
                since: Date.now(),
                seen: new Set([
                    ...saved.map(event => event.id),
                    ...known,
                    ...events.filter(event => event.kind !== 'chat').map(event => event.id),
                ]),
                pending: new Map(),
            }
            setState(previous => (previous.userId === userId ? previous : { userId, notices: saved }))
        }
        const current = tracker.current
        const eligibleIds = new Set(events.map(event => event.id))
        current.pending.forEach((_, id) => {
            if (!eligibleIds.has(id)) cancelPending(current.pending, id)
        })
        // AT-3239: without a thread to place them in, arrivals stay unseen until the conversation is
        // there (they used to be marked seen here and were lost).
        if (!conversation.projectId || !conversation.id) return
        const isOlderMessage = event => event.kind === 'chat' && event.occurredAt < current.since
        // AT-3442: only the default project's chat catches up on older unread messages; elsewhere they
        // stay unseen until it is open.
        const backlog =
            syncedUserId === userId && conversation.projectId === user.defaultProjectId
                ? getAnnaUnreadBacklog(events, { since: current.since, seen: current.seen, conversation })
                : []
        const incoming = [
            ...backlog,
            ...events.filter(event => !current.seen.has(event.id) && event.occurredAt >= current.since),
        ]
        backlog.forEach(event => current.seen.add(event.id))
        events.forEach(event => {
            if (!isOlderMessage(event)) current.seen.add(event.id)
        })
        if (current.seen.size > 5000) {
            current.since = Date.now()
            current.seen = new Set(events.map(event => event.id))
        }
        if (!incoming.length) return
        const saveArrivals = confirmed => {
            if (!confirmed.length) return
            const now = Date.now()
            const unshared = []
            const arrivals = confirmed.map(({ source, ...event }) => {
                const entry = history.append(userId, {
                    ...event,
                    created: arrivalTime(event, isOlderMessage(event) ? 0 : current.since, now),
                    projectId: conversation.projectId,
                    chatId: conversation.id,
                })
                if (shared.current.userId === userId && !shared.current.ids.has(entry.id)) unshared.push(entry)
                return { ...entry, source }
            })
            sync.publishAll(userId, unshared)
            setState(previous => ({
                userId,
                notices: mergeNotices(previous.userId === userId ? previous.notices : saved, arrivals),
            }))
        }
        saveArrivals(incoming.filter(event => event.kind !== 'chat'))
        const ids = new Set(incoming.filter(event => event.kind === 'chat').map(event => event.id))
        if (!ids.size) return
        const batch = {
            ids,
            timer: setTimeout(() => {
                if (tracker.current !== current || latest.current.user?.uid !== userId) return
                ids.forEach(id => current.pending.delete(id))
                const confirmed = collectAnnaActivity(latest.current).filter(
                    event => ids.has(event.id) && !shared.current.ids.has(event.id)
                )
                saveArrivals(confirmed)
            }, CHAT_NOTICE_SETTLE_MS),
        }
        ids.forEach(id => current.pending.set(id, batch))
    }, [
        userId,
        signedIn,
        user,
        projects,
        feeds,
        feedAmount,
        chats,
        activeChat,
        saved,
        enabled,
        conversation.projectId,
        conversation.id,
        history,
        sync,
        syncedUserId,
    ])

    // AT-3239: a card from the shared timeline only shows while its project is one of the account's
    // projects (the same boundary the badges that create cards use).
    const memberProjectIds = useMemo(() => new Set((projects || []).map(project => project.id)), [projects])
    const notices = state.userId === userId ? state.notices : saved
    const visible = useMemo(
        () =>
            memberProjectIds.size ? notices.filter(notice => memberProjectIds.has(notice.sourceProjectId)) : notices,
        [notices, memberProjectIds]
    )
    if (user?.uid !== userId) return []
    return visible
}
