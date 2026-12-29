import { Platform } from 'react-native'

import { getGmailIosAppUrl, getGmailTaskWebUrl } from './gmailTaskUtils'
import { openAppLinkWithFallback } from './openAppLinkWithFallback'

const getRuntime = () => ({
    platform: Platform.OS,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    maxTouchPoints: typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
})

// Lazy: the email line helpers pull in the redux store, which the rows that open emails do not need.
const openInNewTab = url => require('../../components/TaskListView/EmailLine/emailLineHelper').openUrlInNewTab(url)

// No longer inside the tap, so Safari refuses a new tab: the link opens in place, and "back" returns
// to Alldone. The iOS shell hands an outside navigation to Safari and stays where it is.
const openWebFallback = webUrl => {
    window.location.href = webUrl
}

export const getEmailWebUrl = gmailData => getGmailTaskWebUrl(gmailData, getRuntime())

/**
 * Opens the email behind an "Email" chip or an unread email row. On iPhone and iPad that is the
 * conversation in the Gmail app, because Gmail's mobile website drops the message and shows the inbox
 * (AT-3400); everywhere else, and without the Gmail app, it is the web link.
 */
export function openEmailLink(gmailData) {
    const webUrl = getEmailWebUrl(gmailData)
    const appUrl = getGmailIosAppUrl(gmailData, getRuntime())
    if (appUrl) openAppLinkWithFallback(appUrl, () => webUrl && openWebFallback(webUrl))
    else if (webUrl) openInNewTab(webUrl)
}
