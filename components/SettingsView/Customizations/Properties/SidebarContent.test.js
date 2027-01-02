import React from 'react'
import renderer, { act } from 'react-test-renderer'

import SidebarContent from './SidebarContent'
import { setUserSidebarNavigationMode } from '../../../../utils/backends/Users/usersFirestore'

jest.mock('react-redux', () => ({ useSelector: selector => selector({ smallScreen: false }) }))
jest.mock('../../../../utils/backends/Users/usersFirestore', () => ({ setUserSidebarNavigationMode: jest.fn() }))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../../../Icon', () => () => null)
jest.mock('../../../UIControls/Button', () => () => null)
jest.mock('../../../UIComponents/ModalShell/AppPopover', () => ({ children, content, isOpen }) => (
    <>
        {children}
        {isOpen && content}
    </>
))

const button = tree => tree.root.findByType(require('../../../UIControls/Button'))
const options = tree => tree.root.findAll(node => node.type !== 'div' && node.props.accessibilityRole === 'menuitem')
const render = mode => {
    let tree
    act(() => {
        tree = renderer.create(<SidebarContent userId="u1" sidebarNavigationMode={mode} />)
    })
    return tree
}

beforeEach(() => setUserSidebarNavigationMode.mockClear())

it.each([
    [null, 'Sidebar content sections'],
    ['advanced', 'Sidebar content sections'],
    ['sectionsTop', 'Sidebar content sections'],
    ['people', 'Sidebar content people'],
])('shows what a stored %p gives', (mode, label) => {
    expect(button(render(mode)).props.title).toBe(label)
})

it.each([
    [null, 'people'],
    ['people', 'sectionsTop'],
])('changes %s to %s for the account and closes', (from, to) => {
    const tree = render(from)
    act(() => button(tree).props.onPress())
    const option = options(tree).find(node => node.props.accessibilityState?.selected === false)
    act(() => option.props.onPress())
    expect(setUserSidebarNavigationMode.mock.calls).toEqual([['u1', to]])
    expect(options(tree)).toHaveLength(0)
})
