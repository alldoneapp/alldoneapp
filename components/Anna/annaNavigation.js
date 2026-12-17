import { isAnnaWorkspacePath } from '../../functions/Assistant/annaWorkspaceContract'

// User-facing links can also open the followed activity lists. Keep the
// assistant tool's presentation contract separate from these manual links.
export const isAnnaNavigationPath = path =>
    isAnnaWorkspacePath(path) ||
    (typeof path === 'string' &&
        path.length <= 700 &&
        (/^\/(updates\/followed|projects\/chats\/followed)$/.test(path) ||
            // One chat object (a topic, or a thread whose type is resolved on open, AT-2906).
            /^\/projects\/[a-zA-Z0-9_-]+\/chats\/[a-zA-Z0-9_-]+\/chat$/.test(path) ||
            // One artifact, or its chat (AT-3066).
            /^\/projects\/[a-zA-Z0-9_-]+\/artifacts\/[a-zA-Z0-9_-]+(\/chat)?$/.test(path) ||
            /^\/projects\/[a-zA-Z0-9_-]+\/user\/[a-zA-Z0-9_-]+\/(updates|chats)\/followed$/.test(path)))

// AT-3316: links into the app itself: the page, the two production origins, the app's link origin
// (`getAppLinkOrigin()`, e.g. the staging hosting URL, passed in by AnnaShell) and the iOS shell's
// `capacitor://localhost` (utils/LinkingHelper.js APP_SHELL_*, not imported to keep this module
// light). Inside the shell `window.location.origin` is `capacitor://localhost` while `URL.origin` of
// a link on that scheme is the string 'null' (a non-special scheme), so comparing `url.origin` with
// the page's origin never matched there and every relative Anna link escaped the interception.
const ANNA_LINK_ORIGINS = new Set(['https://my.alldone.app', 'https://anna.alldone.app', 'capacitor://localhost'])
const getOrigin = url => (url.origin && url.origin !== 'null' ? url.origin : `${url.protocol}//${url.host}`)

/**
 * The app route an Anna link opens in the workspace, or null to leave the click alone.
 * @param {string} href the clicked anchor's (resolved) href
 * @param {string} origin the page's origin
 * @param {string} [appLinkOrigin] the origin the app builds its own links with (getAppLinkOrigin)
 */
export function resolveAnnaLink(href, origin, appLinkOrigin) {
    try {
        const url = new URL(href, origin)
        const linkOrigin = getOrigin(url)
        const isOwnOrigin =
            linkOrigin === origin ||
            ANNA_LINK_ORIGINS.has(linkOrigin) ||
            (!!appLinkOrigin && linkOrigin === appLinkOrigin)
        if (!isOwnOrigin) return null
        return isAnnaNavigationPath(url.pathname) ? url.pathname : null
    } catch (_) {
        return null
    }
}

export function shouldDeferPresentation({ pinned, editing }) {
    return pinned || editing
}
