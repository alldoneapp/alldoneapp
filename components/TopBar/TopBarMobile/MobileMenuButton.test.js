/**
 * @jest-environment jsdom
 *
 * iPhone Duo (2026-12-14), Karsten: "When I press on the hamburger menu on the right sidebar to open
 * the side navigation, pressing the hamburger menu again should close it again". In the status-bar
 * column the menu button stays visible beside the open drawer. A press there first reached
 * DismissibleModal's pointer-down handler, which closed the drawer as a tap outside it, and then the
 * button's own press opened it again.
 */
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'

const mockState = {
    loggedUser: { themeName: undefined },
    sidebarDocked: false,
    smallScreenNavigation: true,
    showWebSideBar: { visible: false, layout: { x: 0, y: 0, width: 300, height: 678 } },
    expandedNavPicker: false,
    dismissibleComponent: null,
    showAddProjectOptions: { visible: false },
    showInviteUserOptions: { visible: false },
    showProjectColorPicker: { visible: false },
    showAssigneePicker: { visible: false },
    showProjectPicker: { visible: false },
    showDueDateCalendar: { visible: false },
}
const mockReduce = action => {
    ;[].concat(action).forEach(a => {
        if (a.type === 'Set show web side bar')
            mockState.showWebSideBar = { ...mockState.showWebSideBar, visible: true }
        if (a.type === 'Hide web side bar') mockState.showWebSideBar = { ...mockState.showWebSideBar, visible: false }
    })
}
jest.mock('../../../redux/store', () => ({
    __esModule: true,
    default: { getState: () => mockState, dispatch: action => mockReduce(action) },
}))
jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockState),
    useDispatch: () => action => mockReduce(action),
}))
jest.mock('../../MyPlatform', () => ({ isMobile: false }))
jest.mock('../GoldArea', () => () => null)
jest.mock('../../Icon', () => () => null)

import { MobileMenuButton } from './TopBarMobileStatisticArea'
import DismissibleModal from '../../UIComponents/DismissibleModal'

// The column's menu button sits at the right edge, outside the drawer (0..300).
const pressAt = button => {
    button.getBoundingClientRect = () => ({ left: 400, right: 444, top: 160, bottom: 204, width: 44, height: 44 })
    DismissibleModal.captureDismissibleTouch({ persist: () => {}, nativeEvent: { pageX: 420, pageY: 180 } })
    fireEvent.click(button)
}

describe('MobileMenuButton', () => {
    beforeEach(() => {
        mockState.showWebSideBar = { ...mockState.showWebSideBar, visible: false }
    })

    it('opens the drawer and closes it again on a second press', () => {
        render(<MobileMenuButton />)
        const button = screen.getByTestId('top-bar-menu-button')

        pressAt(button)
        expect(mockState.showWebSideBar.visible).toBe(true)

        pressAt(button)
        expect(mockState.showWebSideBar.visible).toBe(false)
    })

    it('still closes the drawer on a tap anywhere else outside it', () => {
        mockState.showWebSideBar = { ...mockState.showWebSideBar, visible: true }
        DismissibleModal.captureDismissibleTouch({ persist: () => {}, nativeEvent: { pageX: 420, pageY: 500 } })
        expect(mockState.showWebSideBar.visible).toBe(false)
    })
})
