/**
 * @jest-environment jsdom
 *
 * AT-3314: the shared clear ×. A button that can never submit a form, names itself, keeps focus in
 * the field on mouse down, and — on the keyboard — clears without letting the Enter/Space reach
 * the field or document-level Enter handlers (popups that save on Enter).
 */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import ClearTextButton, { clearNativeTextField, CLEAR_TEXT_BUTTON_TEST_ID } from './ClearTextButton'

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

const renderButton = onClear => {
    act(() => root.render(<ClearTextButton onClear={onClear} />))
    return container.querySelector(`[data-testid="${CLEAR_TEXT_BUTTON_TEST_ID}"]`)
}

it('is a non-submitting button with an accessible name', () => {
    const button = renderButton(jest.fn())
    expect(button.tagName).toBe('BUTTON')
    expect(button.getAttribute('type')).toBe('button')
    expect(button.getAttribute('aria-label')).toBe('Clear text')
})

it('does not submit a surrounding form', () => {
    const onSubmit = jest.fn(event => event.preventDefault())
    const onClear = jest.fn()
    act(() =>
        root.render(
            <form onSubmit={onSubmit}>
                <input defaultValue="x" />
                <ClearTextButton onClear={onClear} />
            </form>
        )
    )
    act(() => container.querySelector('button').click())
    expect(onClear).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
})

it('keeps focus where it is on mouse down', () => {
    const button = renderButton(jest.fn())
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    button.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
})

it.each(['Enter', ' '])('clears on %p and keeps the key from reaching the field or the document', key => {
    const onClear = jest.fn()
    const onDocumentKey = jest.fn()
    document.addEventListener('keydown', onDocumentKey)
    const button = renderButton(onClear)
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    act(() => button.dispatchEvent(event))
    document.removeEventListener('keydown', onDocumentKey)

    expect(onClear).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
    expect(onDocumentKey).not.toHaveBeenCalled()
})

it('ignores other keys (Tab, Escape keep working)', () => {
    const onClear = jest.fn()
    const button = renderButton(onClear)
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => button.dispatchEvent(event))
    expect(onClear).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
})

describe('clearNativeTextField', () => {
    it('empties an input through an input event and focuses it', () => {
        const input = document.createElement('input')
        input.value = 'hello'
        document.body.appendChild(input)
        const onInput = jest.fn()
        input.addEventListener('input', onInput)

        clearNativeTextField(input)

        expect(input.value).toBe('')
        expect(onInput).toHaveBeenCalledTimes(1)
        expect(document.activeElement).toBe(input)
        input.remove()
    })

    it('handles number inputs, which have no selection API', () => {
        const input = document.createElement('input')
        input.type = 'number'
        input.value = '25'
        document.body.appendChild(input)
        expect(() => clearNativeTextField(input)).not.toThrow()
        expect(input.value).toBe('')
        input.remove()
    })

    it('ignores a missing element', () => {
        expect(() => clearNativeTextField(null)).not.toThrow()
    })
})
