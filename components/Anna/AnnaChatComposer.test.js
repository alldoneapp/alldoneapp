import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import Delta from 'quill-delta'
import fs from 'fs'
import path from 'path'
import AnnaChatComposer, { ANNA_COMPOSER_MAX_HEIGHT, ANNA_COMPOSER_MIN_HEIGHT } from './AnnaChatComposer'
import { insertAttachmentInsideEditor, insertFilesAsAttachments } from '../Feeds/CommentsTextInput/textInputHelper'

let mockInputProps, mockEditor
const mockInput = { clear: jest.fn(), focus: jest.fn(), clearAndSetContent: jest.fn() }
jest.mock('react-quill-new', () => ({ Quill: { import: () => require('quill-delta').default } }))
jest.mock('../Feeds/CommentsTextInput/textInputHelper', () => ({
    TASK_THEME: 'task',
    insertAttachmentInsideEditor: jest.fn(),
    insertFilesAsAttachments: jest.fn(({ files, startIndex }) => ({
        addedFiles: Array.from(files),
        nextCursorIndex: startIndex + 3 * files.length,
    })),
}))
let mockTrafficLimited = false
jest.mock('../Premium/PremiumHelper', () => ({ checkIsLimitedByTraffic: () => mockTrafficLimited }))
jest.mock('../../utils/assistantHelper', () => ({ CHAT_INPUT_LIMIT_IN_CHARACTERS: 10000 }))
jest.mock('../Feeds/CommentsTextInput/CustomTextInput3', () => {
    const React = require('react')
    return React.forwardRef((props, ref) => {
        mockInputProps = props
        React.useImperativeHandle(ref, () => mockInput)
        React.useLayoutEffect(() => props.setEditor(mockEditor), [])
        return <div contentEditable={!props.disabledEdition} suppressContentEditableWarning />
    })
})

let root, container, composer
const onSubmit = jest.fn()
const render = (props = {}) =>
    act(() =>
        root.render(
            <form>
                <AnnaChatComposer ref={composer} projectId="p1" label="Message Anna" onSubmit={onSubmit} {...props} />
                <button type="button">Dictate</button>
            </form>
        )
    )
const key = (options = {}) =>
    act(() =>
        container
            .querySelector('[contenteditable]')
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options }))
    )

beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    jest.clearAllMocks()
    container = document.createElement('div')
    document.body.appendChild(container)
    composer = React.createRef()
    mockEditor = {
        root: document.createElement('div'),
        getSelection: jest.fn(() => null),
        getText: jest.fn(() => ''),
        getLength: jest.fn(() => 100),
        updateContents: jest.fn(),
        setSelection: jest.fn(),
        hasFocus: jest.fn(() => true),
        blur: jest.fn(),
    }
    root = createRoot(container)
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
    delete global.IS_REACT_ACT_ENVIRONMENT
})

it('uses the shared mention editor and preserves assistant mentions as references', () => {
    render()
    expect(mockInputProps.projectId).toBe('p1')
    expect(mockInputProps.disabledMentions).toBeUndefined()
    expect(mockInputProps.insertAssistantAsMention).toBe(true)
    expect(mockInputProps.chatAssistantData).toBeUndefined()
    expect(mockInputProps.keepBreakLines).toBe(true)
    expect(mockInputProps.hideDictation).toBe(true)
    expect(mockInputProps.characterLimit).toBe(10000)
    expect(mockEditor.root.getAttribute('aria-label')).toBe('Message Anna')
    render({ label: 'Message Carl' })
    expect(mockEditor.root.getAttribute('aria-label')).toBe('Message Carl')
})

it('restores a saved rich draft once without taking focus or replaying it after edits', () => {
    const draft = 'Ask @CarlMENTION_SPACE_CODECode#assistant-1 about the plan'
    render({ initialText: draft })
    expect(mockInputProps.initialTextExtended).toBe(draft)
    expect(mockInputProps.focusOnInitialText).toBe(false)
    render({ initialText: 'Changed while typing' })
    expect(mockInputProps.initialTextExtended).toBe(draft)
    expect(mockInput.clearAndSetContent).not.toHaveBeenCalled()
    expect(mockInput.focus).not.toHaveBeenCalled()
})

it('enables the shared attachment formats and inserts picked files at the saved caret', () => {
    render()
    expect(mockInputProps.otherFormats).toEqual(['image', 'attachment', 'customImageFormat', 'videoFormat'])
    mockInputProps.onCustomSelectionChange({ index: 7, length: 0 })
    composer.current.addAttachment('plan.pdf', 'blob:plan')
    expect(insertAttachmentInsideEditor).toHaveBeenCalledWith(7, mockEditor, 'plan.pdf', 'blob:plan')
    mockEditor.getSelection.mockReturnValue({ index: 12, length: 0 })
    composer.current.addAttachment('photo.png', 'blob:photo')
    expect(insertAttachmentInsideEditor).toHaveBeenLastCalledWith(12, mockEditor, 'photo.png', 'blob:photo')
})

