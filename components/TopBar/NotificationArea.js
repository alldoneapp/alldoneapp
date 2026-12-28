import React from 'react'
import { getFollowedFeedAmount } from '../../utils/notificationBadges'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import Icon from '../Icon'
import { hideFloatPopup, navigateToUpdates, setReloadGlobalFeeds, showGlobalSearchPopup } from '../../redux/actions'
import { ROOT_ROUTES } from '../../utils/TabNavigationConstants'
import AmountTag from '../Feeds/FollowSwitchableTag/AmountTag'
import { dismissAllPopups } from '../../utils/HelperFunctions'
import Shortcut from '../UIControls/Shortcut'
import { getTheme } from '../../Themes/Themes'
import { Themes } from './Themes'
import { ALL_TAB, FOLLOWED_TAB } from '../Feeds/Utils/FeedsConstants'
import { ALL_PROJECTS_INDEX } from '../SettingsView/ProjectsSettings/ProjectHelper'
import store from '../../redux/store'
import NavigationService from '../../utils/NavigationService'
import {
    isUpdatesViewActive,
    SELECTED_TOP_BAR_ICON_COLOR,
    selectedTopBarButtonStyle,
    useTopBarViewSelected,
} from './topBarNavSelection'
import ChatsButton from './ChatsButton'
import MobileNotificationArea from './TopBarMobile/MobileNotificationArea'
import StatusColumnBar, { StatusColumnGroup } from './StatusColumn/StatusColumnBar'
import useStatusColumn from './StatusColumn/useStatusColumn'
import { GLOBAL_SEARCH_BUTTON_DATASET } from '../GlobalSearchAlgolia/globalSearchButton'

// iPhone Duo's inner display: search, chats and updates float in the status-bar column as one glass
// capsule (StatusColumnBar), the phone bar's own buttons, without its "more". The strip or bar keeps
// the rest (statistics, the home button).
const COLUMN_GROUPS = [{ buttons: 3 }]

// `fitContent`: as wide as its buttons, for a neighbour on their left (the gold, AnnaTopStrip).
export default function NotificationArea({ fitContent = false }) {
    const dispatch = useDispatch()
    const showShortcuts = useSelector(state => state.showShortcuts)
    const themeName = useSelector(state => state.loggedUser.themeName)
    const followedFeedsAmount = useSelector(getFollowedFeedAmount)
    const allFeedsAmount = useSelector(state => state.allFeedsAmount)
    const updatesSelected = useTopBarViewSelected(isUpdatesViewActive)
    const userIsAnonymous = useSelector(state => state.loggedUser.isAnonymous)

    const theme = getTheme(Themes, themeName, 'TopBar.NotificationArea')
    const column = useStatusColumn({ enabled: !userIsAnonymous, groups: COLUMN_GROUPS })

    const onPressSearch = e => {
        e?.preventDefault()
        dispatch([hideFloatPopup(), showGlobalSearchPopup(false)])
        dismissAllPopups()
    }

    const feedAmount = followedFeedsAmount === 0 ? allFeedsAmount : followedFeedsAmount
    const activeFeedTab = followedFeedsAmount === 0 && allFeedsAmount > 0 ? ALL_TAB : FOLLOWED_TAB

    const onPressUpdates = e => {
        const { route } = store.getState()

        dismissAllPopups(true, true, true)

        dispatch([
            hideFloatPopup(),
            setReloadGlobalFeeds(true),
            navigateToUpdates({
                selectedProjectIndex: ALL_PROJECTS_INDEX,
                feedActiveTab: activeFeedTab,
            }),
        ])

        if (!ROOT_ROUTES.includes(route)) NavigationService.navigate('Root')
    }

    if (column.inColumn) {
        if (!column.owner) return null
        return (
            <StatusColumnBar
                top={column.top}
                right={column.right}
                buttonSize={column.buttonSize}
                maxHeight={column.maxHeight}
            >
                <StatusColumnGroup testID="status-column-notifications">
                    <MobileNotificationArea columnButtonSize={column.buttonSize} showMore={false} />
                </StatusColumnGroup>
            </StatusColumnBar>
        )
    }

    return (
        <View style={[localStyles.container, fitContent && localStyles.fitContent]}>
            <TouchableOpacity
                style={[localStyles.cog, { marginLeft: 0 }]}
                onPress={onPressSearch}
                accessible={false}
                testID="top-bar-search-button"
                dataSet={GLOBAL_SEARCH_BUTTON_DATASET}
            >
                <Icon size={24} name={'search'} color={theme.iconColor} />

                {showShortcuts && (
                    <View style={localStyles.shortcutSearch}>
                        <Shortcut text={'F'} />
                    </View>
                )}
            </TouchableOpacity>

            {!userIsAnonymous && <ChatsButton color={theme.iconColor} style={localStyles.cog} />}

            <TouchableOpacity
                style={[localStyles.updates, updatesSelected && selectedTopBarButtonStyle]}
                onPress={onPressUpdates}
                accessible={false}
                testID="top-bar-updates-button"
            >
                <Icon size={24} name={'bell'} color={updatesSelected ? SELECTED_TOP_BAR_ICON_COLOR : theme.iconColor} />

                {feedAmount > 0 && (
                    <View style={localStyles.updatesBadge}>
                        <AmountTag feedAmount={feedAmount} isFollowedButton={activeFeedTab === FOLLOWED_TAB} />
                    </View>
                )}
            </TouchableOpacity>
        </View>
    )
}

const localStyles = StyleSheet.create({
    notificationArea: {
        width: 132,
        flexDirection: 'row',
        justifyContent: 'flex-end',
    },
    container: {
        width: 160,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
    },
    fitContent: {
        width: 'auto',
    },
    cog: {
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 16,
        height: 28,
        width: 28,
    },
    updates: {
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 16,
        height: 28,
        width: 28,
    },
    updatesBadge: {
        position: 'absolute',
        top: -3,
        left: 14,
    },
    shortcutSearch: {
        position: 'absolute',
        top: -8,
        right: -8,
    },
    avatar: {
        width: 24,
        height: 24,
        borderRadius: 100,
    },
})
