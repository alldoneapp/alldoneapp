'use strict'

// An in-memory Firestore with just what the push modules use.
function createDb(documents = {}) {
    const store = new Map(Object.entries(documents))
    const doc = path => ({
        path,
        get: async () => ({
            id: path.split('/').pop(),
            exists: store.has(path),
            data: () => store.get(path),
            ref: doc(path),
        }),
        set: async value => void store.set(path, value),
        delete: async precondition => {
            if (precondition?.exists && !store.has(path)) throw new Error('NOT_FOUND')
            store.delete(path)
        },
    })
    const query = (path, filter = null, order = null, max = Infinity) => ({
        doc: id => doc(`${path}/${id}`),
        where: (field, _op, value) => query(path, data => data[field] === value, order, max),
        orderBy: field => query(path, filter, field, max),
        limit: amount => query(path, filter, order, amount),
        get: async () => ({
            docs: await Promise.all(
                [...store.entries()]
                    .filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
                    .filter(([, data]) => !filter || filter(data))
                    .sort(([, a], [, b]) => (order ? a[order] - b[order] : 0))
                    .slice(0, max)
                    .map(([key]) => doc(key).get())
            ),
        }),
    })
    return { store, doc, collection: path => query(path) }
}

module.exports = { createDb }
