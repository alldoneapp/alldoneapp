import React from 'react'
import renderer, { act } from 'react-test-renderer'

// AT-3318: the iPhone Duo's inner display in portrait (669x951) has the status bar as an 84px strip
// across the top, with the clock and the 5G/Wi-Fi ring on its right. The top bar's buttons float in
// that strip in one row and the bar's own row goes, as they do in the right-hand column elsewhere.
let mockInsets = { top: 84, right: 0, bottom: 0, left: 0 }
let mockSidebarDocked = false

jest.mock('../../../utils/safeAreaInsets', () => ({
    getSafeAreaInsets: () => mockInsets,
    invalidateSafeAreaInsets: jest.fn(),
}))
jest.mock('react-redux', () => ({
    connect: () => component => component,
    useDispatch: () => jest.fn(),
    useSelector: selector =>
        selector({
            loggedUser: { themeName: 'default', isAnonymous: false, premium: { status: '' } },
            expandedNavPicker: false,
            reallySmallScreenNavigation: false,
            sidebarDocked: mockSidebarDocked,
        }),
}))
// The real bar portals into <body>, which react-test-renderer cannot follow: render it in place.
jest.mock('../StatusColumn/StatusColumnBar', () => {
    const React = require('react')
    return {
        __esModule: true,
        default: ({ children, ...props }) => React.createElement('StatusColumnBar', props, children),
        StatusColumnGroup: ({ children, testID }) => React.createElement('StatusColumnGroup', { testID }, children),
        StatusRowSlot: ({ children, align }) => React.createElement('StatusRowSlot', { align }, children),
    }
})
jest.mock('./TopBarMobileStatisticArea', () => ({
    __esModule: true,
    default: 'TopBarMobileStatisticArea',
    MobileMenuButton: 'MobileMenuButton',
}))
jest.mock('./MobileNotificationArea', () => 'MobileNotificationArea')
jest.mock('../HomeButton', () => ({ __esModule: true, default: 'HomeButton', HOME_BUTTON_WIDTH: 40 }))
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
import useStatusColumn, { resetStatusColumnClaims } from '../StatusColumn/useStatusColumn'

const mounted = []
const render = element => {
    let component
    act(() => {
        component = renderer.create(element)
    })
    mounted.push(component)
    return component
}
afterEach(() => {
    act(() => mounted.splice(0).forEach(component => component.unmount()))
})

const setWindow = (width, height) => {
    window.innerWidth = width
    window.innerHeight = height
}

// Host nodes only: react-native-web writes a View's testID as data-testid, the mocks keep testID.
const findByTestID = (component, testID) =>
    component.root.findAll(
        node =>
            typeof node.type === 'string' && (node.props?.testID === testID || node.props?.['data-testid'] === testID)
    )

describe('TopBarMobile in the status bar strip across the top (iPhone Duo inner display, portrait)', () => {
    beforeEach(() => {
        resetStatusColumnClaims()
        mockInsets = { top: 84, right: 0, bottom: 0, left: 0 }
        mockSidebarDocked = false
        setWindow(669, 951)
    })

    it('floats gold, home and search to ⋯ in one row in the strip, and drops its own row', () => {
        const component = render(<TopBarMobile showMenu={false} />)
        const bars = component.root.findAllByType('StatusColumnBar')
        expect(bars).toHaveLength(1)
        // Centred on the clock's line (48px down), ending before the clock (120px + 12px gap).
        expect(bars[0].props).toMatchObject({ row: true, top: 23, left: 12, right: 132, buttonSize: 44 })

        const slots = component.root.findAllByType('StatusRowSlot').map(slot => slot.props.align)
        expect(slots).toEqual(['start', 'center', 'end'])
        expect(findByTestID(component, 'status-column-gold')).toHaveLength(1)
        expect(component.root.findAllByType('GoldArea')).toHaveLength(1)
        expect(component.root.findAllByType('HomeButton')).toHaveLength(1)
        const notifications = component.root.findAllByType('MobileNotificationArea')
        expect(notifications).toHaveLength(1)
        expect(notifications[0].props).toMatchObject({ inRow: true, columnButtonSize: 44 })

        // The separate top bar row is gone: every control it held is in the strip.
        expect(findByTestID(component, 'top-bar-mobile')).toHaveLength(0)
        // The ⋮ statistics strip below it stays mounted (closed), as in the column.
        expect(findByTestID(component, 'top-bar-mobile-statistics').length).toBeGreaterThan(0)
    })

    it('keeps the menu button where a drawer exists, before Gold', () => {
        const component = render(<TopBarMobile showMenu />)
        const goldGroup = findByTestID(component, 'status-column-gold')[0]
        expect(goldGroup.findAllByType('MobileMenuButton')).toHaveLength(1)
        expect(component.root.findAllByType('HomeButton')).toHaveLength(1)
    })

    it('has no menu button beside a docked sidebar', () => {
        mockSidebarDocked = true
        const component = render(<TopBarMobile showMenu />)
        expect(component.root.findAllByType('MobileMenuButton')).toHaveLength(0)
    })

    it('keeps its own row on a plain iPhone, whose notch or island inset holds no button', () => {
        mockInsets = { top: 59, right: 0, bottom: 34, left: 0 }
        setWindow(393, 852)
        const component = render(<TopBarMobile />)
        expect(component.root.findAllByType('StatusColumnBar')).toHaveLength(0)
        expect(findByTestID(component, 'top-bar-mobile').length).toBeGreaterThan(0)
    })

    it('keeps using the right column where the status bar is a column (outer display, inner landscape)', () => {
        mockInsets = { top: 0, right: 84, bottom: 34, left: 0 }
        setWindow(466, 678)
        const component = render(<TopBarMobile />)
        const bars = component.root.findAllByType('StatusColumnBar')
        expect(bars).toHaveLength(1)
        expect(bars[0].props.row).toBeUndefined()
        expect(component.root.findAllByType('StatusRowSlot')).toHaveLength(0)
    })
})

