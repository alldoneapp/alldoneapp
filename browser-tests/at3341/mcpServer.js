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

const server = new AlldoneSimpleMCPServer()
const express = fromFunctions('express')
const app = express()
app.use(express.json())
app.use((req, res) => server.handleRequest(req, res))
app.listen(Number(process.env.PORT), '127.0.0.1', () => console.log('MCP_READY'))
