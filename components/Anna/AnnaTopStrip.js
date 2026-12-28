import React, { useLayoutEffect, useRef, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import ConnectionStatusChip from '../TopBar/ConnectionStatusChip'
import NotificationArea from '../TopBar/NotificationArea'
import TopBarStatisticArea from '../TopBar/TopBarStatisticArea'
import { setTopBarWidth } from '../../redux/actions'
import Icon from '../Icon'
import { colors } from '../styles/global'
import navigateToHome from '../../utils/navigateToHome'
import HomeButton from '../TopBar/HomeButton'
import ThemedColors from '../../Themes/ThemedColors'
import GoldArea from '../TopBar/GoldArea'
import AnnaGoldMenu from './AnnaGoldMenu'
import AnnaTasksLine from './AnnaTasksLine'
import MobileNotificationArea from '../TopBar/TopBarMobile/MobileNotificationArea'
import StatusColumnBar, { StatusColumnGroup } from '../TopBar/StatusColumn/StatusColumnBar'
import useStatusColumn from '../TopBar/StatusColumn/useStatusColumn'
import { STATUS_COLUMN_GOLD_HEIGHT } from '../TopBar/StatusColumn/statusColumnLayout'

/**
 * Desktop: one row above Alldone and, in assistant mode, above the chat. It replaces Alldone's own
 * top bar there (AnnaTopStripContext; Alldone keeps its desktop sidebar below it): search, chats and
 * updates on the right, and in the middle the Home button (AT-3356), which opens the assistant (then it
 * shows the default assistant's avatar and name) or the open tasks, by the person's saved mode.
 *
 * The gold stands left of search in every view. In the app the left has the done-task count
 * (`showTasksStatistics`: where the window has the room) and the quota. In assistant mode (`tasksPill`) it
 * has the pill with the focus task and today's open tasks instead, and those two open from the gold
 * (AnnaGoldMenu); the chat has no row of its own below the strip. A click on chats or updates first
 * leaves the chat for the app there (`onLeaveChat`) and then does what it always does; search opens over
 * the assistant instead (AT-3368), and the pill and the gold open their popovers.
 *
 * In the app, on a screen without a top bar slot, the strip spans the window (`showLogo`) and starts with
 * Alldone's logo, at the spot where the sidebar shows it otherwise; like the sidebar's, it opens All
 * projects. In assistant mode the task pill has that room (2026-12-28).
 */
// How many things the statistics can give up when short of room (see `squeeze`).
const STATISTICS_STEPS = 2

// iPhone Duo's inner display (2026-12-14, Karsten: "im aufgeklappten Modus gibts immer noch die
// Top-Bar zu sehen"): where the status bar takes a column on the right, the strip goes like the phone
// bar on the outer display and its buttons float there as glass capsules: the home button; search, chats, updates and ⋯ (the statistics, in a panel beside it);
// gold. Until then only search, chats and updates moved (NotificationArea) and the row stayed.
export const STRIP_COLUMN_GROUPS = [{ buttons: 1 }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }]

export default function AnnaTopStrip(props) {
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const column = useStatusColumn({
        enabled: !isAnonymous,
        groups: STRIP_COLUMN_GROUPS,
        collapsibleGold: true,
    })
    if (column.inColumn) return column.owner ? <AnnaStripColumn {...props} column={column} /> : null
    return <AnnaStripRow {...props} />
}

// In the column: everything but Home, search and ⋯ belongs to the app, so in assistant mode it leaves
// the chat first, as the strip's buttons do. The logo stays out: the sidebar has it.
function AnnaStripColumn({ column, onLeaveChat, tasksPill }) {
    const buttonStyle = {
        width: column.buttonSize,
        height: column.buttonSize,
        borderRadius: column.buttonSize / 2,
        backgroundColor: 'transparent',
    }
    const bar = (
        <StatusColumnBar
            top={column.top}
            right={column.right}
            buttonSize={column.buttonSize}
            maxHeight={column.maxHeight}
        >
            <StatusColumnGroup testID="status-column-navigation">
                <HomeButton color={ThemedColors.Primary300} style={buttonStyle} />
            </StatusColumnGroup>
            <StatusColumnGroup testID="status-column-notifications" onClickCapture={onLeaveChat}>
                <MobileNotificationArea columnButtonSize={column.buttonSize} showGoldInMore={column.goldInMore} />
            </StatusColumnGroup>
            {!column.goldInMore && (
                <StatusColumnGroup testID="status-column-gold" onClickCapture={onLeaveChat}>
                    <GoldArea vertical />
                </StatusColumnGroup>
            )}
        </StatusColumnBar>
    )
    // No bar is left for the task pill: it floats over the chat.
    return (
        <>
            {bar}
            {!!tasksPill && (
                <AnnaTasksLine className="anna-strip-tasks anna-strip-tasks-line">{tasksPill}</AnnaTasksLine>
            )}
        </>
    )
}

