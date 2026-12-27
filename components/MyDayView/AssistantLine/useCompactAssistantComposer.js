import { useCallback, useEffect, useRef, useState } from 'react'

import useWindowSize from '../../../utils/useWindowSize'
import { POPOVER_CONTAINER_SELECTOR } from '../../../utils/popupDismissGuard'
import { isAssistantLineShortViewport } from './assistantInputLayout'

// Popovers, bottom sheets and workspace modals render outside the line. A press
// in one of them, or the press that closes one, is not "leaving the composer": the Templates and
// model pickers open from the toolbar and must not make it collapse under them.
export const ASSISTANT_COMPOSER_OVERLAY_SELECTOR = `${POPOVER_CONTAINER_SELECTOR}, [aria-modal="true"], [role="dialog"]`

const FIELD_SELECTOR = '[data-testid="assistant-composer-field"]'

// How long after such a tap its own late mouse events are ignored. A new press ends it earlier.
export const TAP_MOUSE_EVENTS_IGNORE_MS = 800

// An overlay that holds the composer itself (the comment popup's sheet) is where the composer
// lives, not one that is open over it.
const isForeignOverlay = (overlay, boxNode) => !!overlay && !overlay.contains(boxNode)
const isInsideOverlay = (target, boxNode) =>
    isForeignOverlay(target?.closest?.(ASSISTANT_COMPOSER_OVERLAY_SELECTOR), boxNode)
const isOverlayOpen = boxNode =>
    typeof document !== 'undefined' &&
    Array.from(document.querySelectorAll(ASSISTANT_COMPOSER_OVERLAY_SELECTOR)).some(overlay =>
        isForeignOverlay(overlay, boxNode)
    )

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
 * - The press that grows it from one row also puts the caret in the field (`focusField`), so the
 *   person can type at once (Karsten, 2026-12-14). On a phone the growth changes the page under the
 *   finger, and WebKit then drops the tap's click, so the editor never took focus by itself and a
 *   second tap was needed. The focus runs when the press ends (pointerup / touchend), still inside
 *   the tap, which iOS needs to raise the keyboard.
 * - The rest of that tap must not take the focus away again (AT-3360). The browser still sends the
 *   tap's mousedown/click to the same spot of the screen, and by then the keyboard may have moved the
 *   page: on the iPhone Duo the comment popup's composer sits at y 600 of a page that is 306px high
 *   with the keyboard up. The mousedown then hit the page behind, blurred the editor and closed the
 *   keyboard, and the box went back to one row, so every tap only made the keyboard flicker. The
 *   touchend of the tap is therefore cancelled (no mouse events follow), and mouse events that come
 *   anyway are ignored until the next press.
 *
 * Also the comment popup's composer (RichCommentModal, 2026-12-14), with its own `fieldSelector`.
 *
 * `boxNode` is the composer box's DOM node (react-native-web View ref). Without DOM nodes (the
 * react-test-renderer suites) the hook only reports the viewport rule.
 */
export default function useCompactAssistantComposer({ boxNode, hasText, focusField, fieldSelector = FIELD_SELECTOR }) {
    const [, viewportHeight] = useWindowSize()
    const shortViewport = isAssistantLineShortViewport(viewportHeight)
    const [engaged, setEngaged] = useState(false)
    const [focused, setFocused] = useState(false)
    // Read by the listeners, which are attached once per box: whether it rests as one row right now,
    // and the latest focus callback.
    const collapsedRef = useRef(false)
    const focusFieldRef = useRef(focusField)
    focusFieldRef.current = focusField

    useEffect(() => {
        if (!shortViewport || !boxNode || typeof boxNode.addEventListener !== 'function') return undefined

        // Set by a press in the field while the box rests as one row; the press's end focuses it.
        let focusOnRelease = false
        // The touch that opened the box is still down; and until when its mouse events are ignored.
        let openingTouch = false
        let ignoreMouseUntil = 0
        const onNewTouch = event => {
            if (event.type === 'pointerdown' && event.pointerType === 'mouse') return
            openingTouch = false
            ignoreMouseUntil = 0
        }
        const onTapMouseEvent = event => {
            if (Date.now() >= ignoreMouseUntil) return
            event.preventDefault()
            event.stopImmediatePropagation()
        }
        const onBoxPress = event => {
            const field = boxNode.querySelector(fieldSelector)
            if (!field || !field.contains(event.target)) return
            if (collapsedRef.current) focusOnRelease = true
            if (event.type === 'touchstart' && focusOnRelease) openingTouch = true
            setEngaged(true)
        }
        const onBoxRelease = event => {
            if (focusOnRelease) {
                focusOnRelease = false
                focusFieldRef.current?.()
            }
            if (event.type !== 'touchend' || !openingTouch) return
            openingTouch = false
            ignoreMouseUntil = Date.now() + TAP_MOUSE_EVENTS_IGNORE_MS
            if (event.cancelable) event.preventDefault()
        }
        const onDocumentPress = event => {
            if (boxNode.contains(event.target)) return
            if (isInsideOverlay(event.target, boxNode) || isOverlayOpen(boxNode)) return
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
        const releaseEvents = ['pointerup', 'mouseup', 'touchend']
        const tapMouseEvents = ['mousedown', 'mouseup', 'click']
        const newTouchEvents = ['pointerdown', 'touchstart']
        const releaseOptions = { capture: true, passive: false }
        // First, so an ignored mousedown does not count as a press outside the box below.
        newTouchEvents.forEach(type => document.addEventListener(type, onNewTouch, true))
        tapMouseEvents.forEach(type => document.addEventListener(type, onTapMouseEvent, true))
        pressEvents.forEach(type => {
            boxNode.addEventListener(type, onBoxPress)
            document.addEventListener(type, onDocumentPress, true)
        })
        // On the document: the box grows under the finger, so the press may end outside the field.
        releaseEvents.forEach(type => document.addEventListener(type, onBoxRelease, releaseOptions))
        boxNode.addEventListener('focusin', onFocusIn)
        boxNode.addEventListener('focusout', onFocusOut)
        return () => {
            newTouchEvents.forEach(type => document.removeEventListener(type, onNewTouch, true))
            tapMouseEvents.forEach(type => document.removeEventListener(type, onTapMouseEvent, true))
            pressEvents.forEach(type => {
                boxNode.removeEventListener(type, onBoxPress)
                document.removeEventListener(type, onDocumentPress, true)
            })
            releaseEvents.forEach(type => document.removeEventListener(type, onBoxRelease, releaseOptions))
            boxNode.removeEventListener('focusin', onFocusIn)
            boxNode.removeEventListener('focusout', onFocusOut)
        }
    }, [shortViewport, boxNode, fieldSelector])

    // After a send the composer is empty and blurred: back to one row.
    const release = useCallback(() => {
        setEngaged(false)
        setFocused(false)
    }, [])

    const collapsed = isAssistantComposerCollapsed({ shortViewport, engaged, focused, hasText })
    collapsedRef.current = collapsed
    return { shortViewport, collapsed, release }
}
