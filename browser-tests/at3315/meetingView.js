import { useEffect, useState } from 'react'

// Stand-in for useMeetingTimeToday: the scenario's view, set by harness.entry.js.
export default function useMeetingTimeToday() {
    const [view, setView] = useState(() => window.__meetingView || null)
    useEffect(() => {
        const listener = () => setView(window.__meetingView || null)
        window.addEventListener('harness-meeting-view', listener)
        return () => window.removeEventListener('harness-meeting-view', listener)
    }, [])
    return view
}
