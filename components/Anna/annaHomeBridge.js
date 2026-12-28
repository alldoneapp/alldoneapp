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
 *   (`'record'`) or its composer focused (`'write'`), PT-5866.
 */
let current = null

// PT-5866: a tap on the iOS widget can start the app; the shell mounts after the login is restored.
// A request that waited longer than this is dropped, so the microphone never opens unexpectedly.
const COMPOSE_WAIT_MS = 30000
let pendingCompose = null

export function registerAnnaHome(handlers) {
    current = handlers
    if (pendingCompose) {
        const { action, requestedAt } = pendingCompose
        pendingCompose = null
        if (Date.now() - requestedAt < COMPOSE_WAIT_MS) handlers.composeMessage?.(action)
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

export function composeAssistantMessage(action) {
    if (current) current.composeMessage(action)
    else pendingCompose = { action, requestedAt: Date.now() }
}
