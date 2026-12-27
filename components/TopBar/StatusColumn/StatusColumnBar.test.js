import React from 'react'
import renderer, { act } from 'react-test-renderer'

let mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }

jest.mock('../../../utils/safeAreaInsets', () => ({
    getSafeAreaInsets: () => mockInsets,
    invalidateSafeAreaInsets: jest.fn(),
}))
// The real bar portals into <body>, which react-test-renderer cannot follow: render it in place.
jest.mock('./StatusColumnBar', () => {
    const React = require('react')
    const StatusColumnBar = ({ children, ...props }) => React.createElement('StatusColumnBar', props, children)
    const StatusColumnGroup = ({ children, testID }) => React.createElement('StatusColumnGroup', { testID }, children)
    return { __esModule: true, default: StatusColumnBar, StatusColumnGroup }
})

let mockSidebarDocked = false
let mockAnonymous = false
jest.mock('react-redux', () => ({
    connect: () => component => component,
    useDispatch: () => jest.fn(),
    useSelector: selector =>
        selector({
            loggedUser: { themeName: 'default', isAnonymous: mockAnonymous, premium: { status: '' } },
            expandedNavPicker: false,
            reallySmallScreenNavigation: false,
            sidebarDocked: mockSidebarDocked,
            showShortcuts: false,
            allFeedsAmount: 0,
        }),
}))
jest.mock('../TopBarMobile/TopBarMobileStatisticArea', () => ({
    __esModule: true,
    default: 'TopBarMobileStatisticArea',
    MobileMenuButton: 'MobileMenuButton',
}))
jest.mock('../TopBarMobile/MobileNotificationArea', () => 'MobileNotificationArea')
jest.mock('../HomeButton', () => ({ __esModule: true, default: 'HomeButton', HOME_BUTTON_WIDTH: 40 }))
jest.mock('../GoldArea', () => 'GoldArea')
jest.mock('../ChatsButton', () => 'ChatsButton')
jest.mock('../QuotaBar/QuotaBar', () => ({ __esModule: true, default: 'QuotaBar', QUOTA_BAR_MOBILE: 'mobile' }))
jest.mock('../PremiumBar/PremiumBar', () => 'PremiumBar')
jest.mock('../TasksStatisticsArea', () => 'TasksStatisticsArea')
jest.mock('../../Premium/PremiumHelper', () => ({ PLAN_STATUS_PREMIUM: 'premium' }))
jest.mock('../../../utils/notificationBadges', () => ({ getFollowedFeedAmount: () => 0 }))
jest.mock('../../../redux/actions', () => ({ toggleNavPicker: value => ({ type: 'toggle', value }) }))
jest.mock('../../../Themes/Themes', () => ({
    getTheme: () => ({ container: {}, itemsContainerMobile: {}, homeIcon: 'black', iconColor: 'grey' }),
}))
jest.mock('../Themes', () => ({ Themes: {} }))
jest.mock('../../Anna/AnnaViewSwitch', () => {
    const React = require('react')
    return {
        __esModule: true,
        default: 'AnnaViewSwitch',
        AnnaViewSwitchContext: React.createContext(null),
        ANNA_VIEW_SWITCH_WIDTH: 76,
        ANNA_VIEW_SWITCH_HEIGHT: 38,
    }
})

import TopBarMobile from '../TopBarMobile/TopBarMobile'
import NotificationArea from '../NotificationArea'
import { AnnaViewSwitchContext } from '../../Anna/AnnaViewSwitch'
import { applyKeyboardVisible } from '../../../utils/virtualKeyboard'
import { resetStatusColumnClaims } from './useStatusColumn'
import { NATIVE_STATUS_COLUMN_TOP_GLOBAL, STATUS_COLUMN_TOP_CHANGE_EVENT } from './statusColumnLayout'

const setWindow = (width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
}

const mounted = []
const create = element => {
    let tree
    act(() => {
        tree = renderer.create(element)
    })
    mounted.push(tree)
    return tree
}

