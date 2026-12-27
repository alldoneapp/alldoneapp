import React from 'react'
import renderer, { act } from 'react-test-renderer'

// AT-3322: on the closed iPhone Duo (outer display, 466x678) turned to landscape with the status-bar
// column on the right (678x466, right inset 106), the global navigation was gone: the bar left its
// row for the column, but menu + Anna | App + search to ⋯ only fit a clipped, scrolling column there,
// which the device did not draw. Only the "+" stayed.
// Follow-up (same day): turned 180°, the inset is on the left; the navigation now forms a rail there.

jest.mock('react-redux', () => ({
    connect: () => component => component,
    useDispatch: () => jest.fn(),
    useSelector: selector =>
        selector({
            loggedUser: { themeName: 'default', isAnonymous: false, premium: { status: '' } },
            expandedNavPicker: false,
            reallySmallScreenNavigation: false,
            sidebarDocked: false,
        }),
}))
const mockInsets = { current: { top: 0, right: 106, bottom: 21, left: 0 } }
jest.mock('../../../utils/safeAreaInsets', () => ({
    getSafeAreaInsets: () => mockInsets.current,
    invalidateSafeAreaInsets: () => {},
    SAFE_AREA_CHANGE_EVENT: 'alldone:safe-area-change',
}))
jest.mock('../StatusColumn/StatusColumnBar', () => ({
    __esModule: true,
    default: ({ children, ...props }) => <status-column-bar {...props}>{children}</status-column-bar>,
    StatusColumnGroup: ({ children }) => children,
    StatusRowSlot: ({ children }) => children,
}))
jest.mock('./TopBarMobileStatisticArea', () => ({
    __esModule: true,
    default: 'TopBarMobileStatisticArea',
    MobileMenuButton: 'MobileMenuButton',
}))
jest.mock('./MobileNotificationArea', () => 'MobileNotificationArea')
jest.mock('../HomeButton', () => ({ __esModule: true, default: 'HomeButton', HOME_BUTTON_WIDTH: 40 }))
jest.mock('../../Anna/AnnaViewSwitch', () => {
    const { createContext } = require('react')
    return {
        __esModule: true,
        default: 'AnnaViewSwitch',
        ANNA_VIEW_SWITCH_HEIGHT: 40,
        ANNA_VIEW_SWITCH_WIDTH: 84,
        AnnaViewSwitchContext: createContext(null),
    }
})
jest.mock('../GoldArea', () => 'GoldArea')
jest.mock('../QuotaBar/QuotaBar', () => ({ __esModule: true, default: 'QuotaBar', QUOTA_BAR_MOBILE: 'mobile' }))
jest.mock('../PremiumBar/PremiumBar', () => 'PremiumBar')
jest.mock('../TasksStatisticsArea', () => 'TasksStatisticsArea')
jest.mock('../../Premium/PremiumHelper', () => ({ PLAN_STATUS_PREMIUM: 'premium' }))
jest.mock('../../../redux/actions', () => ({ toggleNavPicker: value => ({ type: 'toggle nav picker', value }) }))
jest.mock('../../../Themes/Themes', () => ({
    getTheme: () => ({ container: {}, itemsContainerMobile: {}, homeIcon: 'black' }),
}))
jest.mock('../Themes', () => ({ Themes: {} }))

import TopBarMobile from './TopBarMobile'
import { AnnaViewSwitchContext } from '../../Anna/AnnaViewSwitch'
import { resetStatusColumnClaims } from '../StatusColumn/useStatusColumn'
import { SAFE_AREA_CHANGE_EVENT } from '../../../utils/safeAreaInsets'
import DetailViewStatusColumn from '../StatusColumn/DetailViewStatusColumn'
import { FLOATING_ACTION_COLUMN_GAP } from '../../UIComponents/floatingActionLayout'
import {
    getStatusColumnBottomLimit,
    getStatusColumnCapsuleWidth,
    NATIVE_STATUS_COLUMN_TOP_GLOBAL,
    STATUS_COLUMN_TOP_LEFT_COLUMN,
    STATUS_COLUMN_TOP_PORTRAIT,
    STATUS_COLUMN_TOP_SHORT_LANDSCAPE,
} from '../StatusColumn/statusColumnLayout'

const VIEW_SWITCH = { layout: 'alldone', canSplit: false, onSelect: () => {} }

const setWindow = (width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
}