it('does not insert a picked file while the editor is disabled', () => {
    render({ disabled: true })
    composer.current.addAttachment('plan.pdf', 'blob:plan')
    expect(insertAttachmentInsideEditor).not.toHaveBeenCalled()
})

it('leaves Enter to the mention picker, then sends when it is closed', () => {
    render()
    mockInputProps.setMentionsModalActive(true)
    key()
    expect(onSubmit).not.toHaveBeenCalled()
    mockInputProps.setMentionsModalActive(false)
    key()
    expect(onSubmit).toHaveBeenCalledTimes(1)
})

it('inserts a single newline at the live selection on Shift+Enter without sending', () => {
    render()
    mockEditor.getSelection.mockReturnValue({ index: 8, length: 3 })
    key({ shiftKey: true })
    expect(mockEditor.updateContents).toHaveBeenCalledWith(new Delta().retain(8).delete(3).insert('\n'), 'user')
    expect(mockEditor.setSelection).toHaveBeenCalledWith(9, 0, 'silent')
    expect(onSubmit).not.toHaveBeenCalled()
})

it('allows IME composition without sending', () => {
    render()
    key({ isComposing: true })
    expect(mockEditor.updateContents).not.toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
})

it('prevents sends and dictation during a voice call', () => {
    render({ disabled: true })
    expect(mockInputProps.disabledEdition).toBe(true)
    key()
    composer.current.insertDictation('Transcript', true)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(mockEditor.updateContents).not.toHaveBeenCalled()
})

it('inserts dictation at the saved selection without rewriting existing embeds', () => {
    render()
    mockInputProps.onCustomSelectionChange({ index: 7, length: 12 })
    mockEditor.getText.mockImplementation(index => (index === 6 ? ' ' : ' '))
    act(() => {
        container.querySelector('button').focus()
        composer.current.insertDictation('create a task', true)
    })
    expect(mockEditor.updateContents).toHaveBeenCalledWith(
        new Delta().retain(7).delete(12).insert('create a task'),
        'user'
    )
    expect(mockEditor.setSelection).toHaveBeenCalledWith(20, 0, 'silent')
})

it('uses the live selection and adds spaces around dictated text', () => {
    render()
    mockEditor.getSelection.mockReturnValue({ index: 4, length: 0 })
    mockEditor.getText.mockReturnValue('x')
    composer.current.insertDictation('hello', true)
    expect(mockEditor.updateContents).toHaveBeenCalledWith(new Delta().retain(4).insert(' hello '), 'user')
    expect(mockEditor.setSelection).not.toHaveBeenCalled()
})

it('keeps workspace focus when the chat is hidden', () => {
    render()
    act(() => container.querySelector('button').focus())
    composer.current.insertDictation('hello', false)
    expect(mockEditor.updateContents).toHaveBeenCalled()
    expect(mockEditor.setSelection).not.toHaveBeenCalled()
})

it('clears both the editor and mention state after send', () => {
    render()
    mockInputProps.setMentionsModalActive(true)
    composer.current.clear()
    expect(mockInput.clear).toHaveBeenCalledTimes(1)
    key()
    expect(onSubmit).toHaveBeenCalledTimes(1)
})

// AT-3346: Quill puts a remembered caret back when the content changes, which focuses the editor.
describe('a send from a field the user has left (AT-3346)', () => {
    const caret = { index: 4, length: 0 }

    it('forgets the caret before clearing', () => {
        render()
        mockEditor.hasFocus.mockReturnValue(false)
        mockEditor.getSelection.mockReturnValue(caret)
        composer.current.clear()
        expect(mockEditor.blur).toHaveBeenCalledTimes(1)
        expect(mockEditor.blur.mock.invocationCallOrder[0]).toBeLessThan(mockInput.clear.mock.invocationCallOrder[0])
    })

    it.each([
        ['the field has the focus', true, caret],
        ["the page's caret is in another editor", false, null],
    ])('leaves the caret alone when %s', (_, focused, selection) => {
        render()
        mockEditor.hasFocus.mockReturnValue(focused)
        mockEditor.getSelection.mockReturnValue(selection)
        composer.current.clear()
        expect(mockInput.clear).toHaveBeenCalledTimes(1)
        expect(mockEditor.blur).not.toHaveBeenCalled()
    })
})

