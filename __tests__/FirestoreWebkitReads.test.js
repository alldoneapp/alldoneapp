const fs = require('fs')
const path = require('path')
const { readByKey } = require('../web-bundler/firestoreWebkitReads')

const dist = path.join(__dirname, '../node_modules/@firebase/firestore/dist')
// The file the web build really loads, so a Firebase upgrade that renames it is noticed here.
const entry = fs.readFileSync(path.join(dist, 'index.esm.js'), 'utf8')
const commonFile = /from\s*["']\.\/(common-[^"']+\.esm\.js)["']/.exec(entry)?.[1]
const source = fs.readFileSync(path.join(dist, commonFile), 'utf8')
const patched = readByKey(source)

const classStart = source.indexOf('class PersistencePromise ')
const PersistencePromise = new Function(`return ${source.slice(classStart, source.indexOf('\n}\n', classStart) + 2)}`)()

// Runs the patched method itself with Firestore's own promise class; the other helpers are small doubles.
const lookUp = async ({ webkit, keys, rows }) => {
    const at = patched.indexOf('if (isSafariOrWebkit()) {\n            const webkitKeys')
    const start = patched.lastIndexOf('\n    ', patched.lastIndexOf('t.isEmpty()', at) - 20)
    const method = patched.slice(start, patched.indexOf('\n    }\n', at) + 6).trim()
    const index = /\.store\.index\(([\w$]+)\)/.exec(method)[1]
    const calls = { get: [], jump: 0 }
    const answer = value => new PersistencePromise(resolve => setTimeout(() => resolve(value)))
    const scope = {
        isSafariOrWebkit: () => webkit,
        SortedSet: class {
            constructor(comparator, items = []) {
                this.comparator = comparator
                this.items = items
            }
            add(item) {
                return new this.constructor(this.comparator, [...this.items, item].sort())
            }
            forEach(callback) {
                this.items.forEach(item => callback(item))
            }
            first() {
                return this.items[0]
            }
            last() {
                return this.items[this.items.length - 1]
            }
            getIterator() {
                return { getNext: () => null, hasNext: () => false }
            }
        },
        IDBKeyRange: { bound: () => 'range' },
        PersistencePromise,
        __PRIVATE_dbKeyComparator: () => 0,
        __PRIVATE_dbKey: key => `db:${key}`,
        __PRIVATE_wrapRequest: request => request,
        __PRIVATE_remoteDocumentsStore: () =>
            new Proxy(
                {
                    store: {
                        index: () => ({
                            get: key => {
                                calls.get.push(key)
                                return answer(rows[key])
                            },
                        }),
                    },
                },
                {
                    get: (target, name) => (name in target ? target[name] : () => (calls.jump++, answer())),
                }
            ),
        [index]: 'index',
    }
    const object = new Function(...Object.keys(scope), `return { ${method} }`)(...Object.values(scope))
    const found = []
    const set = { isEmpty: () => keys.length === 0, forEach: callback => keys.forEach(callback) }
    await object[/^[\w$]+/.exec(method)[0]]('tx', set, (key, row) => found.push([key, row])).toPromise()
    return { found, calls }
}

describe('Firestore document lookups in WebKit (AT-3460)', () => {
    it('finds the lookup in the installed Firestore and changes nothing else', () => {
        const added = patched.length - source.length
        const at = patched.indexOf('if (isSafariOrWebkit()) {\n            const webkitKeys')

        expect(added).toBeGreaterThan(0)
        expect(patched.slice(0, at) + patched.slice(at + added)).toBe(source)
    })

    it('reads each key by itself in WebKit, in order, with null for a missing document', async () => {
        const { found, calls } = await lookUp({
            webkit: true,
            keys: ['c', 'a', 'b'],
            rows: { 'db:a': 'row a', 'db:c': 'row c' },
        })

        expect(found).toEqual([
            ['a', 'row a'],
            ['b', null],
            ['c', 'row c'],
        ])
        expect(calls).toEqual({ get: ['db:a', 'db:b', 'db:c'], jump: 0 })
    })

    it('answers every key when there are more than one batch holds', async () => {
        const keys = Array.from({ length: 250 }, (_, i) => `k${String(i).padStart(3, '0')}`)
        const rows = Object.fromEntries(keys.map(key => [`db:${key}`, `row ${key}`]))

        const { found } = await lookUp({ webkit: true, keys, rows })

        expect(found).toEqual(keys.map(key => [key, `row ${key}`]))
    })

    it('keeps the cursor of Firestore in other browsers', async () => {
        const { calls } = await lookUp({ webkit: false, keys: ['a'], rows: {} })

        expect(calls).toEqual({ get: [], jump: 1 })
    })

    it('fails the build when Firestore no longer looks like this', () => {
        expect(() => readByKey('export const nothing = 1')).toThrow('firestoreWebkitReads')
    })

    it('is used by the web build for exactly this file', () => {
        const config = fs.readFileSync(path.join(__dirname, '../web-bundler/webpack.config.js'), 'utf8')
        const rule = /test: \/(.+)\/,\n\s*use: \[require\.resolve\('\.\/firestoreWebkitReads\.js'\)\]/.exec(config)

        expect(path.join(dist, commonFile)).toMatch(new RegExp(rule[1]))
    })
})
