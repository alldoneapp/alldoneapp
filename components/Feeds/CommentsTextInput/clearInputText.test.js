/**
 * @jest-environment jsdom
 *
 * AT-3314: one tap on the × empties a Quill input completely — as a user edit that the host sees
 * as an ordinary "text became empty" change, that Cmd/Ctrl+Z undoes, and that never looks like an
 * Enter (title inputs submit on an inserted breakline).
 *
 * Drives the REAL quill 2 with the app's quill2Setup modules, like pasteUndoHistory.test.js.
 */
jest.mock('../../../utils/BackendBridge', () => ({ updateHastagsColors: jest.fn() }))
jest.mock('../Utils/HelperFunctions', () => ({
    ATTACHMENT_TRIGGER: 'ATTACHMENT_TRIGGER',
    IMAGE_TRIGGER: 'IMAGE_TRIGGER',
    KARMA_TRIGGER: 'KARMA_TRIGGER',
    MENTION_SPACE_CODE: 'MENTION_SPACE_CODE',
    REGEX_ATTACHMENT: /(?:)/,
    REGEX_EMAIL: /(?:)/,
    REGEX_GENERIC: /(?:)/,
    REGEX_HASHTAG: /(?:)/,
    REGEX_IMAGE: /(?:)/,
    REGEX_KARMA: /(?:)/,
    REGEX_MENTION: /(?:)/,
    REGEX_MILESTONE_TAG: /(?:)/,
    REGEX_URL: /(?:)/,
    REGEX_VIDEO: /(?:)/,
    tryToextractPeopleForMention: jest.fn(),
    VIDEO_TRIGGER: 'VIDEO_TRIGGER',
}))
jest.mock('../../../utils/LinkingHelper', () => ({
    formatUrl: jest.fn(),
    getDvMainTabLink: jest.fn(),
    getUrlObject: jest.fn(),
}))
jest.mock('../../Premium/PremiumHelper', () => ({ checkIsLimitedByTraffic: jest.fn(() => false) }))

import Quill from 'quill'

import './quill2Setup'
import { beforeUndoRedo } from './textInputHelper'
import { clearQuillText, getClearButtonRight, getClearReservedWidth, getInFieldControlsWidth } from './clearInputText'

const stubLayout = () => {
    const rect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0 })
    Range.prototype.getBoundingClientRect = rect
    Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} })
    Element.prototype.getBoundingClientRect = rect
    Element.prototype.scrollIntoView = () => {}
}

const buildEditor = text => {
    stubLayout()
    const node = document.createElement('div')
    document.body.appendChild(node)
    const quill = new Quill(node, {
        modules: { editorMeta: true, toolbar: false, history: { maxStack: 100, userOnly: true, beforeUndoRedo } },
    })
    quill.setContents([{ insert: '\n' }])
    quill.history.clear()
    if (text) quill.insertText(0, text, 'user')
    // Separate the typing from the clear in the undo stack, as real time between them does.
    quill.history.cutoff()
    return quill
}

describe('clearQuillText', () => {
    it('removes all text as a single user delete that carries no breakline', () => {
        const quill = buildEditor('Buy milk\nand bread')
        const changes = []
        quill.on('text-change', (delta, oldDelta, source) => changes.push({ delta, source }))

        expect(clearQuillText(quill)).toBe(true)

        expect(quill.getText()).toBe('\n')
        expect(quill.getLength()).toBe(1)
        expect(changes).toHaveLength(1)
        expect(changes[0].source).toBe('user')
        // A title input treats any inserted '\n' as Enter (forceTriggerEnterActionForBreakLines):
        // the clear must be a pure delete or it would submit the task.
        expect(changes[0].delta.ops).toEqual([{ delete: 'Buy milk\nand bread'.length }])
        expect(changes[0].delta.ops.some(op => typeof op.insert === 'string' && op.insert.includes('\n'))).toBe(false)
    })

    it('can be undone, bringing the whole text back', () => {
        const quill = buildEditor('Draft reply to Erik')
        clearQuillText(quill)
        expect(quill.getText()).toBe('\n')

        quill.history.undo()

        expect(quill.getText()).toBe('Draft reply to Erik\n')
    })

    it('leaves the caret at the start of the focused, empty field', () => {
        const quill = buildEditor('Hello')
        clearQuillText(quill)
        expect(quill.hasFocus()).toBe(true)
        expect(quill.getSelection()).toEqual({ index: 0, length: 0 })
    })

    it('is a no-op on an empty field (no change event, nothing in the undo stack)', () => {
        const quill = buildEditor('')
        const onChange = jest.fn()
        quill.on('text-change', onChange)

        expect(clearQuillText(quill)).toBe(false)

        expect(onChange).not.toHaveBeenCalled()
        expect(quill.history.stack.undo).toHaveLength(0)
    })

    it('ignores a missing editor', () => {
        expect(clearQuillText(null)).toBe(false)
    })
})

describe('clear × geometry next to the + and mic', () => {
    it('takes the mic position when the field has no other in-field control', () => {
        const width = getInFieldControlsWidth({ controlsInToolbar: false, attachment: false, dictation: false })
        expect(width).toBe(0)
        expect(getClearButtonRight(width)).toBe(8)
        // Same strip the mic alone reserves (.ql-editorWithDictation).
        expect(getClearReservedWidth(getClearButtonRight(width))).toBe(34)
    })

    it('sits left of the mic', () => {
        const width = getInFieldControlsWidth({ controlsInToolbar: false, attachment: false, dictation: true })
        expect(width).toBe(24)
        expect(getClearButtonRight(width)).toBe(36)
        expect(getClearReservedWidth(getClearButtonRight(width))).toBe(62)
    })

    it('sits left of + and mic in a row, and of the stacked column', () => {
        const row = getInFieldControlsWidth({ controlsInToolbar: false, attachment: true, dictation: true })
        expect(row).toBe(52)
        expect(getClearButtonRight(row)).toBe(64)
        const stacked = getInFieldControlsWidth({
            controlsInToolbar: false,
            stacked: true,
            attachment: true,
            dictation: true,
        })
        expect(stacked).toBe(24)
    })

    it('ignores controls that live in a toolbar below the field', () => {
        expect(getInFieldControlsWidth({ controlsInToolbar: true, attachment: true, dictation: true })).toBe(0)
    })
})
