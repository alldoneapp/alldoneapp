/**
 * "The page that boots next replaced one that was switching to a new shell bundle."
 *
 * Only `applyQueuedShellUpdate` writes it, right before the page goes away, and the first boot that
 * reads it removes it. That is what keeps the check in utils/connectionHealth.js from looping: the
 * reload that check asks for leaves no marker, so the page after it is not checked again.
 */
export const SHELL_UPDATE_RELOAD_KEY = 'alldone.shellUpdateReload.v1'
// The replacement page boots within seconds; anything older is left over from a killed app.
export const SHELL_UPDATE_RELOAD_MAX_AGE_MS = 2 * 60 * 1000

export const markShellUpdateReload = () => {
    try {
        window.localStorage.setItem(SHELL_UPDATE_RELOAD_KEY, String(Date.now()))
    } catch (error) {
        // Without storage the new page only loses its early check.
    }
}

export const consumeShellUpdateReload = () => {
    try {
        const markedAt = Number(window.localStorage.getItem(SHELL_UPDATE_RELOAD_KEY))
        window.localStorage.removeItem(SHELL_UPDATE_RELOAD_KEY)
        const age = Date.now() - markedAt
        return markedAt > 0 && age >= 0 && age <= SHELL_UPDATE_RELOAD_MAX_AGE_MS
    } catch (error) {
        return false
    }
}