const mounted = []
const render = (viewSwitch = VIEW_SWITCH) => {
    let component
    act(() => {
        component = renderer.create(
            <AnnaViewSwitchContext.Provider value={viewSwitch}>
                <TopBarMobile />
            </AnnaViewSwitchContext.Provider>
        )
    })
    mounted.push(component)
    return component
}

const columnBar = component => component.root.findAllByType('status-column-bar')[0] ?? null
const topBarRow = component => component.root.findAll(node => node.props?.testID === 'top-bar-mobile')[0] ?? null

describe('TopBarMobile on the closed iPhone Duo in every supported orientation (AT-3322)', () => {
    const original = { width: window.innerWidth, height: window.innerHeight }
    beforeEach(() => resetStatusColumnClaims())
    afterEach(() => {
        act(() => mounted.splice(0).forEach(component => component.unmount()))
        delete window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]
        setWindow(original.width, original.height)
    })

    it('portrait (column on the right): all navigation in the column, unchanged', () => {
        setWindow(466, 678)
        mockInsets.current = { top: 0, right: 84, bottom: 34, left: 0 }
        const component = render()
        const bar = columnBar(component)
        expect(bar).not.toBeNull()
        expect(bar.props.top).toBe(STATUS_COLUMN_TOP_PORTRAIT)
        expect(bar.props.maxHeight).toBeNull()
        expect(component.root.findAllByType('MobileMenuButton')).toHaveLength(1)
        expect(component.root.findAllByType('GoldArea')).toHaveLength(1)
        expect(topBarRow(component)).toBeNull()
    })

    it('landscape with the column on the right: the column shows every button without scrolling', () => {
        setWindow(678, 466)
        mockInsets.current = { top: 0, right: 106, bottom: 21, left: 0 }
        const component = render()
        const bar = columnBar(component)
        expect(bar).not.toBeNull()
        expect(bar.props.maxHeight).toBeNull()
        expect(bar.props.top).toBeLessThan(STATUS_COLUMN_TOP_SHORT_LANDSCAPE)
        expect(bar.props.buttonSize).toBeGreaterThanOrEqual(32)
        expect(component.root.findAllByType('MobileMenuButton')).toHaveLength(1)
        expect(component.root.findAllByType('AnnaViewSwitch')).toHaveLength(1)
        // Gold folds into the ⋯ panel there, as before.
        expect(component.root.findByType('MobileNotificationArea').props.showGoldInMore).toBe(true)
        expect(topBarRow(component)).toBeNull()
    })

    // AT-3322 follow-up (Karsten, 2026-12-18, screenshot 9B1EBA2E): turned 180° from that landscape,
    // the empty inset is on the LEFT (84px in the screenshot; 106 as measured on the right). The
    // navigation belongs in a rail there, in Anna and in App mode, with the "+" at its bottom.
    describe.each([
        ['App', 'alldone'],
        ['Anna', 'chat'],
    ])('landscape with the inset on the left, %s mode', (_mode, layout) => {
        it.each([84, 106])('left inset %ipx: every button in a left rail, no row', left => {
            setWindow(678, 466)
            mockInsets.current = { top: 0, right: 0, bottom: 21, left }
            const component = render({ ...VIEW_SWITCH, layout })
            const bar = columnBar(component)
            expect(bar).not.toBeNull()
            expect(bar.props.right).toBeUndefined()
            // Mirrored: the capsule's distance from the left edge, inside the inset.
            expect(bar.props.left).toBeGreaterThanOrEqual(FLOATING_ACTION_COLUMN_GAP)
            expect(bar.props.left + getStatusColumnCapsuleWidth(bar.props.buttonSize)).toBeLessThanOrEqual(left)
            // Below the camera in the top-left corner, and ending a stack gap above the "+".
            expect(bar.props.top).toBe(STATUS_COLUMN_TOP_LEFT_COLUMN)
            expect(bar.props.maxHeight).toBeNull()
            expect(bar.props.buttonSize).toBe(40)
            expect(component.root.findAllByType('MobileMenuButton')).toHaveLength(1)
            expect(component.root.findByType('AnnaViewSwitch').props.layout).toBe(layout)
            const notifications = component.root.findByType('MobileNotificationArea')
            expect(notifications.props.columnSide).toBe('left')
            expect(notifications.props.showGoldInMore).toBe(true)
            expect(topBarRow(component)).toBeNull()
        })

        it('ignores a native column top left over from the right column', () => {
            setWindow(678, 466)
            mockInsets.current = { top: 0, right: 0, bottom: 21, left: 84 }
            // The shell measures only the right edge; before the turn it may still hold a far-down value.
            window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = getStatusColumnBottomLimit(466, 678) - 120
            const component = render({ ...VIEW_SWITCH, layout })
            const bar = columnBar(component)
            expect(bar).not.toBeNull()
            expect(bar.props.top).toBe(STATUS_COLUMN_TOP_LEFT_COLUMN)
            expect(bar.props.maxHeight).toBeNull()
            expect(topBarRow(component)).toBeNull()
        })
    })

    const PORTRAIT = [466, 678, { top: 0, right: 84, bottom: 34, left: 0 }, 'right']
    const RIGHT = [678, 466, { top: 0, right: 106, bottom: 21, left: 0 }, 'right']
    const LEFT = [678, 466, { top: 0, right: 0, bottom: 21, left: 84 }, 'left']
    // portrait → right → 180° → left → 180° back → right → portrait → left → portrait
    const ROTATION = [PORTRAIT, RIGHT, LEFT, RIGHT, PORTRAIT, LEFT, PORTRAIT]
    const placement = component => {
        const bar = columnBar(component)
        if (bar) {
            expect(bar.props.maxHeight).toBeNull()
            return bar.props.left != null ? 'left' : 'right'
        }
        return topBarRow(component) ? 'row' : 'none'
    }

    describe.each([
        ['App', 'alldone'],
        ['Anna', 'chat'],
    ])('rotating both ways, %s mode', (_mode, layout) => {
        it('the rail follows the inset at once', () => {
            setWindow(PORTRAIT[0], PORTRAIT[1])
            mockInsets.current = PORTRAIT[2]
            const component = render({ ...VIEW_SWITCH, layout })
            const seen = []
            for (const [width, height, insets, expected] of ROTATION) {
                setWindow(width, height)
                mockInsets.current = insets
                act(() => {
                    window.dispatchEvent(new Event('orientationchange'))
                })
                seen.push([`${width}x${height}`, expected, placement(component)])
            }
            expect(seen.every(([, expected, got]) => expected === got)).toBe(true)
        })

        // iOS publishes the swapped insets a moment after the turn (no resize: same size). Until then
        // the rail stays on the old side, whole and usable; the late inset moves it (safeAreaInsets.js
        // SAFE_AREA_CHANGE_EVENT, from the timed checks or the per-side ResizeObserver probes).
        it('stale insets keep the old placement, the late inset moves it', () => {
            setWindow(PORTRAIT[0], PORTRAIT[1])
            mockInsets.current = PORTRAIT[2]
            const component = render({ ...VIEW_SWITCH, layout })
            let previous = PORTRAIT
            for (const step of ROTATION.slice(1)) {
                const [width, height, insets, expected] = step
                setWindow(width, height)
                act(() => {
                    window.dispatchEvent(new Event('orientationchange'))
                })
                const stale = placement(component)
                expect(['left', 'right']).toContain(stale)
                if (width === previous[0]) expect(stale).toBe(previous[3])
                mockInsets.current = insets
                act(() => {
                    window.dispatchEvent(new Event(SAFE_AREA_CHANGE_EVENT))
                })
                expect([`${width}x${height}`, placement(component)]).toEqual([`${width}x${height}`, expected])
                previous = step
            }
        })
    })

    it('a detail view in front takes the left column from the bar, which comes back after it', () => {
        setWindow(678, 466)
        mockInsets.current = { top: 0, right: 0, bottom: 21, left: 84 }
        const component = render()
        expect(columnBar(component)).not.toBeNull()
        let detail
        act(() => {
            detail = renderer.create(<DetailViewStatusColumn />)
        })
        mounted.push(detail)
        // The detail view keeps its header row there: it draws no column of its own.
        expect(detail.root.findAllByType('status-column-bar')).toHaveLength(0)
        expect(columnBar(component)).toBeNull()
        expect(topBarRow(component)).toBeNull()
        act(() => detail.unmount())
        mounted.splice(mounted.indexOf(detail), 1)
        expect(columnBar(component)).not.toBeNull()
    })

    it('keeps its row rather than a clipped column when even the higher start is too short', () => {
        setWindow(678, 466)
        mockInsets.current = { top: 0, right: 106, bottom: 21, left: 0 }
        // A native reading (e.g. a Live Activity's pill) far down the column: nothing may go above it.
        window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = getStatusColumnBottomLimit(466, 678) - 120
        const component = render()
        expect(columnBar(component)).toBeNull()
        expect(topBarRow(component)).not.toBeNull()
    })
})
