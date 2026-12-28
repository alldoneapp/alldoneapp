// AT-3323: the Notes editor layout follows editing focus, not scroll position.
//
// The detailed view has two layouts: the full header (title, last edited, tags, assistant, tab
// bar) and the expanded canvas with a compact header (`isFullscreen` in `Sections`). They used to
// switch on a scroll threshold. Now:
//
// - ENGAGE (expand) when the user starts editing: a click/tap that lands in the editable note, a
//   key typed in it, or focus that arrives in it from outside the editor (Tab). The editor's own
//   auto-focus when a note opens is programmatic and does NOT count, so a note still opens with the
//   full header (product decision on AT-3323).
// - LEAVE (restore the header) when focus actually leaves the editing flow: focus or a press lands
//   outside the editor and outside anything the editor opened, or the editor blurs to nothing on a
//   page that still has focus (the iOS/Android keyboard being dismissed).
// - The toolbar, Quill's pickers and tooltips, popovers and the editor's modals (task, mention,
//   tags, link, comment) are part of the editing flow, so using them never flickers the header.
// - Scroll position plays no part at all.
//
// The controller only reports intent; the view decides what each signal does to the layout
// (manual maximize/minimize override). It is plain DOM so it can be tested in jsdom with real
// events and works the same with mouse, touch and keyboard.
//
// AT-3328: the task chat composer reuses this controller with two options (`engageOnFocus: false`,
// `leaveOnOutsidePress: false`); see `ChatsView/ChatDV/useChatInputFocus.js`. Notes keep the
// defaults, so nothing above changes for them.

import { exitsOpenModals } from '../../../ModalsManager/modalsManager'
import { POPOVER_CONTAINER_CLASS } from '../../../UIComponents/ModalShell/AppPopover'

export const ENGAGE_POINTER = 'pointer'
export const ENGAGE_KEY = 'key'
export const ENGAGE_FOCUS = 'focus'

// A press on an editor CONTROL this recently explains a blur to `document.body` (a toolbar control
// that is not focusable takes the focus away from the editor without taking it itself). A press in
// the text never does: there the blur is the user leaving (e.g. closing the phone keyboard).
const CONTROL_PRESS_GRACE_MS = 500

