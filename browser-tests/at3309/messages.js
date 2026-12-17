// useGetMessages for the harness: the newest `toRender` comments of the in-page thread, oldest first.
// `?delay=<ms>`: nothing at first, then a partial snapshot with only the newest two comments (not
// yet loaded), then the whole window - the way a cold listener can deliver a thread.
import { useEffect, useState } from 'react'
import { getThread, subscribeThread } from './thread'

const params = new URLSearchParams(window.location.search)
const DELAY = params.has('delay') ? Number(params.get('delay')) : 0

export default function useGetMessages(
    _checkAssistant,
    _showSpinner,
    projectId,
    objectId,
    _chatType,
    toRender = 10000
) {
    const [thread, setThread] = useState(getThread)
    const [phase, setPhase] = useState(DELAY ? 'empty' : 'loaded')
    useEffect(() => subscribeThread(setThread), [])
    useEffect(() => {
        window.__commentsLimit = toRender
        if (!DELAY) return undefined
        const partial = setTimeout(() => setPhase('partial'), DELAY / 2)
        const loaded = setTimeout(() => setPhase('loaded'), DELAY)
        return () => {
            clearTimeout(partial)
            clearTimeout(loaded)
        }
    }, [toRender])
    if (projectId !== 'proj-1' || objectId !== 'task-1') return Object.assign([], { loaded: true })
    const window_ = thread.slice(-toRender)
    if (phase === 'empty') return Object.assign([], { loaded: false })
    if (phase === 'partial') return Object.assign(window_.slice(-2), { loaded: false })
    return Object.assign([...window_], { loaded: true })
}
