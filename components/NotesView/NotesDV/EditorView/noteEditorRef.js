/**
 * The note editor that is on screen, for the tags, dialogs and toolbar that act on it. In a small file
 * of its own: importing it from NotesEditorView pulled the whole note editor into the start bundle.
 */
export let exportRef = null
export let loadedNote = null

export const setExportRef = editor => {
    exportRef = editor
}

export const setLoadedNote = note => {
    loadedNote = note
}