describe('top bar buttons in the iPhone Duo status-bar column', () => {
    beforeEach(() => {
        mockSidebarDocked = false
        mockAnonymous = false
        resetStatusColumnClaims()
    })
    afterEach(() => {
        delete window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]
        delete window.visualViewport
        applyKeyboardVisible(false)
        act(() => mounted.splice(0).forEach(tree => tree.unmount()))
    })

    describe('outer display (466x678, 84px column)', () => {
        beforeEach(() => {
            setWindow(466, 678)
            // The home indicator's inset, as the "+" measured it in the simulator.
            mockInsets = { top: 0, right: 84, bottom: 34, left: 0 }
        })

        it('drops the row and floats menu, home, the notification buttons and gold in the column', () => {
            const tree = create(<TopBarMobile />)
            expect(tree.root.findAllByProps({ testID: 'top-bar-mobile' })).toHaveLength(0)

            const bar = tree.root.findByType('StatusColumnBar')
            expect(bar.props).toEqual(expect.objectContaining({ top: 168, buttonSize: 44, right: 23 }))
            const groups = bar.findAllByType('StatusColumnGroup').map(group => group.props.testID)
            expect(groups).toEqual(['status-column-navigation', 'status-column-notifications', 'status-column-gold'])
            expect(bar.findByType('MobileMenuButton')).toBeTruthy()
            expect(bar.findByType('HomeButton')).toBeTruthy()
            expect(bar.findByType('MobileNotificationArea').props.columnButtonSize).toBe(44)
            expect(bar.findByType('GoldArea').props.vertical).toBe(true)
            // The expanded statistics stay where they were, under the (now empty) bar.
            expect(tree.root.findByProps({ testID: 'top-bar-mobile-statistics' })).toBeTruthy()
        })

        it('stands the Anna | App switch on its end and keeps 44px buttons above the lowered "+"', () => {
            const onSelect = jest.fn()
            const tree = create(
                <AnnaViewSwitchContext.Provider value={{ layout: 'alldone', assistantName: 'Anna', onSelect }}>
                    <TopBarMobile />
                </AnnaViewSwitchContext.Provider>
            )
            const bar = tree.root.findByType('StatusColumnBar')
            expect(bar.props.buttonSize).toBe(44)
            expect(bar.findAllByType('HomeButton')).toHaveLength(0)
            const switchNode = bar.findByType('AnnaViewSwitch')
            expect(switchNode.props.iconsOnly).toBe(true)
            act(() => switchNode.props.onSelect('chat'))
            expect(onSelect).toHaveBeenCalledWith('chat')
        })

        it('folds gold into the more panel and lifts the column clear of the bottom-right camera cutout in landscape (678x466)', () => {
            setWindow(678, 466)
            const tree = create(<TopBarMobile />)
            const bar = tree.root.findByType('StatusColumnBar')
            expect(bar.props).toEqual(expect.objectContaining({ top: 104, buttonSize: 32, maxHeight: null }))
            const groups = bar.findAllByType('StatusColumnGroup').map(group => group.props.testID)
            expect(groups).toEqual(['status-column-navigation', 'status-column-notifications'])
            expect(bar.findByType('MobileNotificationArea').props).toEqual(
                expect.objectContaining({ columnButtonSize: 32, showGoldInMore: true })
            )
            expect(bar.findAllByType('GoldArea')).toHaveLength(0)
        })

        it('leaves the menu out beside a docked sidebar', () => {
            mockSidebarDocked = true
            const tree = create(<TopBarMobile />)
            expect(tree.root.findByType('StatusColumnBar').findAllByType('MobileMenuButton')).toHaveLength(0)
        })

        it('draws one set of buttons when two bars are mounted (the phone bar above the chat wins)', () => {
            const tree = create(
                <>
                    <TopBarMobile />
                    <TopBarMobile />
                </>
            )
            expect(tree.root.findAllByProps({ testID: 'top-bar-mobile' })).toHaveLength(0)
            expect(tree.root.findAllByType('StatusColumnBar')).toHaveLength(1)

            // The later one goes (the chat closes): the earlier one takes the column back.
            act(() => tree.update(<TopBarMobile />))
            expect(tree.root.findAllByType('StatusColumnBar')).toHaveLength(1)
        })

        it('keeps the row for an anonymous viewer, who has none of these buttons', () => {
            mockAnonymous = true
            const tree = create(<TopBarMobile />)
            expect(tree.root.findAllByType('StatusColumnBar')).toHaveLength(0)
            expect(tree.root.findByProps({ testID: 'top-bar-mobile' })).toBeTruthy()
        })
    })

    describe('inner display (951x669)', () => {
        beforeEach(() => {
            setWindow(951, 669)
            mockInsets = { top: 0, right: 84, bottom: 0, left: 0 }
        })

        it('fits the whole navigation above the keyboard in a full-screen note (951×391)', () => {
            mockSidebarDocked = true
            setWindow(951, 391)
            window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = 120
            applyKeyboardVisible(true)
            const tree = create(<TopBarMobile />)
            const bar = tree.root.findByType('StatusColumnBar')
            expect(bar.props).toMatchObject({ top: 120, buttonSize: 44, maxHeight: null })
            expect(bar.findByType('MobileNotificationArea').props.showGoldInMore).toBe(true)
        })

        it('tracks an overlay keyboard changing height and restores the Gold capsule when dismissed', async () => {
            mockSidebarDocked = true
            window.visualViewport = Object.assign(new EventTarget(), { height: 391, offsetTop: 0 })
            const tree = create(<TopBarMobile />)
            const bar = () => tree.root.findByType('StatusColumnBar')
            const setKeyboard = async visible => {
                applyKeyboardVisible(visible)
                await act(() => new Promise(resolve => setTimeout(resolve, 0)))
            }
            await setKeyboard(true)
            expect(bar().props).toMatchObject({ top: 120, buttonSize: 44, maxHeight: null })
            expect(bar().findByType('MobileNotificationArea').props.showGoldInMore).toBe(true)

            act(() => {
                window.visualViewport.height = 345
                window.visualViewport.dispatchEvent(new Event('resize'))
            })
            expect(bar().props).toMatchObject({ buttonSize: 36, maxHeight: null })

            await setKeyboard(false)
            expect(bar().findAllByType('GoldArea')).toHaveLength(1)
            expect(bar().props.buttonSize).toBe(44)
        })

        it('moves search, chats and updates out of the desktop strip into one capsule, without "more"', () => {
            const tree = create(<NotificationArea />)
            const bar = tree.root.findByType('StatusColumnBar')
            expect(bar.props).toEqual(expect.objectContaining({ top: 120, buttonSize: 44 }))
            expect(bar.findByType('MobileNotificationArea').props).toEqual(
                expect.objectContaining({ columnButtonSize: 44, showMore: false })
            )
            expect(tree.root.findAllByType('ChatsButton')).toHaveLength(0)
        })

        it('slides the capsules down live when the native shell reports a Live Activity and back up when it ends', () => {
            const tree = create(<NotificationArea />)
            expect(tree.root.findByType('StatusColumnBar').props.top).toBe(120)

            act(() => {
                window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = 212
                window.dispatchEvent(new Event(STATUS_COLUMN_TOP_CHANGE_EVENT))
            })
            expect(tree.root.findByType('StatusColumnBar').props.top).toBe(212)

            act(() => {
                window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = null
                window.dispatchEvent(new Event(STATUS_COLUMN_TOP_CHANGE_EVENT))
            })
            expect(tree.root.findByType('StatusColumnBar').props.top).toBe(120)
        })
    })

    it('changes nothing where no inset holds a column (a landscape iPhone camera inset)', () => {
        setWindow(852, 393)
        mockInsets = { top: 0, right: 59, bottom: 21, left: 59 }
        const phone = create(<TopBarMobile />)
        expect(phone.root.findAllByType('StatusColumnBar')).toHaveLength(0)
        expect(phone.root.findByProps({ testID: 'top-bar-mobile' })).toBeTruthy()
        const desktop = create(<NotificationArea />)
        expect(desktop.root.findAllByType('StatusColumnBar')).toHaveLength(0)
        expect(desktop.root.findByType('ChatsButton')).toBeTruthy()
    })
})
