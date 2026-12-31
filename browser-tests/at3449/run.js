/**
 * AT-3449 browser-level test: the colours of a list continue into a side inset (the iPhone Duo's
 * status-bar column) and move with the list in every frame, not after it has stopped.
 *
 * Every screenshot is compared row by row: the pixel just inside the list and two in the inset have one
 * colour, standing still and while scrolling. Also: nothing in the list is laid out differently,
 * the page does not scroll sideways, a list without colours stays untouched, a list that changes takes
 * its colours along in the same frame, and a sheet over the list is continued too.
 *
 * Simulated: pixel values stand in for env(safe-area-inset-*). The same comparison was run once on a
 * screen recording of the iPhone Duo simulator (WebKit) with the page's JavaScript blocked, see docs/claude/web-shell-and-popups.md.
 *
 * Requirements: as at3336. Usage:
 *   node browser-tests/at3449/run.js            (Chromium)
 *   node browser-tests/at3449/run.js --webkit
 */
const assert = require('assert/strict')
const path = require('path')
const http = require('http')
const fs = require('fs')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(__dirname, '.build')
const WEBKIT = process.argv.includes('--webkit')

const CASES = [
    { name: 'duo-outer', width: 466, height: 678, right: 84 },
    { name: 'duo-turned-left', width: 678, height: 466, left: 84 },
    { name: 'iphone-landscape', width: 844, height: 390, left: 47, right: 47 },
]

