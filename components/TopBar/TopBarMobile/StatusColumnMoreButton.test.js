import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'

/**
 * 2026-12-14 — on the iPhone Duo the column's ⋯ opened the statistics strip at the page's top edge,
 * a whole screen above the button, which read as "the ⋯ does nothing". In the column it now opens
 * the same statistics as a panel beside the button (StatusColumnMoreButton); outside the column the
 * ⋯ keeps opening the strip.
 */

let mockPopoverProps = null
jest.mock('../../UIComponents/ModalShell/AppPopover', () => {
    const React = require('react')
    return function MockAppPopover(props) {
        mockPopoverProps = props
        return (
            <>
                {props.children}
                {props.isOpen && props.content}
            </>
        )
    }
})
jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: selector =>
        selector({
            loggedUser: { themeName: 'default', premium: { status: '' } },
            route: 'Root',
            allFeedsAmount: 0,
        }),
}))
jest.mock('../TasksStatisticsArea', () => () => <button data-testid="tasks-statistics">tasks</button>)
jest.mock('../QuotaBar/QuotaBar', () => ({
    __esModule: true,
    default: () => <div data-testid="quota-bar" />,
    QUOTA_BAR_MOBILE: 'mobile',
}))
jest.mock('../PremiumBar/PremiumBar', () => () => <div data-testid="premium-bar" />)
jest.mock('../../Premium/PremiumHelper', () => ({ PLAN_STATUS_PREMIUM: 'premium' }))
jest.mock('../../Icon', () => () => null)
jest.mock('../../../redux/store', () => ({ getState: () => ({}) }))
jest.mock('../../../redux/actions', () => ({}))
jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({ ALL_PROJECTS_INDEX: -1 }))
jest.mock('../../../utils/HelperFunctions', () => ({ dismissAllPopups: jest.fn() }))
jest.mock('../../../utils/NavigationService', () => ({ navigate: jest.fn() }))
jest.mock('../../Feeds/FollowSwitchableTag/AmountTag', () => () => null)
jest.mock('../ChatsButton', () => () => null)
jest.mock('../../../utils/notificationBadges', () => ({ getFollowedFeedAmount: () => 0 }))
jest.mock('../topBarNavSelection', () => ({
    SELECTED_TOP_BAR_ICON_COLOR: '#0070e0',
    selectedTopBarButtonStyle: { backgroundColor: 'selected' },
    isUpdatesViewActive: () => false,
    useTopBarViewSelected: () => false,
}))
jest.mock('../../../Themes/Themes', () => ({ getTheme: () => ({}) }))
jest.mock('../Themes', () => ({ Themes: {} }))

import StatusColumnMoreButton from './StatusColumnMoreButton'
import MobileNotificationArea from './MobileNotificationArea'

const panel = () => screen.queryByTestId('status-column-more-panel')

describe('StatusColumnMoreButton', () => {
    beforeEach(() => {
        mockPopoverProps = null
    })

    it('opens the statistics beside the button, never as a sheet', () => {
        render(<StatusColumnMoreButton />)
        expect(panel()).toBeNull()
        fireEvent.click(screen.getByTestId('top-bar-more-button'))
        expect(panel()).not.toBeNull()
        expect(screen.getByTestId('tasks-statistics')).toBeTruthy()
        expect(screen.getByTestId('quota-bar')).toBeTruthy()
        expect(mockPopoverProps).toMatchObject({ useSheet: false, position: ['left'] })
        // Glass like the column: dark mode keeps the page's tokens, not a popover's light palette.
        expect(panel().getAttribute('data-ad-page-palette')).toBe('true')
    })

    it('closes on a second tap, a tap outside, Escape, and after opening a statistic', () => {
        render(<StatusColumnMoreButton />)
        const button = screen.getByTestId('top-bar-more-button')

        fireEvent.click(button)
        fireEvent.click(button)
        expect(panel()).toBeNull()

        fireEvent.click(button)
        act(() => mockPopoverProps.onClickOutside())
        expect(panel()).toBeNull()

        fireEvent.click(button)
        fireEvent.keyDown(document, { key: 'Escape' })
        expect(panel()).toBeNull()

        fireEvent.click(button)
        fireEvent.click(screen.getByTestId('tasks-statistics'))
        expect(panel()).toBeNull()
    })
})

describe('MobileNotificationArea ⋯', () => {
    it('in the column opens the panel and leaves the top strip closed', () => {
        const expandSecondaryBar = jest.fn()
        render(<MobileNotificationArea expandSecondaryBar={expandSecondaryBar} columnButtonSize={44} />)
        fireEvent.click(screen.getByTestId('top-bar-more-button'))
        expect(panel()).not.toBeNull()
        expect(expandSecondaryBar).not.toHaveBeenCalled()
    })

    it('in the top bar row still opens the strip', () => {
        const expandSecondaryBar = jest.fn()
        render(<MobileNotificationArea expandSecondaryBar={expandSecondaryBar} />)
        fireEvent.click(screen.getByTestId('top-bar-more-button'))
        expect(expandSecondaryBar).toHaveBeenCalledTimes(1)
        expect(panel()).toBeNull()
    })
})
