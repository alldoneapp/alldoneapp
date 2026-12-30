/**
 * AT-3368: where a global search result opens while assistant mode is on. The search dialog is mounted
 * with the global modals in AppContent, outside AnnaShell's tree, so AnnaShell registers its opener here
 * (like annaAppPaneBridge.js). It is only registered while assistant mode is on; without it a result
 * opens in the app as it always did.
 *
 * `open(path)` opens an app route like a link in the chat does: beside it in an open Both, else over
 * it, or in front of it on a phone (never by opening Both, AT-3426). `reloadUrl(path)` is the address for a result that needs a page load (an
 * archived project), with the layout it should come back in.
 */
let current = null

export function registerAnnaSearchResults(handlers) {
    current = handlers
    return () => {
        if (current === handlers) current = null
    }
}

/** Returns false when assistant mode is off, so the caller navigates itself. */
export function openSearchResultInAnna(path) {
    if (!current) return false
    current.open(path)
    return true
}

export const getSearchResultReloadUrl = path => (current ? current.reloadUrl(path) : path)
