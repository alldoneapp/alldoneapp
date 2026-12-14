// AT-3121, "Anna on top": Anna is a big button at the top of the sidebar, the selected project (or
// All projects) unfolds its sections below it, and the tab row above the lists goes away. Stored as
// 'sectionsTop', the name of its first version (sections fixed on top).
export const SIDEBAR_NAVIGATION_SECTIONS_TOP = 'sectionsTop'

// AT-3281 (2026-12-14): "Anna on top" is the only navigation of every account. Settings no longer
// offers a choice, and every stored `users/{uid}.sidebarNavigationMode` resolves to it at runtime:
// missing, invalid and the retired picks below alike. No migration (decided with the user): the
// stored values stay as they are and are simply no longer honoured, so an old client that still
// writes one cannot bring a removed mode back for a current client.
export const DEFAULT_SIDEBAR_NAVIGATION_MODE = SIDEBAR_NAVIGATION_SECTIONS_TOP

// Retired user choices (until AT-3281). Kept only so tests and the docs can name what old clients may
// still have stored; they resolve to "Anna on top".
export const LEGACY_SIDEBAR_NAVIGATION_SIMPLE = 'simple'
export const LEGACY_SIDEBAR_NAVIGATION_ADVANCED = 'advanced'

// The simple sidebar survives only for anonymous viewers of shared links, who have no account and no
// Anna (decided 2026-11-23, kept in AT-3281). It is an internal value set by ANONYMOUS_USER_DATA
// (utils/SharedHelper.js), never stored in a user document, and deliberately not the retired 'simple'
// so a stored 'simple' cannot switch a real account back to it.
export const SIDEBAR_NAVIGATION_SIMPLE = 'sharedLinkSimple'

// The mode in effect for a logged user's `sidebarNavigationMode`: the shared-link simple sidebar for
// anonymous viewers, "Anna on top" for everyone else, whatever is stored.
export const getSidebarNavigationMode = sidebarNavigationMode => {
    return sidebarNavigationMode === SIDEBAR_NAVIGATION_SIMPLE
        ? SIDEBAR_NAVIGATION_SIMPLE
        : DEFAULT_SIDEBAR_NAVIGATION_MODE
}

export const isSimpleSidebarNavigation = sidebarNavigationMode => {
    return getSidebarNavigationMode(sidebarNavigationMode) === SIDEBAR_NAVIGATION_SIMPLE
}

export const isSectionsTopSidebarNavigation = sidebarNavigationMode => {
    return getSidebarNavigationMode(sidebarNavigationMode) === SIDEBAR_NAVIGATION_SECTIONS_TOP
}
