/**
 * AT-3314: every react-native `TextInput` on web gets the shared one-tap clear × (ClearTextButton)
 * while it is editable and holds text. The react-native shim (reactNative.js) exports this as
 * `TextInput`, so the ~55 screens that use one (settings, admin, modals, booking pages, …) need no
 * changes of their own.
 *
 * Opt out with the react-native prop `clearButtonMode="never"`: for fields that already draw their
 * own clear control (wiki search, assistant switcher) or that mirror a field elsewhere. Any other
 * `clearButtonMode` value (or none) keeps the × on; it is always shown when there is text, never
 * only while editing, so a single tap is enough on touch screens.
 *
 * Layout: the input is wrapped in a View that takes over the style keys that place the input in
 * its parent (margins, flex, size limits, absolute position), so the wrapper sits exactly where the
 * input used to sit, and the × is anchored to the wrapper's right edge. The input keeps its own
 * look (padding, border, background, font) and gets a strip of right padding for the × that is
 * reserved for as long as it is editable, so typing the first character never reflows the text.
 *
 * Tests import react-native through __mocks__/react-native.js (plain react-native-web), so this
 * wrapper only runs in the web build and in its own tests (clearableTextInput.test.js).
 */
import React, { forwardRef, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { StyleSheet, TextInput as WebTextInput, View } from 'react-native-web'

import ClearTextButton, {
    CLEAR_TEXT_BUTTON_RESERVED_WIDTH,
    clearNativeTextField,
} from '../../components/UIControls/ClearTextButton'

// Style keys that position the input inside its parent: they move to the wrapper.
const OUTER_STYLE_KEYS = [
    'margin',
    'marginTop',
    'marginBottom',
    'marginLeft',
    'marginRight',
    'marginHorizontal',
    'marginVertical',
    'marginStart',
    'marginEnd',
    'flex',
    'flexGrow',
    'flexShrink',
    'flexBasis',
    'alignSelf',
    'position',
    'top',
    'bottom',
    'left',
    'right',
    'start',
    'end',
    'zIndex',
    'width',
    'minWidth',
    'maxWidth',
    'display',
    'order',
]

function hasValue(value) {
    return value !== undefined && value !== null && value !== ''
}

/**
 * Splits a TextInput style into `{ outer, inner }`. `outer` places the wrapper where the input used
 * to be; `inner` is the input's own look plus what it needs to fill the wrapper and leave room for
 * the ×.
 */
export function splitTextInputStyle(style, { reserveClearStrip = true } = {}) {
    const flat = StyleSheet.flatten(style) || {}
    const outer = { position: 'relative' }
    const inner = {}
    Object.keys(flat).forEach(key => {
        if (OUTER_STYLE_KEYS.includes(key)) outer[key] = flat[key]
        else inner[key] = flat[key]
    })
    if (!outer.position) outer.position = 'relative'

    // The input fills the wrapper horizontally (the wrapper now owns the width)…
    if (hasValue(flat.width) || hasValue(flat.flex) || hasValue(flat.flexGrow) || hasValue(flat.minWidth)) {
        inner.width = '100%'
    }
    inner.minWidth = 0
    // …and vertically when the input itself was meant to grow (flex: 1 inside a column).
    if ((typeof flat.flex === 'number' && flat.flex > 0) || (typeof flat.flexGrow === 'number' && flat.flexGrow > 0)) {
        inner.flexGrow = 1
    }

    if (reserveClearStrip) {
        const basePadding = [flat.paddingRight, flat.paddingEnd, flat.paddingHorizontal, flat.padding].find(
            value => typeof value === 'number'
        )
        inner.paddingRight = (basePadding || 0) + CLEAR_TEXT_BUTTON_RESERVED_WIDTH
        delete inner.paddingEnd
    }
    return { outer, inner, flat }
}

function assignRef(ref, value) {
    if (typeof ref === 'function') ref(value)
    else if (ref) ref.current = value
}

const ClearableTextInput = forwardRef(function ClearableTextInput(props, forwardedRef) {
    const { style, value, defaultValue, onChangeText, editable, readOnly, multiline, numberOfLines } = props
    const inputRef = useRef(null)
    const controlled = value !== undefined && value !== null
    const [uncontrolledText, setUncontrolledText] = useState(defaultValue ? String(defaultValue) : '')

    const setRefs = useCallback(
        node => {
            inputRef.current = node
            assignRef(forwardedRef, node)
        },
        [forwardedRef]
    )

    // Uncontrolled inputs can also be emptied or filled imperatively (`ref.clear()`, setNativeProps);
    // re-read the DOM after every render so the × follows.
    useLayoutEffect(() => {
        if (controlled) return
        const node = inputRef.current
        if (node && typeof node.value === 'string' && node.value !== uncontrolledText) {
            setUncontrolledText(node.value)
        }
    })

    const handleChangeText = text => {
        if (!controlled) setUncontrolledText(text)
        if (onChangeText) onChangeText(text)
    }

    const text = controlled ? String(value) : uncontrolledText
    const isEditable = editable !== false && !readOnly
    const showClear = isEditable && text.length > 0
    const { outer, inner, flat } = splitTextInputStyle(style, { reserveClearStrip: isEditable })
    const isMultiline = !!multiline || (typeof numberOfLines === 'number' && numberOfLines > 1)

    const buttonPosition = isMultiline
        ? { top: Math.max(0, (typeof flat.paddingTop === 'number' ? flat.paddingTop : 4) - 4) }
        : { top: '50%', transform: 'translateY(-50%)' }

    return (
        <View style={outer}>
            <WebTextInput {...props} ref={setRefs} style={inner} onChangeText={handleChangeText} />
            {showClear && (
                <ClearTextButton
                    onClear={() => clearNativeTextField(inputRef.current)}
                    style={{ position: 'absolute', right: 0, zIndex: 2, ...buttonPosition }}
                />
            )}
        </View>
    )
})

const TextInput = forwardRef(function TextInput(props, ref) {
    if (props.clearButtonMode === 'never') return <WebTextInput {...props} ref={ref} />
    return <ClearableTextInput {...props} ref={ref} />
})

TextInput.displayName = 'TextInput'
// Keep the statics react-native-web hangs on TextInput (State: currentlyFocusedField, focusTextInput…).
Object.keys(WebTextInput || {}).forEach(key => {
    if (!(key in TextInput)) TextInput[key] = WebTextInput[key]
})

export default TextInput