// Keys that are not editing: they must not expand the canvas (F11 is the manual toggle, Escape
// closes the editor's popups) and modifiers alone are not a keystroke.
const NON_EDITING_KEYS = new Set(['Escape', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Dead'])
const isNonEditingKey = key => !key || NON_EDITING_KEYS.has(key) || /^F\d{1,2}$/.test(key)

const OVERLAY_SELECTOR = `.${POPOVER_CONTAINER_CLASS}, [role="dialog"], [aria-modal="true"], .ql-tooltip`

const isElement = node => !!node && node.nodeType === 1
const contains = (root, node) => !!root && !!node && (root === node || root.contains(node))

// Something the editor opened: a popover, a dialog, a modal registered with modalsManager, or any
// portal outside the app root (react-native-web Modal, AppPopover containers).
export const isInEditingOverlay = (node, { appRoot = document.getElementById('root') } = {}) => {
    if (!isElement(node)) return false
    if (node.closest(OVERLAY_SELECTOR)) return true
    if (appRoot && !appRoot.contains(node) && node !== document.body && node !== document.documentElement) return true
    return false
}

const anyModalOpen = () => {
    try {
        return exitsOpenModals()
    } catch (error) {
        return false
    }
}

/**
 * @param {object} options
 * @param {() => HTMLElement|null} options.getEditorRoot  Quill's root (`.ql-editor`).
 * @param {() => HTMLElement|null} options.getScopeRoot   The whole editor: toolbar + canvas.
 * @param {(kind: string) => void} options.onEngage       Every editing gesture (may repeat).
 * @param {() => void} options.onLeave                    Focus left the editing flow (once).
 * @param {Document} [options.doc]
 * @param {() => number} [options.now]
 * @param {(node: Node) => boolean} [options.isOverlay]
 * @param {() => boolean} [options.isModalOpen]
 * @param {boolean} [options.engageOnFocus]  Focus arriving in the editor engages (Notes: yes). The
 *   chat composer is focused programmatically from many places (auto-focus on open, quotes,
 *   drafts, mention popups), so there only a press or a keystroke in the text engages.
 * @param {boolean} [options.leaveOnOutsidePress]  A press outside the editing flow leaves (Notes:
 *   yes). With `false` only focus decides: a press outside leaves only when focus is no longer in
 *   the flow (a touch scroll of the chat with the keyboard still up keeps the layout), and a blur
 *   to nothing from anywhere in the flow (a composer button, a popup) leaves, not only one from
 *   the text.
 * @param {string[]} [options.ignoredKeys]  More keys that are not editing (the chat: `Tab`, which
 *   switches the detail tabs).
 */
export const createNoteEditingFocusController = ({
    getEditorRoot,
    getScopeRoot,
    onEngage,
    onLeave,
    doc = document,
    now = () => Date.now(),
    isOverlay = node => isInEditingOverlay(node),
    isModalOpen = anyModalOpen,
    engageOnFocus = true,
    leaveOnOutsidePress = true,
    ignoredKeys = [],
}) => {
    let editing = false
    let programmatic = 0
    let pointerInEditor = false
    let lastControlPressAt = -Infinity
    let blurTimer = null
    let disposed = false

    const editorRoot = () => getEditorRoot() || null
    const editable = () => {
        const root = editorRoot()
        return !!root && root.getAttribute('contenteditable') === 'true'
    }
    const inEditor = node => contains(editorRoot(), node)
    const inScope = node => contains(getScopeRoot() || editorRoot(), node)
    const inFlow = node => inScope(node) || isOverlay(node)
    const focusInFlow = () => {
        const active = doc.activeElement
        return !!active && active !== doc.body && inFlow(active)
    }

    const engage = kind => {
        if (disposed || !editable()) return
        editing = true
        onEngage(kind)
    }

    const leave = () => {
        if (disposed || !editing) return
        editing = false
        onLeave()
    }

    const onPointerDown = event => {
        const { target } = event
        pointerInEditor = inEditor(target)
        if (inFlow(target) || isModalOpen()) {
            if (!pointerInEditor) lastControlPressAt = now()
            return
        }
        // Focus-only mode: the press itself says nothing while the caret is still in the flow; if
        // it does take the focus away, the focus events below report it.
        if (!leaveOnOutsidePress && focusInFlow()) return
        leave()
    }

    // The canvas expands only once the press is complete: on touch, iOS places the caret and
    // focuses after `pointerup`, so a layout shift before `click` would move the text out from
    // under the finger. A touch that turns into a scroll is cancelled and never clicks.
    const onPointerUp = event => {
        if (!pointerInEditor) return
        if (event.pointerType === 'mouse') {
            pointerInEditor = false
            engage(ENGAGE_POINTER)
        }
    }
    const onPointerCancel = () => {
        pointerInEditor = false
    }
    const onClick = event => {
        const fromEditorPress = pointerInEditor
        pointerInEditor = false
        if (fromEditorPress || inEditor(event.target)) engage(ENGAGE_POINTER)
    }

    const onKeyDown = event => {
        if (!inEditor(event.target) || isNonEditingKey(event.key) || ignoredKeys.includes(event.key)) return
        engage(ENGAGE_KEY)
    }

    const onFocusIn = event => {
        const { target } = event
        clearTimeout(blurTimer)
        blurTimer = null
        if (inEditor(target)) {
            if (programmatic > 0 || pointerInEditor) return // press: wait for click
            if (!engageOnFocus) return
            // Focus coming back from the toolbar or a popup is still the same edit session (and
            // must not undo a minimize). Before any editing, tabbing in from the toolbar engages.
            if (editing && inFlow(event.relatedTarget)) return
            engage(ENGAGE_FOCUS)
            return
        }
        if (!editing || inFlow(target) || isModalOpen()) return
        leave()
    }

    const onFocusOut = event => {
        if (!editing) return
        if (!inEditor(event.target) && (leaveOnOutsidePress || !inFlow(event.target))) return
        if (event.relatedTarget) return // the focusin of the new target decides
        // Focus is going to nothing. Wait a tick: a toolbar handler or popup may hand it back.
        clearTimeout(blurTimer)
        blurTimer = setTimeout(() => {
            blurTimer = null
            if (disposed || !editing) return
            if (focusInFlow()) return
            // Tab switch, app switch or a native file dialog: the caret is still in the note.
            if (typeof doc.hasFocus === 'function' && !doc.hasFocus()) return
            if (now() - lastControlPressAt < CONTROL_PRESS_GRACE_MS) return
            if (isModalOpen()) return
            leave()
        }, 0)
    }

    const listeners = [
        ['pointerdown', onPointerDown],
        ['pointerup', onPointerUp],
        ['pointercancel', onPointerCancel],
        ['click', onClick],
        ['keydown', onKeyDown],
        ['focusin', onFocusIn],
        ['focusout', onFocusOut],
    ]
    listeners.forEach(([type, listener]) => doc.addEventListener(type, listener, true))

    return {
        /** Run a focus/selection call that is not the user starting to edit (auto-focus on open). */
        runProgrammaticFocus(fn) {
            programmatic++
            try {
                return fn()
            } finally {
                programmatic--
            }
        },
        isEditing: () => editing,
        dispose() {
            disposed = true
            clearTimeout(blurTimer)
            listeners.forEach(([type, listener]) => doc.removeEventListener(type, listener, true))
        },
    }
}

/**
 * Maps the controller's signals onto the layout, with the toolbar's maximize/minimize (and F11)
 * as a manual override:
 * - maximize keeps the expanded canvas even without focus and when focus leaves, until minimize;
 * - minimize shows the full header while the caret stays in the note; typing does not undo it,
 *   only a fresh click/tap into the text or focus re-entering the editor does.
 */
export const createNoteLayoutPolicy = ({ setFullscreen }) => {
    let forced = false
    let suppressed = false
    return {
        onEngage(kind) {
            if (kind === ENGAGE_KEY && suppressed) return
            suppressed = false
            setFullscreen(true)
        },
        onLeave() {
            suppressed = false
            if (!forced) setFullscreen(false)
        },
        toggle(value, { editing }) {
            forced = !!value
            suppressed = !value && editing
            setFullscreen(!!value)
        },
    }
}
