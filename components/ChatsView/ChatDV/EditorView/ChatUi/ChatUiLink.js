import React from 'react'
import { StyleSheet, Text, TouchableOpacity } from 'react-native'

import { colors } from '../../../../styles/global'
import Icon from '../../../../Icon'
import { getSafeNavigationUrl } from '../../../../../utils/safeUrl'
import { resolveText } from './chatUiModel'

// A Link on a chat card: an in-app path opens in the app's own router, an https address in a new tab.
// The validator only stores those two forms; the link is checked again here, as every member-written
// link is (utils/safeUrl.js), so an older or edited card cannot open a script URL.
const openInApp = path => {
    const URLTrigger = require('../../../../../URLSystem/URLTrigger').default
    const NavigationService = require('../../../../../utils/NavigationService').default
    URLTrigger.processUrl(NavigationService, path)
}

export const isInAppPath = url => typeof url === 'string' && /^\/(?!\/)[^\s\\]*$/.test(url)

export function linkTarget(url) {
    if (isInAppPath(url)) return { inApp: true, url }
    const safe = typeof url === 'string' && /^https:\/\//i.test(url.trim()) ? getSafeNavigationUrl(url) : ''
    return safe ? { inApp: false, url: safe } : null
}

export default function ChatUiLink({ component, dataModel }) {
    const label = resolveText(component.label, dataModel)
    const target = linkTarget(component.url)
    if (!label || !target) return null
    const open = () => {
        if (target.inApp) openInApp(target.url)
        else if (typeof window !== 'undefined') window.open(target.url, '_blank', 'noopener,noreferrer')
    }
    return (
        <TouchableOpacity
            style={styles.link}
            onPress={open}
            accessibilityRole="link"
            accessibilityHint={target.inApp ? undefined : target.url}
            testID="chat-ui-link"
        >
            <Text style={styles.text}>{label}</Text>
            <Icon name={target.inApp ? 'arrow-right' : 'external-link'} size={14} color={colors.Primary100} />
        </TouchableOpacity>
    )
}

const styles = StyleSheet.create({
    link: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
    },
    text: {
        marginRight: 4,
        fontSize: 14,
        color: colors.Primary100,
    },
})
