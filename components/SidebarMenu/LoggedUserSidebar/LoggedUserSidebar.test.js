import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import LoggedUserSidebar from './LoggedUserSidebar'

const mockPick = jest.fn()
jest.mock('../../../redux/actions', () => ({ setHoverSidebar: hover => ({ type: 'hover', hover }) }))
jest.mock('./LoggedUserSidebarHeader', () => () => null)
jest.mock('./LoggedUserSidebarBody', () => () => (
    <button data-sidebar-pick="true" onClick={mockPick}>
        <span>Pick</span>
    </button>
))

function mountSidebar() {
    const store = createStore(
        (state, action) => (action.type === 'hover' ? { ...state, sidebarHovered: action.hover } : state),
        { loggedUser: { sidebarExpanded: false }, smallScreenNavigation: false, sidebarHovered: false }
    )
    render(
        <Provider store={store}>
            <LoggedUserSidebar />
        </Provider>
    )
    const pick = screen.getByText('Pick')
    const pointer = (type, pointerType) =>
        fireEvent(pick, Object.assign(new MouseEvent(type, { bubbles: true }), { pointerType }))
    return { pick, pointer, hovered: () => store.getState().sidebarHovered }
}

it('keeps the rail collapsed through the first tap, including the compatibility mouse events', () => {
    const { pick, pointer, hovered } = mountSidebar()
    pointer('pointerover', 'touch')
    pointer('pointerdown', 'touch')
    pointer('pointerup', 'touch')
    pointer('pointerout', 'touch')
    // Touch browsers can synthesize mouseover before click, without a matching mouseout.
    fireEvent.mouseOver(pick)
    expect(hovered()).toBe(false)
    fireEvent.click(pick)
    expect(mockPick).toHaveBeenCalledTimes(1)
    expect(hovered()).toBe(false)
})

it('still floats on mouse entry and collapses on mouse exit', () => {
    const { pointer, hovered } = mountSidebar()
    pointer('pointerover', 'mouse')
    expect(hovered()).toBe(true)
    pointer('pointerout', 'mouse')
    expect(hovered()).toBe(false)
})
