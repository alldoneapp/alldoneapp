import * as Y from 'yjs'

import { insertMeetingTranscript } from '../components/NotesView/NotesDV/EditorView/meetingNotePersistence'
import { insertMarkdownToYjs } from '../functions/Assistant/markdownToYjs'
import { buildMeetingTranscript } from './meetingTranscript'

const recording = {
    segments: [
        { speaker: 1, start: 86.4, text: 'Moin.' },
        { speaker: 2, start: 3725, text: '1. Januar, *nicht* später.' },
    ],
    language: 'de',
    durationSeconds: 5699,
    startedAt: Date.UTC(2026, 11, 29, 16, 0),
    locale: 'en-DE',
}

const inNote = (transcript, before = '') => {
    const document = new Y.Doc()
    if (before) document.getText('quill').insert(0, before)
    insertMeetingTranscript({ document, chunk: { id: 's:transcript', sessionId: 's', ...transcript } })
    return document.getText('quill')
}

it('looks like a note of the menubar app', () => {
    const plain = { ...recording, segments: [recording.segments[0], { speaker: 2, start: 3725, text: 'Hallo.' }] }
    const { text, delta } = buildMeetingTranscript(plain)
    const heading = delta[0].insert
    expect(heading).toMatch(/^Meeting Notes — 29 December 2026 at \d\d:00$/)
    // What `saveMarkdown` in TranscriptionClient.swift writes, put into a note as /api/menubar/push-note does it.
    const markdown =
        `# ${heading}\n\n_Duration: 94 min · Language: de · Transcribed by Anna Alldone_\n\n---\n\n` +
        '**Speaker 1** _[1:26]_\nMoin.\n\n**Speaker 2** _[1:02:05]_\nHallo.\n\n'
    const expected = new Y.Doc().getText('quill')
    insertMarkdownToYjs(expected, 0, markdown)
    expect(inNote({ text, delta }).toDelta()).toEqual(expected.toDelta())
})

it('keeps spoken text as it is and starts on a line of its own', () => {
    const note = inNote(buildMeetingTranscript(recording), 'Agenda')
    expect(note.toString()).toMatch(/^Agenda\nMeeting Notes — /)
    expect(note.toString()).toContain('Speaker 2 [1:02:05]\n1. Januar, *nicht* später.\n')
    expect(note.toDelta()[0]).toEqual({ insert: 'Agenda\n' + note.toString().split('\n')[1] })
})

it('writes nothing when nobody spoke', () => {
    const transcript = buildMeetingTranscript({ ...recording, segments: [] })
    expect(transcript).toEqual({ text: '' })
    expect(inNote(transcript).toString()).toBe('')
})
