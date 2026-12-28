/**
 * AT-3323: the Notes canvas follows editing focus. These tests dispatch REAL DOM events (pointer,
 * click, key, focus) through the capture listeners the controller installs on the document, so the
 * order a browser produces them in is what is being pinned, not a hand-called callback.
 */
let mockModalOpen = false
jest.mock('../../../ModalsManager/modalsManager', () => ({ exitsOpenModals: () => mockModalOpen }))

import {
    createNoteEditingFocusController,
    createNoteLayoutPolicy,
    ENGAGE_FOCUS,
    ENGAGE_KEY,
    ENGAGE_POINTER,
    isInEditingOverlay,
} from './noteEditingFocus'

const pointer = (target, type, pointerType = 'mouse') => {
    // jsdom has no PointerEvent constructor; a MouseEvent with the field is what listeners read.
    const event = new MouseEvent(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'pointerType', { value: pointerType })
    target.dispatchEvent(event)
}
const click = target => target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
const key = (target, k) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
const mousePress = target => {
    pointer(target, 'pointerdown')
    target.focus?.()
    pointer(target, 'pointerup')
    click(target)
}

let appRoot, scope, toolbar, boldButton, toolbarSpacer, editor, header, titleButton, portal, popoverButton
let controller, events, now

beforeEach(() => {
    jest.useFakeTimers()
    mockModalOpen = false
    document.body.innerHTML = ''
    appRoot = document.createElement('div')
    appRoot.id = 'root'
    header = document.createElement('div')
    titleButton = document.createElement('button')
    header.appendChild(titleButton)
    scope = document.createElement('div')
    toolbar = document.createElement('div')
    boldButton = document.createElement('button')
    toolbarSpacer = document.createElement('span') // not focusable, like most toolbar chrome
    toolbar.append(boldButton, toolbarSpacer)
    editor = document.createElement('div')
    editor.className = 'ql-editor'
    editor.setAttribute('contenteditable', 'true')
    editor.tabIndex = 0
    scope.append(toolbar, editor)
    appRoot.append(header, scope)
    portal = document.createElement('div')
    portal.className = 'react-tiny-popover-container'
    popoverButton = document.createElement('button')
    portal.appendChild(popoverButton)
    document.body.append(appRoot, portal)
    jest.spyOn(document, 'hasFocus').mockReturnValue(true)

    events = []
    now = 0
    controller = createNoteEditingFocusController({
        getEditorRoot: () => editor,
        getScopeRoot: () => scope,
        onEngage: kind => events.push(['engage', kind]),
        onLeave: () => events.push(['leave']),
        now: () => now,
    })
})

afterEach(() => {
    controller.dispose()
    jest.restoreAllMocks()
    jest.useRealTimers()
})

describe('entering the editor', () => {
    it('ignores the auto-focus a note does when it opens', () => {
        controller.runProgrammaticFocus(() => editor.focus())
        expect(document.activeElement).toBe(editor)
        expect(events).toEqual([])
        expect(controller.isEditing()).toBe(false)
    })

    it('engages on the first keystroke after that auto-focus, but not on Escape, F-keys or modifiers', () => {
        controller.runProgrammaticFocus(() => editor.focus())
        ;['Escape', 'F11', 'Shift', 'Meta'].forEach(k => key(editor, k))
        expect(events).toEqual([])
        key(editor, 'a')
        expect(events).toEqual([['engage', ENGAGE_KEY]])
    })

    it('engages a mouse press on pointerup, after the caret is placed, and not on pointerdown/focus', () => {
        pointer(editor, 'pointerdown')
        editor.focus()
        expect(events).toEqual([])
        pointer(editor, 'pointerup')
        expect(events).toEqual([['engage', ENGAGE_POINTER]])
    })

    it('engages a touch tap only on click, so the layout never shifts under the finger', () => {
        pointer(editor, 'pointerdown', 'touch')
        pointer(editor, 'pointerup', 'touch')
        editor.focus() // iOS focuses after touchend
        expect(events).toEqual([])
        click(editor)
        expect(events).toEqual([['engage', ENGAGE_POINTER]])
    })

    it('does not engage when a touch on the note turns into a scroll', () => {
        pointer(editor, 'pointerdown', 'touch')
        pointer(editor, 'pointercancel', 'touch')
        expect(events).toEqual([])
        expect(controller.isEditing()).toBe(false)
    })

    it('engages when keyboard focus arrives from outside the editor (Tab)', () => {
        titleButton.focus()
        editor.focus()
        expect(events).toEqual([['engage', ENGAGE_FOCUS]])
    })

    it('engages when keyboard focus moves from the toolbar into the text before any editing', () => {
        boldButton.focus()
        editor.focus()
        expect(events).toEqual([['engage', ENGAGE_FOCUS]])
    })

    it('never engages a read-only note', () => {
        editor.setAttribute('contenteditable', 'false')
        mousePress(editor)
        key(editor, 'a')
        expect(events).toEqual([])
    })
})

