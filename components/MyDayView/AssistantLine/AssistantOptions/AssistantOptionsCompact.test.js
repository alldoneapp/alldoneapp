/**
 * @jest-environment jsdom
 *
 * Short viewports (iPhone Duo and smaller, 2026-12-14): the assistant line's composer rests as one
 * row and grows to its full layout while it is used (useCompactAssistantComposer.js).
 *
 * Driven through react-dom with REAL DOM events on the REAL AssistantOptions, because the rules are
 * about where a press lands (the field, the send button, outside, inside an open popover) and about
 * focus moving, which a hand-called prop cannot show. The text field is the same Quill-shaped stub
 * as in AssistantOptionsFocus.test.js.
 */
jest.mock('react-native', () => jest.requireActual('react-native-web'))

const mockState = {
    selectedProjectIndex: 0,
    loggedUserProjects: [{ id: 'selected-project', index: 0, name: 'Selected project' }],
    defaultAssistant: { uid: 'assistant-1' },
    loggedUser: { uid: 'user-1', defaultProjectId: 'default-project', gold: 100 },
    smallScreenNavigation: false,
    isMiddleScreen: false,
}

jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: selector => selector(mockState),
}))

jest.mock('../../../../i18n/TranslationService', () => ({
    translate: key => key,
    getDeviceLanguage: () => 'en',
}))

jest.mock('../../../Feeds/CommentsTextInput/AttachmentDropZone', () => {
    const React = require('react')
    const { View } = require('react-native')
    return ({ children, testID, style }) => (
        <View testID={testID} style={style}>
            {children}
        </View>
    )
})

jest.mock('../../../Feeds/CommentsTextInput/textInputHelper', () => ({ TASK_THEME: 'TASK_THEME' }))
jest.mock('../../../Feeds/Utils/HelperFunctions', () => ({
    updateNewAttachmentsData: jest.fn(async (projectId, text) => text),
}))
jest.mock('../../../../utils/assistantHelper', () => ({
    createBotQuickTopic: jest.fn(async () => ({ chatId: 'chat-1', title: 'Topic' })),
}))
jest.mock('../../../../redux/actions', () => ({ stopLoadingData: () => ({ type: 'stop' }) }))

// AT-3069: the edit pencil's navigation reaches the redux store; its behaviour is openAssistantEditor.test.js.
jest.mock('../openAssistantEditor', () => jest.fn())
jest.mock('./helper', () => ({
    getAssistantLineData: () => ({
        assistant: { uid: 'assistant-1', displayName: 'Assistant' },
        assistantProject: { id: 'default-project', index: 1, name: 'Default project' },
        assistantProjectId: 'default-project',
    }),
}))

jest.mock('../../../UIComponents/ModalShell/AppPopover', () => {
    const React = require('react')
    return ({ children }) => <>{children}</>
})

jest.mock('./Search/AssistantTaskSearchButtonWrapper', () => {
    const React = require('react')
    return () => (
        <button data-testid="templates-button" onClick={() => global.mockToolbarPress('templates')}>
            Templates
        </button>
    )
})
jest.mock('../AssistantSwitchControl', () => () => null)
jest.mock('../../../ChatsView/ChatDV/EditorView/BotOption/RunOutOfGoldAssistantModal', () => () => null)
jest.mock('./AssistantAvatarButton', () => () => null)
jest.mock('../../../UIComponents/AssistantVoiceCallButton', () => {
    const React = require('react')
    return () => (
        <button data-testid="call-button" onClick={() => global.mockToolbarPress('call')}>
            Call
        </button>
    )
})
jest.mock('../../../UIControls/Button', () => {
    const React = require('react')
    return ({ onPress, accessibilityLabel }) => (
        <button data-testid="send-button" onClick={onPress}>
            {accessibilityLabel}
        </button>
    )
})

var mockEditor
var mockFocused

