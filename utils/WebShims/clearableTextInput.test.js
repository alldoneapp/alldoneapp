/**
 * @jest-environment jsdom
 *
 * AT-3314: the web build's `TextInput` (react-native shim) offers a one-tap clear × whenever an
 * editable field holds text. Pinned here: when it shows, that a tap empties the field through the
 * host's onChangeText without submitting, that focus lands in the field, the opt-out, and that the
 * wrapper keeps the input's placement.
 */
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'

import TextInput, { splitTextInputStyle } from './clearableTextInput'
import { CLEAR_TEXT_BUTTON_TEST_ID } from '../../components/UIControls/ClearTextButton'

global.IS_REACT_ACT_ENVIRONMENT = true

let container
let root

beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
})

const render = element => act(() => root.render(element))
const clearButton = () => container.querySelector(`[data-testid="${CLEAR_TEXT_BUTTON_TEST_ID}"]`)
const field = () => container.querySelector('input, textarea')

function Controlled({ initial = '', onChangeText = () => {}, ...props }) {
    const [value, setValue] = useState(initial)
    return (
        <TextInput
            value={value}
            onChangeText={text => {
                setValue(text)
                onChangeText(text)
            }}
            {...props}
        />
    )
}

describe('clear × on react-native TextInput (web)', () => {
    it('is not offered while the field is empty', () => {
        render(<Controlled initial="" />)
        expect(clearButton()).toBeNull()
    })

    it('appears once the field holds text', () => {
        render(<Controlled initial="" />)
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field(), 'a')
            field().dispatchEvent(new Event('input', { bubbles: true }))
        })
        expect(clearButton()).not.toBeNull()
    })

    it('empties the field in one click through onChangeText, without submitting, and keeps focus there', () => {
        const onChangeText = jest.fn()
        const onSubmitEditing = jest.fn()
        const onKeyPress = jest.fn()
        render(
            <Controlled
                initial="Karsten Wysk"
                onChangeText={onChangeText}
                onSubmitEditing={onSubmitEditing}
                onKeyPress={onKeyPress}
            />
        )
        const button = clearButton()
        expect(button.getAttribute('type')).toBe('button')
        expect(button.getAttribute('aria-label')).toBe('Clear text')

        act(() => button.click())

        expect(onChangeText).toHaveBeenLastCalledWith('')
        expect(field().value).toBe('')
        expect(onSubmitEditing).not.toHaveBeenCalled()
        expect(onKeyPress).not.toHaveBeenCalled()
        expect(document.activeElement).toBe(field())
        // Nothing left to clear: the × goes away.
        expect(clearButton()).toBeNull()
    })

    it('does not take focus away from the field on mouse down (hosts that save on blur)', () => {
        render(<Controlled initial="Title" />)
        const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        act(() => clearButton().dispatchEvent(event))
        expect(event.defaultPrevented).toBe(true)
    })

    it('works for multi-line fields', () => {
        const onChangeText = jest.fn()
        render(<Controlled initial={'line 1\nline 2'} multiline onChangeText={onChangeText} />)
        expect(field().tagName).toBe('TEXTAREA')
        act(() => clearButton().click())
        expect(onChangeText).toHaveBeenLastCalledWith('')
        expect(field().value).toBe('')
    })

    it('tracks uncontrolled fields from defaultValue and typing', () => {
        const onChangeText = jest.fn()
        render(<TextInput defaultValue="draft" onChangeText={onChangeText} />)
        expect(clearButton()).not.toBeNull()
        act(() => clearButton().click())
        expect(field().value).toBe('')
        expect(onChangeText).toHaveBeenLastCalledWith('')
        expect(clearButton()).toBeNull()
    })

    it('is not offered on read-only fields', () => {
        render(<TextInput value="locked" editable={false} />)
        expect(clearButton()).toBeNull()
    })

    it('can be turned off with clearButtonMode="never" (fields that draw their own)', () => {
        render(<TextInput value="query" clearButtonMode="never" onChangeText={() => {}} />)
        expect(clearButton()).toBeNull()
    })

    it('passes the ref through to the native field', () => {
        const ref = React.createRef()
        render(<TextInput ref={ref} value="x" onChangeText={() => {}} />)
        expect(ref.current).toBe(field())
    })
})

describe('splitTextInputStyle', () => {
    it('moves placement to the wrapper and keeps the look on the input, with room for the ×', () => {
        const { outer, inner } = splitTextInputStyle({
            flex: 1,
            marginLeft: 8,
            alignSelf: 'center',
            maxWidth: 400,
            height: 40,
            paddingHorizontal: 12,
            borderWidth: 1,
            fontSize: 14,
        })
        expect(outer).toEqual({ position: 'relative', flex: 1, marginLeft: 8, alignSelf: 'center', maxWidth: 400 })
        expect(inner).toMatchObject({
            height: 40,
            paddingHorizontal: 12,
            paddingRight: 12 + 28,
            borderWidth: 1,
            fontSize: 14,
            width: '100%',
            flexGrow: 1,
        })
        expect(inner.marginLeft).toBeUndefined()
        expect(inner.flex).toBeUndefined()
    })

    it('reserves no strip for read-only fields', () => {
        const { inner } = splitTextInputStyle({ padding: 4 }, { reserveClearStrip: false })
        expect(inner.paddingRight).toBeUndefined()
    })

    it('accepts style arrays', () => {
        const { outer, inner } = splitTextInputStyle([{ width: 120 }, null, { paddingRight: 6 }])
        expect(outer.width).toBe(120)
        expect(inner.paddingRight).toBe(34)
    })
})
