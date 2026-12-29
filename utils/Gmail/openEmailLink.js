import { Platform } from 'react-native'

import { getNativeGmailAppPlugin } from '../CapacitorShell'
import { getGmailAndroidAppUrl, getGmailIosAppUrl, getGmailTaskWebUrl } from './gmailTaskUtils'
import { openAppLinkWithFallback } from './openAppLinkWithFallback'

const getRuntime = () => ({
    platform: Platform.OS,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    maxTouchPoints: typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
})

// Lazy: the email line helpers pull in the redux store, which the rows that open emails do not need.
const openInNewTab = url => require('../../components/TaskListView/EmailLine/emailLineHelper').openUrlInNewTab(url)

const navigateTo = url => {
    window.location.href = url
}

export const getEmailWebUrl = gmailData => getGmailTaskWebUrl(gmailData, getRuntime())

// By the time this falls back it is no longer inside the tap, so Safari refuses a new tab: the web link
// opens in place, and "back" returns to Alldone. The iOS shell hands it to Safari and stays where it is.
const openIosLink = (iosUrl, webUrl, navigate) => {
    const openWebLink = () => webUrl && navigate(webUrl)
    const guessByWaiting = () => openAppLinkWithFallback(iosUrl, openWebLink, { navigate })

    const gmailApp = getNativeGmailAppPlugin()
    if (!gmailApp) return guessByWaiting()
    // With Gmail installed there is no fallback at all: iOS may be asking whether Alldone may open it,
    // for as long as the user takes, and the page does not notice that dialog.
    return gmailApp
        .isInstalled()
        .then(({ installed }) => (installed ? navigate(iosUrl) : openWebLink()))
        .catch(guessByWaiting)
}

/**
 * Opens the email behind an "Email" chip or an unread email row. On a phone or tablet that is the
 * conversation in the Gmail app, because Gmail's mobile website drops the message and shows the inbox
 * (AT-3400); everywhere else, and without the Gmail app, it is the web link.
 */
export function openEmailLink(gmailData, { navigate = navigateTo } = {}) {
    const runtime = getRuntime()
    const webUrl = getGmailTaskWebUrl(gmailData, runtime)
    const androidUrl = getGmailAndroidAppUrl(gmailData, runtime)
    const iosUrl = getGmailIosAppUrl(gmailData, runtime)

    if (androidUrl) {
        // The browser itself opens the web link inside the intent when the Gmail app is missing.
        navigate(androidUrl)
    } else if (iosUrl) {
        openIosLink(iosUrl, webUrl, navigate)
    } else if (webUrl) {
        openInNewTab(webUrl)
    }
}
