/**
 * AT-3380: lets code without a place in AnnaShell's tree (the last-unread redirect of the Chats list,
 * ChatsView/lastUnreadRedirect.js, runs from a store listener) use the shell's home actions. AnnaShell
 * registers them here while it is mounted (like annaSearchResultBridge.js); React code uses
 * AnnaHomeContext.
 *
 * - `isAppShown()`: Alldone is on screen, alone or beside the chat.
 * - `openAssistant()`: what Home does in the assistant mode, the chat alone at its latest messages.
 * - `leaveChat()`: what Home does in the app mode before it navigates, Alldone alone.
 * - `composeMessage(action)`: the default project's chat in front, with its microphone recording
 *   (`'record'`) or its composer focused (`'write'`), PT-5866, or with "Unread only" on (`'unread'`), AT-3451.
 * - `openTaskInList({ taskId, projectId })`: what a task in the task pill's preview does, the open task
 *   list scrolled to the task (PT-5866). It does not change the focus task (AT-3440).
 * - `openPushedPath(path)`: what a tapped iOS notification is about, opened like its activity card (PT-5882).
 */
let current = null

// PT-5866: a tap on the iOS widget can start the app; the shell mounts after the login is restored.
// A request that waited longer than this is dropped, so the microphone never opens unexpectedly.
const REQUEST_WAIT_MS = 30000
let pendingRequest = null

export function registerAnnaHome(handlers) {
    current = handlers
    if (pendingRequest) {
        const { name, value, requestedAt } = pendingRequest
        pendingRequest = null
        if (Date.now() - requestedAt < REQUEST_WAIT_MS) handlers[name]?.(value)
    }
    return () => {
        if (current === handlers) current = null
    }
}

/** Without AnnaShell (shared links) there is only the app. */
export const isAppShown = () => (current ? current.isAppShown() : true)

/** Returns false without AnnaShell, so the caller opens the app's own target. */
export function openAssistantHome() {
    if (!current) return false
    current.openAssistant()
    return true
}

export const leaveChatForAppHome = () => current?.leaveChat()

function callOrWait(name, value) {
    if (current) current[name](value)
    else pendingRequest = { name, value, requestedAt: Date.now() }
}

export const composeAssistantMessage = action => callOrWait('composeMessage', action)

export const openTaskInList = target => callOrWait('openTaskInList', target)

export const openPushedPath = path => callOrWait('openPushedPath', path)
