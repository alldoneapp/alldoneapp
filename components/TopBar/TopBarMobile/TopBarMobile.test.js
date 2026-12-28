import React from 'react'
import renderer, { act } from 'react-test-renderer'

let mockCompact = false
let mockExpanded = false

jest.mock('react-redux', () => ({
    connect: () => component => component,
    useDispatch: () => jest.fn(),
    useSelector: selector =>
        selector({
            loggedUser: { themeName: 'default', isAnonymous: false, premium: { status: '' } },
            expandedNavPicker: mockExpanded,
            reallySmallScreenNavigation: mockCompact,
        }),
}))
jest.mock('./TopBarMobileStatisticArea', () => 'TopBarMobileStatisticArea')
jest.mock('./MobileNotificationArea', () => 'MobileNotificationArea')
jest.mock('../ConnectionStatusChip', () => 'ConnectionStatusChip')
jest.mock('../HomeButton', () => ({ __esModule: true, default: 'HomeButton', HOME_BUTTON_WIDTH: 40 }))
jest.mock('../GoldArea', () => 'GoldArea')
jest.mock('../QuotaBar/QuotaBar', () => ({
    __esModule: true,
    default: 'QuotaBar',
    QUOTA_BAR_MOBILE: 'mobile',
}))
jest.mock('../PremiumBar/PremiumBar', () => 'PremiumBar')
jest.mock('../TasksStatisticsArea', () => 'TasksStatisticsArea')
jest.mock('../../Premium/PremiumHelper', () => ({ PLAN_STATUS_PREMIUM: 'premium' }))
jest.mock('../../../redux/actions', () => ({
    toggleNavPicker: value => ({ type: 'toggle nav picker', value }),
}))
jest.mock('../../../Themes/Themes', () => ({
    getTheme: () => ({ container: {}, itemsContainerMobile: {}, homeIcon: 'black' }),
}))
jest.mock('../Themes', () => ({ Themes: {} }))

import TopBarMobile, { getCenterLeft, getLeftAreaMaxWidth } from './TopBarMobile'

