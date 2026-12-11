import React from 'react'
import { StyleSheet, View, Text, TouchableOpacity } from 'react-native'

import styles, { colors } from '../../../styles/global'
import Icon from '../../../Icon'
import { translate } from '../../../../i18n/TranslationService'
import { createBotQuickTopic } from '../../../../utils/assistantHelper'
import { LAST_COMMENT_PREVIEW_HEIGHT } from '../LastComment/lastCommentLayout'
import { useProjectSectionLastCommentTint } from '../../../TaskListView/TaskHierarchy'

// The card names no project: on the All projects line the header above it already says "Last
// comment in ● Project" (LastCommentArea, 2026-11-13). Its old project chip sat after a text column
// that took the card's full width, so it was pushed past the card and the screen edge, where it
// showed only in a side safe-area inset (the iPhone Duo's status-bar column, 2026-12-11).
export default function NoComment({ assistant }) {
    const projectLastCommentTint = useProjectSectionLastCommentTint()

    const createNewChat = () => {
        createBotQuickTopic(assistant, '', { autoTitle: true })
    }

    return (
        <View style={localStyles.container}>
            <TouchableOpacity
                onPress={createNewChat}
                style={[localStyles.container2, projectLastCommentTint && { backgroundColor: projectLastCommentTint }]}
            >
                <Icon name={'message-circle'} color={colors.Text03} size={16} style={localStyles.icon} />
                <View style={localStyles.textContainer}>
                    <Text numberOfLines={2} style={localStyles.title}>
                        {translate('Start a new topic')}
                    </Text>
                    <Text numberOfLines={2} style={localStyles.text}>
                        {translate('Click here to start a new chat')}
                    </Text>
                </View>
            </TouchableOpacity>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        alignContent: 'flex-start',
        flex: 1,
    },
    container2: {
        height: LAST_COMMENT_PREVIEW_HEIGHT,
        backgroundColor: colors.Grey300,
        borderRadius: 12,
        flexDirection: 'row',
        paddingHorizontal: 4,
        paddingVertical: 12,
    },
    textContainer: {
        width: 0,
        flexGrow: 1,
        paddingRight: 20,
        justifyContent: 'center',
    },
    title: {
        ...styles.subtitle2,
        color: colors.Text03,
        fontWeight: 'bold',
        overflow: 'hidden',
        maxHeight: 22,
    },
    text: {
        ...styles.subtitle2,
        color: colors.Text03,
        flexWrap: 'wrap',
    },
    icon: {
        marginTop: 4,
        marginRight: 4,
    },
})