describe('staying in the editing flow (no flicker)', () => {
    beforeEach(() => {
        mousePress(editor)
        events.length = 0
    })

    it('keeps editing while toolbar buttons take and return focus', () => {
        mousePress(boldButton)
        editor.focus()
        jest.runOnlyPendingTimers()
        expect(events).toEqual([])
        expect(controller.isEditing()).toBe(true)
    })

    it('keeps editing when a non-focusable toolbar control blurs the editor to the body', () => {
        pointer(toolbarSpacer, 'pointerdown')
        editor.blur()
        jest.runOnlyPendingTimers()
        expect(events).toEqual([])
    })

    it('keeps editing inside popovers and while one of the editor modals is open', () => {
        mousePress(popoverButton)
        jest.runOnlyPendingTimers()
        expect(events).toEqual([])
        editor.focus()
        mockModalOpen = true
        const modalField = document.createElement('input')
        document.body.appendChild(modalField) // a react-native-web Modal portal outside #root
        mousePress(modalField)
        jest.runOnlyPendingTimers()
        expect(events).toEqual([])
    })

    it('keeps editing through a tab or app switch (the caret stays in the note)', () => {
        document.hasFocus.mockReturnValue(false)
        editor.blur()
        jest.runOnlyPendingTimers()
        expect(events).toEqual([])
    })

    it('does not treat returning focus from the toolbar as a fresh entry', () => {
        boldButton.focus()
        editor.focus()
        expect(events).toEqual([])
    })
})

describe('leaving the editing flow', () => {
    beforeEach(() => {
        mousePress(editor)
        events.length = 0
    })

    it('leaves when focus moves to the header', () => {
        titleButton.focus()
        expect(events).toEqual([['leave']])
        expect(controller.isEditing()).toBe(false)
    })

    it('leaves on a press outside the editor even on something that cannot take focus', () => {
        pointer(header, 'pointerdown')
        expect(events).toEqual([['leave']])
    })

    it('leaves when the editor blurs to nothing, as dismissing the mobile keyboard does', () => {
        now = 10_000 // long after the last press
        editor.blur()
        expect(events).toEqual([]) // decided a tick later, in case focus comes back
        jest.runOnlyPendingTimers()
        expect(events).toEqual([['leave']])
    })

    it('leaves when the keyboard is dismissed right after a tap into the text (no control grace)', () => {
        pointer(editor, 'pointerdown', 'touch')
        pointer(editor, 'pointerup', 'touch')
        click(editor)
        now += 100
        editor.blur()
        jest.runOnlyPendingTimers()
        expect(events).toEqual([['engage', ENGAGE_POINTER], ['leave']])
    })

    it('reports leaving once, and only after an engage', () => {
        titleButton.focus()
        pointer(header, 'pointerdown')
        expect(events).toEqual([['leave']])
    })

    it('stops listening once disposed', () => {
        controller.dispose()
        titleButton.focus()
        mousePress(editor)
        expect(events).toEqual([])
    })
})

