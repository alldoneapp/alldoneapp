/**
 * AT-3341: a note that is open in the editor follows an `update_note` made over MCP.
 *
 * End to end against local emulators: the real MCP server class (mcpServer.js) receives real
 * `tools/call` requests signed by the SAME user who has the note open, writes through the real
 * NoteService to the Auth/Firestore/Storage emulators, and the real editor (harness.entry.js) runs in
 * Chromium with the real Firebase client and a real y-websocket server. The project id is a `demo-`
 * one, the child processes get a scrubbed environment and the browser may only reach 127.0.0.1.
 *
 * Requirements: Java (emulators); (cd web-bundler && npm install); (cd functions && npm install);
 *   npx playwright install chromium; cp -R -f replacement_node_modules/* node_modules/
 * Usage: node browser-tests/at3341/run.js [--no-build] [--shots <dir>] [--only <text>]
 */
const fs = require('fs')
const http = require('http')
const path = require('path')
const { spawn, execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const PROJECT = 'demo-alldone-at3341'
const BUCKET = 'notescontentdev'
const PORTS = { auth: 9099, firestore: 8080, storage: 9199, mcp: 12342, collab: 12341 }
const argument = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null)
const SHOTS = argument('--shots') && path.resolve(argument('--shots'))
const ONLY = argument('--only')
const LIVE_TIMEOUT = 8000

const EMULATOR_ENV = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    METADATA_SERVER_DETECTION: 'none', // never ask a cloud host for credentials
    GCLOUD_PROJECT: PROJECT,
    FIRESTORE_EMULATOR_HOST: `127.0.0.1:${PORTS.firestore}`,
    FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${PORTS.auth}`,
    FIREBASE_STORAGE_EMULATOR_HOST: `127.0.0.1:${PORTS.storage}`,
}
Object.assign(process.env, EMULATOR_ENV)

const fromFunctions = name => require(require.resolve(name, { paths: [path.join(ROOT, 'functions')] }))
const Y = fromFunctions('yjs')
const admin = fromFunctions('firebase-admin')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const children = []
const results = []
const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok, detail })
    console.log(`${ok ? '  ok  ' : '  FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(detail)}`}`)
}

const until = async (probe, timeout = LIVE_TIMEOUT) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
        if (await probe()) return Date.now() - started
        await wait(50)
    }
    return null
}

function start(command, args, { env = {}, ready, log }) {
    const child = spawn(command, args, { cwd: ROOT, env: { ...EMULATOR_ENV, ...env }, detached: true })
    children.push(child)
    const file = fs.createWriteStream(path.join(BUILD_DIR, log))
    return new Promise((resolve, reject) => {
        let output = ''
        const onData = chunk => {
            file.write(chunk)
            output = (output + chunk).slice(-20000)
            if (ready.test(output)) resolve(child)
        }
        child.stdout.on('data', onData)
        child.stderr.on('data', onData)
        child.on('exit', code => reject(new Error(`${log} exited with ${code}: ${output.slice(-1500)}`)))
    })
}

function build() {
    execFileSync(
        path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack'),
        [
            ...['--config', path.join(ROOT, 'browser-tests', 'webpack.harness.js'), '--mode', 'development'],
            ...['--env', `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`],
            ...['--env', `harnessOut=${BUILD_DIR}`],
        ],
        {
            cwd: path.join(ROOT, 'web-bundler'),
            stdio: 'inherit',
            env: { ...process.env, HARNESS_ENV_FILE: path.join(__dirname, 'harness.env') },
        }
    )
}

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>AT-3341</title><style>
html,body,#root{margin:0;height:100%;box-sizing:border-box;font-family:Roboto,Arial,sans-serif}
body{display:flex}#root{flex:1;display:flex}*{flex-basis:auto !important}</style></head>
<body><div id="root"></div><script src="/harness.js"></script></body></html>`

// Like the dev server: the app plus the Auth emulator and the callables on one origin.
function serve() {
    fs.writeFileSync(path.join(BUILD_DIR, 'index.html'), HTML)
    const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
    const server = http.createServer((req, res) => {
        const url = decodeURIComponent(req.url.split('?')[0])
        const toAuth = /^\/(emulator\/auth|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com)/.test(url)
        // The real callables run in mcpServer.js, next to the MCP server.
        if (toAuth || url.startsWith('/emulator/functions/')) {
            const port = toAuth ? PORTS.auth : PORTS.mcp
            const options = { host: '127.0.0.1', port, path: req.url, method: req.method }
            const proxied = http.request({ ...options, headers: req.headers }, answer => {
                res.writeHead(answer.statusCode, answer.headers)
                answer.pipe(res)
            })
            proxied.on('error', () => res.destroy())
            req.pipe(proxied)
            return
        }
        const file = path.join(BUILD_DIR, url === '/' ? 'index.html' : url)
        if (!file.startsWith(BUILD_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
            res.writeHead(404).end()
            return
        }
        res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' })
        fs.createReadStream(file).pipe(res)
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

const encode = text => {
    const doc = new Y.Doc()
    doc.getText('quill').insert(0, text)
    return Buffer.from(Y.encodeStateAsUpdate(doc))
}
const noteFile = noteId => admin.storage().bucket(BUCKET).file(`notesData/proj-1/${noteId}`)
const storedText = async noteId => {
    const doc = new Y.Doc()
    Y.applyUpdate(doc, new Uint8Array((await noteFile(noteId).download())[0]))
    return doc.getText('quill').toString()
}
// `POST /test/stall` holds the next note write inside the server, between its read and its commit.
const controlServer = async action =>
    (await fetch(`http://127.0.0.1:${PORTS.mcp}/test/${action}`, { method: 'POST' })).json()
