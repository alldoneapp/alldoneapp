import React from 'react'
import { getFollowedFeedAmount } from '../../../utils/notificationBadges'
import { useDispatch, useSelector } from 'react-redux'
import { StyleSheet, TouchableOpacity, View } from 'react-native'

import {
    hideFloatPopup,
    navigateToUpdates,
    setReloadGlobalFeeds,
    setSearchText,
    showGlobalSearchPopup,
} from '../../../redux/actions'
import { ROOT_ROUTES } from '../../../utils/TabNavigationConstants'
import { dismissAllPopups } from '../../../utils/HelperFunctions'
import Icon from '../../Icon'
import AmountTag from '../../Feeds/FollowSwitchableTag/AmountTag'
import store from '../../../redux/store'
import { getTheme } from '../../../Themes/Themes'
import { Themes } from '../Themes'
import { ALL_TAB, FOLLOWED_TAB } from '../../Feeds/Utils/FeedsConstants'
import { ALL_PROJECTS_INDEX } from '../../SettingsView/ProjectsSettings/ProjectHelper'
import NavigationService from '../../../utils/NavigationService'
import {
    isUpdatesViewActive,
    SELECTED_TOP_BAR_ICON_COLOR,
    selectedTopBarButtonStyle,
    useTopBarViewSelected,
} from '../topBarNavSelection'
import ChatsButton from '../ChatsButton'
import StatusColumnMoreButton from './StatusColumnMoreButton'
import { KEEPS_CHAT_DATASET } from '../../Anna/annaKeepsChat'
import { GLOBAL_SEARCH_BUTTON_DATASET } from '../../GlobalSearchAlgolia/globalSearchButton'

// `columnButtonSize`: in the iPhone Duo's status-bar column (StatusColumnBar), the buttons stacked as
// circles of that size. `inRow` (AT-3318): the same circles side by side, in the status bar's strip
// across the top of the inner display in portrait. `columnSide`: 'left' where the column is the closed
// Duo's left inset (AT-3322 follow-up); the ⋯ panel then opens to the right of its button.
export default function MobileNotificationArea({
    expandSecondaryBar,
    compact,
    columnButtonSize,
    inRow = false,
    showMore = true,
    showGoldInMore = false,
    columnSide = 'right',
}) {
    const dispatch = useDispatch()
    const themeName = useSelector(state => state.loggedUser.themeName)
    const followedFeedsAmount = useSelector(getFollowedFeedAmount)
    const allFeedsAmount = useSelector(state => state.allFeedsAmount)
    const updatesSelected = useTopBarViewSelected(isUpdatesViewActive)

    const theme = getTheme(Themes, themeName, 'TopBarMobile.MobileNotificationArea')

    const onPressSearch = e => {
        e?.preventDefault()
        if (store.getState().expandedNavPicker) {
            expandSecondaryBar?.()
        }
        dispatch([hideFloatPopup(), setSearchText(''), showGlobalSearchPopup(false)])
        dismissAllPopups()
    }

    const feedAmount = followedFeedsAmount === 0 ? allFeedsAmount : followedFeedsAmount
    const activeFeedTab = followedFeedsAmount === 0 && allFeedsAmount > 0 ? ALL_TAB : FOLLOWED_TAB

    const onPressUpdates = e => {
        const { route, expandedNavPicker } = store.getState()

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

        if (expandedNavPicker) expandSecondaryBar?.()
    }

    const collapseSecondaryBar = () => {
        if (store.getState().expandedNavPicker) expandSecondaryBar?.()
    }
    const column = !!columnButtonSize
    const columnSize = column && {
        width: columnButtonSize,
        height: columnButtonSize,
        borderRadius: columnButtonSize / 2,
    }
    const buttonStyle = column
        ? [localStyles.columnButton, columnSize]
        : [localStyles.button, compact && { marginLeft: 4 }]
    const badgeStyle = column ? localStyles.columnBadge : localStyles.updatesBadge
    const selectedStyle = column ? [selectedTopBarButtonStyle, columnSize] : selectedTopBarButtonStyle

    return (
        <View style={column ? [localStyles.columnContainer, inRow && localStyles.rowContainer] : localStyles.container}>
            <TouchableOpacity
                style={[buttonStyle, { marginLeft: 0 }]}
                onPress={onPressSearch}
                accessible={false}
                testID="top-bar-search-button"
                dataSet={GLOBAL_SEARCH_BUTTON_DATASET}
            >
                <Icon size={24} name={'search'} color={theme.searchIcon} />
            </TouchableOpacity>

            <ChatsButton
                color={theme.searchIcon}
                style={buttonStyle}
                selectedStyle={column ? columnSize : undefined}
                badgeStyle={column ? localStyles.columnBadge : undefined}
                onNavigate={collapseSecondaryBar}
            />

            <TouchableOpacity
                style={[buttonStyle, updatesSelected && selectedStyle]}
                onPress={onPressUpdates}
                accessible={false}
                testID="top-bar-updates-button"
            >
                <Icon size={24} name={'bell'} color={updatesSelected ? SELECTED_TOP_BAR_ICON_COLOR : theme.bellIcon} />

                {feedAmount > 0 && (
                    <View style={badgeStyle}>
                        <AmountTag feedAmount={feedAmount} isFollowedButton={activeFeedTab === FOLLOWED_TAB} />
                    </View>
                )}
            </TouchableOpacity>

            {showMore && column && (
                <StatusColumnMoreButton
                    style={buttonStyle}
                    selectedStyle={selectedStyle}
                    color={theme.moreVerticalIcon}
                    showGold={showGoldInMore}
                    panelPosition={inRow ? 'bottom' : columnSide === 'left' ? 'right' : 'left'}
                />
            )}
            {showMore && !column && (
                <TouchableOpacity
                    style={buttonStyle}
                    onPress={expandSecondaryBar}
                    accessible={false}
                    dataSet={KEEPS_CHAT_DATASET}
                    testID="top-bar-more-button"
                >
                    <Icon size={24} name={'more-vertical'} color={theme.moreVerticalIcon} />
                </TouchableOpacity>
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        height: 56,
    },
    statisticArea: {
        flexDirection: 'row',
    },
    notificationArea: {
        flexDirection: 'row',
    },
    itemsContainerMobile: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        height: 0,
        paddingHorizontal: 16,
        marginLeft: -18,
        overflow: 'hidden',
    },
    button: {
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 12,
        height: 28,
        width: 28,
    },
    updatesBadge: {
        position: 'absolute',
        top: -3,
        left: 14,
    },
    columnContainer: {
        flexDirection: 'column',
        alignItems: 'center',
        gap: 2,
    },
    rowContainer: {
        flexDirection: 'row',
    },
    columnButton: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    // On the icon's top right, as in the row, but inside the circle.
    columnBadge: {
        position: 'absolute',
        top: '8%',
        left: '52%',
    },
})