function AnnaStripRow({ showLogo = false, showTasksStatistics, onLeaveChat, tasksPill }) {
    const dispatch = useDispatch()
    const strip = useRef(null)
    // TasksStatisticsArea and the connection chip size themselves from the top bar's width,
    // which only TopBar reported until now.
    useLayoutEffect(() => {
        const node = strip.current
        if (!node) return
        const report = () => dispatch(setTopBarWidth(node.getBoundingClientRect().width))
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(report)
        observer?.observe(node)
        report()
        return () => observer?.disconnect()
    }, [dispatch])

    // The statistics need more room than the left side has in a narrow strip (for example the card
    // above the content in plain Alldone). Each step gives some up until they fit: first the labels
    // (icons instead, as on a small screen), then the done-task count. A step is taken
    // back once the side is as wide as the statistics needed before it.
    const left = useRef(null)
    const neededWidth = useRef([])
    const [squeeze, setSqueeze] = useState(0)
    // After a render the statistics may only give more up (they overflow). A change of the side's own
    // size (ResizeObserver) starts taking steps back, one per render while the next one fits, and
    // stops at the first that does not; a render alone never undoes the one before it.
    const squeezeNow = useRef(squeeze)
    squeezeNow.current = squeeze
    const relaxing = useRef(false)
    const hasTasksPill = useRef(false)
    hasTasksPill.current = !!tasksPill
    const checkStatistics = sizeChanged => {
        const node = left.current
        // The task pill shortens its own text; only the statistics give things up.
        if (!node || hasTasksPill.current) return
        const step = squeezeNow.current
        const room = node.clientWidth
        if (sizeChanged) relaxing.current = true
        let next = step
        if (step < STATISTICS_STEPS && node.scrollWidth > room + 1) {
            neededWidth.current[step] = node.scrollWidth
            relaxing.current = false
            next = step + 1
        } else if (relaxing.current && step > 0 && room >= neededWidth.current[step - 1]) next = step - 1
        else relaxing.current = false
        if (next !== step) setSqueeze(next)
    }
    useLayoutEffect(() => checkStatistics(false))
    useLayoutEffect(() => {
        if (!left.current || typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(() => checkStatistics(true))
        observer.observe(left.current)
        return () => observer.disconnect()
    }, [])

    return (
        <div className="anna-strip" ref={strip} data-testid="anna-top-strip">
            <div className="anna-strip-left" ref={left}>
                {showLogo && !tasksPill && (
                    <button
                        type="button"
                        className="anna-strip-logo"
                        aria-label="Alldone.app"
                        title="Alldone.app"
                        onClick={() => navigateToHome(dispatch)}
                    >
                        <Icon size={24} name="logo" color={colors.Primary100} />
                    </button>
                )}
                {tasksPill ? (
                    <div className="anna-strip-tasks">{tasksPill}</div>
                ) : (
                    <TopBarStatisticArea
                        showGold={false}
                        compact={squeeze >= 1}
                        showTasksStatistics={!!showTasksStatistics && squeeze < 2}
                    />
                )}
            </div>
            <div className="anna-strip-home">
                <HomeButton color={ThemedColors.Primary300} showName />
            </div>
            <div className="anna-strip-right" onClickCapture={onLeaveChat}>
                <ConnectionStatusChip />
                {tasksPill ? <AnnaGoldMenu onLeaveChat={onLeaveChat} /> : <GoldArea containerStyle={goldStyle} />}
                <NotificationArea fitContent />
            </div>
        </div>
    )
}

// With the row's 4px gap, the distance the buttons on the right have to each other.
const goldStyle = { marginRight: 12 }
