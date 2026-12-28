/**
 * AT-3380 browser-level check: clearing the last unread message of the Chats list opens the home the
 * "Home opens" setting names.
 *
 * The REAL AnnaShell, home bridge, last-unread redirect and redux actions through the anna-workspace
 * harness (synthetic account and transport), with small stand-ins for the Chats and Tasks screens, in
 * Chromium on a desktop (1440px) and a phone (390px):
 * - `assistant` and an account without a mode: the assistant alone, from Alldone and from Both;
 * - `app`: the task list visited last with its toggle, from Alldone and from Both (which closes);
 * - with a message left in another project of All Projects nothing moves; a single project counts alone;
 * - a clear that arrives after the person opened the assistant leaves them there.
 * Every request that leaves the local server is aborted. Screenshots go to the given directory.
 *
 * Usage: node browser-tests/at3380/run.js [screenshotDir] [--skip-build]   (see browser-tests/README.md)
 */
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '../..')
const BUILD = path.join(__dirname, '.build')
const args = process.argv.slice(2)
const shotsArg = args.find(arg => !arg.startsWith('--'))
const SHOTS = shotsArg ? path.resolve(shotsArg) : BUILD

const loadPlaywright = () => {
    try {
        return require('playwright')
    } catch {
        return require(path.join(process.env.PLAYWRIGHT_HOME || '/home/user/repro', 'node_modules', 'playwright'))
    }
}

if (!args.includes('--skip-build'))
    execFileSync(
        path.join(ROOT, 'web-bundler/node_modules/.bin/webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests/webpack.harness.js'),
            '--mode',
            'development',
            '--no-cache',
            '--env',
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD}`,
            '--env',
            `harnessSetup=${path.join(ROOT, 'browser-tests/anna-workspace/webpack.setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.mkdirSync(SHOTS, { recursive: true })
fs.writeFileSync(
    path.join(BUILD, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8"><title>AT-3380 | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>'
)
const server = http.createServer((req, res) => {
    const name = req.url.split('?')[0]
    const file = path.join(BUILD, name.includes('.') ? name : 'index.html')
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.setHeader(
        'Content-Type',
        file.endsWith('.html') ? 'text/html' : file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript'
    )
    res.end(fs.readFileSync(file))
})

const DEVICES = {
    desktop: { viewport: { width: 1440, height: 900 } },
    phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
}
const view = page =>
    page.evaluate(() => {
        const { classList } = document.querySelector('.anna-shell')
        if (classList.contains('anna-fullscreen')) return 'alldone'
        // `anna-mobile-chat` only says something on a phone: on a desktop Both can carry it too.
        const phoneChat = window.innerWidth <= 760 && classList.contains('anna-mobile-chat')
        return classList.contains('anna-one-card') || phoneChat ? 'chat' : 'split'
    })

async function main() {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    const browser = await loadPlaywright().chromium.launch()

    const scenario = async (device, name, { homeMode, layout = 'alldone', from, chatsIndex, slow }, run) => {
        const context = await browser.newContext(DEVICES[device])
        await context.route('**/*', route =>
            route.request().url().startsWith(origin) || /^(data|blob):/.test(route.request().url())
                ? route.continue()
                : route.abort()
        )
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', error => errors.push(error.message))
        page.on('console', message => {
            if (message.type() === 'error' && /flushSync|Maximum update/.test(message.text()))
                errors.push(message.text())
        })
        // A resource path, so the view of this step is not the app start's (AT-3356).
        await page.goto(`${origin}/projects/chats/all?homeMode=${homeMode}${slow ? '&slow' : ''}`)
        await page.locator('.anna-shell').waitFor()
        await page.evaluate(
            ([list, index, next]) => {
                window.__fixture.openChatsFrom(list, index)
                window.__fixture.setLayout(next)
            },
            [from, chatsIndex, layout]
        )
        await page.waitForTimeout(400)
        const label = `${device}: ${name}`
        await run({
            page,
            label,
            read: async id => {
                await page.getByTestId(`read-${id}`).click()
                await page.waitForTimeout(400)
            },
            expectView: async (expected, step) => assert.equal(await view(page), expected, `${label}: ${step}`),
            expectTitle: async title =>
                assert.equal(await page.locator('[data-testid] > h1').innerText(), title, `${label}: screen`),
            shot: file => page.screenshot({ path: path.join(SHOTS, `${device}-${file}.png`) }),
        })
        assert.deepEqual(errors, [], `${label}: page errors`)
        await context.close()
        console.log(`PASS ${label}`)
    }

    try {
        for (const device of Object.keys(DEVICES)) {
            const layouts = device === 'desktop' ? ['alldone', 'split'] : ['alldone']
            for (const layout of layouts) {
                for (const homeMode of ['assistant', '']) {
                    const name = `${homeMode || 'no mode'} from ${layout}`
                    await scenario(device, name, { homeMode, layout }, async t => {
                        if (homeMode && layout === 'alldone') await t.shot('1-before')
                        await t.read('p1')
                        await t.expectView(layout, 'stays while Family is unread')
                        await t.expectTitle('Chats · All Projects')
                        if (homeMode && layout === 'alldone') await t.shot('2-one-left')
                        await t.read('p2')
                        await t.expectView('chat', 'opens the assistant alone')
                        if (homeMode && layout === 'alldone') await t.shot('3-assistant')
                    })
                }
                await scenario(
                    device,
                    `app from ${layout}`,
                    { homeMode: 'app', layout, from: { index: 0, section: 'Workflow' } },
                    async t => {
                        if (layout === 'split') await t.shot('4-both-before')
                        await t.read('p1')
                        await t.expectView(layout, 'stays while Family is unread')
                        await t.expectTitle('Chats · All Projects')
                        await t.read('p2')
                        await t.expectView('alldone', 'shows Alldone alone')
                        await t.expectTitle('Tasks · Launch')
                        assert.equal(await t.page.getByTestId('tasks').getByText('Workflow').count(), 1)
                        await t.shot(layout === 'split' ? '5-app-from-both' : '5-app')
                    }
                )
            }
            await scenario(device, 'one project', { homeMode: 'assistant', chatsIndex: 0 }, async t => {
                await t.read('p1')
                await t.expectView('chat', 'opens the assistant although Family is unread')
            })
            await scenario(
                device,
                'late clear',
                { homeMode: 'app', chatsIndex: 0, from: { index: 1 }, slow: true },
                async t => {
                    await t.read('p1')
                    await t.expectView('alldone', 'nothing cleared yet')
                    await t.page.getByTestId('top-bar-assistant-mode').click()
                    await t.expectView('chat', 'the person opened the assistant')
                    await t.page.evaluate(() => window.__fixture.finishSlowClear())
                    await t.page.waitForTimeout(400)
                    await t.expectView('chat', 'and stays there')
                }
            )
        }
    } finally {
        await browser.close()
        server.close()
    }
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
