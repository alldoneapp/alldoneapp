import React from 'react'
import { StyleSheet, Text, TouchableOpacity } from 'react-native'

import { colors } from '../../../../styles/global'
import Icon from '../../../../Icon'
import { getSafeNavigationUrl } from '../../../../../utils/safeUrl'
import { resolveText } from './chatUiModel'
import ChatUiOpenLink from './ChatUiOpenLink'

// A Link on a chat card: an in-app path opens in the app's own router, an https address in a new tab.
// The validator only stores those two forms; the link is checked again here, as every member-written
// link is (utils/safeUrl.js), so an older or edited card cannot open a script URL. An in-app path is a
// real link that opens like an ObjectCard in every chat, Assistant Mode included (AT-3317).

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
    if (target.inApp) {
        return (
            <ChatUiOpenLink style={styles.link} path={target.url} testID="chat-ui-link">
                <Text style={styles.text}>{label}</Text>
                <Icon name="arrow-right" size={14} color={colors.Primary100} />
            </ChatUiOpenLink>
        )
    }
    const open = () => {
        if (typeof window !== 'undefined') window.open(target.url, '_blank', 'noopener,noreferrer')
    }
    return (
        <TouchableOpacity
            style={styles.link}
            onPress={open}
            accessibilityRole="link"
            accessibilityHint={target.url}
            testID="chat-ui-link"
        >
            <Text style={styles.text}>{label}</Text>
            <Icon name="external-link" size={14} color={colors.Primary100} />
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
