import { Platform } from 'react-native'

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
        // By then no longer inside the tap, so Safari refuses a new tab: the web link opens in place,
        // and "back" returns to Alldone. The iOS shell hands it to Safari and stays where it is.
        openAppLinkWithFallback(iosUrl, () => webUrl && navigate(webUrl), { navigate })
    } else if (webUrl) {
        openInNewTab(webUrl)
    }
}
