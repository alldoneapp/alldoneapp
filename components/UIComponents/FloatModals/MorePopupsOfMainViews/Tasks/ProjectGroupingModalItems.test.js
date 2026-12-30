/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'

import ProjectGroupingModalItems from './ProjectGroupingModalItems'
import ModalItem from '../../MorePopupsOfEditModals/Common/ModalItem'
import { updateShowAllProjectsByTime } from '../../../../../utils/backends/Users/usersFirestore'

let mockState
const mockDispatch = jest.fn()

jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockState),
    useDispatch: () => mockDispatch,
}))
jest.mock('../../../../../redux/store', () => ({ getState: () => mockState }))
jest.mock('../../../../../redux/actions', () => ({
    storeLoggedUser: loggedUser => ({ type: 'STORE_LOGGED_USER', loggedUser }),
}))
jest.mock('../../../../../utils/backends/Users/usersFirestore', () => ({ updateShowAllProjectsByTime: jest.fn() }))
jest.mock('../../../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('react-hot-keys', () => 'Hotkeys')
jest.mock('../../../../UIControls/Shortcut', () => ({ __esModule: true, default: 'Shortcut', SHORTCUT_LIGHT: 'light' }))
jest.mock('../../../../Icon', () => 'Icon')

const render = (showAllProjectsByTime, props) => {
    mockState = { smallScreenNavigation: false, loggedUser: { uid: 'user-1', name: 'K', showAllProjectsByTime } }
    let tree
    act(() => {
        tree = renderer.create(<ProjectGroupingModalItems {...props} />)
    })
    return tree
}
const item = (tree, text) => tree.root.findAllByType(ModalItem).find(node => node.props.text === text)
const radio = node => node.findAll(n => typeof n.type === 'string' && n.props['aria-checked'] !== undefined)[0]

describe('ProjectGroupingModalItems (AT-3439)', () => {
    beforeEach(() => jest.clearAllMocks())

    it.each([
        [undefined, 'by project', 'by time'],
        [false, 'by project', 'by time'],
        [true, 'by time', 'by project'],
    ])('marks the active grouping (showAllProjectsByTime: %s)', (value, active, other) => {
        const tree = render(value)
        for (const [text, checked] of [
            [active, true],
            [other, false],
        ]) {
            const option = item(tree, text)
            expect(radio(option).props).toMatchObject({ role: 'radio', 'aria-checked': checked, 'aria-label': text })
            expect(option.findAllByType('Icon').filter(icon => icon.props.name === 'check')).toHaveLength(
                checked ? 1 : 0
            )
        }
    })

    it.each([
        [false, 'by time', true],
        [true, 'by project', false],
    ])('closes the menu, then switches and stores the preference (from %s to %s)', (from, text, to) => {
        const onPress = jest.fn(() => expect(mockDispatch).not.toHaveBeenCalled())
        const tree = render(from, { onPress })
        act(() => item(tree, text).props.onPress())

        expect(onPress).toHaveBeenCalledTimes(1)
        expect(mockDispatch).toHaveBeenCalledWith({
            type: 'STORE_LOGGED_USER',
            loggedUser: { uid: 'user-1', name: 'K', showAllProjectsByTime: to },
        })
        expect(updateShowAllProjectsByTime).toHaveBeenCalledWith('user-1', to)
    })

    it('only closes the menu when the active grouping is picked', () => {
        const onPress = jest.fn()
        const tree = render(true, { onPress })
        act(() => item(tree, 'by time').props.onPress())

        expect(onPress).toHaveBeenCalledTimes(1)
        expect(mockDispatch).not.toHaveBeenCalled()
        expect(updateShowAllProjectsByTime).not.toHaveBeenCalled()
    })

    it('numbers its items after the items above them', () => {
        const tree = render(false, { firstShortcut: 6 })
        expect(tree.root.findAllByType(ModalItem).map(node => node.props.shortcut)).toEqual(['6', '7'])
    })
})
