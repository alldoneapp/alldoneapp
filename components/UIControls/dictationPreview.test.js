/**
 * @jest-environment jsdom
 *
 * AT-3427: the live text of a running dictation is drawn next to the draft, never inside it.
 */
import {
    DICTATION_PREVIEW_CLASS,
    DICTATION_PREVIEW_PROPERTY,
    applyDictationPreview,
    toCssString,
} from './dictationPreview'

const makeInput = () => {
    const containerElement = document.createElement('div')
    const editorElement = document.createElement('div')
    editorElement.innerHTML = '<p>Entwurf</p>'
    containerElement.appendChild(editorElement)
    return { containerElement, editorElement, frameElement: containerElement }
}

test('shows and removes the preview without touching the draft', () => {
    const input = makeInput()
    applyDictationPreview({ ...input, text: 'hallo welt' })
    expect(input.containerElement.classList.contains(DICTATION_PREVIEW_CLASS)).toBe(true)
    expect(input.containerElement.style.getPropertyValue(DICTATION_PREVIEW_PROPERTY)).toBe('"hallo welt"')
    expect(input.editorElement.outerHTML).toBe('<div><p>Entwurf</p></div>')

    applyDictationPreview({ ...input, text: '' })
    expect(input.containerElement.classList.contains(DICTATION_PREVIEW_CLASS)).toBe(false)
    expect(input.containerElement.style.getPropertyValue(DICTATION_PREVIEW_PROPERTY)).toBe('')
})

test('spoken quotes, backslashes and line breaks cannot end the CSS string', () => {
    expect(toCssString('sag "ja"\nund \\ nein')).toBe('"sag \\"ja\\" und \\\\ nein"')
})

test('an input that is not mounted yet is ignored', () => {
    expect(() => applyDictationPreview({ containerElement: null, text: 'hallo' })).not.toThrow()
})
