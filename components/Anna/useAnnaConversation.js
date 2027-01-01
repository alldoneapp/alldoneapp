import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { isEqual } from 'lodash'
import { getDb, runHttpsCallableFunction } from '../../utils/backends/firestore'
import { subscribePageVisible } from '../../utils/appResume'
import { isBrowserOffline } from '../../utils/connectionState'
import { getAnnaHistoryWindow, isRecentAnnaThread } from '../../functions/Assistant/annaHistoryWindow'
import {
    clearAnnaConversationCache,
    readAnnaConversationCache,
    saveAnnaConversationCache,
    selectAnnaCachedConversation,
} from './annaConversationCache'

const threadKey = thread => `${thread.projectId}/${thread.chatId || thread.id}`
const threadReference = (reference, created) => ({
    projectId: reference.projectId,
    chatId: reference.chatId || reference.id,
    assistantId: reference.assistantId,
    dateKey: reference.dateKey,
    ...(created == null ? {} : { created }),
})
const list = value => (Array.isArray(value) ? value : [])
const mergeThreads = (previous, incoming) => {
    const threads = new Map(previous.map(thread => [threadKey(thread), thread]))
    incoming.forEach(thread => threads.set(threadKey(thread), { ...threads.get(threadKey(thread)), ...thread }))
    return [...threads.values()].sort((a, b) => (a.created || 0) - (b.created || 0))
}
const initialState = (scope, cached, historyDay) => ({
    scope,
    loading: true,
    conversation: null,
    error: '',
    threads: [],
    nextBefore: null,
    historyLoaded: false,
    historyDay,
    includeEarlier: false,
    ...(cached ? { ...cached, loading: false } : {}),
})
// AT-3036: "Earlier days" pages through the history of every project, three threads at a time.
// One click keeps going until the project on screen gains an earlier day, within this bound.
const MAX_EARLIER_PAGES = 8
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value)
const accessDenied = error => ['permission-denied', 'unauthenticated'].some(code => error?.code?.endsWith(code))
const isOwnedConversation = (chat, userId) =>
    chat?.annaOwnerId === userId && chat?.creatorId === userId && chat?.type === 'topics'

