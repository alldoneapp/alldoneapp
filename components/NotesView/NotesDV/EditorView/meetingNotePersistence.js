import * as Y from 'yjs'

const isLineStart = (text, index) => {
    if (!index) return true
    let offset = 0
    for (const { insert } of text.toDelta()) {
        const length = typeof insert === 'string' ? insert.length : 1
        if (offset + length >= index) return insert[index - offset - 1] === '\n'
        offset += length
    }
    return false
}

const needsLeadingSpace = (text, index) => {
    if (!index) return false
    let offset = 0
    for (const { insert } of text.toDelta()) {
        const length = typeof insert === 'string' ? insert.length : 1
        if (offset + length >= index) return typeof insert !== 'string' || !/\s/.test(insert[index - offset - 1])
        offset += length
    }
    return false
}

export function createMeetingInsertionTarget({ document, editor, index: position }) {
    if (!document || !editor) throw new Error('note-pending')
    const text = document.getText('quill')
    const wanted = position ?? editor.getSelection(true)?.index ?? editor.getLength() - 1
    const index = Math.max(0, Math.min(wanted, text.length))
    // A relative position follows edits made before the caret and can travel with queued audio.
    return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, index))
}

// The formatted transcript of a whole recording (utils/meetingTranscript.js), on a line of its own.
const appendDelta = (text, delta) => {
    let index = text.length
    if (!isLineStart(text, index)) text.insert(index++, '\n', {})
    delta.forEach(({ insert, attributes = {} }) => {
        text.insert(index, insert, attributes)
        index += insert.length
    })
}

// The insertion and dedup marker are one Yjs transaction, so a reload cannot restore
// one without the other. Both travel in the normal note Storage snapshot.
export function insertMeetingTranscript({ document, chunk, editor }) {
    const applied = document.getMap('meeting-transcription-chunks')
    if (applied.has(chunk.id)) return false
    const positions = document.getMap('meeting-transcription-positions')
    const selection = editor?.getSelection()
    let caret
    let committed = false
    try {
        document.transact(() => {
            // Write through Yjs directly. Wrapping a Quill insert in an outer Yjs transaction
            // replays its own delta through y-quill's observer and duplicates text.
            if (chunk.delta) {
                appendDelta(document.getText('quill'), chunk.delta)
            } else if (chunk.text.trim()) {
                const text = document.getText('quill')
                const target = positions.get(chunk.sessionId) || chunk.insertionTarget
                let index = text.length
                let value
                if (target) {
                    const position = Y.createAbsolutePositionFromRelativePosition(
                        Y.createRelativePositionFromJSON(target),
                        document
                    )
                    // Keep the audio queued until its note state is available; guessing an index
                    // here would silently put a recovered recording in the wrong place again.
                    if (!position || position.type !== text) throw new Error('note-pending')
                    index = position.index
                    const prefix = needsLeadingSpace(text, index) ? ' ' : ''
                    value = `${prefix}${chunk.text.trim()} `
                } else {
                    // Audio queued before cursor anchoring was introduced retains its append behavior. So does
                    // `atEnd`, from versions that transcribed the recordings of the iPhone block by block.
                    const prefix = text.length && !text.toString().endsWith('\n') ? '\n' : ''
                    value = `${prefix}${chunk.text.trim()}\n`
                }
                // On a line of its own (appended, or below the heading of a tab recording) `{}` keeps the
                // text from inheriting the heading or list item before it. Speech at the caret continues
                // the text around it.
                text.insert(index, value, target && !isLineStart(text, index) ? undefined : {})
                if (target) {
                    positions.set(
                        chunk.sessionId,
                        Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, index + value.length, -1))
                    )
                } else if (chunk.atEnd) {
                    positions.set(
                        chunk.sessionId,
                        Y.relativePositionToJSON(
                            Y.createRelativePositionFromTypeIndex(text, index + value.length - 1, -1)
                        )
                    )
                }
                if (selection?.length === 0 && selection.index === index) caret = index + value.length
            }
            applied.set(chunk.id, true)
            committed = true
        }, 'meeting-transcription')
    } catch (error) {
        // Yjs runs observers (y-quill -> Quill -> every editor change handler) AFTER the
        // transaction body and rethrows their errors here. Text and marker are then already in the
        // note: report success so the chunk is uploaded and acknowledged instead of failing on
        // every first attempt (AT-3218). A failure inside the body itself still throws.
        if (!committed || !applied.has(chunk.id)) throw error
        console.warn('Meeting transcript inserted; an editor change handler failed afterwards', error)
        return true
    }
    // Follow the transcript only while the user is still at its insertion point. Moving to
    // another paragraph during recording must not pull their caret or viewport back.
    if (caret !== undefined) editor.setSelection(caret, 0, 'user')
    return true
}
