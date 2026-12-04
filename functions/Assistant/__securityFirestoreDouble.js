'use strict'

/**
 * Minimal in-memory Firestore for the 2026-11 security regression suites. Supports exactly what
 * the code under test touches: doc(path).get/set/update/create/delete, collection(name).doc(id), getAll and runTransaction.
 */
function createFirestoreDouble(seed = {}) {
    const store = new Map(Object.entries(seed).map(([path, data]) => [path, { ...data }]))
    const writes = []
    let transactionQueue = Promise.resolve()

    const snapshot = path => {
        const data = store.get(path)
        return { exists: data !== undefined, id: path.split('/').pop(), data: () => (data ? { ...data } : undefined) }
    }

    const docRef = path => ({
        path,
        get: async () => snapshot(path),
        set: async (data, options) => {
            writes.push({ op: 'set', path, data })
            store.set(path, options && options.merge ? { ...(store.get(path) || {}), ...data } : { ...data })
        },
        update: async data => {
            writes.push({ op: 'update', path, data })
            store.set(path, { ...(store.get(path) || {}), ...data })
        },
        create: async data => {
            if (store.has(path)) {
                const error = new Error(`Document already exists: ${path}`)
                error.code = 6
                throw error
            }
            writes.push({ op: 'create', path, data })
            store.set(path, { ...data })
        },
        delete: async () => {
            writes.push({ op: 'delete', path })
            store.delete(path)
        },
    })

    return {
        store,
        writes,
        doc: docRef,
        collection: name => ({ doc: id => docRef(`${name}/${id}`) }),
        getAll: async (...refs) => refs.map(ref => snapshot(ref.path)),
        // Serialised like Firestore's own retries would make them: each transaction sees the
        // writes of the ones before it.
        runTransaction: async fn => {
            const run = transactionQueue.then(() =>
                fn({
                    get: async ref => snapshot(ref.path),
                    update: (ref, data) => {
                        writes.push({ op: 'update', path: ref.path, data })
                        store.set(ref.path, { ...(store.get(ref.path) || {}), ...data })
                    },
                    set: (ref, data) => {
                        writes.push({ op: 'set', path: ref.path, data })
                        store.set(ref.path, { ...data })
                    },
                })
            )
            transactionQueue = run.catch(() => {})
            return run
        },
    }
}

module.exports = { createFirestoreDouble }
