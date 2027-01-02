// AT-3121, "Anna on top": Anna is a big button at the top of the sidebar, the selected project (or
// All projects) unfolds its sections below it, and the tab row above the lists goes away. Stored as
// 'sectionsTop', the name of its first version (sections fixed on top).
export const SIDEBAR_NAVIGATION_SECTIONS_TOP = 'sectionsTop'

// The people variant of "Anna on top" (AT-3465, 2027-01-02): the selected project unfolds its team members and
// assistants instead of its sections, which stay in the row above the lists. Everything else is "Anna on
// top", so `isSectionsTopSidebarNavigation` is true for it too; only what the sidebar lists under a
// project asks for `isPeopleSidebarNavigation`. Picked in Settings ("Sidebar shows").
export const SIDEBAR_NAVIGATION_PEOPLE = 'people'

// AT-3281 (2026-12-14): "Anna on top" is the navigation of every account, with its sections unless the
// people variant is picked. Every other stored `users/{uid}.sidebarNavigationMode` resolves to it at
// runtime: missing, invalid and the retired picks below alike. No migration (decided with the user): the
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
// anonymous viewers, the people variant where picked, "Anna on top" with its sections for everyone else.
export const getSidebarNavigationMode = sidebarNavigationMode => {
    return [SIDEBAR_NAVIGATION_SIMPLE, SIDEBAR_NAVIGATION_PEOPLE].includes(sidebarNavigationMode)
        ? sidebarNavigationMode
        : DEFAULT_SIDEBAR_NAVIGATION_MODE
}

export const isSimpleSidebarNavigation = sidebarNavigationMode => {
    return getSidebarNavigationMode(sidebarNavigationMode) === SIDEBAR_NAVIGATION_SIMPLE
}

// "Anna on top", in both its variants.
export const isSectionsTopSidebarNavigation = sidebarNavigationMode => {
    return !isSimpleSidebarNavigation(sidebarNavigationMode)
}

export const isPeopleSidebarNavigation = sidebarNavigationMode => {
    return getSidebarNavigationMode(sidebarNavigationMode) === SIDEBAR_NAVIGATION_PEOPLE
}
