// AT-3323 harness leaves: the note's local copy and its collaboration socket. Everything the
// layout depends on (Sections, Header, NavigationBar, EditorToolbar, NotesEditorView, Quill) is real.
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'

const paragraphs = Array.from(
    { length: 60 },
    (unused, index) =>
        `Paragraph ${index + 1}. Synthetic note text for the AT-3323 focus layout check: long enough that ` +
        'the note scrolls well past the header on every viewport.'
)
export const NOTE_TEXT = `${paragraphs.join('\n')}\n`

// noteLocalPersistence: the note is "cached" locally, so the editor opens without any download.
export const createNoteLocalPersistence = (noteId, document) => {
    if (document.getText('quill').length === 0) document.getText('quill').insert(0, NOTE_TEXT)
    return { whenSynced: Promise.resolve(), destroy() {}, clearData: () => Promise.resolve() }
}

// noteCollaborationProvider: no socket; a provider that never syncs with peers.
export const NOTE_COLLABORATION_TOKEN_WAIT_MS = 5000
export const NOTE_COLLABORATION_TOKEN_REFRESH_MS = 600000
export const buildNoteCollaborationParams = () => ({})
export const buildNoteCollaborationUrl = serverUrl => serverUrl
export function createNoteCollaborationProvider({ doc }) {
    const awareness = new Awareness(doc)
    return {
        synced: false,
        awareness,
        on() {},
        off() {},
        connect() {},
        disconnect() {},
        destroy() {
            awareness.destroy()
        },
    }
}