const page = ({ left, right }) => {
    const template = fs.readFileSync(path.join(ROOT, 'web-bundler', 'index.html'), 'utf8')
    const css = [...template.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(match => match[1]).join('\n')
    return `<!doctype html><html><head><meta charset="utf-8"><style>${css
        .replace(/env\(safe-area-inset-right[^)]*\)/g, `${right}px`)
        .replace(/env\(safe-area-inset-left[^)]*\)/g, `${left}px`)}
        .clip { overflow: hidden; display: flex; flex-direction: column; flex: 1; width: 100%; min-width: 0; min-height: 0; position: relative; }
        #root { min-width: 0; }
        [data-inset-paint='skip'] { opacity: 0; }
        </style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>`
}

function build() {
    execFileSync(
        path.join(ROOT, 'web-bundler', 'node_modules', '.bin', 'webpack'),
        [
            '--config',
            path.join(ROOT, 'browser-tests', 'webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${path.join(__dirname, 'harness.entry.js')}`,
            '--env',
            `harnessOut=${BUILD_DIR}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
}

function serve() {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost')
        if (url.pathname === '/') {
            const read = key => Number(url.searchParams.get(key) || 0)
            res.writeHead(200, { 'Content-Type': 'text/html' })
            return res.end(page({ left: read('left'), right: read('right') }))
        }
        // The probe in utils/safeAreaInsets.js reads env() from the script, so it is replaced there as well.
        const file = path.join(BUILD_DIR, url.pathname)
        if (!file.startsWith(BUILD_DIR) || !fs.existsSync(file)) return res.writeHead(404).end()
        const insets = new URL(req.headers.referer || 'http://localhost/').searchParams
        let body = fs.readFileSync(file)
        if (file.endsWith('harness.js')) {
            body = body
                .toString()
                .replace(/env\(safe-area-inset-right,\s*0px\)/g, `${insets.get('right') || 0}px`)
                .replace(/env\(safe-area-inset-left,\s*0px\)/g, `${insets.get('left') || 0}px`)
        }
        res.writeHead(200, { 'Cache-Control': 'no-store' })
        return res.end(body)
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)))
}

function requirePlaywright() {
    try {
        return require('playwright')
    } catch (error) {
        return require(path.join(process.env.PLAYWRIGHT_HOME || '/home/user/repro', 'node_modules', 'playwright'))
    }
}

const readLayout = () => {
    const scroller = document.querySelector('#list').firstElementChild
    const content = scroller.firstElementChild.getBoundingClientRect()
    return {
        content: [content.left, content.right, content.height],
        scroller: [scroller.getBoundingClientRect().left, scroller.getBoundingClientRect().right],
        scrollHeight: scroller.scrollHeight,
        layers: document.querySelectorAll('[data-inset-layer]').length,
        marks: document.querySelectorAll(
            '[data-inset-scroller-left], [data-inset-scroller-right], [data-inset-through]'
        ).length,
        sideways: [
            document.documentElement.scrollWidth - window.innerWidth,
            scroller.scrollWidth - scroller.clientWidth,
        ],
    }
}

async function run() {
    build()
    const { chromium, webkit } = requirePlaywright()
    const server = await serve()
    const origin = `http://127.0.0.1:${server.address().port}/`
    const browser = await (WEBKIT ? webkit : chromium).launch()
    const eye = await browser.newPage()
    const failures = []
    const check = (label, test) => {
        try {
            test()
            console.log(`ok   ${label}`)
        } catch (error) {
            failures.push(label)
            console.log(`FAIL ${label}\n     ${error.message.split('\n').slice(0, 6).join('\n     ')}`)
        }
    }

    // How many pixel rows change colour at an inset's edge.
    const countBrokenRows = (buffer, { width, left = 0, right = 0 }) =>
        eye.evaluate(
            async ({ data, width, left, right }) => {
                const image = new Image()
                image.src = `data:image/png;base64,${data}`
                await image.decode()
                const canvas = Object.assign(document.createElement('canvas'), {
                    width: image.width,
                    height: image.height,
                })
                const context = canvas.getContext('2d')
                context.drawImage(image, 0, 0)
                const pixels = context.getImageData(0, 0, image.width, image.height).data
                const at = (x, y) => [...pixels.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)]
                const pairs = []
                if (left) pairs.push([left + 8, left - 2], [left + 8, 0])
                if (right) pairs.push([width - right - 12, width - right + 2], [width - right - 12, width - 1])
                let broken = 0
                for (let y = 0; y < image.height; y++) {
                    const differs = pairs.some(([a, b]) => {
                        // The chip that sticks out is cut off at the edge, so its rows are left out.
                        const inside = at(a, y)
                        if (inside.join() === '232,232,232') return at(b, y).join() === '232,232,232'
                        return at(b, y).some((value, index) => Math.abs(value - inside[index]) > 2)
                    })
                    if (differs) broken++
                }
                return broken
            },
            { data: buffer.toString('base64'), width, left, right }
        )

    await Promise.all(
        CASES.map(async view => {
            const { name, width, height, left = 0, right = 0 } = view
            const tab = await browser.newPage({ viewport: { width, height } })
            const errors = []
            tab.on('pageerror', error => errors.push(error.message))
            const open = async query => {
                await tab.goto(`${origin}?left=${left}&right=${right}${query}`)
                await tab.waitForSelector('[data-testid="strip"]')
                await tab.waitForTimeout(400)
            }
            const broken = async () => countBrokenRows(await tab.screenshot(), view)
            const scrollBy = amount => tab.mouse.wheel(0, amount)

            await open('&plain')
            const plain = await tab.evaluate(readLayout)
            check(`${name}: a list without colours is left alone`, () => {
                assert.equal(plain.layers, 0)
                assert.equal(plain.marks, 0)
            })

            await open('')
            const live = await tab.evaluate(readLayout)
            check(`${name}: nothing in the list moves, nothing scrolls sideways`, () => {
                assert.deepEqual(live.content, plain.content)
                assert.equal(live.scrollHeight, plain.scrollHeight)
                assert.deepEqual(live.scroller, [0, width])
                assert.deepEqual(live.sideways, [0, 0])
                assert.equal(live.layers, (left ? 1 : 0) + (right ? 1 : 0))
            })
            const still = await broken()
            check(`${name}: standing still`, () => assert.equal(still, 0))

            await tab.mouse.move(width / 2, height / 2)
            const frames = []
            for (let step = 0; step < 24; step++) {
                await scrollBy(step < 16 ? 83 : -97)
                frames.push(await broken())
            }
            check(`${name}: every frame while scrolling`, () =>
                assert.deepEqual(
                    frames,
                    frames.map(() => 0)
                )
            )

            // The list grows: its colours are there in the frame that shows the new row.
            await tab.evaluate(() => (document.querySelector('#list').firstElementChild.scrollTop = 0))
            await tab.waitForTimeout(300)
            await tab.evaluate(() => {
                window.demo({ extra: 90 })
                return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            })
            const grown = await broken()
            check(`${name}: a new row brings its colour along`, () => assert.equal(grown, 0))

            await tab.evaluate(() => window.demo({ sheet: true }))
            await tab.waitForTimeout(300)
            const covered = await broken()
            check(`${name}: what covers the list is continued as well`, () => assert.equal(covered, 0))
            await tab.evaluate(() => window.demo({ sheet: false }))

            await tab.evaluate(() => window.demo({ plain: true, extra: 0 }))
            await tab.waitForTimeout(300)
            const after = await tab.evaluate(readLayout)
            check(`${name}: without colours everything is taken back`, () => assert.deepEqual(after, plain))
            check(`${name}: no page errors`, () => assert.deepEqual(errors, []))
            await tab.close()
        })
    )

    await browser.close()
    server.close()
    console.log(failures.length ? `\n${failures.length} failed` : '\nall passed')
    process.exitCode = failures.length ? 1 : 0
}

run().catch(error => {
    console.error(error)
    process.exit(1)
})
