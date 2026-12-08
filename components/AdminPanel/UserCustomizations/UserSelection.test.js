/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { TextInput } from 'react-native'

import UserSelection from './UserSelection'
import { watchUserByEmail } from '../../../utils/backends/Users/usersFirestore'
import { unwatch } from '../../../utils/backends/firestore'

jest.mock('../../../utils/backends/Users/usersFirestore', () => ({
    watchUserByEmail: jest.fn(),
}))

jest.mock('../../../utils/backends/firestore', () => ({
    unwatch: jest.fn(),
}))

jest.mock('../../../i18n/TranslationService', () => ({
    translate: key => key,
}))

jest.mock('../../UIControls/Button', () => {
    const React = require('react')
    const { Text, TouchableOpacity } = require('react-native')
    return function ButtonStub({ title, onPress, disabled }) {
        return React.createElement(
            TouchableOpacity,
            { accessibilityLabel: title, disabled, onPress: disabled ? undefined : onPress },
            React.createElement(Text, null, title)
        )
    }
})

const renderSelection = () => {
    const setUser = jest.fn()
    const setText = jest.fn()
    let component
    act(() => {
        component = renderer.create(<UserSelection setUser={setUser} setText={setText} />, {
            createNodeMock: () => ({ focus: jest.fn() }),
        })
    })
    return { component, setUser, setText }
}

const getLoadButton = component =>
    component.root.findAll(node => node.props?.accessibilityLabel === 'Load user' && 'disabled' in node.props)[0]

describe('UserSelection', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('recovers from a listener error instead of staying stuck in Searching user and allows retrying the same email', () => {
        const { component, setUser, setText } = renderSelection()
        const input = component.root.findByType(TextInput)

        act(() => {
            input.props.onChangeText('michael.baer4369@googlemail.com')
        })

        act(() => {
            getLoadButton(component).props.onPress()
        })

        expect(setText).toHaveBeenLastCalledWith('Searching user')
        expect(getLoadButton(component).props.disabled).toBe(true)
        expect(watchUserByEmail).toHaveBeenCalledTimes(1)

        const [email, watcherKey, onResult, onError] = watchUserByEmail.mock.calls[0]
        expect(email).toBe('michael.baer4369@googlemail.com')
        expect(typeof onResult).toBe('function')
        expect(typeof onError).toBe('function')

        act(() => {
            onError({ code: 'permission-denied' })
        })

        expect(setText).toHaveBeenLastCalledWith('Could not search for user')
        expect(setUser).toHaveBeenLastCalledWith(null)
        expect(getLoadButton(component).props.disabled).toBe(false)

        // Retrying the exact same email after an error starts a fresh lookup.
        act(() => {
            getLoadButton(component).props.onPress()
        })

        expect(unwatch).toHaveBeenCalledWith(watcherKey)
        expect(watchUserByEmail).toHaveBeenCalledTimes(2)
        expect(setText).toHaveBeenLastCalledWith('Searching user')

        const [, , retryOnResult] = watchUserByEmail.mock.calls[1]
        const foundUser = { uid: 'user-1', email: 'michael.baer4369@googlemail.com' }
        act(() => {
            retryOnResult(foundUser)
        })

        expect(setUser).toHaveBeenLastCalledWith(foundUser)
        expect(setText).toHaveBeenLastCalledWith('')
    })

    it('shows the empty message when no user matches the email', () => {
        const { component, setUser, setText } = renderSelection()
        const input = component.root.findByType(TextInput)

        act(() => {
            input.props.onChangeText('missing@example.com')
        })

        act(() => {
            getLoadButton(component).props.onPress()
        })

        const [, , onResult] = watchUserByEmail.mock.calls[0]
        act(() => {
            onResult(null)
        })

        expect(setUser).toHaveBeenLastCalledWith(null)
        expect(setText).toHaveBeenLastCalledWith('Sorry, there are no users with that email')
    })
})