// Quill's DOM shape (frame > .ql-container > contenteditable .ql-editor), with the + and mic
// portalled into the toolbar slots exactly as CustomTextInput3 does with `inlineControlTargets`.
jest.mock('../../../Feeds/CommentsTextInput/CustomTextInput3', () => {
    const React = require('react')
    const { createPortal } = require('react-dom')
    return React.forwardRef((props, ref) => {
        global.mockOnChangeText = props.onChangeText
        React.useImperativeHandle(ref, () => ({
            getEditor: () => mockEditor,
            focus: () => mockEditor.focus(),
            isFocused: () => mockFocused,
            blur: () => global.document.activeElement?.blur?.(),
            clear: jest.fn(),
        }))
        const { attachment, dictation } = props.inlineControlTargets || {}
        return (
            <div data-testid="input-frame" style={{ padding: '4px 8px', height: props.fixedHeight }}>
                <div className="ql-container">
                    <div
                        className="ql-editor ql-blank"
                        data-testid="editor"
                        tabIndex={0}
                        contentEditable
                        suppressContentEditableWarning
                    >
                        <p data-testid="editor-paragraph" />
                    </div>
                </div>
                {attachment &&
                    createPortal(
                        <button data-testid="attach-button" onClick={() => global.mockToolbarPress('attach')}>
                            +
                        </button>,
                        attachment
                    )}
                {dictation &&
                    createPortal(
                        <button data-testid="mic-button" onClick={() => global.mockToolbarPress('mic')}>
                            mic
                        </button>,
                        dictation
                    )}
            </div>
        )
    })
})

import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import AssistantOptions from './AssistantOptions'
import { createBotQuickTopic } from '../../../../utils/assistantHelper'
import { isAssistantComposerCollapsed } from '../useCompactAssistantComposer'
import {
    ASSISTANT_COMPOSER_BOX_COMPACT_HEIGHT,
    ASSISTANT_LINE_SHORT_VIEWPORT_MAX_HEIGHT,
    isAssistantLineShortViewport,
} from '../assistantInputLayout'

let container
let root

const byTestId = id => document.querySelector(`[data-testid="${id}"]`)
const compactState = () => byTestId('assistant-composer-row').getAttribute('data-compact')

const setViewport = (width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
}

const pressOn = async node => {
    await act(async () => {
        node.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
        node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
        node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    })
}

const renderAt = async (width, height) => {
    setViewport(width, height)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root.render(<AssistantOptions />)
    })
}

beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    global.mockToolbarPress = jest.fn()
    mockFocused = false
    mockEditor = { focus: jest.fn(), setSelection: jest.fn(), getLength: jest.fn(() => 1) }
    createBotQuickTopic.mockClear()
})

afterEach(async () => {
    if (root) await act(async () => root.unmount())
    container?.remove()
    root = null
    container = null
    document.querySelectorAll('.react-tiny-popover-container').forEach(node => node.remove())
    delete global.mockToolbarPress
    delete global.mockOnChangeText
})

describe('the viewport rule', () => {
    it('treats the iPhone Duo, an iPhone SE and phones in landscape as short', () => {
        expect(isAssistantLineShortViewport(678)).toBe(true) // Duo, outer display
        expect(isAssistantLineShortViewport(669)).toBe(true) // Duo, inner display
        expect(isAssistantLineShortViewport(667)).toBe(true) // iPhone SE
        expect(isAssistantLineShortViewport(390)).toBe(true) // landscape
        expect(isAssistantLineShortViewport(ASSISTANT_LINE_SHORT_VIEWPORT_MAX_HEIGHT + 1)).toBe(false)
        expect(isAssistantLineShortViewport(852)).toBe(false) // iPhone 16
        expect(isAssistantLineShortViewport(0)).toBe(false) // not measured yet
    })

    it('rests at one 46px row: 1 + 4 + 36 (the send button) + 4 + 1', () => {
        expect(ASSISTANT_COMPOSER_BOX_COMPACT_HEIGHT).toBe(46)
    })

    it('collapses only at rest', () => {
        const rest = { shortViewport: true, engaged: false, focused: false, hasText: false }
        expect(isAssistantComposerCollapsed(rest)).toBe(true)
        expect(isAssistantComposerCollapsed({ ...rest, shortViewport: false })).toBe(false)
        expect(isAssistantComposerCollapsed({ ...rest, engaged: true })).toBe(false)
        expect(isAssistantComposerCollapsed({ ...rest, focused: true })).toBe(false)
        expect(isAssistantComposerCollapsed({ ...rest, hasText: true })).toBe(false)
    })
})

