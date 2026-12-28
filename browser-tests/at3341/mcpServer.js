// AT-3341: the REAL MCP server class, served over HTTP exactly as functions/index.js does, against
// the local emulators. run.js starts it with a scrubbed environment (no real credentials).
const path = require('path')

const FUNCTIONS = path.resolve(__dirname, '..', '..', 'functions')
const fromFunctions = name => require(require.resolve(name, { paths: [FUNCTIONS] }))
for (const name of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) {
    if (!/^127\.0\.0\.1:\d+$/.test(process.env[name] || '')) throw new Error(`${name} must be a local emulator`)
}

const admin = fromFunctions('firebase-admin')
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT })
// CI writes this module's values at deploy time (its committed form does not load); supply local ones.
const environments = path.join(FUNCTIONS, 'MCP', 'config', 'environments.js')
const environmentConfig = { firebaseWeb: { projectId: process.env.GCLOUD_PROJECT }, noteStorageBucket: null }
require.cache[environments] = {
    ...{ id: environments, filename: environments, loaded: true },
    exports: { getEnvironmentConfig: () => environmentConfig },
}
const { AlldoneSimpleMCPServer } = require(path.join(FUNCTIONS, 'MCP', 'mcpServerSimple.js'))

// The Storage emulator ignores `ifGenerationMatch`, so every note write here goes through what Cloud
// Storage itself does: one write of an object at a time, refused with 412 when the object is no longer
// the expected generation. AT3341_NO_PRECONDITION=1 leaves the emulator's behaviour as the negative
// control: the commit-time scenarios must fail with it.
const filePrototype = Object.getPrototypeOf(admin.storage().bucket('any').file('any'))
const { save } = filePrototype
const queues = new Map()
const refused = []
let stall = null
filePrototype.save = async function (bytes, options = {}) {
    const held = stall
    stall = null
    if (held) {
        held.hit()
        await held.released
    }
    const commit = async () => {
        const expected = options.preconditionOpts?.ifGenerationMatch
        if (expected !== undefined && !process.env.AT3341_NO_PRECONDITION) {
            const [exists] = await this.exists()
            const current = exists ? (await this.getMetadata())[0].generation : 0
            if (String(current) !== String(expected)) {
                refused.push(this.name)
                throw Object.assign(new Error('conditionNotMet'), { code: 412 })
            }
        }
        return save.call(this, bytes, options)
    }
    const turn = (queues.get(this.name) || Promise.resolve()).then(commit)
    queues.set(
        this.name,
        turn.catch(() => {})
    )
    return turn
}

const server = new AlldoneSimpleMCPServer()
const express = fromFunctions('express')
const app = express()
app.use(express.json({ limit: '32mb' }))
let held = null
app.post('/test/stall', (req, res) => {
    held = {}
    held.reached = new Promise(resolve => (held.hit = resolve))
    held.released = new Promise(resolve => (held.release = resolve))
    stall = held
    res.json({})
})
app.post('/test/stalled', async (req, res) => res.json(await held.reached.then(() => ({}))))
app.post('/test/release', (req, res) => res.json(held.release() || {}))
app.post('/test/refused', (req, res) => res.json(refused))
// The real callable, served as the Functions emulator would.
app.use('/emulator/functions/:project/:region/:name', (req, res) => {
    const callables = require(path.join(FUNCTIONS, 'Notes', 'saveNoteContent.js'))
    if (!callables[req.params.name]) return res.status(404).end()
    return callables[req.params.name](req, res)
})
app.use((req, res) => server.handleRequest(req, res))
app.listen(Number(process.env.PORT), '127.0.0.1', () => console.log('MCP_READY'))