// AT-3377: a Live Activity (a Wolt delivery) pushes the clock and ring left in that strip. The iOS shell
// publishes the width the system takes there; the row follows it live.
describe('TopBarMobile beside a Live Activity in the strip', () => {
    const publish = value =>
        act(() => {
            window.__alldoneStatusRowSystemWidth = value
            window.dispatchEvent(new Event('alldone:status-column-top-change'))
        })
    const bars = component => component.root.findAllByType('StatusColumnBar')

    beforeEach(() => {
        resetStatusColumnClaims()
        mockInsets = { top: 84, right: 0, bottom: 0, left: 0 }
        mockSidebarDocked = false
        setWindow(669, 951)
    })
    afterEach(() => {
        delete window.__alldoneStatusRowSystemWidth
    })

    it('moves the row clear of the clock when it starts, and back when it ends', () => {
        const component = render(<TopBarMobile showMenu={false} />)
        expect(bars(component)[0].props.right).toBe(132)
        publish(144)
        expect(bars(component)[0].props.right).toBe(132)
        publish(219)
        expect(bars(component)[0].props).toMatchObject({ row: true, left: 12, right: 207, buttonSize: 44 })
        expect(component.root.findAllByType('GoldArea')).toHaveLength(1)
        expect(component.root.findAllByType('HomeButton')).toHaveLength(1)
        expect(component.root.findAllByType('MobileNotificationArea')).toHaveLength(1)
        publish(144)
        expect(bars(component)[0].props.right).toBe(132)
    })

    it('still fits with the menu button', () => {
        const component = render(<TopBarMobile showMenu />)
        publish(219)
        expect(bars(component)).toHaveLength(1)
        expect(component.root.findAllByType('MobileMenuButton')).toHaveLength(1)
    })

    it('goes back to its own row below the strip where the system leaves too little room', () => {
        const component = render(<TopBarMobile showMenu />)
        publish(300)
        expect(bars(component)).toHaveLength(0)
        expect(findByTestID(component, 'top-bar-mobile').length).toBeGreaterThan(0)
        publish(null)
        expect(bars(component)).toHaveLength(1)
        expect(findByTestID(component, 'top-bar-mobile')).toHaveLength(0)
    })

    it('changes nothing on a plain iPhone or in the right column', () => {
        mockInsets = { top: 59, right: 0, bottom: 34, left: 0 }
        setWindow(393, 852)
        const phone = render(<TopBarMobile />)
        publish(219)
        expect(bars(phone)).toHaveLength(0)
        act(() => mounted.splice(0).forEach(component => component.unmount()))

        mockInsets = { top: 0, right: 84, bottom: 34, left: 0 }
        setWindow(466, 678)
        const outer = render(<TopBarMobile />)
        const before = bars(outer)[0].props
        publish(144)
        expect(bars(outer)[0].props).toMatchObject({ top: before.top, right: before.right })
    })
})

describe('useStatusColumn in the strip across the top', () => {
    beforeEach(() => {
        resetStatusColumnClaims()
        mockInsets = { top: 84, right: 0, bottom: 0, left: 0 }
        setWindow(669, 951)
    })

    const Probe = ({ options, onResult }) => {
        onResult(useStatusColumn(options))
        return null
    }

    it('leaves detail views and sheets, which do not ask for the row, in their own layout', () => {
        let result
        render(<Probe options={{}} onResult={value => (result = value)} />)
        expect(result).toEqual({ inColumn: false, owner: false })
    })

    it('gives a top bar that asks for it the row, owned like the column', () => {
        let result
        render(<Probe options={{ allowRow: true }} onResult={value => (result = value)} />)
        expect(result).toMatchObject({ inColumn: true, row: true, owner: true, buttonSize: 44, goldInMore: false })
        expect(result.width).toBe(669 - 12 - 132)
    })
})
