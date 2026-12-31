import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text, TouchableOpacity } from 'react-native'

jest.mock('react-redux', () => ({ useSelector: () => 0 }))
jest.mock('./ShortcutToggle', () => ({ __esModule: true, default: () => null }))

import MultiToggleSwitch from './MultiToggleSwitch'
import { TOGGLE_VARIANT_TEXT, ToggleVariantContext } from './toggleVariant'

describe('MultiToggleSwitch as a line of text', () => {
    const render = props => {
        let tree
        act(() => {
            tree = renderer.create(
                <ToggleVariantContext.Provider value={TOGGLE_VARIANT_TEXT}>
                    <MultiToggleSwitch {...props} />
                </ToggleVariantContext.Provider>
            )
        })
        return tree
    }

    it('names every option with its count, marks the active one and keeps the indexes of hidden ones', () => {
        const onChangeOption = jest.fn()
        const tree = render({
            currentIndex: 0,
            onChangeOption,
            options: [
                { icon: 'square', text: 'Open', badge: 23 },
                null,
                { icon: 'square-checked-gray', text: 'Done', badge: 0 },
            ],
        })
        const buttons = tree.root.findAllByType(TouchableOpacity)
        expect(buttons.map(button => button.findByType(Text).props.children)).toEqual(['Open 23', 'Done 0'])
        expect(buttons.map(button => button.props['aria-pressed'])).toEqual([true, false])

        act(() => buttons[1].props.onPress())
        expect(onChangeOption).toHaveBeenCalledWith(2, 'Done')
    })

    it('shows an unread amount only when there is one', () => {
        const tree = render({
            currentIndex: 1,
            options: [
                { text: 'Followed', unreadAmount: 3, unreadFollowed: true },
                { text: 'All', unreadAmount: 0 },
            ],
        })
        expect(tree.root.findAllByType(Text).map(text => text.props.children)).toEqual(['Followed', 3, 'All'])
    })
})
