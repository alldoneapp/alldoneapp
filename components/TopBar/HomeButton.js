import React, { useContext, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import Icon from '../Icon'
import navigateToHome from '../../utils/navigateToHome'
import store from '../../redux/store'
import AmountTag from '../Feeds/FollowSwitchableTag/AmountTag'
import getAllProjectsOpenTasksAmount from '../../utils/Tasks/getAllProjectsOpenTasksAmount'
import AssistantAvatar from '../AdminPanel/Assistants/AssistantAvatar'
import styles, { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'
import AnnaHomeContext from '../Anna/AnnaHomeContext'

export const HOME_BUTTON_WIDTH = 40
const AVATAR_SIZE = 24

// Marks the button for AnnaShell's phone bar, where every other control leaves the chat.
const HOME_BUTTON_DATASET = { homeButton: 'true' }

/**
 * AT-3356: the one way home. Inside AnnaShell it opens what the person's saved mode says (the
 * assistant's chat or the open tasks, AnnaHomeContext); elsewhere the open tasks. The open-task count
 * belongs to the tasks, so it only shows while they are what the button opens.
 *
 * Where it opens the assistant, it shows who that is instead of the house: the default assistant of the
 * default project (`state.defaultAssistant`), with the name where the bar has the room (`showName`).
 */
export default function HomeButton({ color, style, expandSecondaryBar, showName = false }) {
    const [hovered, setHovered] = useState(false)
    const dispatch = useDispatch()
    const home = useContext(AnnaHomeContext)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const archivedProjectIds = useSelector(state => state.loggedUser.archivedProjectIds)
    const templateProjectIds = useSelector(state => state.loggedUser.templateProjectIds)
    const sidebarNumbers = useSelector(state => state.sidebarNumbers)
    const defaultAssistant = useSelector(state => state.defaultAssistant)
    // Until the assistants are loaded there is nobody to show: the house stays.
    const assistant = home?.opensAssistant && defaultAssistant?.uid ? defaultAssistant : null
    const assistantName = assistant && (assistant.displayName?.trim() || translate('Assistant'))
    const named = !!assistant && showName

    const openTasksAmount = getAllProjectsOpenTasksAmount(
        sidebarNumbers,
        loggedUserId,
        archivedProjectIds,
        templateProjectIds
    )

    const onPress = e => {
        e?.preventDefault()
        if (store.getState().expandedNavPicker) expandSecondaryBar?.()

        if (home) home.goHome()
        else navigateToHome(dispatch)
    }

    return (
        <TouchableOpacity
            style={[localStyles.button, named && localStyles.named, hovered && localStyles.hovered, style]}
            onPress={onPress}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            accessibilityRole="button"
            accessibilityLabel={
                assistant ? `${assistantName}: ${translate('Open assistant chat')}` : translate('Go to home')
            }
            dataSet={HOME_BUTTON_DATASET}
        >
            {assistant ? (
                <AssistantAvatar
                    photoURL={assistant.photoURL50 || assistant.photoURL300 || assistant.photoURL}
                    assistantId={assistant.uid}
                    size={AVATAR_SIZE}
                />
            ) : (
                <Icon size={20} name={'home'} color={color} />
            )}
            {named && (
                <Text style={localStyles.name} numberOfLines={1}>
                    {assistantName}
                </Text>
            )}
            {openTasksAmount > 0 && !home?.opensAssistant && (
                <View style={localStyles.badge} testID="home-open-tasks-badge">
                    <AmountTag
                        feedAmount={openTasksAmount}
                        isFollowedButton={false}
                        showFullAmount={true}
                        style={localStyles.badgeTag}
                    />
                </View>
            )}
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    button: {
        alignItems: 'center',
        justifyContent: 'center',
        height: 28,
        width: HOME_BUTTON_WIDTH,
        borderRadius: 50,
        backgroundColor: colors.UtilityBlue112,
    },
    // The pill grows with the name, up to a width that leaves the bar's sides their room.
    named: {
        flexDirection: 'row',
        height: 32,
        width: 'auto',
        maxWidth: 200,
        paddingLeft: 4,
        paddingRight: 12,
    },
    // The text colour, not the house's blue: that is hard to read on the pill in dark mode.
    name: {
        ...styles.subtitle2,
        flexShrink: 1,
        minWidth: 0,
        marginLeft: 8,
    },
    hovered: {
        backgroundColor: colors.UtilityBlue125,
    },
    badge: {
        position: 'absolute',
        top: 0,
        left: HOME_BUTTON_WIDTH / 2,
    },
    badgeTag: {
        backgroundColor: colors.Primary100,
    },
})
