import React from 'react'

// Stands in for TaskChatPopup (see webpack.setup.js): names the chat it was opened for.
export const isTaskChatPopupBusy = () => false
export default function TaskChatPopup({ projectId, objectId, taskId, objectType = 'tasks', onClose }) {
    return (
        <div
            data-testid="task-chat-popup"
            data-target={`${projectId}/${objectType}/${objectId || taskId}`}
            style={{ position: 'fixed', top: 80, left: 20, zIndex: 10000, padding: 12, background: 'white' }}
        >
            <button onClick={onClose}>Close popup</button>
        </div>
    )
}
