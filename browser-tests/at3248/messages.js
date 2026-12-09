// useGetMessages for the harness: the newest `toRender` comments of the in-page thread, oldest first
// (the real hook's order), updated live when a send appends to it.
import { useEffect, useState } from 'react'
import { getThread, subscribeThread } from './thread'

export default function useGetMessages(
    _checkAssistant,
    _showSpinner,
    projectId,
    objectId,
    _chatType,
    toRender = 10000
) {
    const [thread, setThread] = useState(getThread)
    useEffect(() => subscribeThread(setThread), [])
    const visible = projectId === 'proj-1' && objectId === 'task-1' ? thread.slice(-toRender) : []
    return Object.assign([...visible], { loaded: true })
}
