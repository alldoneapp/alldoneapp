'use strict'

// An in-memory Firestore with just the filters the widget uses.
function createDb(documents) {
    const store = new Map(Object.entries(documents))
    const matches = (data, [field, op, value]) => {
        const actual = data[field]
        if (op === '==') return actual === value
        if (op === '<=') return actual <= value
        if (op === 'array-contains') return Array.isArray(actual) && actual.includes(value)
        if (op === 'array-contains-any') return Array.isArray(actual) && value.some(item => actual.includes(item))
        throw new Error(`Unexpected operator ${op}`)
    }
    const doc = path => ({
        path,
        get: async () => ({ id: path.split('/').pop(), exists: store.has(path), data: () => store.get(path) }),
        set: async (value, options) => {
            store.set(path, options?.merge ? { ...(store.get(path) || {}), ...value } : value)
        },
        delete: async () => store.delete(path),
    })
    const query = (path, filters = [], fields = null, order = null, max = Infinity) => ({
        doc: id => doc(`${path}/${id}`),
        where: (...filter) => query(path, [...filters, filter], fields, order, max),
        select: (...names) => query(path, filters, names, order, max),
        orderBy: (field, direction) => query(path, filters, fields, order || { field, direction }, max),
        limit: amount => query(path, filters, fields, order, amount),
        count: () => ({
            get: async () => {
                const { docs } = await query(path, filters).get()
                return { data: () => ({ count: docs.length }) }
            },
        }),
        get: async () => ({
            docs: [...store.entries()]
                .filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
                .filter(([, data]) => filters.every(filter => matches(data, filter)))
                .sort(([, a], [, b]) =>
                    order?.direction === 'desc' ? (b[order.field] || 0) - (a[order.field] || 0) : 0
                )
                .slice(0, max)
                .map(([key, data]) => ({
                    id: key.split('/').pop(),
                    // Like Firestore: a field that was not selected is missing.
                    data: () =>
                        Object.fromEntries(Object.entries(data).filter(([name]) => !fields || fields.includes(name))),
                })),
        }),
    })
    return {
        store,
        doc,
        collection: path => query(path),
        getAll: async (...refs) => Promise.all(refs.map(ref => ref.get())),
        runTransaction: async callback =>
            callback({
                get: async ref => ref.get(),
                set: (ref, value, options) => ref.set(value, options),
                delete: ref => store.delete(ref.path),
            }),
    }
}

module.exports = { createDb }