const noteDocument = async noteId => (await admin.firestore().doc(`noteItems/proj-1/notes/${noteId}`).get()).data()

async function seed() {
    const db = admin.firestore()
    for (const uid of ['user-1', 'user-2']) {
        await admin.auth().createUser({ uid, email: `${uid}@example.test`, password: 'password' })
        await db.doc(`users/${uid}`).set({
            displayName: uid === 'user-1' ? 'Test User' : 'Second User',
            email: `${uid}@example.test`,
            projectIds: ['proj-1'],
            defaultProjectId: 'proj-1',
            gold: 1000,
        })
    }
    await db.doc('projects/proj-1').set({ name: 'Proj', userIds: ['user-1', 'user-2'], isShared: 2, color: '#0c66ff' })
}

async function seedNote(noteId, title, text) {
    await noteFile(noteId).save(encode(text))
    const now = Date.now() - 60000
    await admin
        .firestore()
        .doc(`noteItems/proj-1/notes/${noteId}`)
        .set({
            ...{ title: title.toLowerCase(), extendedTitle: title, preview: text.slice(0, 100), creatorId: 'user-1' },
            ...{
                userId: 'user-1',
                isPrivate: false,
                isPublicFor: [0, 'user-1', 'user-2'],
                readerIds: [0, 'user-1', 'user-2'],
            },
            ...{ followersIds: ['user-1'], isVisibleInFollowedFor: ['user-1'], hasStar: '#FFFFFF', created: now },
            ...{ lastEditionDate: now, lastEditorId: 'user-1', views: 0, stickyData: { days: 0, stickyEndDate: 0 } },
            ...{ linkedParentsInContentIds: {}, linkedParentsInTitleIds: {}, parentObject: null, assistantId: '' },
        })
}

async function createMcpClient(uid) {
    const signIn = await fetch(
        `http://127.0.0.1:${PORTS.auth}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: `${uid}@example.test`, password: 'password', returnSecureToken: true }),
        }
    ).then(response => response.json())
    let id = 0
    return async (name, args) => {
        const response = await fetch(`http://127.0.0.1:${PORTS.mcp}/mcpServer`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json, text/event-stream',
                Authorization: `Bearer ${signIn.idToken}`,
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }),
        })
        const raw = await response.text()
        const message = JSON.parse(
            raw.startsWith('{')
                ? raw
                : raw
                      .split('\n')
                      .find(l => l.startsWith('data:'))
                      .slice(5)
        )
        const content = message.result?.content?.[0]?.text
        let parsed
        try {
            parsed = JSON.parse(content)
        } catch (error) {
            parsed = content
        }
        return { ok: !message.error && !message.result?.isError && parsed?.success !== false, parsed, message }
    }
}

// The save of a note, whichever way it takes: the callable, or (before it existed) a direct upload.
const isUpload = request =>
    request.method() === 'POST' &&
    (/\/saveNoteContent$/.test(request.url()) || /\/v0\/b\/.*[?&]name=notesData/.test(request.url()))
const isDownload = request => request.method() === 'GET' && /notesData.*alt=media/.test(request.url())

