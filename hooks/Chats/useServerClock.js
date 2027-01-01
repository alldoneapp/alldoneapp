import { useEffect, useState } from 'react'

import Backend from '../../utils/BackendBridge'

/** A clock to subscribe to. `getTime()` is null until the server's time is known. */
export const createServerClock = (initialTime = null) => {
    const listeners = new Set()
    let time = initialTime
    return {
        getTime: () => time,
        setTime: value => {
            time = value
            listeners.forEach(listener => listener())
        },
        subscribe: listener => {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
    }
}

/**
 * The server's time, ticking once a second. The clock object never changes, so handing it down renders
 * nothing: only what shows a time subscribes (MessageTime). As state of the chat, each tick rendered
 * every message again, a quarter of a phone's main thread in a chat nobody touched (AT-3457).
 */
export default function useServerClock() {
    const [clock] = useState(createServerClock)
    useEffect(() => {
        let interval
        let stopped = false
        Backend.getFirebaseTimestampDirectly().then(serverDate => {
            if (stopped) return
            const startedAt = Date.now()
            clock.setTime(serverDate)
            interval = setInterval(() => clock.setTime(serverDate + Date.now() - startedAt), 1000)
        })
        return () => {
            stopped = true
            clearInterval(interval)
        }
    }, [clock])
    return clock
}
