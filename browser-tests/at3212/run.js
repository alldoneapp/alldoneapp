// AT-3212: "Nachfass-Erinnerung öffnen" under the "… hat geantwortet. Die Nachfass-Erinnerung für
// diese E-Mail ist erledigt." comment, in the real comment popover and the real chat thread renderer.
// Checks: the link sits directly under exactly that comment and opens the reminder task's
// Properties tab (also when the task is done); no link for an older comment without a reference, a
// deleted task, an ambiguous reference, a denied read, or a project member who may not see the
// private reminder. Screenshots go to SCREENSHOT_DIR (default .build/screenshots).
// PLAYWRIGHT_MODULE may point to an external install; no app dependency changes.
const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('node:assert/strict')
const { execFileSync } = require('child_process')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const root = path.resolve(__dirname, '../..')
const output = path.join(__dirname, '.build')
const shots = process.env.SCREENSHOT_DIR || path.join(output, 'screenshots')

const SCENES = [
    {
        name: 'popover-sm496-dark',
        query: 'scene=popover-sm496&mode=dark',
        links: ['Carsten Leminsky'],
        opens: 'sm-496',
    },
    { name: 'popover-sm496-light', query: 'scene=popover-sm496&mode=light', links: ['Carsten Leminsky'] },
    {
        name: 'popover-cases-owner',
        query: 'scene=popover-cases&mode=dark',
        links: ['Anna Smith'],
        opens: 'emailFollowUp_abc',
    },
    { name: 'popover-cases-teammate', query: 'scene=popover-cases&mode=dark&viewer=teammate', links: [] },
    {
        name: 'thread-light',
        query: 'scene=thread&mode=light',
        links: ['Carsten Leminsky'],
        opens: 'sm-496',
        thread: true,
    },
    { name: 'thread-dark', query: 'scene=thread&mode=dark', links: ['Carsten Leminsky'], thread: true },
]

async function main() {
    if (!process.argv.includes('--skip-build'))
        execFileSync(
            path.join(root, 'web-bundler/node_modules/.bin/webpack'),
            [
                '--config',
                path.join(root, 'browser-tests/webpack.harness.js'),
                '--mode',
                'development',
                '--env',
                `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
                '--env',
                `harnessSetup=${path.join(__dirname, 'setup.js')}`,
                '--env',
                `harnessOut=${output}`,
            ],
            { cwd: root, stdio: 'inherit' }
        )
    const server = http.createServer((req, res) => {
        if (req.url.startsWith('/harness.js')) {
            res.setHeader('Content-Type', 'application/javascript')
            res.end(fs.readFileSync(path.join(output, 'harness.js')))
        } else if (req.url.startsWith('/fonts/'))
            res.end(fs.readFileSync(path.join(output, 'fonts', path.basename(req.url))))
        else if (
            /\.(ttf|png|svg|woff2?)$/.test(req.url.split('?')[0]) &&
            fs.existsSync(path.join(output, path.basename(req.url.split('?')[0])))
        )
            res.end(fs.readFileSync(path.join(output, path.basename(req.url.split('?')[0]))))
        else
            res.end(
                '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script defer src="/harness.js"></script>'
            )
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    fs.mkdirSync(shots, { recursive: true })
    let browser
    let failures = 0
    try {
        browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
        for (const scene of SCENES) {
            const page = await browser.newPage({ viewport: { width: 520, height: 640 } })
            const errors = []
            page.on('pageerror', error => errors.push(error.message))
            await page.goto(`http://127.0.0.1:${server.address().port}/?${scene.query}`)
            await page.waitForFunction(() => window.harnessReady)
            await page.evaluate(() => document.fonts.ready)
            await page.waitForTimeout(400)
            const result = await page.evaluate(() => {
                const links = [...document.querySelectorAll('[data-testid="email-follow-up-reminder-link"]')]
                return links.map(link => {
                    // The comment the link belongs to: the nearest comment content (popover) or the
                    // thread message around it.
                    const container =
                        link.closest('[data-testid="feed-comment-content"]') ||
                        document.getElementById('thread-message')
                    const text = container.innerText
                    const textNodes = [...container.querySelectorAll('div[dir="auto"]')].filter(node =>
                        node.innerText.includes('hat geantwortet')
                    )
                    const textBox = textNodes.length ? textNodes[textNodes.length - 1].getBoundingClientRect() : null
                    const box = link.getBoundingClientRect()
                    return {
                        // The label's own text node (the icon is a glyph of the icon font next to it).
                        label: [...link.querySelectorAll('div[dir="auto"]')].pop()?.innerText.trim(),
                        role: link.getAttribute('role'),
                        commentText: text,
                        below: textBox ? box.top >= textBox.bottom - 0.5 && box.top - textBox.bottom < 24 : false,
                    }
                })
            })
            await page.screenshot({ path: path.join(shots, `${scene.name}.png`), fullPage: true })
            const check = (ok, message) => {
                if (!ok) failures++
                console.log(`${ok ? 'ok  ' : 'FAIL'} [${scene.name}] ${message}`)
            }
            check(result.length === scene.links.length, `${scene.links.length} link(s) shown (found ${result.length})`)
            for (const [index, who] of scene.links.entries()) {
                const link = result[index]
                check(
                    link && link.commentText.includes(`${who} hat geantwortet`),
                    `link belongs to "${who} hat geantwortet…"`
                )
                check(link && link.label === 'Nachfass-Erinnerung öffnen', `label "${link && link.label}"`)
                check(link && link.below, 'link sits directly beneath the comment text')
                check(link && link.role === 'link', 'exposed as a link')
            }
            if (scene.opens) {
                await page.click('[data-testid="email-follow-up-reminder-link"]')
                const nav = await page.evaluate(() => ({
                    navigatedTo: window.navigatedTo || [],
                    mainTab: window.mainTabLinkCalls || [],
                    closed: window.popoverClosed,
                }))
                check(
                    JSON.stringify(nav.navigatedTo) ===
                        JSON.stringify([`/projects/steercom/tasks/${scene.opens}/properties`]),
                    `opens the Properties tab of ${scene.opens} ${JSON.stringify(nav.navigatedTo)}`
                )
                check(
                    JSON.stringify(nav.mainTab) === JSON.stringify([['steercom', scene.opens, 'tasks']]),
                    'through getDvMainTabLink(projectId, taskId, "tasks")'
                )
                if (!scene.thread) check(nav.closed === 1, 'the popover closes')
            }
            check(errors.length === 0, `no page errors ${JSON.stringify(errors)}`)
            await page.close()
        }
    } finally {
        if (browser) await browser.close()
        server.close()
    }
    assert.equal(failures, 0, `${failures} check(s) failed`)
}
main().catch(error => {
    console.error(error)
    process.exit(1)
})
