/**
 * webpack loader for @firebase/firestore: in WebKit, read cached documents by key.
 *
 * Firestore looks up a set of documents with one IndexedDB cursor that jumps from key to key
 * (`cursor.continue(nextKey)`). WebKit walks every entry in between, so 20 documents out of 6000
 * cost about 90 ms instead of 3 ms, and every restarted query pays that again (AT-3460). Reading each key
 * with `get()` was faster at every size measured, in batches also for thousands of documents.
 *
 * Other browsers jump directly and keep Firestore's own code. Firestore 4.21 still has the same loop.
 * The dist files are minified, so the names come from the code itself. A version this does not
 * recognise fails the build, and so does a build whose Firestore never went through this loader
 * (RequireFirestoreWebkitReads): the app's Babel config turns `import` into `require`, so webpack
 * bundles the `.cjs.js` file, not the `.esm.js` one.
 */
// Firestore's shared code in its browser builds, CommonJS and ES module.
const FIRESTORE_COMMON = /[\\/]@firebase[\\/]firestore[\\/]dist[\\/]common-[^\\/.]+\.(?:cjs|esm)\.js$/
const LOOKUP =
    /const \w+ = IDBKeyRange\.bound\(__PRIVATE_dbKey\((\w+)\.first\(\)\), __PRIVATE_dbKey\(\1\.last\(\)\)\), \w+ = \1\.getIterator\(\);\s*let \w+ = \w+\.getNext\(\);\s*return __PRIVATE_remoteDocumentsStore\((\w+)\)\.[\w$]+\(\{\s*index: ([\w$]+),/g
// The enclosing method, `name(transaction, documentKeys, callback) {`, still open at the lookup.
const METHOD = /\n {4}[\w$]+\((\w+), (\w+), (\w+)\) \{(?:(?!\n {4}\})[\s\S])*$/
// Imported by name in the ES module, read from `util` in the CommonJS file.
const IS_WEBKIT = /\b(?:\w+\.)?isSafariOrWebkit\(\)/
const HELPERS = ['function __PRIVATE_wrapRequest(', 'class PersistencePromise ', 'this.store = ']

function readByKey(source) {
    const matches = [...source.matchAll(LOOKUP)]
    const method = matches.length === 1 && METHOD.exec(source.slice(0, matches[0].index).slice(-1000))
    const isWebkit = IS_WEBKIT.exec(source)
    if (!isWebkit || !method || method[1] !== matches[0][2] || !HELPERS.every(helper => source.includes(helper))) {
        throw new Error(
            'web-bundler/firestoreWebkitReads.js no longer matches @firebase/firestore. Check whether its ' +
                'document lookup still jumps with a cursor, then adapt or remove the loader (docs/claude/firebase-client.md).'
        )
    }
    const [, keys, transaction, index] = matches[0]
    const callback = method[3]
    const lookup = `if (${isWebkit[0]}) {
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
module.exports.FIRESTORE_COMMON = FIRESTORE_COMMON

module.exports.RequireFirestoreWebkitReads = class RequireFirestoreWebkitReads {
    apply(compiler) {
        // `thisCompilation` leaves out child compilations (index.html, service worker), which have no Firestore.
        compiler.hooks.thisCompilation.tap('RequireFirestoreWebkitReads', compilation => {
            compilation.hooks.finishModules.tap('RequireFirestoreWebkitReads', modules => {
                const shared = [...modules].filter(({ resource }) =>
                    /[\\/]@firebase[\\/]firestore[\\/]dist[\\/]common-/.test(resource || '')
                )
                const patched = shared.filter(({ loaders = [] }) => loaders.some(({ loader }) => loader === __filename))
                if (shared.length && patched.length === shared.length) return
                compilation.errors.push(
                    new Error(
                        'The bundled Firestore did not go through web-bundler/firestoreWebkitReads.js, so iPhones would ' +
                            `read its cache slowly again (AT-3460). Files: ${shared.map(m => m.resource).join(', ') || 'none'}`
                    )
                )
            })
        })
    }
}