describe('TopBarMobile connection health', () => {
    beforeEach(() => {
        mockCompact = false
        mockExpanded = false
    })
    it('does not pin the connection status chip inside the mobile header', () => {
        const component = renderer.create(<TopBarMobile />)

        expect(component.root.findAllByType('ConnectionStatusChip')).toHaveLength(0)
    })

    it('includes the centered Home button in the top row', () => {
        const component = renderer.create(<TopBarMobile />)
        expect(component.root.findByProps({ testID: 'top-bar-mobile' }).findByType('HomeButton')).toBeTruthy()
    })

    it('keeps Gold in the top row on narrow phones instead of the expanded statistics (AT-3044)', () => {
        mockCompact = true
        mockExpanded = true
        const component = renderer.create(<TopBarMobile />)
        expect(
            component.root.findByProps({ testID: 'top-bar-mobile' }).findByType('TopBarMobileStatisticArea')
        ).toBeTruthy()
        expect(component.root.findByType('MobileNotificationArea').props.compact).toBe(true)
        // GoldArea is rendered by TopBarMobileStatisticArea (mocked here), not duplicated in the row.
        expect(
            component.root.findByProps({ testID: 'top-bar-mobile-statistics' }).findAllByType('GoldArea')
        ).toHaveLength(0)
        // AT-3068: no XP progress in the expanded statistics.
        expect(component.root.findAll(node => node.props?.nativeID === 'xpArea')).toHaveLength(0)
        expect(component.root.findAllByType('TasksStatisticsArea')).toHaveLength(1)
        expect(component.root.findAllByType('QuotaBar')).toHaveLength(1)
    })

    it('shows the task count but no XP progress in the expanded statistics on wider phones (AT-3068)', () => {
        mockExpanded = true
        const component = renderer.create(<TopBarMobile />)
        const statistics = component.root.findByProps({ testID: 'top-bar-mobile-statistics' })
        expect(statistics.findAll(node => node.props?.nativeID === 'xpArea')).toHaveLength(0)
        expect(statistics.findAllByType('TasksStatisticsArea')).toHaveLength(1)
        expect(statistics.findAllByType('QuotaBar')).toHaveLength(1)
    })

    it('starts with the task pill above the chat, with the gold in the row that ⋯ opens', () => {
        const component = renderer.create(<TopBarMobile tasksPill={<span testID="pill" />} />)
        const row = () => component.root.findByProps({ testID: 'top-bar-mobile' })
        const statistics = () => component.root.findByProps({ testID: 'top-bar-mobile-statistics' })
        const left = () => component.root.findByProps({ testID: 'top-bar-mobile-left' })
        // Not a thin line while the row is not measured yet.
        expect(Object.assign({}, ...[left().props.style].flat(Infinity).filter(Boolean)).width).toBe('calc(50% - 52px)')
        act(() => row().props.onLayout({ nativeEvent: { layout: { width: 360 } } }))
        expect(left().findAllByProps({ testID: 'pill' })).toHaveLength(1)
        expect(row().findAllByType('TopBarMobileStatisticArea')).toHaveLength(0)
        // The pill measures its container, so the area has a width of its own instead of the text's.
        const style = () => Object.assign({}, ...[left().props.style].flat(Infinity).filter(Boolean))
        // 16px stay free before Home on a phone, 32px (as on desktop) where the row has the room.
        expect(style()).toMatchObject({ width: 128, maxWidth: 128 })
        act(() => row().props.onLayout({ nativeEvent: { layout: { width: 720 } } }))
        expect(style()).toMatchObject({ width: 292, maxWidth: 292 })
        // As high as the pill (anna.css), centred in the 56px row.
        const home = component.root.findByType('HomeButton').props.style.flat(Infinity).filter(Boolean)
        expect(Object.assign({}, ...home)).toMatchObject({ height: 32, top: 12 })
        expect(statistics().findAllByType('GoldArea')).toHaveLength(0)
        mockExpanded = true
        act(() => component.update(<TopBarMobile tasksPill={<span testID="pill" />} />))
        expect(statistics().findAllByType('GoldArea')).toHaveLength(1)
    })

    it('caps the left area so Gold never reaches the centred Home button', () => {
        const component = renderer.create(<TopBarMobile />)
        const leftArea = () => component.root.findByProps({ testID: 'top-bar-mobile-left' })
        const maxWidthOf = node => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean)).maxWidth

        expect(maxWidthOf(leftArea())).toBeUndefined()
        act(() =>
            component.root
                .findByProps({ testID: 'top-bar-mobile' })
                .props.onLayout({ nativeEvent: { layout: { width: 360 } } })
        )
        // 360 / 2 - 40 / 2 (Home) - 16 (padding) - 8 (gap)
        expect(maxWidthOf(leftArea())).toBe(136)
    })

    it.each([
        [0, undefined],
        [320, 116],
        [432, 172],
        [40, 0],
    ])('getLeftAreaMaxWidth(%s) is %s', (width, expected) => {
        expect(getLeftAreaMaxWidth(width)).toBe(expected)
    })

    it('moves Home left of the right-hand buttons on a narrow phone (AT-3356: it is there in every view)', () => {
        const component = renderer.create(<TopBarMobile />)
        const layout = (testID, width) =>
            act(() => component.root.findByProps({ testID }).props.onLayout({ nativeEvent: { layout: { width } } }))
        const leftOfHome = () =>
            Object.assign({}, ...[component.root.findByType('HomeButton').props.style].flat(Infinity).filter(Boolean))
                .left
        layout('top-bar-mobile', 375)
        layout('top-bar-mobile-right', 124)
        expect(leftOfHome()).toBe(167.5)
        layout('top-bar-mobile', 300)
        expect(leftOfHome()).toBe(112)
    })

    it('getCenterLeft keeps the Home button centred unless the right-hand buttons need the room', () => {
        expect(getCenterLeft(375, 40, 124)).toBe(167.5)
        expect(getCenterLeft(300, 40, 124)).toBe(112)
    })
})
