import { useCallback, useEffect, useState } from 'react'

import useWindowSize from '../../../utils/useWindowSize'
import { POPOVER_CONTAINER_SELECTOR } from '../../../utils/popupDismissGuard'
import { isAssistantLineShortViewport } from './assistantInputLayout'

// Popovers, bottom sheets and workspace modals render outside the line. A press
// in one of them, or the press that closes one, is not "leaving the composer": the Templates and
// model pickers open from the toolbar and must not make it collapse under them.
export const ASSISTANT_COMPOSER_OVERLAY_SELECTOR = `${POPOVER_CONTAINER_SELECTOR}, [aria-modal="true"], [role="dialog"]`

const FIELD_SELECTOR = '[data-testid="assistant-composer-field"]'

const isInsideOverlay = target => !!target?.closest?.(ASSISTANT_COMPOSER_OVERLAY_SELECTOR)
const isOverlayOpen = () =>
    typeof document !== 'undefined' && !!document.querySelector(ASSISTANT_COMPOSER_OVERLAY_SELECTOR)

/** Pure: whether the composer rests as one row. Exported for tests. */
export const isAssistantComposerCollapsed = ({ shortViewport, engaged, focused, hasText }) =>
    !!shortViewport && !engaged && !focused && !hasText

/**
 * Short viewports only (assistantInputLayout.js): the composer box rests as one row and grows to its
 * full layout while the person uses it.
 *
 * - It grows on a press in the text field or when anything in the box takes focus (the editor, a
 *   keyboard tab). A press on the send button / blue mic does NOT grow it: push-to-talk holds that
 *   button, and growing would move it from under the finger.
 * - It stays grown while the field holds text, has focus, or the person was in it and has not left.
 * - It goes back on a press outside the line (not inside an open popover, sheet or modal, and not
 *   while one is open: that press closes the overlay first), and after a send.
 *
 * `boxNode` is the composer box's DOM node (react-native-web View ref). Without DOM nodes (the
 * react-test-renderer suites) the hook only reports the viewport rule.
 */
export default function useCompactAssistantComposer({ boxNode, hasText }) {
    const [, viewportHeight] = useWindowSize()
    const shortViewport = isAssistantLineShortViewport(viewportHeight)
    const [engaged, setEngaged] = useState(false)
    const [focused, setFocused] = useState(false)

    useEffect(() => {
        if (!shortViewport || !boxNode || typeof boxNode.addEventListener !== 'function') return undefined

        const onBoxPress = event => {
            const field = boxNode.querySelector(FIELD_SELECTOR)
            if (field && field.contains(event.target)) setEngaged(true)
        }
        const onDocumentPress = event => {
            if (boxNode.contains(event.target)) return
            if (isInsideOverlay(event.target) || isOverlayOpen()) return
            setEngaged(false)
        }
        const onFocusIn = () => {
            setFocused(true)
            setEngaged(true)
        }
        const onFocusOut = event => setFocused(!!event.relatedTarget && boxNode.contains(event.relatedTarget))

        // pointerdown where it exists; mousedown/touchstart for older WebViews. Setting the same
        // state twice is harmless.
        const pressEvents = ['pointerdown', 'mousedown', 'touchstart']
        pressEvents.forEach(type => {
            boxNode.addEventListener(type, onBoxPress)
            document.addEventListener(type, onDocumentPress, true)
        })
        boxNode.addEventListener('focusin', onFocusIn)
        boxNode.addEventListener('focusout', onFocusOut)
        return () => {
            pressEvents.forEach(type => {
                boxNode.removeEventListener(type, onBoxPress)
                document.removeEventListener(type, onDocumentPress, true)
            })
            boxNode.removeEventListener('focusin', onFocusIn)
            boxNode.removeEventListener('focusout', onFocusOut)
        }
    }, [shortViewport, boxNode])

    // After a send the composer is empty and blurred: back to one row.
    const release = useCallback(() => {
        setEngaged(false)
        setFocused(false)
    }, [])

    return {
        shortViewport,
        collapsed: isAssistantComposerCollapsed({ shortViewport, engaged, focused, hasText }),
        release,
    }
}