export default function useAnnaConversation(
    userId,
    { enabled = true, user = {}, hold = false, projectId = null, onProjectUnavailable } = {}
) {
    const connectionState = useSelector(state => state.connectionState)
    const offline = connectionState === 'offline' || isBrowserOffline()
    const offlineRef = useRef(offline)
    offlineRef.current = offline
    const scope = `${userId || ''}/${user.defaultProjectId || ''}`
    const scopeRef = useRef(scope)
    scopeRef.current = scope
    // AT-2903: the project the conversation continues in. History, cache and the
    // draft stay keyed on the account's default project, so switching projects
    // keeps the loaded history instead of starting a new scope. AT-3036: what is
    // shown is scoped per project below (`threads` / `otherThreads`).
    const activeProjectId = validId(projectId) ? projectId : user.defaultProjectId || null
    const activeProjectRef = useRef(activeProjectId)
    activeProjectRef.current = activeProjectId
    const unavailableRef = useRef(onProjectUnavailable)
    unavailableRef.current = onProjectUnavailable
    const historyWindow = getAnnaHistoryWindow(user)
    const [state, setState] = useState(() =>
        initialState(scope, readAnnaConversationCache(userId, user, activeProjectId), historyWindow.today)
    )
    const selectedConversation = useMemo(
        () => (state.scope === scope ? selectAnnaCachedConversation(state, userId, activeProjectId, user) : null),
        [state, scope, userId, activeProjectId, user]
    )
    const [reference, setReference] = useState(null)
    const activeReference = reference?.scope === scope ? reference : null
    const generation = useRef(0)
    const historyGeneration = useRef(0)
    const cacheReadVersion = useRef(0)
    const flight = useRef(null)
    const historyFlight = useRef(null)
    const nextRollover = useRef(0)
    const holdRef = useRef(hold)
    holdRef.current = hold

    const resolveConversation = useCallback(
        async (targetProjectId = activeProjectRef.current) => {
            if (!userId) return null
            if (offlineRef.current || isBrowserOffline()) throw Object.assign(new Error('Offline'), { code: 'offline' })
            const target = validId(targetProjectId) ? targetProjectId : user.defaultProjectId || null
            if (flight.current?.projectId === target) return flight.current.request
            const currentGeneration = generation.current
            const current = () =>
                currentGeneration === generation.current &&
                scopeRef.current === scope &&
                activeProjectRef.current === target
            const otherProject = !!target && target !== user.defaultProjectId
            const request = runHttpsCallableFunction('getAnnaConversationSecondGen', {
                includeHistory: false,
                ...(otherProject ? { projectId: target } : {}),
            })
                .then(result => {
                    // A message submitted before a project switch still reaches the
                    // project it was written for; only the visible state follows the switch.
                    if (scopeRef.current !== scope) return null
                    if (otherProject && result.projectId !== target) {
                        // An older backend ignores the selection. Never post to a
                        // project other than the one the message was written for.
                        if (current()) unavailableRef.current?.(target, '')
                        return null
                    }
                    if (!current()) return { ...result, id: result.chatId }
                    cacheReadVersion.current++
                    nextRollover.current = result.nextRolloverAt || Date.now() + 30000
                    setReference({ ...result, scope })
                    setState(previous => ({
                        ...previous,
                        error: '',
                        // The server already validated this chat. Do not wait for a
                        // second network response before mounting its composer.
                        ...(result.conversation ? { conversation: result.conversation, loading: false } : {}),
                        threads: mergeThreads(previous.threads, [
                            threadReference(result, result.conversation?.created),
                            ...(result.threads || []),
                        ]),
                        // Older deployed backends still return history together.
                        historyLoaded: previous.historyLoaded || Array.isArray(result.threads),
                        nextBefore:
                            Array.isArray(result.threads) && !previous.historyLoaded
                                ? result.nextBefore
                                : previous.nextBefore,
                    }))
                    return { ...result, id: result.chatId }
                })
                .catch(error => {
                    if (current() && accessDenied(error)) cacheReadVersion.current++
                    if (current() && otherProject && error.code !== 'offline') {
                        // Losing one selected project must not wipe the shared history.
                        unavailableRef.current?.(target, error.message || '')
                    } else if (current()) {
                        const denied = accessDenied(error)
                        if (denied) {
                            clearAnnaConversationCache(userId, user.defaultProjectId)
                        }
                        setState(previous => ({
                            ...previous,
                            loading: false,
                            ...(denied ? { conversation: null, threads: [] } : {}),
                            error:
                                error.code === 'offline'
                                    ? ''
                                    : error.message || 'Your conversation could not be loaded. Please try again.',
                        }))
                    }
                    throw error
                })
                .finally(() => {
                    if (flight.current?.request === request) flight.current = null
                })
            flight.current = { projectId: target, request }
            return request
        },
        [
            scope,
            userId,
            activeProjectId,
            user.defaultProjectId,
            user.timezone,
            user.preferredTimezone,
            user.timezoneOffset,
            user.timezoneMinutes,
        ]
    )

    const loadHistory = useCallback(
        async before => {
            if (!userId || offlineRef.current || isBrowserOffline()) return
            if (historyFlight.current) return historyFlight.current
            const currentGeneration = historyGeneration.current
            const request = runHttpsCallableFunction('getAnnaConversationSecondGen', {
                historyOnly: true,
                recentOnly: !before,
                ...(before ? { before } : {}),
            })
                .then(result => {
                    if (currentGeneration !== historyGeneration.current || scopeRef.current !== scope) return null
                    setState(previous => ({
                        ...previous,
                        // A refreshed first page replaces cached references, including
                        // deleted/inaccessible threads. Pagination still appends.
                        threads: mergeThreads(
                            before
                                ? previous.threads
                                : previous.conversation
                                  ? [threadReference(previous.conversation, previous.conversation.created)]
                                  : [],
                            result.threads || []
                        ),
                        nextBefore: result.nextBefore,
                        historyLoaded: true,
                        includeEarlier: !!before,
                    }))
                    return result
                })
                .finally(() => {
                    if (historyFlight.current === request) historyFlight.current = null
                })
            historyFlight.current = request
            return request
        },
        [userId, scope]
    )

    useEffect(() => {
        generation.current++
        historyGeneration.current++
        flight.current = null
        historyFlight.current = null
        nextRollover.current = 0
        const cached = readAnnaConversationCache(userId, user, activeProjectId)
        setReference(cached ? { ...threadReference(cached.conversation), scope } : null)
        setState(initialState(scope, cached, historyWindow.today))
        return () => {
            generation.current++
            historyGeneration.current++
            flight.current = null
            historyFlight.current = null
        }
    }, [scope])

    // Select the saved project immediately, including offline. Its message cache can
    // paint before either the chat listener or the background callable responds.
    useEffect(() => {
        if (!selectedConversation) return
        setReference(previous =>
            previous?.scope === scope &&
            previous.projectId === selectedConversation.projectId &&
            previous.chatId === selectedConversation.id
                ? previous
                : { ...threadReference(selectedConversation), scope }
        )
        setState(previous =>
            previous.scope !== scope || previous.conversation === selectedConversation
                ? previous
                : { ...previous, conversation: selectedConversation, loading: false, error: '' }
        )
    }, [scope, selectedConversation])

    useEffect(() => {
        if (state.scope === scope && state.conversation)
            saveAnnaConversationCache(userId, user.defaultProjectId, state, user)
    }, [scope, state, userId, user.defaultProjectId])

    useEffect(() => {
        generation.current++
        flight.current = null
        nextRollover.current = 0
    }, [resolveConversation])

    // Prefetch only the existing owner-readable pointer and chat, using the
    // normal Firestore cache. Opening Alldone must not create a daily thread.
    useEffect(() => {
        if (!userId || user.isAnonymous || !validId(user.defaultProjectId) || activeReference) return
        let cancelled = false
        const stop = getDb()
            .doc(`users/${userId}/private/annaConversation`)
            .onSnapshot(
                snapshot => {
                    if (cancelled || scopeRef.current !== scope || !snapshot.exists) return
                    const pointer = snapshot.data()
                    const chatId = pointer.chatId || `anna_${userId}`
                    if (
                        pointer.projectId !== activeProjectRef.current ||
                        !validId(pointer.assistantId) ||
                        !validId(userId) ||
                        !(chatId === `anna_${userId}` || new RegExp(`^AnnaChat[0-9]{8}${userId}$`).test(chatId))
                    )
                        return
                    setReference(previous => (previous?.scope === scope ? previous : { ...pointer, chatId, scope }))
                },
                () => {
                    // A missing/offline pointer must not prevent the server fallback.
                    cancelled = true
                }
            )
        return () => {
            cancelled = true
            stop()
        }
    }, [scope, userId, user.defaultProjectId, user.isAnonymous, activeReference, activeProjectId])

    // The private pointer names only the last project opened on any device. A daily
    // chat already in this browser's Firestore cache needs no pointer or server lookup.
    // Probe on project entry, never again because an access error cleared the chat.
    useEffect(() => {
        if (
            selectedConversation ||
            !validId(userId) ||
            user.isAnonymous ||
            !validId(activeProjectId) ||
            ![user.defaultProjectId, ...(user.projectIds || [])].includes(activeProjectId)
        )
            return
        let cancelled = false
        const version = cacheReadVersion.current
        const chatId = `AnnaChat${historyWindow.today}${userId}`
        getDb()
            .doc(`chatObjects/${activeProjectId}/chats/${chatId}`)
            .get({ source: 'cache' })
            .then(snapshot => {
                if (
                    cancelled ||
                    cacheReadVersion.current !== version ||
                    scopeRef.current !== scope ||
                    activeProjectRef.current !== activeProjectId
                )
                    return
                const chat = snapshot.exists ? snapshot.data() : null
                if (!isOwnedConversation(chat, userId) || !validId(chat.assistantId)) return
                const conversation = {
                    ...threadReference(
                        { ...chat, projectId: activeProjectId, id: chatId, dateKey: historyWindow.today },
                        chat.created
                    ),
                    id: chatId,
                    annaOwnerId: userId,
                    creatorId: userId,
                    type: 'topics',
                    isPublicFor: chat.isPublicFor,
                }
                setState(previous =>
                    previous.scope !== scope || previous.conversation?.projectId === activeProjectId
                        ? previous
                        : {
                              ...previous,
                              conversation,
                              loading: false,
                              error: '',
                              threads: mergeThreads(previous.threads, [threadReference(conversation, chat.created)]),
                          }
                )
            })
            .catch(() => {
                // A cache miss is unknown. Normal online setup remains the fallback.
            })
        return () => {
            cancelled = true
        }
    }, [scope, userId, activeProjectId, historyWindow.today, user.isAnonymous])

    useEffect(() => {
        if (!enabled || !userId) return
        const refresh = () => {
            const day = getAnnaHistoryWindow(user).today
            setState(previous =>
                previous.historyDay === day
                    ? previous
                    : {
                          ...previous,
                          historyDay: day,
                          historyLoaded: false,
                          includeEarlier: false,
                      }
            )
            if (!offline && !holdRef.current && !document.hidden && Date.now() >= nextRollover.current)
                resolveConversation().catch(() => {})
        }
        // Reopening the pane in the same day should not re-run the server setup.
        // Explicit sends still resolve their authoritative destination separately.
        if (!offline && Date.now() >= nextRollover.current) resolveConversation().catch(() => {})
        const timer = setInterval(refresh, 30000)
        const stop = subscribePageVisible(refresh)
        return () => {
            clearInterval(timer)
            stop()
        }
    }, [enabled, userId, resolveConversation, offline])

    useEffect(() => {
        if (!activeReference?.chatId) return
        let cancelled = false
        const stop = getDb()
            .doc(`chatObjects/${activeReference.projectId}/chats/${activeReference.chatId}`)
            .onSnapshot(
                { includeMetadataChanges: true },
                snapshot => {
                    if (
                        cancelled ||
                        scopeRef.current !== scope ||
                        (activeProjectRef.current && activeProjectRef.current !== activeReference.projectId)
                    )
                        return
                    // A cache miss is unknown, not proof that the conversation was deleted.
                    if (!snapshot.exists && snapshot.metadata?.fromCache) return
                    cacheReadVersion.current++
                    const chat = snapshot.data()
                    if (!snapshot.exists || !isOwnedConversation(chat, userId)) {
                        clearAnnaConversationCache(userId, user.defaultProjectId)
                        setState(previous => ({
                            ...previous,
                            loading: false,
                            conversation: null,
                            threads: [],
                            error: 'Your conversation could not be found.',
                        }))
                        return
                    }
                    const conversation = {
                        ...chat,
                        projectId: activeReference.projectId,
                        id: activeReference.chatId,
                        assistantId: chat.assistantId || activeReference.assistantId,
                    }
                    setState(previous => {
                        const threads = mergeThreads(previous.threads, [threadReference(activeReference, chat.created)])
                        // `includeMetadataChanges` reports every write twice, the second time unchanged.
                        return !previous.loading &&
                            !previous.error &&
                            isEqual(previous.conversation, conversation) &&
                            isEqual(previous.threads, threads)
                            ? previous
                            : { ...previous, loading: false, error: '', conversation, threads }
                    })
                },
                error => {
                    if (
                        !cancelled &&
                        scopeRef.current === scope &&
                        (!activeProjectRef.current || activeProjectRef.current === activeReference.projectId)
                    ) {
                        const denied = accessDenied(error)
                        if (denied) {
                            cacheReadVersion.current++
                            clearAnnaConversationCache(userId, user.defaultProjectId)
                        }
                        setState(previous => ({
                            ...previous,
                            loading: false,
                            ...(denied ? { conversation: null, threads: [] } : {}),
                            error: error.message,
                        }))
                    }
                }
            )
        return () => {
            cancelled = true
            stop()
        }
    }, [scope, userId, activeReference?.projectId, activeReference?.chatId, activeReference?.assistantId, offline])

    useEffect(() => {
        if (!enabled || offline || state.scope !== scope || !state.conversation || state.historyLoaded) return
        let cancelled = false
        loadHistory().catch(error => {
            if (!cancelled && scopeRef.current === scope)
                setState(previous => ({
                    ...previous,
                    error:
                        error.code === 'offline' ? '' : error.message || 'Earlier conversations could not be loaded.',
                }))
        })
        return () => {
            cancelled = true
        }
    }, [enabled, offline, scope, state.scope, !!state.conversation, state.historyLoaded, loadHistory])

    const stateRef = useRef(state)
    stateRef.current = state
    // AT-3036: one click on "Earlier days" must show an earlier day of the project on screen, also
    // when the next pages hold only other projects' threads.
    const loadEarlier = useCallback(async () => {
        const projectId = stateRef.current.conversation?.projectId
        let before = stateRef.current.nextBefore
        for (let page = 0; before != null && page < MAX_EARLIER_PAGES; page++) {
            const result = await loadHistory(before)
            if (!result || !projectId || list(result.threads).some(thread => thread.projectId === projectId)) return
            before = result.nextBefore
        }
    }, [loadHistory])

    const visibleState = state.scope === scope ? state : initialState(scope)
    const shownThreads =
        state.scope !== scope
            ? []
            : state.includeEarlier
              ? state.threads
              : state.threads.filter(thread => isRecentAnnaThread(thread, historyWindow))
    // AT-3036: every project has its own daily thread, so the chat shows only the threads of the
    // project it continues in. A project switch therefore starts visibly in that project's chat
    // (today's thread, reused if it exists), instead of appending it under the previous project's
    // messages. The other projects' threads stay loaded and are offered as jumps (`otherThreads`).
    // A saved project chat opens immediately; an uncached one keeps the switch pending.
    // Sends always resolve their destination through the server, even with a saved view.
    const displayedState =
        selectedConversation && selectedConversation !== visibleState.conversation
            ? { ...visibleState, conversation: selectedConversation, loading: false, error: '' }
            : visibleState
    const visibleProjectId = displayedState.conversation?.projectId || null
    return {
        ...displayedState,
        activeProjectId,
        // The previous project's chat stays visible until the selected one is ready.
        switching: !!displayedState.conversation && displayedState.conversation.projectId !== activeProjectId,
        threads: visibleProjectId ? shownThreads.filter(thread => thread.projectId === visibleProjectId) : shownThreads,
        otherThreads: visibleProjectId ? shownThreads.filter(thread => thread.projectId !== visibleProjectId) : [],
        offline,
        loading: !offline && displayedState.loading,
        resolveConversation,
        loadEarlier,
        retry: () => Promise.all([resolveConversation(), loadHistory()]).catch(() => {}),
    }
}
