import React from 'react'
import { View, StyleSheet } from 'react-native'

import BotHeader from './BotHeader'
import AssistantProgress from './AssistantProgress'
import { getChatBubbleStyle } from './chatMessageBubble'

export default function BotMessagePlaceholder({ projectId, assistantId }) {
    return (
        <View style={localStyles.container}>
            <View style={localStyles.headerContainer}>
                <BotHeader projectId={projectId} assistantId={assistantId} />
            </View>
            <View style={[localStyles.progressContainer, WORKING_BUBBLE_STYLE]}>
                <AssistantProgress activity={{ phase: 'preparing' }} compact={true} />
            </View>
        </View>
    )
}

// AT-3236: the answer that is about to arrive takes the same place as a live Thinking message in
// MessageItem: the assistant's side, at the chat bubbles' maximum width, without a bubble around it.
const WORKING_BUBBLE_STYLE = getChatBubbleStyle({ own: false, working: true })

const localStyles = StyleSheet.create({
    container: {
        paddingVertical: 8,
        marginLeft: 14,
        borderRadius: 4,
    },
    // Matches MessageItemHeader inside a bubble (`titleInBubble`).
    headerContainer: {
        marginBottom: 6,
    },
    progressContainer: {
        marginLeft: 0,
    },
})
