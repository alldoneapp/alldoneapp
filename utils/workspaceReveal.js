/**
 * Lets something outside the assistant shell (the app-wide recording bar) bring the Alldone pane
 * forward when the assistant covers it. Without the shell the pane is always in front.
 */
let reveal = null

export const setWorkspaceReveal = callback => {
    reveal = callback
    return () => {
        if (reveal === callback) reveal = null
    }
}

export const revealWorkspace = () => reveal?.()