// AT-3328: the task chat composer reuses the controller in focus-only mode. Same DOM, the scope
// standing in for the composer (text + its buttons) and the header for the thread above it.
describe('focus-only mode (chat composer)', () => {
    let messageList
    beforeEach(() => {
        controller.dispose()
        messageList = document.createElement('div') // the thread: not focusable
        appRoot.insertBefore(messageList, scope)
        controller = createNoteEditingFocusController({
            getEditorRoot: () => editor,
            getScopeRoot: () => scope,
            onEngage: kind => events.push(['engage', kind]),
            onLeave: () => events.push(['leave']),
            now: () => now,
            engageOnFocus: false,
            leaveOnOutsidePress: false,
            ignoredKeys: ['Tab'],
        })
    })

    it('never engages on focus alone, programmatic or from another element', () => {
        editor.focus()
        titleButton.focus()
        editor.focus()
        expect(events).toEqual([])
    })

    // Engage may repeat (a mouse press reports on pointerup and on click); the layout is idempotent.
    const distinct = () => [...new Set(events.map(event => event.join(':')))]

    it('engages on a click or tap into the text, and on typing into the auto-focused field', () => {
        mousePress(editor)
        expect(distinct()).toEqual([`engage:${ENGAGE_POINTER}`])
        titleButton.focus()
        events.length = 0
        editor.focus() // the desktop auto-focus
        key(editor, 'Tab') // switches the detail tabs, not editing
        expect(events).toEqual([])
        key(editor, 'h')
        expect(events).toEqual([['engage', ENGAGE_KEY]])
        events.length = 0
        titleButton.focus()
        events.length = 0
        pointer(editor, 'pointerdown', 'touch')
        pointer(editor, 'pointerup', 'touch')
        editor.focus()
        click(editor)
        expect(distinct()).toEqual([`engage:${ENGAGE_POINTER}`])
    })

    it('keeps the layout when the thread is touched or scrolled while the caret stays in the field', () => {
        mousePress(editor)
        events.length = 0
        pointer(messageList, 'pointerdown', 'touch')
        pointer(messageList, 'pointercancel', 'touch')
        expect(document.activeElement).toBe(editor)
        expect(events).toEqual([])
    })

    it('leaves when a press outside takes the focus away (blur to nothing)', () => {
        mousePress(editor)
        events.length = 0
        now = 10_000
        pointer(messageList, 'pointerdown')
        editor.blur() // a mousedown on non-focusable text moves focus to the body
        jest.runOnlyPendingTimers()
        expect(events).toEqual([['leave']])
    })

    it('leaves when focus moves on to another control outside the composer', () => {
        mousePress(editor)
        events.length = 0
        titleButton.focus()
        expect(events).toEqual([['leave']])
    })

    it('stays while a composer button has the focus, and leaves when that button blurs to nothing', () => {
        mousePress(editor)
        events.length = 0
        mousePress(boldButton) // e.g. Send or the assistant picker
        expect(events).toEqual([])
        now = 10_000
        boldButton.blur()
        jest.runOnlyPendingTimers()
        expect(events).toEqual([['leave']])
    })

    it('leaves on a press outside once focus is no longer in the composer', () => {
        mousePress(editor)
        events.length = 0
        mousePress(toolbarSpacer) // a non-focusable control: the blur to the body is forgiven
        editor.blur()
        jest.runOnlyPendingTimers()
        expect(events).toEqual([])
        now += 1000
        pointer(messageList, 'pointerdown')
        expect(events).toEqual([['leave']])
    })

    it('keeps the layout through a tab or app switch', () => {
        mousePress(editor)
        events.length = 0
        document.hasFocus.mockReturnValue(false)
        now = 10_000
        editor.blur()
        jest.runOnlyPendingTimers()
        expect(events).toEqual([])
    })
})

describe('isInEditingOverlay', () => {
    it('counts popovers, dialogs and portals outside the app root, not the app itself', () => {
        expect(isInEditingOverlay(popoverButton)).toBe(true)
        const dialog = document.createElement('div')
        dialog.setAttribute('role', 'dialog')
        header.appendChild(dialog)
        expect(isInEditingOverlay(dialog)).toBe(true)
        expect(isInEditingOverlay(titleButton)).toBe(false)
        expect(isInEditingOverlay(document.body)).toBe(false)
        expect(isInEditingOverlay(null)).toBe(false)
    })
})

describe('createNoteLayoutPolicy', () => {
    const setup = () => {
        const calls = []
        return { calls, policy: createNoteLayoutPolicy({ setFullscreen: value => calls.push(value) }) }
    }

    it('expands on engage and restores the header on leave', () => {
        const { calls, policy } = setup()
        policy.onEngage(ENGAGE_POINTER)
        policy.onLeave()
        expect(calls).toEqual([true, false])
    })

    it('minimize while editing survives typing, a fresh click into the text expands again', () => {
        const { calls, policy } = setup()
        policy.onEngage(ENGAGE_POINTER)
        policy.toggle(false, { editing: true })
        policy.onEngage(ENGAGE_KEY)
        expect(calls).toEqual([true, false])
        policy.onEngage(ENGAGE_POINTER)
        expect(calls).toEqual([true, false, true])
    })

    it('maximize keeps the canvas expanded when focus leaves, until minimize', () => {
        const { calls, policy } = setup()
        policy.toggle(true, { editing: false })
        policy.onEngage(ENGAGE_POINTER)
        policy.onLeave()
        expect(calls).toEqual([true, true])
        policy.toggle(false, { editing: false })
        policy.onEngage(ENGAGE_POINTER)
        policy.onLeave()
        expect(calls).toEqual([true, true, false, true, false])
    })
})
