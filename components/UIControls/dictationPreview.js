/**
 * The grey live text of a running dictation inside a Quill input (AT-3427).
 *
 * It is drawn by CSS (`.ql-dictationPreview` in CommentsTextInput/styles.css) from a custom property on
 * the Quill CONTAINER, never as editor content. The words still change while the user speaks, and as
 * content they would land in the draft, the undo history and whatever gets sent. The container, not the
 * editor root: Quill observes the root's attributes.
 */
export const DICTATION_PREVIEW_CLASS = 'ql-dictationPreview'
export const DICTATION_PREVIEW_PROPERTY = '--dictation-preview'

/** `text` as a CSS string token. A raw newline would end the token, so whitespace collapses. */
export function toCssString(text) {
    const flat = String(text).replace(/\s+/g, ' ').trim()
    return `"${flat.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

// The newest words are at the end, so every box between the editor and its input frame that
// scrolls (a capped height, a single-line field) follows them.
function scrollToNewestWords(editorElement, frameElement) {
    let node = editorElement
    while (node) {
        if (node.scrollHeight > node.clientHeight) node.scrollTop = node.scrollHeight
        if (node.scrollWidth > node.clientWidth) node.scrollLeft = node.scrollWidth
        if (node === frameElement || !frameElement?.contains(node)) return
        node = node.parentElement
    }
}

/** Shows `text` after the content of the input, or removes the preview when it is empty. */
export function applyDictationPreview({ containerElement, editorElement, frameElement, text }) {
    if (!containerElement) return
    if (!text || !text.trim()) {
        containerElement.classList.remove(DICTATION_PREVIEW_CLASS)
        containerElement.style.removeProperty(DICTATION_PREVIEW_PROPERTY)
        return
    }
    containerElement.style.setProperty(DICTATION_PREVIEW_PROPERTY, toCssString(text))
    containerElement.classList.add(DICTATION_PREVIEW_CLASS)
    if (editorElement) scrollToNewestWords(editorElement, frameElement)
}
