import React, { useRef } from 'react'
import { StyleSheet, TouchableOpacity } from 'react-native'

import Icon from '../Icon'
import { translate } from '../../i18n/TranslationService'
import useRageMode from './useRageMode'

export const RAGE_ACTIVE_COLOR = '#E00000'

/**
 * The entry button to rage mode (on the Empty inbox card; the All Projects "..." menu uses
 * `useRageMode` directly): Anna takes off from the assistant line's avatar when one is on the same
 * screen (else from this button), the page slides away under her and a vertical-scrolling raid
 * begins over ground built from your day (`raidArena.js`); leaving slides the page back.
 *
 * Renders nothing for anonymous viewers, without WebGL, under reduced motion, or on a browser that
 * opted out with `?rageMode=off` (`rageModeFlag.js`) — the arena IS motion, so there is no calmer version to offer.
 * The three.js arena is its own lazy chunk and costs nothing until the first press.
 */
export default function RageModeButton({ color, style, size = 24 }) {
    const { available, active, launch } = useRageMode()
    const buttonRef = useRef(null)

    if (!available) return null

    return (
        <TouchableOpacity
            ref={buttonRef}
            style={[localStyles.button, style]}
            onPress={() => launch(buttonRef.current)}
            accessibilityLabel={translate('Rage mode')}
            accessible={false}
        >
            <Icon size={size} name={'crosshair'} color={active ? RAGE_ACTIVE_COLOR : color} />
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    button: {
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 24,
        minWidth: 24,
    },
})
