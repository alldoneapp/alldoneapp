import React from 'react'
import renderer, { act } from 'react-test-renderer'

import HomeMode from './HomeMode'
import { setUserHomeMode } from '../../../../utils/backends/Users/usersFirestore'

jest.mock('react-redux', () => ({ useSelector: selector => selector({ smallScreen: false }) }))
jest.mock('../../../../utils/backends/Users/usersFirestore', () => ({ setUserHomeMode: jest.fn() }))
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
const render = homeMode => {
    let tree
    act(() => {
        tree = renderer.create(<HomeMode userId="u1" homeMode={homeMode} />)
    })
    return tree
}

beforeEach(() => setUserHomeMode.mockClear())

it.each([
    ['assistant', 'Home mode assistant'],
    ['app', 'Home mode app'],
])('shows the %s mode', (mode, label) => {
    expect(button(render(mode)).props.title).toBe(label)
})

it.each([
    ['assistant', 'app'],
    ['app', 'assistant'],
])('changes %s to %s for the account and closes', (from, to) => {
    const tree = render(from)
    act(() => button(tree).props.onPress())
    const option = options(tree).find(node => node.props.accessibilityState?.selected === false)
    act(() => option.props.onPress())
    expect(setUserHomeMode.mock.calls).toEqual([['u1', to]])
    expect(options(tree)).toHaveLength(0)
})
