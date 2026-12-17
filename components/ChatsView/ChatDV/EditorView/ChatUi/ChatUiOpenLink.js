import React, { createContext, useContext } from 'react'
import { Platform, TouchableOpacity } from 'react-native'

/**
 * AT-3317: every in-app destination on a chat card (an ObjectCard or ObjectList row, an in-app Link)
 * opens the same way in every chat: task, note, topic and contact chats, the comment popup and
 * Assistant Mode.
 *
 * On the web it is a real link (`<a href>` at the app's link origin, as stored links are). That is
 * what Assistant Mode needs: AnnaShell's `interceptLink` only sees `a[href]`, and opens the object
 * beside the chat (Both) or in the App view, like every other link in Anna. The card used to be a
 * plain button that called the router itself, so in Anna on a phone, on the iPhone Duo and in the
 * chat-only view the tap navigated the app hidden behind the chat and looked like it did nothing
 * (the same defect AT-3316 fixed for task chips). Outside Anna a plain click opens the object with
 * the app's router (`processUrl`, which keeps the access checks of the route); a modified click (new
 * tab, new window) is left to the browser.
 *
 * `ChatUiNavigationContext` is what a host runs before the app navigates away, e.g. the comment
 * popup closing itself (RichCommentModal `closeAfterNavigation`).
 */
export const ChatUiNavigationContext = createContext(null)

/**
 * Where a host opens a card's path instead of the app's router: `path => boolean`, true when it took
 * it. Anna provides it around its task chat popup, which sits outside the shell's link interception
 * (AnnaShell `openChatUiPathFromPopup`).
 */
export const ChatUiOpenerContext = createContext(null)

export const openInApp = path => {
    const URLTrigger = require('../../../../../URLSystem/URLTrigger').default
    const NavigationService = require('../../../../../utils/NavigationService').default
    return URLTrigger.processUrl(NavigationService, path)
}

/** The `href` of an in-app path: anchored at the app's link origin, checked like member links. */
export const getInAppLinkHref = path => {
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return undefined
    const { getAppLinkOrigin } = require('../../../../../utils/LinkingHelper')
    const { getSafeNavigationUrl } = require('../../../../../utils/safeUrl')
    return getSafeNavigationUrl(`${getAppLinkOrigin()}${path}`) || undefined
}

const isModifiedClick = event =>
    !!event && (event.metaKey || event.ctrlKey || event.shiftKey || (event.button != null && event.button !== 0))

/** Opens `path` in the app as a chat card does: the host's `onNavigateAway` first, then the router. */
export function useOpenChatUiPath() {
    const onNavigateAway = useContext(ChatUiNavigationContext)
    const opener = useContext(ChatUiOpenerContext)
    return path => {
        if (typeof onNavigateAway === 'function') onNavigateAway()
        if (typeof opener === 'function' && opener(path)) return undefined
        return openInApp(path)
    }
}

export default function ChatUiOpenLink({ path, children, style, testID, accessibilityLabel }) {
    const open = useOpenChatUiPath()
    const href = Platform.OS === 'web' ? getInAppLinkHref(path) : undefined
    const onPress = event => {
        // A link's own default would load the page again; a new tab or window stays the browser's.
        if (href && isModifiedClick(event)) return
        if (event?.defaultPrevented) return
        event?.preventDefault?.()
        open(path)
    }
    return (
        <TouchableOpacity
            style={style}
            onPress={onPress}
            href={href}
            accessibilityRole="link"
            accessibilityLabel={accessibilityLabel}
            testID={testID}
        >
            {children}
        </TouchableOpacity>
    )
}
