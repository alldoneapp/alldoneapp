import React, { useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import Icon from '../../Icon'
import global, { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import useVirtualKeyboardVisible from '../../../hooks/useVirtualKeyboardVisible'
import useHomeIndicatorLift from '../../../hooks/useHomeIndicatorLift'
import { CHAT_BOARD_CONTENT_OFFSET, getNewMessagesPillBottom } from './chatComposerLayout'
import { createScrollThrough } from '../Utils/chatEnd'
import { themed } from '../../../Themes/colorMode'

// White on Primary100, the same literal the primary `Button` uses for its own label — there is no
// white token in the palette.
const PILL_FOREGROUND = '#FFFFFF'

const SIZE = 36
// Around the button on every side, for a 44px touch target.
const HIT_PADDING = 4

// The press must not take the focus from the message field: on a phone that closes the keyboard, and
// in a task chat it switches the header (AT-3328). Touch gets here through its derived mousedown.
const keepFocus = event => event.preventDefault()

/**
 * The floating way back to the newest message (AT-3438), shown whenever the reader is not at the
 * very end of the chat: a small round arrow, which becomes the labelled "New message ↓" pill in the
 * same place when something arrived below meanwhile (AT-2439). One button in both forms, so the
 * change neither moves it nor drops its focus.
 *
 * That second form is the signal that keeps an answer arriving below the fold from being invisible:
 * the chat deliberately does not move a reader who is further up.
 *
 * It renders through the scroller's `fixedChildren`, so it floats over the messages instead of
 * taking part in their layout — a button that pushed the thread down as it appeared would move the
 * text the reader is in the middle of, which is exactly what the pin is careful not to do.
 *
 * Floating over the messages is the point; floating over the COMPOSER is not. In the full chat its
 * `bottom` comes from `chatComposerLayout` because the scroller's own bottom edge is not the edge
 * the user sees — the composer is lifted over it by a relative offset (and further on an iOS
 * standalone PWA), so a button anchored to the scroller alone lands underneath an opaque box. See
 * that module's header. The comment popup (`inPopup`) has no such overlap: its thread ends where
 * the user sees it end.
 */
export default function JumpToLatestButton({ onPress, hasNewMessages = false, inPopup = false, getScrollNode }) {
    const keyboardVisible = useVirtualKeyboardVisible()
    const homeIndicatorLift = useHomeIndicatorLift()
    const buttonRef = useRef(null)
    const [scrollThrough] = useState(() => createScrollThrough(() => getScrollNode?.()))

    // The button unmounts at the end of the chat. Whoever pressed it from the keyboard keeps their
    // place in the conversation instead of dropping to the page body (AT-3308).
    const press = () => {
        const hadFocus = !!buttonRef.current && document.activeElement === buttonRef.current
        onPress()
        const node = hadFocus && getScrollNode?.()
        if (!node) return
        if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1')
        node.focus({ preventScroll: true })
    }

    return (
        <View
            style={[
                localStyles.container,
                inPopup
                    ? localStyles.containerInPopup
                    : { bottom: getNewMessagesPillBottom(homeIndicatorLift, keyboardVisible) },
            ]}
        >
            <TouchableOpacity
                ref={buttonRef}
                style={localStyles.hitArea}
                onPress={press}
                onMouseDown={keepFocus}
                {...scrollThrough}
                accessibilityRole="button"
                accessibilityLabel={translate('Jump to newest message')}
                testID="chat-jump-to-latest"
            >
                <View
                    style={[
                        localStyles.button,
                        hasNewMessages ? localStyles.pill : inPopup ? localStyles.arrowInPopup : localStyles.arrow,
                    ]}
                >
                    {hasNewMessages && <Text style={localStyles.text}>{translate('New message')}</Text>}
                    <Icon
                        name="arrow-down"
                        size={hasNewMessages ? 16 : 20}
                        color={hasNewMessages || inPopup ? PILL_FOREGROUND : colors.Text02}
                    />
                </View>
            </TouchableOpacity>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        position: 'absolute',
        // Cancels the scroller's own -13 margin so the button centres on the composer frame below it
        // rather than on the message column, which is pulled left of it. `bottom` is applied by the
        // component, because it depends on the home-indicator lift.
        left: CHAT_BOARD_CONTENT_OFFSET,
        right: 0,
        alignItems: 'center',
        // The strip spans the full width but must not swallow taps on the messages behind it; the
        // button itself opts back in below. (CSS `none` on a parent still lets a child re-enable it —
        // this is the style-prop spelling of RN's `box-none`, which is deprecated in RNW.)
        pointerEvents: 'none',
    },
    containerInPopup: {
        left: 0,
        bottom: HIT_PADDING,
    },
    hitArea: {
        pointerEvents: 'auto',
        // A swipe on it is passed on to the thread (`createScrollThrough`), not taken by the browser.
        touchAction: 'none',
        padding: HIT_PADDING,
        margin: -HIT_PADDING,
        borderRadius: SIZE / 2 + HIT_PADDING,
    },
    button: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        height: SIZE,
        minWidth: SIZE,
        borderRadius: SIZE / 2,
        borderWidth: 1,
        // The thread scrolls underneath it, so it needs to read as floating rather than as part of
        // the message it happens to be over. Same shadow the app's other floating elements use;
        // the RN `shadow*` props are deprecated in react-native-web.
        boxShadow: themed.PopupShadow,
    },
    arrow: {
        backgroundColor: colors.Surface,
        borderColor: colors.Gray300,
    },
    // The popup is a dark card in both colour modes.
    arrowInPopup: {
        backgroundColor: colors.Secondary200,
        borderColor: 'rgba(255, 255, 255, 0.24)',
    },
    pill: {
        paddingLeft: 14,
        paddingRight: 10,
        backgroundColor: colors.Primary100,
        borderColor: colors.Primary100,
    },
    text: {
        ...global.subtitle2,
        color: PILL_FOREGROUND,
        marginRight: 4,
    },
})
