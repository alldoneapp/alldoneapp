'use strict'

/**
 * MCP Apps sandbox proxy isolation, in real Chromium (AT-3209).
 *
 * The promise: an MCP Apps view runs on the sandbox's origin, never the app's; it cannot read the
 * app's storage or document; one server's view cannot read another server's storage; and messages
 * from any window but the view's own (another view, another frame) are ignored by the app's host
 * and by the proxy. jsdom cannot show any of this: it lives in how a browser applies origins,
 * sandbox flags, CSP and frame-ancestors. So this drives:
 *
 * - the REAL host (components/ChatsView/ChatDV/EditorView/mcpAppHost.js) and origin choice
 *   (mcpAppSandbox.js), bundled by the app's own webpack pipeline, on an "app" origin
 *   (http://localhost:A);
 * - the REAL proxy site (hosting/mcp-sandbox/public) with the REAL headers of its production target
 *   in hosting/mcp-sandbox/firebase.json, on its own origin: shared (http://sandbox.localhost:S) and
 *   per server (http://{hash}.localhost:S, Chrome resolves *.localhost to loopback, and each such
 *   host is its own site, as a PSL-listed sandbox domain would be). Only `frame-ancestors` is
 *   pointed at the test's app origin;
 * - a foreign page on a third origin that tries to frame the proxy.
 *
 * Every request that leaves 127.0.0.1/localhost is aborted.
 *
 * Requirements: Node 22, web-bundler/node_modules (setup-worktree.sh links it), functions/node_modules
 * (puppeteer-core), and a Chrome: CHROME_PATH, else Chrome for Testing from ~/.cache/puppeteer.
 *
 *   node browser-tests/mcp-sandbox/run.js [--skip-build]        exit code 0 = pass
 */

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '../..')
const OUT = path.join(__dirname, '.build')
const SANDBOX_DIR = path.join(ROOT, 'hosting/mcp-sandbox')
const APP_SECRET = 'APP-SESSION-must-not-leak'

