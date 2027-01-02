/**
 * webpack loader for @firebase/firestore: in WebKit, read cached documents by key.
 *
 * Firestore looks up a set of documents with one IndexedDB cursor that jumps from key to key
 * (`cursor.continue(nextKey)`). WebKit walks every entry in between, so 20 documents out of 6000
 * cost about 90 ms instead of 3 ms, and every restarted query pays that again (AT-3460). Reading each key
 * with `get()` was faster at every size measured, in batches also for thousands of documents.
 *
 * Other browsers jump directly and keep Firestore's own code. Firestore 4.21 still has the same loop.
 * The dist file is minified, so the names come from the code itself, and a version this does not
 * recognise fails the build instead of silently shipping without the fix.
 */
const LOOKUP =
    /const \w+ = IDBKeyRange\.bound\(__PRIVATE_dbKey\((\w+)\.first\(\)\), __PRIVATE_dbKey\(\1\.last\(\)\)\), \w+ = \1\.getIterator\(\);\s*let \w+ = \w+\.getNext\(\);\s*return __PRIVATE_remoteDocumentsStore\((\w+)\)\.[\w$]+\(\{\s*index: ([\w$]+),/g
// The enclosing method, `name(transaction, documentKeys, callback) {`, still open at the lookup.
const METHOD = /\n {4}[\w$]+\((\w+), (\w+), (\w+)\) \{(?:(?!\n {4}\})[\s\S])*$/
const HELPERS = ['isSafariOrWebkit()', 'function __PRIVATE_wrapRequest(', 'class PersistencePromise ', 'this.store = ']

function readByKey(source) {
    const matches = [...source.matchAll(LOOKUP)]
    const method = matches.length === 1 && METHOD.exec(source.slice(0, matches[0].index).slice(-1000))
    if (!method || method[1] !== matches[0][2] || !HELPERS.every(helper => source.includes(helper))) {
        throw new Error(
            'web-bundler/firestoreWebkitReads.js no longer matches @firebase/firestore. Check whether its ' +
                'document lookup still jumps with a cursor, then adapt or remove the loader (docs/claude/firebase-client.md).'
        )
    }
    const [, keys, transaction, index] = matches[0]
    const callback = method[3]
    const lookup = `if (isSafariOrWebkit()) {
            const webkitKeys = [], webkitIndex = __PRIVATE_remoteDocumentsStore(${transaction}).store.index(${index});
            ${keys}.forEach((key => { webkitKeys.push(key); }));
            const webkitBatch = start => start >= webkitKeys.length ? PersistencePromise.resolve() :
                PersistencePromise.mapArray(webkitKeys.slice(start, start + 100), (key => __PRIVATE_wrapRequest(webkitIndex.get(__PRIVATE_dbKey(key))))).next((rows => {
                    rows.forEach(((row, position) => { ${callback}(webkitKeys[start + position], row || null); }));
                    return webkitBatch(start + 100);
                }));
            return webkitBatch(0);
        }
        `
    return source.slice(0, matches[0].index) + lookup + source.slice(matches[0].index)
}

module.exports = function firestoreWebkitReads(source) {
    return readByKey(source)
}
module.exports.readByKey = readByKey
