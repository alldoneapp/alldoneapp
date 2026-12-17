/**
 * AT-3314: the one-tap "clear this field" × shared by every text entry field.
 *
 * Two hosts render it: the Quill inputs (CustomTextInput3) and every react-native `TextInput` on
 * web (utils/WebShims/clearableTextInput.js). Both show it only while the field is editable AND
 * holds text, and both route the clear through the field's own edit path, so the host sees an
 * ordinary "text became empty" change: nothing is submitted or saved by the clear itself, and
 * Cmd/Ctrl+Z brings the text back.
 *
 * It is a plain DOM `<button type="button">` on purpose:
 * - `type="button"` can never submit a surrounding form;
 * - it is in the tab order and carries an accessible name; Enter/Space activate it (handled on
 *   keydown and swallowed, see onKeyDown);
 * - `mousedown` is cancelled so a click does not move focus out of the field first. Several hosts
 *   save or close on blur (inline task title editing, artifact fields), and a blur before the clear
 *   would end the edit with the OLD text. Safari never focuses buttons on click anyway.
 * - it imports nothing from 'react-native', so the react-native web shim can use it without a
 *   circular import.
 */
import React from 'react'

import { translate } from '../../i18n/TranslationService'

export const CLEAR_TEXT_BUTTON_TEST_ID = 'clear-text-button'
export const CLEAR_TEXT_BUTTON_CLASS = 'ad-clear-text-button'
// Width of the strip a host reserves at the right edge of its text so the × never covers it.
export const CLEAR_TEXT_BUTTON_RESERVED_WIDTH = 28
const BUTTON_SIZE = 28
const ICON_SIZE = 16

export function getClearTextLabel() {
    return translate('Clear text')
}

const preventFocusMove = event => event.preventDefault()

export default function ClearTextButton({ onClear, style, testID = CLEAR_TEXT_BUTTON_TEST_ID, className }) {
    const label = getClearTextLabel()
    const onClick = event => {
        event.preventDefault()
        event.stopPropagation()
        onClear()
    }
    // Keyboard activation is handled here rather than through the native click: Enter would click
    // on keydown and its keypress would then land in the field the clear just focused (a stray
    // newline, or a submit), and the key would also reach document-level Enter handlers (popups
    // that save on Enter). Space is taken on keydown for the same reason.
    const onKeyDown = event => {
        if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return
        if (event.repeat) {
            event.preventDefault()
            event.stopPropagation()
            return
        }
        event.preventDefault()
        event.stopPropagation()
        onClear()
    }
    const stopKey = event => {
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') event.stopPropagation()
    }
    return (
        <button
            type="button"
            className={className ? `${CLEAR_TEXT_BUTTON_CLASS} ${className}` : CLEAR_TEXT_BUTTON_CLASS}
            data-testid={testID}
            aria-label={label}
            title={label}
            onMouseDown={preventFocusMove}
            onClick={onClick}
            onKeyDown={onKeyDown}
            onKeyUp={stopKey}
            style={{ ...buttonStyle, ...style }}
        >
            <svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                <circle cx="8" cy="8" r="8" fill="currentColor" />
                <path
                    d="M5.5 5.5l5 5m0-5l-5 5"
                    stroke="var(--ad-Surface, #ffffff)"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                />
            </svg>
        </button>
    )
}

// Text03 is the muted grey of placeholders and secondary icons; it reads on light and dark fields.
// The cross is cut out in the surface color so it follows the color mode too (dark-mode.md).
const buttonStyle = {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    minWidth: BUTTON_SIZE,
    padding: 0,
    margin: 0,
    border: 'none',
    borderRadius: BUTTON_SIZE / 2,
    background: 'transparent',
    color: 'var(--ad-Text03, #8A94A6)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
    touchAction: 'manipulation',
    WebkitTapHighlightColor: 'transparent',
}

/**
 * Empties a native `<input>`/`<textarea>` through the browser's own editing command, so the
 * framework sees a normal `input` event (React's onChange → onChangeText) and the browser keeps the
 * old text on its undo stack (Cmd/Ctrl+Z). Where `execCommand` is unavailable (jsdom, very old
 * engines) the value is reset through the native setter and an `input` event is dispatched, which
 * React also picks up; only undo is lost there.
 */
export function clearNativeTextField(element) {
    if (!element) return
    if (typeof element.focus === 'function') element.focus({ preventScroll: true })
    let cleared = false
    try {
        if (typeof element.select === 'function') element.select()
        if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
            cleared = document.execCommand('delete', false) && element.value === ''
        }
    } catch (error) {
        cleared = false
    }
    if (!cleared && element.value !== '') {
        const prototype = Object.getPrototypeOf(element)
        const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value')
        if (descriptor && descriptor.set) descriptor.set.call(element, '')
        else element.value = ''
        element.dispatchEvent(new Event('input', { bubbles: true }))
    }
    try {
        if (typeof element.setSelectionRange === 'function') element.setSelectionRange(0, 0)
    } catch (error) {
        // Some input types (number, email) do not support selection ranges.
    }
}
