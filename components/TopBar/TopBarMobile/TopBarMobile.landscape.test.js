import React from 'react'
import renderer, { act } from 'react-test-renderer'

// AT-3322: on the closed iPhone Duo (outer display, 466x678) turned to landscape with the status-bar
// column on the right (678x466, right inset 106), the global navigation was gone: the bar left its
// row for the column, but menu + Anna | App + search to ⋯ only fit a clipped, scrolling column there,
// which the device did not draw. Only the "+" stayed.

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
import {
    getStatusColumnBottomLimit,
    NATIVE_STATUS_COLUMN_TOP_GLOBAL,
    STATUS_COLUMN_TOP_PORTRAIT,
    STATUS_COLUMN_TOP_SHORT_LANDSCAPE,
} from '../StatusColumn/statusColumnLayout'

const VIEW_SWITCH = { layout: 'alldone', canSplit: false, onSelect: () => {} }

const setWindow = (width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
}

const mounted = []
const render = () => {
    let component
    act(() => {
        component = renderer.create(
            <AnnaViewSwitchContext.Provider value={VIEW_SWITCH}>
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

    it('landscape with the system inset on the left: the top bar row, as before', () => {
        setWindow(678, 466)
        mockInsets.current = { top: 0, right: 0, bottom: 21, left: 106 }
        const component = render()
        expect(columnBar(component)).toBeNull()
        expect(topBarRow(component)).not.toBeNull()
    })

    it('rotating both ways moves the navigation between column and row and never drops it', () => {
        const states = [
            [466, 678, { top: 0, right: 84, bottom: 34, left: 0 }, 'column'],
            [678, 466, { top: 0, right: 106, bottom: 21, left: 0 }, 'column'],
            [678, 466, { top: 0, right: 0, bottom: 21, left: 106 }, 'row'],
            [678, 466, { top: 0, right: 106, bottom: 21, left: 0 }, 'column'],
            [466, 678, { top: 0, right: 84, bottom: 34, left: 0 }, 'column'],
            [678, 466, { top: 0, right: 0, bottom: 21, left: 106 }, 'row'],
            [466, 678, { top: 0, right: 84, bottom: 34, left: 0 }, 'column'],
        ]
        setWindow(states[0][0], states[0][1])
        mockInsets.current = states[0][2]
        const component = render()
        for (const [width, height, insets, expected] of states) {
            setWindow(width, height)
            mockInsets.current = insets
            act(() => {
                window.dispatchEvent(new Event('orientationchange'))
            })
            const bar = columnBar(component)
            const row = topBarRow(component)
            expect([`${width}x${height}`, bar ? 'column' : row ? 'row' : 'none']).toEqual([
                `${width}x${height}`,
                expected,
            ])
            if (bar) expect(bar.props.maxHeight).toBeNull()
        }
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
