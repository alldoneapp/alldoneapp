import React, { useContext } from 'react'
import { StyleSheet, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import ChatsSwitchableTag from './ChatsSwitchableTag'
import { getFollowedAndUnfollowedChatNotificationsAmount } from '../../../utils/backends/Chats/chatsComments'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import MultiToggleSwitch from '../../UIControls/MultiToggleSwitch/MultiToggleSwitch'
import { TOGGLE_VARIANT_TEXT, ToggleVariantContext } from '../../UIControls/MultiToggleSwitch/toggleVariant'
import { ALL_TAB, FOLLOWED_TAB } from '../../Feeds/Utils/FeedsConstants'
import { setChatsActiveTab } from '../../../redux/actions'

export default function ChatsSwitchableTagContainer() {
    const dispatch = useDispatch()
    const asText = useContext(ToggleVariantContext) === TOGGLE_VARIANT_TEXT
    const chatsActiveTab = useSelector(state => state.chatsActiveTab)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const archivedProjectIds = useSelector(state => state.loggedUser.archivedProjectIds)
    const templateProjectIds = useSelector(state => state.loggedUser.templateProjectIds)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const projectChatNotifications = useSelector(state => state.projectChatNotifications)

    const project = ProjectHelper.getProjectByIndex(selectedProjectIndex)
    const projectId = project ? project.id : ''

    const { totalFollowed, totalUnfollowed } = getFollowedAndUnfollowedChatNotificationsAmount(
        !projectId,
        projectId,
        projectChatNotifications,
        archivedProjectIds,
        templateProjectIds
    )

    // AT-3447: under the phone's icon tabs this is the same line of text as in every other section; the
    // unread amounts keep their red (followed) and grey (all) tags.
    if (asText) {
        return (
            <MultiToggleSwitch
                options={[
                    { icon: 'eye', text: 'Followed', unreadAmount: totalFollowed, unreadFollowed: true },
                    { icon: 'comments-thread', text: 'All', unreadAmount: totalUnfollowed },
                ]}
                currentIndex={chatsActiveTab === ALL_TAB ? 1 : 0}
                onChangeOption={index => dispatch(setChatsActiveTab(index === 0 ? FOLLOWED_TAB : ALL_TAB))}
            />
        )
    }

    return (
        <View style={localStyles.container}>
            <ChatsSwitchableTag
                smallScreenNavigation={smallScreenNavigation}
                amountFollowedFeeds={totalFollowed}
                amountAllFeeds={totalUnfollowed}
            />
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        alignSelf: 'center',
    },
})
