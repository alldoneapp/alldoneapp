import { useEffect, useReducer } from 'react'

import { getTimestampInMilliseconds } from '../../Utils/messageTimestamps'
import { getMessageLoadingExpiry } from './messageLoadingState'

// The longest delay setTimeout can hold.
const MAX_DELAY_MS = 2 ** 31 - 1

/**
 * Renders the caller once when the next of these messages stops counting as loading
 * (`resolveEffectiveMessageLoading` compares with the current time, which nothing else announces).
 */
export default function useLoadingExpiry(messages) {
    const [, renderAgain] = useReducer(count => count + 1, 0)
    const now = Date.now()
    const expiries = messages
        .map(message => getMessageLoadingExpiry(message, getTimestampInMilliseconds(message.lastChangeDate)))
        .filter(expiry => expiry !== null && expiry >= now)
    const next = expiries.length ? Math.min(...expiries) : null
    useEffect(() => {
        if (next === null) return
        const timeout = setTimeout(renderAgain, Math.min(next - Date.now() + 1, MAX_DELAY_MS))
        return () => clearTimeout(timeout)
    }, [next])
}