describe('on a tall viewport', () => {
    it('keeps the full composer at rest', async () => {
        await renderAt(1280, 900)
        expect(compactState()).toBe('false')
    })
})

describe('on a short viewport (iPhone Duo outer display)', () => {
    beforeEach(() => renderAt(466, 678))

    it('rests as one row, with the toolbar controls hidden but still mounted', () => {
        expect(compactState()).toBe('true')
        // The + and mic stay portalled into their slots: hidden, not unmounted.
        expect(byTestId('attach-button')).not.toBeNull()
        expect(byTestId('mic-button')).not.toBeNull()
        expect(byTestId('templates-button')).not.toBeNull()
        expect(byTestId('send-button')).not.toBeNull()
    })

    it('grows on a press in the text field and goes back on a press outside', async () => {
        await pressOn(byTestId('input-frame'))
        expect(compactState()).toBe('false')

        await pressOn(document.body)
        expect(compactState()).toBe('true')
    })

    // Karsten (2026-12-14): a tap grew the field but did not put the caret in it. On a phone the
    // growth changes the page under the finger and WebKit drops the tap's click, so the press's end
    // focuses the editor itself. Here: a touch on the editor's text, pointerdown and pointerup only.
    it('puts the caret in the field when a tap grows it, even when the tap brings no click', async () => {
        const paragraph = byTestId('editor-paragraph')
        await act(async () => {
            paragraph.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
        })
        expect(mockEditor.focus).not.toHaveBeenCalled()
        await act(async () => {
            paragraph.dispatchEvent(new Event('pointerup', { bubbles: true, cancelable: true }))
        })
        expect(compactState()).toBe('false')
        expect(mockEditor.focus).toHaveBeenCalledTimes(1)
        expect(mockEditor.setSelection).toHaveBeenCalledWith(0, 0)
    })

    it('does not move the caret on a press in the field once it has grown', async () => {
        const paragraph = byTestId('editor-paragraph')
        const tap = async () =>
            act(async () => {
                paragraph.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
                paragraph.dispatchEvent(new Event('pointerup', { bubbles: true, cancelable: true }))
            })
        await tap()
        mockFocused = true
        await tap()
        expect(mockEditor.focus).toHaveBeenCalledTimes(1)
    })

    it('does not focus the field on a press on the send slot', async () => {
        await act(async () => {
            byTestId('send-button').dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
            byTestId('send-button').dispatchEvent(new Event('pointerup', { bubbles: true, cancelable: true }))
        })
        expect(mockEditor.focus).not.toHaveBeenCalled()
    })

    it('grows when the editor takes focus (keyboard, programmatic focus)', async () => {
        await act(async () => byTestId('editor').focus())
        expect(compactState()).toBe('false')

        await act(async () => byTestId('editor').blur())
        await pressOn(document.body)
        expect(compactState()).toBe('true')
    })

    // Push-to-talk holds the blue mic in the send slot; growing would move it from under the finger.
    it('does not grow on a press on the send slot', async () => {
        await pressOn(byTestId('send-button'))
        expect(compactState()).toBe('true')
    })

    it('stays grown while a toolbar popover is open and while pressing inside it', async () => {
        await pressOn(byTestId('input-frame'))
        await pressOn(byTestId('templates-button'))
        expect(compactState()).toBe('false')

        const popover = document.createElement('div')
        popover.className = 'react-tiny-popover-container'
        const option = document.createElement('button')
        popover.appendChild(option)
        document.body.appendChild(popover)

        await pressOn(option)
        expect(compactState()).toBe('false')
        // The press that closes the popover does not collapse the line either.
        await pressOn(document.body)
        expect(compactState()).toBe('false')

        popover.remove()
        await pressOn(document.body)
        expect(compactState()).toBe('true')
    })

    it('stays grown while the field holds text, and goes back to one row after a send', async () => {
        await pressOn(byTestId('input-frame'))
        await act(async () => global.mockOnChangeText('Hello'))
        await pressOn(document.body)
        expect(compactState()).toBe('false')

        await pressOn(byTestId('send-button'))
        expect(createBotQuickTopic).toHaveBeenCalledTimes(1)
        expect(compactState()).toBe('true')
    })
})
