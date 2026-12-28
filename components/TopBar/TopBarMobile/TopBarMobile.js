import React, { useContext, useRef, useEffect, useState } from 'react'
import { Animated, ScrollView, StyleSheet, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import TopBarMobileStatisticArea, { MobileMenuButton } from './TopBarMobileStatisticArea'
import MobileNotificationArea from './MobileNotificationArea'
import { toggleNavPicker } from '../../../redux/actions'
import QuotaBar, { QUOTA_BAR_MOBILE } from '../QuotaBar/QuotaBar'
import PremiumBar from '../PremiumBar/PremiumBar'
import { getTheme } from '../../../Themes/Themes'
import { Themes } from '../Themes'
import TasksStatisticsArea from '../TasksStatisticsArea'
import { PLAN_STATUS_PREMIUM } from '../../Premium/PremiumHelper'
import HomeButton, { HOME_BUTTON_WIDTH } from '../HomeButton'
import GoldArea from '../GoldArea'
import StatusColumnBar, { StatusColumnGroup, StatusRowSlot } from '../StatusColumn/StatusColumnBar'
import useStatusColumn from '../StatusColumn/useStatusColumn'
import { STATUS_COLUMN_GOLD_HEIGHT, STATUS_ROW_GOLD_WIDTH } from '../StatusColumn/statusColumnLayout'
import { AnnaPhoneBarContext } from '../../Anna/AnnaTopStripContext'
import AnnaTasksLine from '../../Anna/AnnaTasksLine'

const SECONDARY_BAR_MOBILE = 36
const TOP_ROW_PADDING = 16
const HOME_BUTTON_GAP = 8
const ROW_HEIGHT = 56
// The task pill beside it has the same height (anna.css).
const HOME_BUTTON_HEIGHT = 32
// The task pill keeps more distance to Home than the gold: 16px on a phone, and the desktop bar's 32px
// where the row has the room (2026-12-28).
const PILL_ROOMY_ROW = 480
const getPillGap = rowWidth => (rowWidth >= PILL_ROOMY_ROW ? 32 : 16)
// Until the row is measured: up to the centred Home button. The pill's container has no width of its own
// (container query), so without one it would show as a thin line while the app loads.
const PILL_WIDTH_UNMEASURED = `calc(50% - ${HOME_BUTTON_WIDTH / 2 + 32}px)`

// Where the absolutely placed Home button in the middle starts: centred, unless the buttons on the
// right (`rightWidth`) need the room on a narrow phone; then it moves left until it clears them.
export const getCenterLeft = (rowWidth, centerWidth = HOME_BUTTON_WIDTH, rightWidth = 0) =>
    Math.min(rowWidth / 2 - centerWidth / 2, rowWidth - TOP_ROW_PADDING - rightWidth - HOME_BUTTON_GAP - centerWidth)

// AT-3044: the left group (menu + Gold) must stop short of the middle control, so a long balance on
// a narrow phone shrinks instead of sliding under it.
export const getLeftAreaMaxWidth = (
    rowWidth,
    centerWidth = HOME_BUTTON_WIDTH,
    rightWidth = 0,
    gap = HOME_BUTTON_GAP
) => (rowWidth > 0 ? Math.max(0, getCenterLeft(rowWidth, centerWidth, rightWidth) - TOP_ROW_PADDING - gap) : undefined)

// `tasksPill`: above the assistant's chat (AnnaShell) the row starts with today's tasks instead of the
// gold, which then is in the row that ⋯ opens, with the statistics.
export default function TopBarMobile({ compact: compactOverride, showMenu = true, tasksPill = null }) {
    const dispatch = useDispatch()
    const themeName = useSelector(state => state.loggedUser.themeName)
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const premiumStatus = useSelector(state => state.loggedUser.premium.status)
    const expandedNavPicker = useSelector(state => state.expandedNavPicker)
    const reallySmallScreenNavigation = useSelector(state => state.reallySmallScreenNavigation)
    const sidebarDocked = useSelector(state => state.sidebarDocked)
    const compact = compactOverride ?? reallySmallScreenNavigation
    const height = useRef(new Animated.Value(0)).current
    const [rowWidth, setRowWidth] = useState(0)
    const [rightWidth, setRightWidth] = useState(0)
    const leftAreaMaxWidth = getLeftAreaMaxWidth(
        rowWidth,
        HOME_BUTTON_WIDTH,
        rightWidth,
        tasksPill ? getPillGap(rowWidth) : HOME_BUTTON_GAP
    )
    const centerPosition =
        rowWidth > 0 ? { left: getCenterLeft(rowWidth, HOME_BUTTON_WIDTH, rightWidth), marginLeft: 0 } : null

    const theme = getTheme(Themes, themeName, 'TopBarMobile')
    // iPhone Duo: where the status bar takes a column on the right, the buttons float there as glass
    // capsules (statusColumnLayout.js) and the row goes; the statistics below it stay.
    // Its capsules: menu (unless the sidebar is docked) with home; search, chats, updates and more; gold.
    const navigationButtons = (showMenu && !sidebarDocked ? 1 : 0) + 1
    // Behind the chat on a phone, AnnaShell's copy of this bar above the chat takes the column.
    const behindChat = useContext(AnnaPhoneBarContext) === 'behind'
    // AT-3318: on the inner display in portrait the status bar is a strip across the top instead; the
    // same buttons float there in one row (gold, home in the middle, search to ⋯ before
    // the clock) and the row below it goes the same way.
    const column = useStatusColumn({
        enabled: !isAnonymous && !behindChat,
        groups: [
            { buttons: navigationButtons },
            { buttons: 4 },
            { height: STATUS_COLUMN_GOLD_HEIGHT, rowWidth: STATUS_ROW_GOLD_WIDTH },
        ],
        collapsibleGold: true,
        allowRow: true,
        // AT-3322: rather than a clipped column, keep the row: the navigation must always show.
        rowIfClipped: true,
        // AT-3322 follow-up: turned 180° in landscape, the closed Duo's empty inset is on the left; the
        // same capsules form a rail there (Karsten: "Rail should be on left").
        leftColumn: 'draw',
    })
    const columnButtonStyle = column.inColumn && {
        width: column.buttonSize,
        height: column.buttonSize,
        borderRadius: column.buttonSize / 2,
    }

    const expandSecondaryBar = () => {
        dispatch(toggleNavPicker(!expandedNavPicker))
    }

    useEffect(() => {
        if (expandedNavPicker) dispatch(toggleNavPicker(false))
    }, [])
    useEffect(() => {
        const animation = Animated.timing(height, {
            toValue: expandedNavPicker ? SECONDARY_BAR_MOBILE : 0,
            duration: 200,
            // Height is a layout prop, so the native driver cannot drive it.
            useNativeDriver: false,
        })
        animation.start()
        return () => animation.stop()
    }, [expandedNavPicker, height])

    const statistics = (
        <>
            {!!tasksPill && <GoldArea containerStyle={localStyles.secondaryGold} />}
            <TasksStatisticsArea />
            {premiumStatus === PLAN_STATUS_PREMIUM ? (
                <PremiumBar size={QUOTA_BAR_MOBILE} />
            ) : (
                <QuotaBar size={QUOTA_BAR_MOBILE} />
            )}
        </>
    )

    const navigationGroup = (
        <StatusColumnGroup testID="status-column-navigation">
            {showMenu && !sidebarDocked && !column.row && (
                <MobileMenuButton
                    expandSecondaryBar={expandSecondaryBar}
                    style={[localStyles.columnButton, columnButtonStyle]}
                />
            )}
            <HomeButton
                color={theme.homeIcon}
                style={[localStyles.columnHomeButton, columnButtonStyle]}
                expandSecondaryBar={expandSecondaryBar}
            />
        </StatusColumnGroup>
    )

    const rowBar = column.owner && column.row && (
        <StatusColumnBar top={column.top} left={column.left} right={column.right} buttonSize={column.buttonSize} row>
            <StatusRowSlot align="start">
                <StatusColumnGroup testID="status-column-gold">
                    {showMenu && !sidebarDocked && (
                        <MobileMenuButton
                            expandSecondaryBar={expandSecondaryBar}
                            style={[localStyles.columnButton, columnButtonStyle]}
                        />
                    )}
                    <div className="status-row-gold">
                        <GoldArea containerStyle={[localStyles.rowGold, { height: column.buttonSize }]} />
                    </div>
                </StatusColumnGroup>
            </StatusRowSlot>
            <StatusRowSlot align="center">{navigationGroup}</StatusRowSlot>
            <StatusRowSlot align="end">
                <StatusColumnGroup testID="status-column-notifications">
                    <MobileNotificationArea
                        expandSecondaryBar={expandSecondaryBar}
                        columnButtonSize={column.buttonSize}
                        inRow
                    />
                </StatusColumnGroup>
            </StatusRowSlot>
        </StatusColumnBar>
    )

    const columnBar = column.owner && !column.row && (
        <StatusColumnBar
            top={column.top}
            right={column.right}
            left={column.left}
            buttonSize={column.buttonSize}
            maxHeight={column.maxHeight}
        >
            {navigationGroup}
            <StatusColumnGroup testID="status-column-notifications">
                <MobileNotificationArea
                    expandSecondaryBar={expandSecondaryBar}
                    columnButtonSize={column.buttonSize}
                    showGoldInMore={column.goldInMore}
                    columnSide={column.side}
                />
            </StatusColumnGroup>
            {!column.goldInMore && (
                <StatusColumnGroup testID="status-column-gold">
                    <GoldArea vertical />
                </StatusColumnGroup>
            )}
        </StatusColumnBar>
    )

    return (
        <View>
            {columnBar}
            {rowBar}
            {/* The capsules leave no row for the pill: it floats over the chat. */}
            {column.inColumn && !!tasksPill && (
                <AnnaTasksLine className="anna-phone-tasks anna-phone-tasks-line">{tasksPill}</AnnaTasksLine>
            )}
            {!column.inColumn && (
                <View
                    testID="top-bar-mobile"
                    style={[localStyles.container, theme.container]}
                    onLayout={({ nativeEvent }) => setRowWidth(nativeEvent.layout.width)}
                >
                    <View
                        testID="top-bar-mobile-left"
                        style={[
                            localStyles.statisticArea,
                            leftAreaMaxWidth !== undefined && { maxWidth: leftAreaMaxWidth },
                            // The pill shortens itself to the room it is given.
                            !!tasksPill && { width: leftAreaMaxWidth ?? PILL_WIDTH_UNMEASURED },
                        ]}
                    >
                        {tasksPill ? (
                            <div className="anna-phone-tasks">{tasksPill}</div>
                        ) : (
                            <TopBarMobileStatisticArea expandSecondaryBar={expandSecondaryBar} showMenu={showMenu} />
                        )}
                    </View>
                    <View
                        testID="top-bar-mobile-right"
                        style={localStyles.notificationArea}
                        onLayout={({ nativeEvent }) => setRightWidth(nativeEvent.layout.width)}
                    >
                        {!isAnonymous && (
                            <MobileNotificationArea expandSecondaryBar={expandSecondaryBar} compact={compact} />
                        )}
                    </View>
                    <HomeButton
                        color={theme.homeIcon}
                        style={[localStyles.homeButton, centerPosition]}
                        expandSecondaryBar={expandSecondaryBar}
                    />
                </View>
            )}

            {!isAnonymous && (
                <Animated.View
                    testID="top-bar-mobile-statistics"
                    style={[localStyles.itemsContainerMobile, theme.itemsContainerMobile, { height: height }]}
                >
                    {expandedNavPicker &&
                        (compact ? (
                            <ScrollView
                                horizontal
                                style={localStyles.compactStatistics}
                                contentContainerStyle={localStyles.statisticsRow}
                            >
                                {statistics}
                            </ScrollView>
                        ) : (
                            statistics
                        ))}
                </Animated.View>
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: TOP_ROW_PADDING,
        height: ROW_HEIGHT,
    },
    statisticArea: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 1,
        minWidth: 0,
    },
    notificationArea: {
        flexDirection: 'row',
    },
    homeButton: {
        position: 'absolute',
        left: '50%',
        marginLeft: -HOME_BUTTON_WIDTH / 2,
        height: HOME_BUTTON_HEIGHT,
        top: (ROW_HEIGHT - HOME_BUTTON_HEIGHT) / 2,
    },
    itemsContainerMobile: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        height: 0,
        paddingHorizontal: 16,
        marginLeft: -18,
        overflow: 'hidden',
    },
    columnButton: {
        marginRight: 0,
    },
    secondaryGold: {
        marginRight: 8,
    },
    columnHomeButton: {
        backgroundColor: 'transparent',
    },
    // Gold in the row: the coin beside its amount, as in the bar, without its own pill inside the glass.
    rowGold: {
        backgroundColor: 'transparent',
        marginRight: 0,
        paddingLeft: 4,
        paddingRight: 8,
    },
    compactStatistics: {
        flex: 1,
        minWidth: 0,
    },
    statisticsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        height: SECONDARY_BAR_MOBILE,
        flexGrow: 1,
    },
})
