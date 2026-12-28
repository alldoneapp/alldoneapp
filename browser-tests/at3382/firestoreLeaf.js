// The real backend module with an in-memory database: `window.__setComment(path, data)` is a server
// write that every listener of the document hears at once. Nothing is read or written anywhere else.
export * from '../../utils/backends/firestore.js'

const documents = new Map()
const listeners = new Map()
const snapshot = path => ({ exists: documents.has(path), data: () => documents.get(path) })

export const getDb = () => ({
    doc: path => ({
        get: async () => snapshot(path),
        set: async () => {},
        onSnapshot: next => {
            const all = listeners.get(path) || new Set()
            listeners.set(path, all.add(next))
            Promise.resolve().then(() => all.has(next) && next(snapshot(path)))
            return () => all.delete(next)
        },
    }),
})

window.__setComment = (path, data) => {
    documents.set(path, data)
    listeners.get(path)?.forEach(next => next(snapshot(path)))
}
window.__listening = () => [...listeners].filter(([, all]) => all.size).map(([path]) => path)