async function openNote(browser, port, noteId, uid = 'user-1', sameBrowser = null) {
    const context = sameBrowser || (await browser.newContext({ viewport: { width: 1180, height: 720 } }))
    const page = await context.newPage()
    const session = {
        context,
        page,
        downloads: 0,
        uploads: 0,
        navigations: 0,
        errors: [],
        hold: null,
        failSaves: false,
    }
    page.on('framenavigated', frame => frame === page.mainFrame() && session.navigations++)
    page.on('pageerror', error => session.errors.push(error.message))
    if (process.env.HARNESS_DEBUG) page.on('console', m => console.log(`[${uid}] ${m.type()}: ${m.text()}`))
    await page.route('**/*', async route => {
        const request = route.request()
        if (!/^(http|ws):\/\/127\.0\.0\.1:/.test(request.url())) return route.abort()
        const { hold } = session
        if (hold && hold.matches(request)) {
            session.hold = null
            hold.hit()
            await hold.released
        }
        if (session.failSaves && isUpload(request)) return route.abort()
        if (isUpload(request)) session.uploads++
        if (isDownload(request)) session.downloads++
        return route.continue().catch(() => {})
    })
    // Keep the next matching request on the wire until release() is called.
    session.holdNext = matches => {
        const hold = { matches }
        hold.reached = new Promise(resolve => (hold.hit = resolve))
        hold.released = new Promise(resolve => (hold.release = resolve))
        session.hold = hold
        return hold
    }
    session.text = () => page.evaluate(() => window.__text())
    session.shows = text => page.evaluate(value => window.__text().includes(value), text)
    session.typeAt = async (needle, text) => {
        await page.evaluate(value => {
            const walker = document.createTreeWalker(document.querySelector('.ql-editor'), NodeFilter.SHOW_TEXT)
            let node
            while ((node = walker.nextNode())) {
                const index = node.textContent.indexOf(value)
                if (index < 0) continue
                document.querySelector('.ql-editor').focus()
                document.getSelection().collapse(node, index + value.length)
                return
            }
            throw new Error(`not found: ${value}`)
        }, needle)
        await page.waitForTimeout(60)
        await page.keyboard.type(text)
    }
    session.shot = async file => {
        if (!SHOTS) return
        fs.mkdirSync(SHOTS, { recursive: true })
        await page.screenshot({ path: path.join(SHOTS, `${file}.png`) })
    }
    await page.goto(`http://127.0.0.1:${port}/?note=${noteId}&uid=${uid}`)
    const opened = await until(
        () => page.evaluate(() => !!window.__ready && window.__editable() && window.__text().trim().length > 5),
        30000
    )
    if (opened === null) {
        console.error(session.errors.slice(0, 5), await page.evaluate(() => document.body.innerText.slice(0, 500)))
        throw new Error(`note ${noteId} never opened`)
    }
    await page.waitForTimeout(1200) // presence, inner tasks and the Storage comparison settle
    session.navigations = 0
    session.downloads = 0
    session.uploads = 0
    return session
}

async function main() {
    if (!process.argv.includes('--no-build')) build()
    let playwright
    try {
        playwright = require('playwright')
    } catch (error) {
        playwright = require(path.join(process.env.PLAYWRIGHT_HOME || '/home/user/repro', 'node_modules', 'playwright'))
    }
    await start(
        path.join(ROOT, 'node_modules', '.bin', 'firebase'),
        [
            'emulators:start',
            '--config',
            'firebase.local.json',
            '--project',
            PROJECT,
            '--only',
            'auth,firestore,storage',
        ],
        { ready: /All emulators ready/, log: 'emulators.log' }
    )
    await start(process.execPath, [path.join(__dirname, 'mcpServer.js')], {
        env: {
            PORT: String(PORTS.mcp),
            FUNCTIONS_EMULATOR: 'true',
            AT3341_NO_PRECONDITION: process.env.AT3341_NO_PRECONDITION || '',
        },
        ready: /MCP_READY/,
        log: 'mcp.log',
    })
    await start(process.execPath, [path.join(ROOT, 'node_modules', 'y-websocket', 'bin', 'server.js')], {
        env: { PORT: String(PORTS.collab), HOST: '127.0.0.1' },
        ready: /running at/,
        log: 'collab.log',
    })
    admin.initializeApp({ projectId: PROJECT })
    await seed()
    const server = await serve()
    const browser = await playwright.chromium.launch()
    const mcp = await createMcpClient('user-1')
    const helpers = {
        ...{ check, until, wait, mcp, seedNote, storedText, noteDocument, isUpload, isDownload, controlServer },
        openNote: (noteId, uid, sameBrowser) => openNote(browser, server.address().port, noteId, uid, sameBrowser),
    }
    for (const [name, scenario] of Object.entries(require('./scenarios'))) {
        if (ONLY && !name.includes(ONLY)) continue
        console.log(`\n${name}`)
        try {
            await scenario(helpers)
        } catch (error) {
            check(`${name}: completed`, false, error.message)
        }
    }
    await browser.close()
    server.close()
    const failed = results.filter(result => !result.ok).length
    console.log(`\n${results.length - failed}/${results.length} checks passed`)
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify(results, null, 2))
    return failed ? 1 : 0
}

const stop = () =>
    children.forEach(child => {
        try {
            process.kill(-child.pid, 'SIGTERM')
        } catch (error) {
            // Already gone.
        }
    })

fs.mkdirSync(BUILD_DIR, { recursive: true })
process.on('exit', stop)
main()
    .catch(error => {
        console.error(error)
        return 1
    })
    .then(async code => {
        stop()
        await wait(1500)
        process.exit(code)
    })
