// CommonJS on purpose: webpack reads named imports of a CJS module as property accesses at
// runtime, so this one Proxy answers every Backend/Firestore helper the note screen imports.
// Unknown helpers are inert "deep no-ops" (callable, chainable, never thenable). The handful the
// AT-3218 flows depend on are implemented below. No network, no Firebase app.
const deepNoop = new Proxy(function () {}, {
    get: (_target, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : deepNoop),
    apply: () => deepNoop,
})

// The canonical Storage copy survives a reload (localStorage), like the real notes bucket.
const STORAGE_KEY = 'at3218-canonical-note'
const readNote = () => {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored ? Uint8Array.from(JSON.parse(stored)) : null
}
const writeNote = update => localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(update)))
const overrides = {
    // Simulated transcribeMeetingAudio: window.__service = 'ok' | 'unavailable' | 'internal' | 'offline'
    runHttpsCallableFunction: async (name, data) => {
        window.__calls = window.__calls || []
        // The real callable (AT-3341): merges the save into the stored note, returns what it lacked.
        if (name === 'saveNoteContent') {
            window.__calls.push({ name })
            await new Promise(resolve => setTimeout(resolve, 80))
            if (window.__upload === 'fail')
                throw Object.assign(new Error('unavailable'), { code: 'functions/unavailable' })
            const Y = require('yjs')
            const sent = Uint8Array.from(atob(data.content), character => character.charCodeAt(0))
            const stored = readNote() || Y.encodeStateAsUpdate(new Y.Doc())
            const missing = Y.diffUpdate(stored, Y.encodeStateVectorFromUpdate(sent))
            writeNote(Y.mergeUpdates([stored, sent]))
            return { changed: true, missing: btoa(String.fromCharCode(...missing)) }
        }
        const mode = window.__service || 'ok'
        window.__calls.push({ name, sessionId: data && data.sessionId, chunkIndex: data && data.chunkIndex, mode })
        await new Promise(resolve => setTimeout(resolve, 150))
        if (mode === 'offline') throw Object.assign(new Error('offline'), { code: 'offline' })
        if (mode !== 'ok') throw Object.assign(new Error('Simulated failure'), { code: `functions/${mode}` })
        return { text: `Transkript ${String(data.sessionId).slice(0, 4)} Block ${data.chunkIndex}.` }
    },
    // Canonical Storage copy of the note (in memory). window.__upload = 'ok' | 'fail'
    setNoteData: async (projectId, noteId, update, ...rest) => {
        window.__uploads = (window.__uploads || 0) + 1
        await new Promise(resolve => setTimeout(resolve, 80))
        if (window.__upload === 'fail') return false
        const stored = readNote()
        writeNote(stored ? require('yjs').mergeUpdates([stored, update]) : update)
        // As the real one: this browser no longer holds text the server lacks.
        window.__clearPendingNoteUpload(noteId, rest.at(-1)?.pendingRevision)
        return true
    },
    getNoteData: async () => {
        if (!readNote() && window.__initialNote) writeNote(window.__initialNote)
        return readNote()
    },
    getNotesCollaborationServerData: () => ({ NOTES_COLLABORATION_SERVER: 'ws://127.0.0.1:9/' }),
    // The note's collaboration presence: the logged-in user, as in production.
    watchNotesCollab: (projectId, noteId, callback) => {
        setTimeout(() => callback({ editors: [{ id: 'test-user', color: '#47B881' }] }), 0)
        return () => {}
    },
    getDb: () => deepNoop,
    isBrowserOffline: () => false,
    awaitWriteAck: promise => Promise.resolve(promise),
}

module.exports = new Proxy(
    {},
    {
        get: (_target, key) => {
            if (key === '__esModule') return true
            if (key === 'default') return module.exports
            if (key === 'then') return undefined
            if (Object.prototype.hasOwnProperty.call(overrides, key)) return overrides[key]
            return deepNoop
        },
    }
)
