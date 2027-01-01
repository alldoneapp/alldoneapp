import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Provider } from 'react-redux'
import { createStore } from 'redux'

jest.mock('react-native-gesture-handler/Swipeable', () => {
    const React = require('react')
    return React.forwardRef((props, ref) => {
        React.useImperativeHandle(ref, () => ({ close: props.onClose }))
        return React.createElement('Swipeable', props, props.children)
    })
})

import RowSwipeable from './RowSwipeable'

describe('RowSwipeable', () => {
    it('switches off while an editor is open, leaves its content alone and hands on the ref', () => {
        const store = createStore((state, { value }) => ({ activeEditMode: !!value }), { activeEditMode: false })
        const Content = jest.fn(() => null)
        const onClose = jest.fn()
        const ref = React.createRef()
        let tree
        act(() => {
            tree = renderer.create(
                <Provider store={store}>
                    <RowSwipeable ref={ref} enabled onClose={onClose}>
                        <Content />
                    </RowSwipeable>
                </Provider>
            )
        })
        const enabled = () => tree.root.findByType('Swipeable').props.enabled
        expect(enabled()).toBe(true)

        act(() => void store.dispatch({ type: 'set', value: true }))
        expect(enabled()).toBe(false)
        expect(Content).toHaveBeenCalledTimes(1)

        ref.current.close()
        expect(onClose).toHaveBeenCalled()
    })
})
