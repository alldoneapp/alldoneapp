/**
 * AT-3380: lets code without a place in AnnaShell's tree (the last-unread redirect of the Chats list,
 * ChatsView/lastUnreadRedirect.js, runs from a store listener) use the shell's home actions. AnnaShell
 * registers them here while it is mounted (like annaSearchResultBridge.js); React code uses
 * AnnaHomeContext.
 *
 * - `isAppShown()`: Alldone is on screen, alone or beside the chat.
 * - `openAssistant()`: what Home does in the assistant mode, the chat alone at its latest messages.
 * - `leaveChat()`: what Home does in the app mode before it navigates, Alldone alone.
 */
let current = null

export function registerAnnaHome(handlers) {
    current = handlers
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
