/**
 * @jest-environment jsdom
 */
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

import useCompactAssistantComposer, { TAP_MOUSE_EVENTS_IGNORE_MS } from './useCompactAssistantComposer'

let mockHeight = 678
jest.mock('../../../utils/useWindowSize', () => () => [466, mockHeight])

// AT-3360: the tap that opens the one-row composer focuses it before the tap is over. The keyboard
// then moves the page, and the tap's mouse events used to hit something else and blur the editor.
describe('useCompactAssistantComposer: the tap that opens the composer', () => {
    let container
    let root
    let now

    function Composer() {
        const [boxNode, setBoxNode] = useState(null)
        const { collapsed } = useCompactAssistantComposer({
            boxNode,
            hasText: false,
            focusField: () => document.getElementById('editor').focus(),
            fieldSelector: '#field',
        })
        return (
            <div>
                <div id="page" />
                <div id="box" ref={setBoxNode} data-collapsed={collapsed}>
                    <div id="field">
                        <div id="editor" tabIndex={0} />
                    </div>
                    <button id="send" />
                </div>
            </div>
        )
    }

    const element = id => document.getElementById(id)
    // Dispatches the event; a mousedown that nobody cancelled moves the focus, as in a browser.
    const fire = (type, id, init = {}) => {
        const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), init)
        act(() => {
            element(id).dispatchEvent(event)
            if (type !== 'mousedown' || event.defaultPrevented) return
            if (id === 'editor') element('editor').focus()
            else document.activeElement.blur()
        })
        return event
    }
    const touchDown = id => {
        fire('pointerdown', id, { pointerType: 'touch' })
        fire('touchstart', id)
    }
    const touchUp = id => {
        fire('pointerup', id, { pointerType: 'touch' })
        return fire('touchend', id)
    }
    const isOpenAndFocused = () => {
        expect(document.activeElement).toBe(element('editor'))
        expect(element('box').dataset.collapsed).toBe('false')
    }

    beforeEach(() => {
        mockHeight = 678
        now = 1000
        jest.spyOn(Date, 'now').mockImplementation(() => now)
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        act(() => root.render(<Composer />))
        expect(element('box').dataset.collapsed).toBe('true')
    })

    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        jest.restoreAllMocks()
    })

    it('focuses the field and cancels the rest of the tap', () => {
        touchDown('editor')
        expect(touchUp('editor').defaultPrevented).toBe(true)
        isOpenAndFocused()
    })

    it('keeps the focus when the mouse events still arrive on the page behind', () => {
        const onClick = jest.fn()
        element('page').addEventListener('click', onClick)
        touchDown('editor')
        touchUp('editor')
        now += 350

        expect(fire('mousedown', 'page').defaultPrevented).toBe(true)
        fire('mouseup', 'page')
        fire('click', 'page')

        isOpenAndFocused()
        expect(onClick).not.toHaveBeenCalled()
    })

    it('lets the next tap through at once: outside leaves the composer, on send reaches the button', () => {
        const onSend = jest.fn()
        element('send').addEventListener('click', onSend)
        touchDown('editor')
        touchUp('editor')

        touchDown('send')
        expect(touchUp('send').defaultPrevented).toBe(false)
        fire('click', 'send')
        expect(onSend).toHaveBeenCalledTimes(1)

        touchDown('page')
        expect(touchUp('page').defaultPrevented).toBe(false)
        expect(fire('mousedown', 'page').defaultPrevented).toBe(false)
        expect(document.activeElement).toBe(document.body)
        expect(element('box').dataset.collapsed).toBe('true')
    })

    it('leaves a tap in the open composer to the browser, so it can place the caret', () => {
        touchDown('editor')
        touchUp('editor')
        touchDown('editor')
        expect(touchUp('editor').defaultPrevented).toBe(false)
        expect(fire('mousedown', 'editor').defaultPrevented).toBe(false)
    })

    it('ignores the mouse only for a moment', () => {
        touchDown('editor')
        touchUp('editor')
        now += TAP_MOUSE_EVENTS_IGNORE_MS
        expect(fire('mousedown', 'page').defaultPrevented).toBe(false)
    })

    it('does not touch a real mouse press', () => {
        fire('pointerdown', 'editor', { pointerType: 'mouse' })
        expect(fire('mousedown', 'editor').defaultPrevented).toBe(false)
        fire('pointerup', 'editor', { pointerType: 'mouse' })
        fire('mouseup', 'editor')
        expect(fire('click', 'editor').defaultPrevented).toBe(false)
        isOpenAndFocused()
    })

    it('does nothing on a tall screen', () => {
        mockHeight = 844
        act(() => root.render(<Composer key="tall" />))
        touchDown('editor')
        expect(touchUp('editor').defaultPrevented).toBe(false)
    })
})
