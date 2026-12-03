import { useEffect, useRef, useState } from 'react'

// How many artifact previews in chats stay live (AT-3209). Every live preview is a frame that loads
// and runs a page, and an artifact that is changed often leaves a card on every answer: a long
// thread would otherwise run dozens of pages at once. Only the newest few cards (by the time the
// server attached them) keep their preview; older ones show a one-line row with "Show preview".
// A preview the person asked for stays until its card unmounts.
//
// Module state, not redux: it concerns only the mounted cards, and a slice written on every mount
// would re-render every store subscriber (the reason artifactsNavigationState.js is not redux either).

export const MAX_LIVE_ARTIFACT_PREVIEWS = 3

const cards = new Map()
const listeners = new Set()
let liveKeys = new Set()
let keySequence = 0
let mountSequence = 0

const rank = (left, right) => right.createdAt - left.createdAt || right.mountedAt - left.mountedAt

function recompute() {
    const ranked = [...cards.entries()].sort(([, left], [, right]) => rank(left, right))
    const next = new Set(ranked.slice(0, MAX_LIVE_ARTIFACT_PREVIEWS).map(([key]) => key))
    if (next.size === liveKeys.size && [...next].every(key => liveKeys.has(key))) return
    liveKeys = next
    listeners.forEach(listener => listener())
}

export function registerArtifactPreview(key, createdAt) {
    cards.set(key, { createdAt: Number(createdAt) || 0, mountedAt: ++mountSequence })
    recompute()
    return () => {
        cards.delete(key)
        recompute()
    }
}

export const isArtifactPreviewLive = key => liveKeys.has(key)

export function subscribeArtifactPreviews(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

export function resetArtifactPreviewsForTests() {
    cards.clear()
    listeners.clear()
    liveKeys = new Set()
}

/**
 * Whether this card is among the newest few that keep a live preview: `null` until its card has
 * registered. A whole thread mounts its cards in one pass, so only after every card of that pass has
 * registered is it known which are the newest; a card waits for that before it reads anything, so an
 * old card never starts a listener (or a frame) only to drop it again a moment later.
 */
export function useArtifactPreviewLive(createdAt) {
    const keyRef = useRef(null)
    if (!keyRef.current) keyRef.current = `artifact_preview_${++keySequence}`
    const [live, setLive] = useState(null)

    useEffect(() => {
        const key = keyRef.current
        const update = () => setLive(isArtifactPreviewLive(key))
        const unsubscribe = subscribeArtifactPreviews(update)
        const unregister = registerArtifactPreview(key, createdAt)
        update()
        return () => {
            unsubscribe()
            unregister()
        }
    }, [createdAt])

    return live
}

const isElement = node => typeof Element !== 'undefined' && node instanceof Element

/**
 * True once the element has come near the screen, and from then on (a frame that has loaded is not
 * thrown away when it scrolls out). Without IntersectionObserver, and off the web, it is on screen.
 */
export function useSeenOnScreen(ref, enabled = true, rootMargin = '200px 0px') {
    const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined')

    useEffect(() => {
        if (!enabled || seen) return undefined
        const node = ref.current
        if (typeof IntersectionObserver === 'undefined' || !isElement(node)) {
            setSeen(true)
            return undefined
        }
        let observer = null
        try {
            observer = new IntersectionObserver(
                entries => {
                    if (!entries.some(entry => entry.isIntersecting)) return
                    observer?.disconnect()
                    setSeen(true)
                },
                { rootMargin }
            )
            observer.observe(node)
        } catch (_) {
            setSeen(true)
        }
        return () => observer?.disconnect()
    }, [enabled, seen])

    return seen
}