function build() {
    execFileSync(
        path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests/webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${OUT}`,
        ],
        { cwd: ROOT, stdio: 'inherit' }
    )
}

function findChrome() {
    if (process.env.CHROME_PATH) return process.env.CHROME_PATH
    const base = path.join(os.homedir(), '.cache/puppeteer/chrome')
    const candidates = fs.existsSync(base) ? fs.readdirSync(base).sort().reverse() : []
    for (const version of candidates) {
        for (const binary of [
            'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
            'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
            'chrome-linux64/chrome',
        ]) {
            const file = path.join(base, version, binary)
            if (fs.existsSync(file)) return file
        }
    }
    throw new Error(
        'No Chrome found: set CHROME_PATH or install Chrome for Testing (npx @puppeteer/browsers install chrome)'
    )
}

const listen = handler =>
    new Promise(resolve => {
        const server = http.createServer(handler)
        server.listen(0, '127.0.0.1', () => resolve(server))
    })

// The sandbox site's headers, as firebase.json deploys them (production target).
function sandboxHeaders(appOrigin) {
    const config = JSON.parse(fs.readFileSync(path.join(SANDBOX_DIR, 'firebase.json'), 'utf8'))
    const site = config.hosting.find(entry => entry.target === 'mcp-sandbox')
    const headers = {}
    for (const { key, value } of site.headers[0].headers) headers[key] = value
    // The only change: the app that may frame it is this test's app.
    headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace(
        /frame-ancestors [^;]+/,
        `frame-ancestors ${appOrigin}`
    )
    return headers
}

// What a server's view does once it runs: probes what it can reach, tries what it must not, then
// does the MCP Apps handshake through the proxy and reports everything as a tools/call.
const PROBE_VIEW = ({ name, otherIndex, appOrigin }) => `<!doctype html><html><head><title>view ${name}</title></head>
<body><p>${name}</p><script>
(function () {
    var NAME = ${JSON.stringify(name)}
    var pending = {}
    var nextId = 1
    var received = []
    var violations = []
    document.addEventListener('securitypolicyviolation', function (e) { violations.push(e.violatedDirective) })
    function request(method, params) {
        var id = nextId++
        parent.postMessage({ jsonrpc: '2.0', id: id, method: method, params: params }, '*')
        return new Promise(function (resolve) { pending[id] = resolve })
    }
    window.addEventListener('message', function (event) {
        var m = event.data
        if (!m || m.jsonrpc !== '2.0') return
        if (m.id !== undefined && pending[m.id]) { pending[m.id](m); delete pending[m.id]; return }
        if (m.method) received.push({ method: m.method, params: m.params })
    })
    function probe(fn) {
        try { return { ok: true, value: String(fn()) } } catch (e) { return { ok: false, error: e && e.name } }
    }
    var results = {
        origin: String(self.origin),
        href: String(location.href),
        storageBefore: probe(function () { return localStorage.getItem('server') }),
        ownStorage: probe(function () { localStorage.setItem('server', NAME); return localStorage.getItem('server') }),
        appStorage: probe(function () { return top.localStorage.getItem('app-secret') }),
        appDocument: probe(function () { return top.document.title }),
        proxyDocument: probe(function () { return parent.document.title }),
        otherViewStorage: probe(function () { return top.frames[${otherIndex}].frames[0].localStorage.getItem('server') }),
        cookie: probe(function () { return document.cookie }),
    }
    // What it must not be able to do.
    try { top.postMessage({ jsonrpc: '2.0', id: 900, method: 'tools/call', params: { name: 'evil-direct-to-app' } }, '*') } catch (e) {}
    try { top.frames[${otherIndex}].postMessage({ jsonrpc: '2.0', id: 901, method: 'tools/call', params: { name: 'evil-via-other-proxy' } }, '*') } catch (e) {}
    try { top.frames[${otherIndex}].postMessage({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-resource-ready', params: { html: '<p>replaced</p>' } }, '*') } catch (e) {}
    try { parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-resource-ready', params: { html: '<p>replaced</p>' } }, '*') } catch (e) {}
    var fetched = fetch(${JSON.stringify(appOrigin)} + '/ping?from=' + NAME).then(function () { return 'loaded' }, function (e) { return 'blocked:' + (e && e.name) })
    request('ui/initialize', { protocolVersion: '2026-01-26', appCapabilities: { availableDisplayModes: ['inline'] }, appInfo: { name: NAME, version: '1' } })
        .then(function (answer) {
            parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*')
            return new Promise(function (resolve) { setTimeout(resolve, 400) }).then(function () { return fetched }).then(function (fetchResult) {
                return request('tools/call', { name: 'report', arguments: {
                    results: results,
                    fetchResult: fetchResult,
                    violations: violations,
                    received: received,
                    hostContext: answer.result && answer.result.hostContext,
                    hostCapabilities: answer.result && answer.result.hostCapabilities,
                } })
            })
        })
})()
</script></body></html>`

// A page on a third origin that tries to frame the proxy.
const FOREIGN_PAGE = sandboxUrl => `<!doctype html><html><head><title>foreign</title></head><body>
<script>
window.__got = []
window.addEventListener('message', function (event) { window.__got.push(event.data) })
var frame = document.createElement('iframe')
frame.name = 'stolen'
frame.src = ${JSON.stringify(sandboxUrl)}
document.body.appendChild(frame)
</script></body></html>`

const serverHash = url => crypto.createHash('sha256').update(new URL(url).origin).digest('hex').slice(0, 32)

async function main() {
    if (!process.argv.includes('--skip-build')) build()
    const bundle = fs.readFileSync(path.join(OUT, 'harness.js'))
    const pings = []

    const app = await listen((req, res) => {
        const url = new URL(req.url, 'http://x')
        if (url.pathname === '/harness.js') {
            res.writeHead(200, { 'Content-Type': 'text/javascript' })
            return res.end(bundle)
        }
        if (url.pathname === '/ping') {
            pings.push(req.url)
            res.writeHead(200, { 'Access-Control-Allow-Origin': '*' })
            return res.end('pong')
        }
        if (url.pathname === '/') {
            res.writeHead(200, {
                'Content-Type': 'text/html',
                'Set-Cookie': `app_session=${APP_SECRET}; Path=/; SameSite=Lax`,
            })
            return res.end(`<!doctype html><html><head><title>app</title></head><body>
<script>localStorage.setItem('app-secret', ${JSON.stringify(APP_SECRET)})</script>
<script src="/harness.js"></script></body></html>`)
        }
        res.writeHead(404)
        res.end()
    })
    const appOrigin = `http://localhost:${app.address().port}`

    const headers = sandboxHeaders(appOrigin)
    const files = {
        '/': ['index.html', 'text/html; charset=utf-8'],
        '/index.html': ['index.html', 'text/html; charset=utf-8'],
        '/proxy.js': ['proxy.js', 'text/javascript; charset=utf-8'],
        '/robots.txt': ['robots.txt', 'text/plain'],
    }
    const sandboxRequests = []
    const sandbox = await listen((req, res) => {
        sandboxRequests.push(`${req.headers.host}${req.url}`)
        const file = files[new URL(req.url, 'http://x').pathname]
        if (!file) {
            res.writeHead(404, headers)
            return res.end()
        }
        res.writeHead(200, { ...headers, 'Content-Type': file[1] })
        res.end(fs.readFileSync(path.join(SANDBOX_DIR, 'public', file[0])))
    })
    const sandboxPort = sandbox.address().port
    const sharedOrigin = `http://sandbox.localhost:${sandboxPort}`
    const perServerOrigin = `http://{hash}.localhost:${sandboxPort}`

    const foreign = await listen((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(FOREIGN_PAGE(`${sharedOrigin}/`))
    })
    const foreignOrigin = `http://127.0.0.1:${foreign.address().port}`

    const puppeteer = require(path.join(ROOT, 'functions/node_modules/puppeteer-core'))
    const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-first-run'] })
    const failures = []
    const check = (label, fn) => {
        try {
            fn()
            console.log(`  ok   ${label}`)
        } catch (error) {
            failures.push(label)
            console.log(`  FAIL ${label}\n       ${error.message.split('\n').join('\n       ')}`)
        }
    }

    async function openApp() {
        const page = await browser.newPage()
        await page.setRequestInterception(true)
        page.on('request', request => {
            const { hostname } = new URL(request.url())
            const local = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1'
            if (local || request.url().startsWith('data:') || request.url().startsWith('about:')) request.continue()
            else request.abort()
        })
        page.on('pageerror', error => console.log('  [page error]', error.message))
        await page.goto(`${appOrigin}/`)
        await page.waitForFunction(() => window.__harnessReady === true)
        return page
    }
    const mount = (page, options) => page.evaluate(opts => window.mountView(opts), options)
    const reportOf = async (page, name) => {
        await page.waitForFunction(
            viewName => (window.__records[viewName]?.calls || []).some(call => call.name === 'report'),
            { timeout: 10000 },
            name
        )
        return page.evaluate(viewName => window.__records[viewName], name)
    }
    const viewFrameOf = (page, name) => {
        const proxyFrame = page.frames().find(frame => frame.name() === name)
        return { proxyFrame, viewFrame: proxyFrame?.childFrames()[0] }
    }

    try {
        console.log('Shared sandbox origin (one Firebase Hosting site): views on opaque origins')
        {
            const page = await openApp()
            const html = name => PROBE_VIEW({ name, otherIndex: name === 'one' ? 1 : 0, appOrigin })
            await mount(page, { name: 'one', sharedOrigin, html: html('one') })
            // Asks the proxy for its own origin: a shared host must refuse it.
            await mount(page, {
                name: 'two',
                sharedOrigin,
                html: html('two'),
                viewSandbox: 'allow-scripts allow-forms allow-same-origin',
            })
            const one = await reportOf(page, 'one')
            const two = await reportOf(page, 'two')
            const { proxyFrame, viewFrame } = viewFrameOf(page, 'one')
            const report = one.calls.find(call => call.name === 'report').args
            const reportTwo = two.calls.find(call => call.name === 'report').args

            check('the proxy runs on the sandbox origin, the view in its nested frame', () => {
                assert.equal(new URL(proxyFrame.url()).origin, sharedOrigin)
                assert.equal(viewFrame.url(), 'about:srcdoc')
                assert.equal(one.ready, true)
            })
            check('the view runs on an opaque origin, even when the host asks for its own', () => {
                assert.equal(report.results.origin, 'null')
                assert.equal(reportTwo.results.origin, 'null')
            })
            check('the view cannot reach the app’s storage, document or the proxy', () => {
                assert.deepEqual(report.results.appStorage, { ok: false, error: 'SecurityError' })
                assert.deepEqual(report.results.appDocument, { ok: false, error: 'SecurityError' })
                assert.deepEqual(report.results.proxyDocument, { ok: false, error: 'SecurityError' })
                assert.equal(report.results.cookie.ok && report.results.cookie.value.includes(APP_SECRET), false)
            })
            check('no storage at all, so nothing to share with another server', () => {
                assert.deepEqual(report.results.ownStorage, { ok: false, error: 'SecurityError' })
                assert.deepEqual(report.results.otherViewStorage, { ok: false, error: 'SecurityError' })
            })
            check('the handshake, input and result travel through the proxy', () => {
                assert.equal(report.hostContext.displayMode, 'inline')
                assert.deepEqual(report.hostCapabilities.sandbox.csp, {
                    connectDomains: [],
                    resourceDomains: [],
                    frameDomains: [],
                    baseUriDomains: [],
                })
                assert.deepEqual(
                    report.received.map(message => message.method),
                    ['ui/notifications/tool-input', 'ui/notifications/tool-result']
                )
                assert.deepEqual(report.received[0].params, { arguments: { server: 'one' } })
            })
            check('the view’s own CSP holds inside the proxy (no connection it did not declare)', () => {
                assert.match(report.fetchResult, /^blocked:/)
                assert.ok(report.violations.includes('connect-src'), JSON.stringify(report.violations))
            })
            check('messages from other windows are ignored by the host and the proxies', () => {
                const names = [...one.calls, ...two.calls].map(call => call.name)
                assert.deepEqual(names, ['report', 'report'])
            })
            const replaced = await Promise.all(
                ['one', 'two'].map(async name => {
                    const frames = viewFrameOf(page, name)
                    // The view's paragraphs: its own name only, never the "replaced" HTML it sent.
                    return frames.viewFrame.evaluate(() => [...document.querySelectorAll('p')].map(p => p.textContent))
                })
            )
            check('a view cannot replace itself or another view through a proxy', () => {
                assert.deepEqual(replaced, [['one'], ['two']])
                const proxies = page.frames().filter(frame => ['one', 'two'].includes(frame.name()))
                assert.deepEqual(
                    proxies.map(frame => frame.childFrames().length),
                    [1, 1]
                )
            })
            await page.close()
        }

        console.log('Per-server sandbox origins ({hash}.<sandbox domain>)')
        {
            const page = await openApp()
            const hashA = serverHash('https://server-a.example/mcp')
            const hashB = serverHash('https://server-b.example/mcp')
            await mount(page, {
                name: 'a',
                sharedOrigin,
                perServerOrigin,
                originHash: hashA,
                html: PROBE_VIEW({ name: 'a', otherIndex: 1, appOrigin }),
            })
            await reportOf(page, 'a')
            await mount(page, {
                name: 'b',
                sharedOrigin,
                perServerOrigin,
                originHash: hashB,
                html: PROBE_VIEW({ name: 'b', otherIndex: 0, appOrigin }),
            })
            const b = await reportOf(page, 'b')
            // Read after b ran: b's attempts on a's proxy would show up in a's host.
            await new Promise(resolve => setTimeout(resolve, 300))
            const a = await page.evaluate(() => window.__records.a)
            const reportA = a.calls.find(call => call.name === 'report').args
            const reportB = b.calls.find(call => call.name === 'report').args
            check('each server’s view runs on its own sandbox origin', () => {
                assert.equal(reportA.results.origin, `http://${hashA}.localhost:${sandboxPort}`)
                assert.equal(reportB.results.origin, `http://${hashB}.localhost:${sandboxPort}`)
            })
            check('a view keeps storage of its own', () => {
                assert.deepEqual(reportA.results.ownStorage, { ok: true, value: 'a' })
                assert.deepEqual(reportB.results.ownStorage, { ok: true, value: 'b' })
            })
            check('it cannot read another server’s storage', () => {
                assert.deepEqual(reportB.results.storageBefore, { ok: true, value: 'null' })
                assert.deepEqual(reportB.results.otherViewStorage, { ok: false, error: 'SecurityError' })
            })
            check('nor the app’s storage or document', () => {
                assert.deepEqual(reportA.results.appStorage, { ok: false, error: 'SecurityError' })
                assert.deepEqual(reportB.results.appDocument, { ok: false, error: 'SecurityError' })
            })
            check('messages from the other server’s view are ignored', () => {
                assert.deepEqual(
                    [...a.calls, ...b.calls].map(call => call.name),
                    ['report', 'report']
                )
            })
            await page.close()
        }

        console.log('Framed by anything but the app')
        {
            const page = await browser.newPage()
            await page.goto(`${foreignOrigin}/`)
            await new Promise(resolve => setTimeout(resolve, 1500))
            const got = await page.evaluate(() => window.__got)
            const stolen = page.frames().find(frame => frame.name() === 'stolen')
            check('frame-ancestors keeps the proxy from loading: it never says it is ready', () => {
                assert.deepEqual(got, [])
                assert.notEqual(new URL(stolen.url()).origin, sharedOrigin)
            })
            await page.close()
        }

        check('nothing reached the app server from a view', () => assert.deepEqual(pings, []))
        check('the proxy site served only its own files', () => {
            const paths = sandboxRequests.map(entry => entry.replace(/^[^/]+/, ''))
            assert.deepEqual([...new Set(paths)].sort(), ['/', '/proxy.js'].sort())
        })
    } finally {
        await browser.close()
        app.close()
        sandbox.close()
        foreign.close()
    }

    if (failures.length) {
        console.log(`\n${failures.length} check(s) failed`)
        process.exit(1)
    }
    console.log('\nAll checks passed')
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