describe('addFiles (AT-2928)', () => {
    const files = [new File(['a'], 'a.pdf'), new File(['b'], 'b.png')]
    beforeEach(() => {
        mockTrafficLimited = false
    })

    it('inserts after the live selection and continues from where the files ended', () => {
        render()
        mockEditor.getSelection.mockReturnValue({ index: 5, length: 2 })
        expect(composer.current.addFiles(files)).toEqual(files)
        expect(insertFilesAsAttachments).toHaveBeenCalledWith({ files, editor: mockEditor, startIndex: 7 })
        // The remembered caret moves past both embeds, so a later drop does not reverse them.
        mockEditor.getSelection.mockReturnValue(null)
        composer.current.addFiles(files)
        expect(insertFilesAsAttachments).toHaveBeenLastCalledWith({ files, editor: mockEditor, startIndex: 13 })
    })

    it('stays inside the document when the remembered caret is past its end', () => {
        render()
        mockEditor.getLength.mockReturnValue(1)
        mockInputProps.onCustomSelectionChange({ index: 40, length: 0 })
        composer.current.addFiles(files)
        expect(insertFilesAsAttachments).toHaveBeenCalledWith({ files, editor: mockEditor, startIndex: 0 })
    })

    it('adds nothing while disabled or over the traffic quota', () => {
        render({ disabled: true })
        expect(composer.current.addFiles(files)).toEqual([])
        render()
        mockTrafficLimited = true
        expect(composer.current.addFiles(files)).toEqual([])
        expect(insertFilesAsAttachments).not.toHaveBeenCalled()
    })
})

// AT-3262: the field rests at one line and still grows and shrinks with the text.
describe('resting height', () => {
    const css = fs.readFileSync(path.join(__dirname, 'anna.css'), 'utf8')
    // The rule whose whole selector is `selector` (not a selector list that ends with it).
    const minHeightOf = selector => {
        const rule = css.split('}').find(block =>
            block
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .trim()
                .startsWith(`${selector} {`)
        )
        expect(rule).toBeDefined()
        return Number(rule.match(/min-height:\s*(\d+)px/)[1])
    }

    it('leaves room for the toolbar on a short page, also above the keyboard', () => {
        // The browser check (browser-tests/at2739, 568x320 and 375x306) measures the result.
        expect(ANNA_COMPOSER_MAX_HEIGHT.startsWith('min(240px, 35dvh, max(24px, 100dvh - ')).toBe(true)
        expect(ANNA_COMPOSER_MAX_HEIGHT).toContain('var(--app-keyboard-inset, 0px)')
        expect(ANNA_COMPOSER_MAX_HEIGHT).toContain('env(safe-area-inset-bottom, 0px)')
        expect(ANNA_COMPOSER_MAX_HEIGHT).toContain('var(--anna-composer-notice, 0px)')
    })

    it('puts the clear × on the first line, which starts at the top of the field (AT-3370)', () => {
        render()
        // The two belong together: the shared default (6) is for editors with a top padding.
        expect(css).toMatch(/\.anna-rich-composer \.ql-editor \{[^}]*padding: 0 4px !important/)
        expect(mockInputProps.clearButtonTop).toBe(0)
    })

    it('rests at one 24px line and follows the text up and down', () => {
        render()
        expect(ANNA_COMPOSER_MIN_HEIGHT).toBe(24)
        expect(mockInputProps.fixedHeight).toBe(24)
        expect(mockInputProps.autoExpand).toBe(true)
        expect(mockInputProps.maxHeight).toBe(ANNA_COMPOSER_MAX_HEIGHT)
        act(() => mockInputProps.onContentSizeChange(300, 72))
        expect(mockInputProps.fixedHeight).toBe(72)
        act(() => mockInputProps.onContentSizeChange(300, 24))
        expect(mockInputProps.fixedHeight).toBe(24)
        // Never below one line, whatever the editor reports.
        act(() => mockInputProps.onContentSizeChange(300, 0))
        expect(mockInputProps.fixedHeight).toBe(24)
    })

    it('gives the editor the same one-line min-height in anna.css', () => {
        expect(minHeightOf('.anna-rich-composer .ql-editor')).toBe(ANNA_COMPOSER_MIN_HEIGHT)
    })

    it('fits a call into the same one-line box, so a call never moves the chat', () => {
        // .anna-call-audio covers the resting field: its summary row takes the text line's place.
        expect(minHeightOf('.anna-composer-field > .anna-call-audio .anna-call-summary')).toBe(ANNA_COMPOSER_MIN_HEIGHT)
        expect(css).not.toMatch(/\.anna-composer-slot-voice \.anna-rich-composer/)
        // The floating call panel (AT-3038) keeps its roomy summary.
        expect(minHeightOf('.anna-call-summary')).toBe(48)
    })
})
