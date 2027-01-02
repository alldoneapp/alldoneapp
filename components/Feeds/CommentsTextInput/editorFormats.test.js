/** @jest-environment jsdom */
import Quill from 'quill'

import { registerEditorFormats } from './editorFormats'
import { ensureEditorFormats } from './editorFormatsRegistry'
import { ALLOWED_FORMATS } from './textInputHelper'

// The text fields used to have these formats only because the note editor was part of the start.
it('gives an editor the text formats without the note editor being loaded', () => {
    registerEditorFormats()

    const names = [
        ...ALLOWED_FORMATS,
        'commentTagFormat',
        'attachment',
        'customImageFormat',
        'videoFormat',
        'taskTagFormat',
        'artifactEmbed',
        'markdownTable',
        'karma',
        'milestoneTag',
    ]
    names.forEach(name => expect(Quill.import(`formats/${name}`)).toBeTruthy())
    expect(Quill.import('modules/autoformat')).toBeTruthy()
    expect(Quill.import('formats/link').sanitize('example.com')).toBe('https://example.com')
})

it('registers once, so a second call does not wrap the link check again', () => {
    registerEditorFormats()
    const { sanitize } = Quill.import('formats/link')
    registerEditorFormats()
    expect(Quill.import('formats/link').sanitize).toBe(sanitize)
})

it('reaches code that may not import the formats itself', () => {
    jest.isolateModules(() => {
        const IsolatedQuill = require('quill').default
        require('./editorFormats')
        require('./editorFormatsRegistry').ensureEditorFormats()
        expect(IsolatedQuill.import('formats/mention')).toBeTruthy()
    })
    expect(ensureEditorFormats).not.toThrow()
})
