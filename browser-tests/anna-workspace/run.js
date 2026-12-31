const path = require('path')
const fs = require('fs')
const http = require('http')
const assert = require('assert/strict')
const translations = require('../../i18n/translations/en.json')
const { execFileSync } = require('child_process')
const ROOT = path.resolve(__dirname, '../..')
const BUILD = path.join(__dirname, '.build')
const readInput = node => node.evaluate(element => element.value ?? element.textContent)
if (!process.argv.includes('--skip-build'))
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
            `harnessSetup=${path.join(__dirname, 'webpack.setup.js')}`,
        ],
        { cwd: path.join(ROOT, 'web-bundler'), stdio: 'inherit' }
    )
fs.writeFileSync(
    path.join(BUILD, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8"><title>Launch | Alldone</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}#root{display:flex}</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>'
)
const server = http.createServer((req, res) => {
    const file = path.join(BUILD, req.url === '/' || !req.url.includes('.') ? 'index.html' : req.url)
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) {
        res.writeHead(404).end()
        return
    }
    res.setHeader(
        'Content-Type',
        file.endsWith('.html') ? 'text/html' : file.endsWith('.ttf') ? 'font/ttf' : 'application/javascript'
    )
    res.end(fs.readFileSync(file))
})
async function checkWorkspaceOverlays(page, width) {
    const inWorkspace = async locator => {
        await locator.waitFor({ state: 'visible' })
        await page
            .waitForFunction(
                element => {
                    const pane = document.querySelector('.anna-workspace-content').getBoundingClientRect()
                    const box = element.getBoundingClientRect()
                    return (
                        !!window.__alldoneWorkspaceViewport &&
                        box.x >= pane.x - 1 &&
                        box.y >= pane.y - 1 &&
                        box.right <= pane.right + 1 &&
                        box.bottom <= pane.bottom + 1
                    )
                },
                await locator.elementHandle(),
                { timeout: 3000 }
            )
            .catch(async error => {
                console.error(
                    await page.evaluate(() => ({
                        pane: window.__alldoneWorkspaceViewport,
                        popups: Array.from(document.querySelectorAll('.react-tiny-popover-container')).map(node => ({
                            rect: node.getBoundingClientRect().toJSON(),
                            style: node.getAttribute('style'),
                            html: node.innerHTML.slice(0, 900),
                        })),
                    }))
                )
                await page.screenshot({ path: path.join(BUILD, 'overlay-failure.png') })
                throw error
            })
        const pane = await page.locator('.anna-workspace-content').boundingBox()
        const box = await locator.boundingBox()
        assert.ok(
            box.x >= pane.x - 1 &&
                box.y >= pane.y - 1 &&
                box.x + box.width <= pane.x + pane.width + 1 &&
                box.y + box.height <= pane.y + pane.height + 1,
            JSON.stringify({ pane, box })
        )
        return { pane, box }
    }
    await page.getByText('Toggle notifications', { exact: true }).click()
    await inWorkspace(page.getByTestId('undo-notification'))
    await inWorkspace(page.getByText('Alldone is offline', { exact: true }))
    await page.getByText('Open global dialog', { exact: true }).click()
    const globalDraft = await page.getByLabel('Global dialog draft').elementHandle()
    await globalDraft.fill('Draft survives global resize')
    const { pane, box } = await inWorkspace(page.getByTestId('global-dialog-card'))
    assert.ok(
        Math.abs(box.x + box.width / 2 - pane.x - pane.width / 2) <= 1,
        'Global dialog must be centered in Alldone'
    )
    assert.ok(Math.abs(box.y - pane.y - 80) <= 1, 'Global dialog keeps its usual top gap inside Alldone')
    if (width > 760) {
        // A global modal must leave the separate assistant conversation usable.
        await page.getByLabel('Message Carl Code Mentor').fill('Chat remains interactive')
    }
    await page.screenshot({ path: path.join(BUILD, `dialog-${width}.png`) })
    // On a phone the dialog covers every control, so the view changes under it as Back would do it.
    if (isPhone(page)) await page.evaluate(() => window.zoomAnna(false))
    else await closeChat(page)
    assert.equal(await readInput(globalDraft), 'Draft survives global resize')
    const full = await page.getByTestId('global-dialog-overlay').boundingBox()
    assert.ok(
        Math.abs(full.x) <= 1 && Math.abs(full.width - width) <= 1,
        'Fullscreen dialog must regain the complete viewport'
    )
    await page.getByText('Close dialog', { exact: true }).click()
    await page.getByText('Zoom out to assistant', { exact: true }).click()
    if (width <= 760) await showWorkspace(page)
    if (width === 1024) {
        await page.setViewportSize({ width: 1100, height: 900 })
        await page.locator('.anna-divider').focus()
        await page.keyboard.press('Home')
    }
    await page.getByText('Open centered popup', { exact: true }).click()
    await inWorkspace(page.getByTestId('popup-form'))
    await page.getByLabel('Popup draft').fill('Draft survives presentation switch')
    const popupDraft = await page.getByLabel('Popup draft').elementHandle()
    if (width === 1024) {
        // ResizeObserver, not a window resize: cross the sheet breakpoint with
        // the real divider while retaining the exact same input DOM node.
        await page.locator('.anna-divider').focus()
        for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
        await page.getByTestId('bottom-sheet').waitFor({ state: 'visible' })
        assert.equal(await readInput(popupDraft), 'Draft survives presentation switch')
        await inWorkspace(page.getByTestId('bottom-sheet'))
        await inWorkspace(page.getByTestId('bottom-sheet-backdrop'))
        await page.screenshot({ path: path.join(BUILD, 'sheet-after-divider.png') })
        await page.locator('.anna-divider').focus()
        // Step back across the breakpoint. How many 20px steps that takes depends on the
        // workspace frame's gutter and bezel (AT-2911), not on what this case checks.
        for (let i = 0; i < 4 && (await page.getByTestId('bottom-sheet').count()); i++) {
            await page.keyboard.press('ArrowLeft')
            await page.waitForTimeout(150)
        }
        await page.getByTestId('bottom-sheet').waitFor({ state: 'detached' })
        assert.equal(await readInput(popupDraft), 'Draft survives presentation switch')
    }
    await page.screenshot({ path: path.join(BUILD, `popup-${width}.png`) })
    await page.keyboard.press('Escape')
    await page.getByLabel('Popup draft').waitFor({ state: 'detached' })
    await page.getByText('Open anchored popup', { exact: true }).click()
    await inWorkspace(page.getByTestId('popup-form'))
    await page.keyboard.press('Escape')
    await page.getByLabel('Popup draft').waitFor({ state: 'detached' })
    if (width === 1024) await page.setViewportSize({ width, height: 900 })
    await page.getByText('Toggle notifications', { exact: true }).click()
    if (width > 760) await page.getByLabel('Message Carl Code Mentor').fill('Unsent conversation draft')
}
// How long after the Enter or click the page shows a sent message, measured in the page itself. The activity
// card's 3D scene compiles its shaders on the first send; without a GPU (headless Chromium) that alone holds
// the main thread for about 1.5s right after the message is on screen, so a wait from out here measured the
// software renderer and not the chat.
async function timeSend(page, text) {
    await page.evaluate(text => {
        const timing = (window.__sendTiming = {})
        let sent = null
        const start = event => {
            if (sent === null && (event.type === 'click' || event.key === 'Enter')) sent = performance.now()
        }
        const visible = node => !!node && node.getClientRects().length > 0
        const withText = (root, wanted) =>
            [...(root?.querySelectorAll('*') || [])].find(
                node => !node.children.length && node.textContent.trim() === wanted && visible(node)
            )
        const check = () => {
            if (sent === null) return
            const card = document.querySelector('.anna-pending-activity')
            const found = {
                bubble: withText(document.querySelector('.anna-messages'), text),
                progress: visible(card?.querySelector('[data-testid="assistant-progress"]')),
                sending: withText(card, 'Sending your message'),
            }
            for (const name of Object.keys(found))
                if (found[name] && !(name in timing)) timing[name] = Math.round(performance.now() - sent)
        }
        document.addEventListener('keydown', start, true)
        document.addEventListener('click', start, true)
        new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true })
    }, text)
}
async function sendTiming(page) {
    // Only collects the times; the callers assert that each stays below a second.
    await page.waitForFunction(() => ['bubble', 'progress', 'sending'].every(name => name in window.__sendTiming))
    return page.evaluate(() => window.__sendTiming)
}
// How far the chat's content is wider than its card. On desktop the card's notch (`::after`) points into the
// gap beside the screen on purpose, so it is left out for the measurement; everything else counts.
const chatOverflow = page =>
    page.locator('.anna-conversation').evaluate(node => {
        const style = document.createElement('style')
        style.textContent = '.anna-conversation::after { display: none !important; }'
        document.head.appendChild(style)
        const overflow = Math.max(0, node.scrollWidth - node.clientWidth)
        style.remove()
        return { overflow }
    })
async function checkImmediateSending(page, width) {
    // A slow thread lookup and slow delivery must not delay the bubble or input.
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&slowConversation=1&slowSending=1`)
    const input = page.getByLabel('Message Carl Code Mentor')
    await input.waitFor({ state: 'visible' })
    assert.equal(await page.locator('.anna-header').getByText('Take control', { exact: true }).count(), 0)
    if (width <= 760) await showWorkspace(page)
    const controlChanges = []
    const trackControl = message => {
        if (message.text().startsWith('Anna fixture workspace control:')) controlChanges.push(message.text())
    }
    page.on('console', trackControl)
    await page.getByLabel('Workspace draft').click()
    await page.getByLabel('Workspace draft').fill('Direct editing keeps assistant changes available')
    await page.getByLabel('Workspace draft').press('ArrowLeft')
    await page.mouse.wheel(0, 100)
    if (width <= 760) await showChat(page)
    await input.fill('First quick message')
    await timeSend(page, 'First quick message')
    await input.press('Enter')
    const shown = await sendTiming(page)
    assert.ok(shown.bubble < 1000, `The message shows at once: ${JSON.stringify(shown)}`)
    assert.ok(shown.progress < 1000, `The activity card shows at once: ${JSON.stringify(shown)}`)
    assert.ok(shown.sending < 1000, `The card says it is sending: ${JSON.stringify(shown)}`)
    assert.equal(await page.getByText('Carl Code Mentor is working…', { exact: true }).count(), 0)
    assert.deepEqual(await chatOverflow(page), { overflow: 0 }, 'Nothing is wider than the chat card')
    assert.equal(await readInput(input), '')
    assert.equal(await input.isEnabled(), true)
    assert.equal(await input.evaluate(element => element === document.activeElement), true)
    await input.fill('Second quick message')
    await timeSend(page, 'Second quick message')
    await page.getByLabel('Send message', { exact: true }).click()
    const shownSecond = await sendTiming(page)
    assert.ok(shownSecond.bubble < 1000, `The follow-up shows at once: ${JSON.stringify(shownSecond)}`)
    assert.equal(await input.evaluate(element => element === document.activeElement), true)
    await input.fill('A later draft that must survive')
    if (width <= 760) await showWorkspace(page)
    await page.getByLabel('Workspace draft').fill('Editing while the assistant is working')
    if (width <= 760) await showChat(page)
    await page.screenshot({ path: path.join(BUILD, `immediate-send-${width}.png`) })
    await page.getByText('Connection interrupted', { exact: false }).waitFor({ timeout: 20000 })
    assert.equal(await readInput(input), 'A later draft that must survive')
    assert.equal(await page.getByText('First quick message', { exact: true }).count(), 1)
    assert.equal(await page.getByText('Second quick message', { exact: true }).count(), 1)
    await page.locator('.anna-message-user').getByRole('button', { name: 'Retry', exact: true }).click()
    await page.locator('.anna-pending-activity').waitFor({ state: 'detached' })
    assert.equal(await readInput(input), 'A later draft that must survive')
    assert.equal(await page.getByText('First quick message', { exact: true }).count(), 1)
    assert.equal(await page.getByText('Second quick message', { exact: true }).count(), 1)
    await page.screenshot({ path: path.join(BUILD, `sent-messages-${width}.png`) })
    assert.deepEqual(controlChanges, [], 'Using Alldone must not acquire or release a workspace lock')
    page.off('console', trackControl)
}
async function checkWorkspaceReveal(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&reveal=1&revealList=1&revealSlow=1`)
    const navigations = []
    const trackNavigation = message => {
        if (message.text().startsWith('Anna fixture navigation: ')) navigations.push(message.text())
    }
    page.on('console', trackNavigation)
    const input = page.getByLabel('Message Carl Code Mentor')
    const ring = page.locator('.anna-reveal-ring')
    const workspace = page.getByTestId('workspace-scroll')
    const create = async () => {
        if (width <= 760) await showChat(page)
        await input.fill('Create a task for the launch')
        await input.press('Enter')
        if (width <= 760) {
            assert.equal(await page.locator('.anna-stage').getAttribute('aria-hidden'), 'true')
            await showWorkspace(page)
        } else await input.fill('Keep this unsent draft')
        await ring.waitFor({ state: 'visible', timeout: 6000 }).catch(async error => {
            console.error(
                await workspace.evaluate(node => ({
                    scrollTop: node.scrollTop,
                    scrollHeight: node.scrollHeight,
                    clientHeight: node.clientHeight,
                    ownsScrollTo: Object.prototype.hasOwnProperty.call(node, 'scrollTo'),
                    reactNativeScrollView: typeof node.getScrollableNode === 'function',
                    target: node.querySelector('[data-anna-object-id]')?.getBoundingClientRect().toJSON(),
                }))
            )
            throw error
        })
    }
    const firstHome = page.waitForEvent('console', {
        predicate: message => message.text() === 'Anna fixture navigation: /projects/tasks/open',
    })
    firstHome.catch(() => {})
    await create()
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.anna-reveal-overlay')).opacity > 0.95)
    const target = page.locator('[data-anna-object-id="created-1"]')
    const box = await target.boundingBox()
    const outline = await ring.boundingBox()
    const pane = await page.locator('.anna-workspace-content').boundingBox()
    assert.ok(await workspace.evaluate(node => node.scrollTop > 500), 'Scroll to the saved task, not the chat')
    assert.ok(box.y >= pane.y && box.y + box.height <= pane.y + pane.height, 'Target must be in view')
    assert.ok(outline.x <= box.x && outline.x + outline.width >= box.x + box.width, 'Frame must enclose the real row')
    assert.ok(outline.x >= pane.x && outline.x + outline.width <= pane.x + pane.width, 'Frame stays inside Alldone')
    assert.equal(new URL(page.url()).pathname, '/projects/p1/user/a1/tasks/open', 'Reveal in the actual assignee list')
    assert.equal(await page.locator('.anna-reveal-label').innerText(), '✓\nCreated by Carl Code Mentor')
    if (width > 760) assert.equal(await readInput(input), 'Keep this unsent draft')
    await page.screenshot({ path: path.join(BUILD, `reveal-${width}.png`) })
    await ring.waitFor({ state: 'detached', timeout: 5000 })
    assert.equal(
        new URL(page.url()).pathname,
        '/projects/p1/user/a1/tasks/open',
        'Do not return home while the request is still running'
    )
    await page.evaluate(() => window.__annaCompleteRequest())
    await page.waitForURL(url => url.pathname === '/projects/tasks/open')
    await firstHome
    assert.equal(new URL(page.url()).searchParams.get('assistant'), '1', 'Keep assistant mode on home')
    if (width > 760) assert.equal(await readInput(input), 'Keep this unsent draft')
    let homeReturns = 0
    const trackHome = message => {
        if (message.text() === 'Anna fixture navigation: /projects/tasks/open') homeReturns++
    }
    page.on('console', trackHome)
    await create()
    await page.locator('[data-anna-object-id="created-2"]').click()
    await ring.waitFor({ state: 'detached', timeout: 1000 })
    await page.evaluate(() => window.__annaCompleteRequest())
    await page.locator('.anna-pending-activity').waitFor({ state: 'detached' })
    assert.equal(homeReturns, 0, 'Direct interaction cancels the return even if the request later completes')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await create()
    assert.equal(await ring.evaluate(node => getComputedStyle(node).animationName), 'none')
    await page.screenshot({ path: path.join(BUILD, `reveal-reduced-motion-${width}.png`) })
    await ring.waitFor({ state: 'detached', timeout: 5000 })
    await page.evaluate(() => window.__annaCompleteRequest())
    await page.locator('.anna-pending-activity').waitFor({ state: 'detached' })
    await page.waitForTimeout(250)
    assert.equal(homeReturns, 1, 'The next uninterrupted request returns home once')
    page.off('console', trackHome)
    page.off('console', trackNavigation)
    assert.ok(
        navigations.every(path => !path.endsWith('/properties')),
        'Saved tasks should remain in the list'
    )
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    console.log(
        `PASS ${width}px: navigate to assignee list and reveal in real ScrollView; home only after completed request; user interaction cancels return; drafts and reduced motion are preserved`
    )
}
// Phones show the chat or a screen; every desktop width used here has room for both (useAnnaChatWidth).
const isPhone = page => page.viewportSize().width <= 760
// Phones have a native select in the chat header; desktop has a menu, in that header (chat alone) or in
// the bar above the screen (Both).
const screenPicker = page => page.locator(isPhone(page) ? '.anna-header-picker select' : '.anna-screen-picker:visible')
async function pickScreen(page, value) {
    if (isPhone(page)) return screenPicker(page).selectOption(value)
    await screenPicker(page).click()
    await page.locator(`.anna-screen-menu [data-surface="${value}"]`).click()
    await page.locator('.anna-screen-menu').waitFor({ state: 'detached' })
}
async function selectedScreen(page) {
    if (!isPhone(page)) return screenPicker(page).getAttribute('data-surface')
    if (await screenPicker(page).count()) return screenPicker(page).inputValue()
    // Alldone in front of the chat on a phone: its own bar only, no chat header and no picker.
    assert.equal(await page.locator('.anna-stage').getAttribute('aria-hidden'), 'false')
    return (await page.locator('.anna-workspace').getAttribute('aria-hidden')) === 'false' ? 'alldone' : null
}
// Brings a screen in front of the chat where only one of them fits. Picking Alldone there leaves the chat
// for the app (AT-3356), so Alldone inside assistant mode comes from the workspace's own navigation.
async function showWorkspace(page, surface = 'alldone') {
    if ((await page.locator('.anna-stage').getAttribute('aria-hidden')) !== 'true') return
    if (surface === 'alldone') await page.evaluate(() => window.__annaShowWorkspace())
    else await pickScreen(page, surface)
    await page.waitForFunction(() => document.querySelector('.anna-stage').getAttribute('aria-hidden') !== 'true')
}
async function showChat(page) {
    if (await page.locator('.anna-fullscreen').count()) await page.evaluate(() => window.zoomAnna(true))
    else if ((await page.locator('.anna-conversation').getAttribute('aria-hidden')) === 'true') {
        // With Alldone in front a phone shows no chat header; its assistant button leads back.
        if (await screenPicker(page).count()) await pickScreen(page, 'chat')
        else await page.getByTestId('top-bar-assistant-mode').click()
    }
    await page.getByLabel('Message Carl Code Mentor').waitFor({ state: 'visible' })
}
async function closeChat(page) {
    await showChat(page)
    // Both has the chat's X; the chat alone (and a phone) leaves through Alldone in its screen picker.
    if (await page.locator('.anna-stage-bar').count()) await page.getByTestId('anna-chat-close').click()
    else await pickScreen(page, 'alldone')
    await page.locator('.anna-fullscreen').waitFor()
}
// Desktop: from the chat alone to Both. Only the dropdown and a click in the chat open it (AT-3361, AT-3366).
async function openBoth(page) {
    await pickScreen(page, 'split')
    await page.locator('.anna-stage-bar').waitFor()
}
async function selectWorkspaceSurface(page, surface) {
    if (await page.locator('.anna-fullscreen').count()) await page.evaluate(() => window.zoomAnna(true))
    if (!(await screenPicker(page).count())) await showChat(page)
    await pickScreen(page, surface.startsWith('vm:') ? 'vms' : surface)
    if (surface.startsWith('vm:')) {
        const index = surface.slice(3) === 'vm1' ? 0 : 1
        await page.locator('.anna-vm-surface').nth(index).focus()
    }
}
async function assertSelectedSurface(page, surface) {
    assert.equal(await selectedScreen(page), surface)
}
async function assertClearOfSelector(page, locator) {
    if (page.viewportSize().width > 760) return
    const selector = await page.locator('.anna-header-picker').boundingBox()
    const target = await locator.boundingBox()
    const overlaps =
        target.x < selector.x + selector.width &&
        target.x + target.width > selector.x &&
        target.y < selector.y + selector.height &&
        target.y + target.height > selector.y
    assert.equal(overlaps, false, 'Top picker must not cover surface controls or titles')
}
async function checkSurfaceSelectorLayout(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/projects/tasks/open?assistant=1&vm=1&floating=1`)
    const chat = page.getByLabel('Message Carl Code Mentor')
    await chat.fill('Keep this mobile draft')
    const picker = screenPicker(page)
    assert.equal(await page.locator('.anna-workspace-switcher').count(), 0)
    assert.equal(await picker.isVisible(), true)
    if (width > 760) {
        // Both: the picker sits in the bar above the screen, the chat has no header (AT-3308).
        assert.equal(await page.locator('.anna-stage-bar').count(), 1)
        assert.equal(await page.locator('.anna-header').count(), 0)
        for (const surface of ['browser', 'alldone']) {
            await selectWorkspaceSurface(page, surface)
            await assertSelectedSurface(page, surface)
            assert.equal(await page.locator('.anna-stage-bar').count(), 1, `${surface} keeps Both`)
            assert.equal(await readInput(chat), 'Keep this mobile draft')
        }
        console.info(`PASS ${width}px: the screen picker switches screens beside the chat; draft kept`)
        return
    }
    const header = page.locator('.anna-header')
    assert.equal(await header.count(), 1)
    const originalUrl = new URL(page.url())
    assert.ok((await header.boundingBox()).height <= 80, 'Only one header row')
    await page.screenshot({ path: path.join(BUILD, `compact-chat-${width}.png`) })
    for (const surface of ['browser', 'vm:vm1', 'vm:vm2', 'vms']) {
        await selectWorkspaceSurface(page, surface)
        assert.equal(await header.count(), 1)
        assert.equal(await header.isVisible(), true)
        assert.equal(await page.locator('.anna-workspace-switcher').count(), 0)
        const bounds = await header.boundingBox()
        const stage = await page.locator('.anna-stage').boundingBox()
        // Alldone's own phone bar is the first line, the chat's row the second.
        const phoneBar = await page.locator('.anna-phone-bar').boundingBox()
        assert.equal(phoneBar.y, 0, 'The phone bar stays at the top of the viewport')
        assert.equal(bounds.y, phoneBar.y + phoneBar.height, 'The chat row follows it')
        assert.ok(bounds.y + bounds.height <= stage.y + 1, 'Header occupies its own row above the surface')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        await picker.focus()
        assert.equal(await picker.evaluate(node => node === document.activeElement), true)
        await page.screenshot({ path: path.join(BUILD, `top-${surface.replace(':', '-')}-${width}.png`) })
        await picker.selectOption('chat')
        assert.equal(await readInput(chat), 'Keep this mobile draft')
        assert.equal(await chat.isVisible(), true)
    }
    await page.evaluate(() => window.__annaShowWorkspace())
    const editor = await page.getByLabel('Workspace draft').elementHandle()
    await page.getByLabel('Workspace draft').fill('Keep this app edit')
    for (const surface of ['browser', 'vm:vm1']) {
        await selectWorkspaceSurface(page, surface)
        await picker.selectOption('alldone')
        assert.equal(await page.locator('.anna-fullscreen').count(), 1)
        assert.equal(await header.count(), 0, 'Normal Alldone has no assistant header')
        const returnedUrl = new URL(page.url())
        assert.equal(returnedUrl.pathname, originalUrl.pathname)
        assert.equal(returnedUrl.searchParams.has('assistant'), false)
        assert.equal(returnedUrl.searchParams.get('vm'), '1')
        assert.equal(await readInput(editor), 'Keep this app edit')
        await showChat(page)
        assert.equal(await readInput(chat), 'Keep this mobile draft')
    }
    await page.reload()
    await chat.waitFor({ state: 'visible' })
    await selectWorkspaceSurface(page, 'browser')
    await picker.selectOption('alldone')
    await page.reload()
    assert.equal(await page.locator('.anna-fullscreen').count(), 1, 'Alldone return survives reload')
    await page.screenshot({ path: path.join(BUILD, `alldone-return-${width}.png`) })
    console.info(
        `PASS ${width}px: persistent top row; browser/VM/chat switching; Alldone return and reload; drafts; no floating selector or overflow`
    )
}
async function checkBrowserLogin(page, width) {
    let captures = 0
    const countCapture = message => {
        if (message.text() === 'Anna fixture login action: snapshot') captures++
    }
    page.on('console', countCapture)
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&login=1`)
    const chat = page.getByLabel('Message Carl Code Mentor')
    await chat.fill('Keep my chat draft')
    await page.getByText(translations.browser_takeover_start, { exact: true }).click()
    const login = page.locator('.anna-browser-takeover')
    const input = login.getByLabel(translations.browser_takeover_type_placeholder)
    await login.getByLabel(translations.browser_takeover_viewport).waitFor({ state: 'visible' })
    assert.equal(await input.getAttribute('type'), 'password')
    assert.equal(await page.locator('.anna-messages input').count(), 0, 'Login fields must never appear in the chat')
    assert.equal(await page.locator('.anna-stage').getAttribute('aria-hidden'), 'false')
    const frame = await login.getByLabel(translations.browser_takeover_viewport).boundingBox()
    const pane = await page.locator('.anna-browser-surface').boundingBox()
    assert.ok(frame.width > pane.width * 0.85, 'The login browser should use the main pane width')
    await assertClearOfSelector(page, input)
    await input.fill('Fixture private input')
    await selectWorkspaceSurface(page, 'alldone')
    await selectWorkspaceSurface(page, 'browser')
    assert.equal(await readInput(input), 'Fixture private input', 'Pane changes preserve the same controller')
    if (width <= 760) await showChat(page)
    assert.equal(await readInput(chat), 'Keep my chat draft')
    await page.getByText('Open browser', { exact: true }).click()
    assert.equal(await readInput(input), 'Fixture private input')
    if (width <= 760) await showChat(page)
    await chat.fill('A message while signing in')
    await chat.press('Enter')
    await page.locator('.anna-pending-activity').waitFor({ state: 'detached' })
    if (width <= 760) await showWorkspace(page, 'browser')
    assert.equal(await readInput(input), 'Fixture private input', 'Sending chat does not close or release login')
    assert.equal(captures, 1, 'Switching panes or reopening must not create another paid snapshot')
    await login.getByText(translations.browser_takeover_type, { exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.anna-browser-takeover input')?.value === '')
    await page.screenshot({ path: path.join(BUILD, `login-${width}.png`) })
    await login.getByText(translations.browser_takeover_done, { exact: true }).click()
    await login.waitFor({ state: 'detached' })
    if (width <= 760) await showChat(page)
    await page.getByText(translations.browser_takeover_completed, { exact: true }).waitFor({ state: 'visible' })
    assert.equal(await page.locator('.anna-browser-takeover').count(), 0)
    page.off('console', countCapture)
    console.log(
        `PASS ${width}px: login exclusively in main browser pane; private input survives pane switches; chat remains usable; one controller and successful hand-back`
    )
}

async function checkVmWorkspace(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/projects/tasks/open?assistant=1&vm=1`)
    const chat = page.getByLabel('Message Carl Code Mentor')
    await chat.fill('Keep this unsent message')
    if (width <= 760) await showWorkspace(page)
    await page.getByLabel('Workspace draft').fill('Keep the workspace edit')
    const selectVm = () => selectWorkspaceSurface(page, 'vm:vm1')
    await selectVm()
    const panels = page.locator('.anna-vm-surface')
    const first = page.getByRole('region', { name: 'Prepare the launch report', exact: true })
    const second = page.getByRole('region', { name: 'Review the mobile experience', exact: true })
    await page.evaluate(() => window.__annaVmFixture('running', 'Checking mobile layout…', 'vm2'))
    await second.locator('pre').waitFor({ state: 'visible' })
    assert.equal(await second.locator('pre').textContent(), 'Checking mobile layout…')
    assert.equal(await page.locator('.anna-vms select').count(), 0, 'VM sessions have no dropdown')
    assert.equal(await panels.count(), 2)
    assert.equal(await first.isVisible(), true)
    assert.equal(await second.isVisible(), true)
    const firstBounds = await first.boundingBox()
    const secondBounds = await second.boundingBox()
    assert.ok(secondBounds.y >= firstBounds.y + firstBounds.height, 'VM panels stack without overlap')
    await second.focus()
    assert.equal(await second.getAttribute('aria-current'), 'true')
    assert.equal(await first.getAttribute('aria-current'), null)
    assert.equal(await second.evaluate(node => node === document.activeElement), true)
    await selectVm()
    await first.locator('.anna-vm-terminal pre').waitFor({ state: 'visible' })
    await assertClearOfSelector(page, first.locator('h2'))
    await assertClearOfSelector(page, first.locator('.anna-vm-task-link'))
    assert.equal(await first.locator('.anna-vm-task-link').getAttribute('href'), '/projects/p1/tasks/t1/chat')
    assert.equal(await second.locator('.anna-vm-task-link').getAttribute('href'), '/projects/p1/tasks/t2/chat')
    assert.match(await first.locator('.anna-vm-terminal pre').textContent(), /Reading launch.md/)
    assert.equal(await page.getByLabel('Workspace draft').isVisible(), false)
    await page.evaluate(() => window.__annaVmFixture('running', '💻 npm test\nChecking the report output…'))
    await page.getByText('💻 npm test\nChecking the report output…', { exact: true }).waitFor()
    assert.equal(await panels.count(), 2)
    await page.evaluate(() => window.__annaVmFixture('running', 'Mobile checks are still running…', 'vm2'))
    await second.getByText('Mobile checks are still running…', { exact: true }).waitFor()
    const bounds = await first.locator('.anna-vm-terminal').boundingBox()
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await first.focus()
    await page.locator('.anna-vms').evaluate(node => {
        node.scrollTop = 0
    })
    await page.screenshot({ path: path.join(BUILD, `vm-live-${width}.png`) })
    await page.evaluate(() => window.__annaVmFixture('awaiting_user', 'Please review the plan.'))
    await page.getByText('Request changes', { exact: true }).click()
    await page.getByPlaceholder('What should change in the plan?').fill('Keep this feedback draft')
    await second.focus()
    assert.equal(
        await page.getByPlaceholder('What should change in the plan?').inputValue(),
        'Keep this feedback draft'
    )
    await selectWorkspaceSurface(page, 'browser')
    await selectVm()
    assert.equal(
        await page.getByPlaceholder('What should change in the plan?').inputValue(),
        'Keep this feedback draft'
    )
    await page.getByText('Execute plan', { exact: true }).click()
    await page.getByText('💻 npm test\nTests are running…', { exact: true }).waitFor()
    await page.evaluate(() => window.__annaVmFixture('completed', 'The launch report is ready.'))
    await page.getByText('The launch report is ready.', { exact: true }).waitFor()
    assert.equal(await first.locator('.anna-vm-terminal').count(), 0)
    assert.equal(await panels.count(), 2, 'Selected completed VM remains alongside other sessions')
    await second.getByRole('button', { name: translations['Stop assistant'], exact: true }).click()
    await page.waitForFunction(() => window.__annaStoppedVm)
    const stopped = await page.evaluate(() => window.__annaStoppedVm)
    assert.equal(stopped.runId, 'vm2')
    assert.equal(stopped.objectId, 't2')
    await second.scrollIntoViewIfNeeded()
    const visibleSecond = await second.boundingBox()
    assert.ok(visibleSecond.y + visibleSecond.height <= 901, 'Later panels can be scrolled into view')
    await selectWorkspaceSurface(page, 'alldone')
    assert.equal(await page.getByLabel('Workspace draft').inputValue(), 'Keep the workspace edit')
    if (width <= 760) await showChat(page)
    assert.equal(await readInput(chat), 'Keep this unsent message')
    console.info(`VM workspace passed at ${width}px`)
}

async function checkBrowserReturn(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/projects/tasks/open?assistant=1`)
    await page.getByLabel('Message Carl Code Mentor').fill('Unsent chat draft')
    if (width <= 760) await showWorkspace(page)
    await page.getByLabel('Workspace draft').fill('Unsent Alldone edit')
    await page.evaluate(() => window.__annaBrowserFixture('running'))
    await page.locator('.anna-browser-workspace').waitFor({ state: 'visible' })
    await assertClearOfSelector(page, page.locator('.anna-browser-heading button'))
    if (width <= 760) await page.screenshot({ path: path.join(BUILD, `top-browser-return-${width}.png`) })
    await assertSelectedSurface(page, 'browser')
    await page.evaluate(() => window.__annaBrowserFixture('awaiting_user'))
    await assertSelectedSurface(page, 'browser')
    await page.evaluate(() => window.__annaBrowserFixture('completed'))
    await page.getByLabel('Workspace draft').waitFor({ state: 'visible' })
    await assertSelectedSurface(page, 'alldone')
    assert.equal(await page.getByLabel('Workspace draft').inputValue(), 'Unsent Alldone edit')
    // The same browser session may serve a later request; a human gesture then keeps it open.
    await page.evaluate(() => window.__annaBrowserFixture('running', 'browse2'))
    await page.locator('.anna-browser-heading strong').click()
    await page.evaluate(() => window.__annaBrowserFixture('completed', 'browse2'))
    await assertSelectedSurface(page, 'browser')
    await selectWorkspaceSurface(page, 'alldone')
    if (width <= 760) await showChat(page)
    assert.equal(await readInput(page.getByLabel('Message Carl Code Mentor')), 'Unsent chat draft')
    console.info(`PASS ${width}px: browser returns on completion, preserves drafts and respects human interaction`)
}

async function checkDictation(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1`)
    const input = page.getByLabel('Message Carl Code Mentor')
    const mic = page.getByLabel('Dictate', { exact: true })
    const phone = page.getByRole('button', { name: 'Talk with Carl Code Mentor', exact: true })
    await input.fill('Please ')
    await mic.click()
    await page.getByLabel('Stop dictation', { exact: true }).waitFor({ state: 'visible' })
    assert.equal(await phone.isDisabled(), true)
    assert.equal(await input.isEnabled(), true)
    await page.screenshot({ path: path.join(BUILD, `dictation-recording-${width}.png`) })
    await page.getByLabel('Stop dictation', { exact: true }).click()
    await page.waitForFunction(() => !!window.__annaDictationRequest)
    await input.fill('Please remember: ')
    assert.equal(await page.getByRole('button', { name: 'Send message', exact: true }).isDisabled(), true)
    const request = await page.evaluate(() => window.__annaDictationRequest)
    assert.equal(request.projectId, 'p1')
    assert.equal(request.targetKind, 'generic')
    assert.equal(request.currentText, 'Please ')
    await page.evaluate(() => window.__annaFinishDictation('Call Sam tomorrow.'))
    await page.waitForFunction(() =>
        document.querySelector('.anna-composer .ql-editor').textContent.includes('Call Sam')
    )
    assert.equal(await readInput(input), 'Please remember: Call Sam tomorrow.')
    assert.equal(await phone.isEnabled(), true)
    assert.equal(
        await page.locator('.anna-messages').getByText('Please remember: Call Sam tomorrow.', { exact: true }).count(),
        0,
        'Dictation must not auto-send'
    )
    const geometry = await page.locator('.anna-composer-field').evaluate(field => ({
        width: field.clientWidth,
        scrollWidth: field.scrollWidth,
        children: [...field.children].map(child => child.getBoundingClientRect().toJSON()),
    }))
    assert.ok(geometry.scrollWidth <= geometry.width + 1, JSON.stringify(geometry))
    for (let index = 1; index < geometry.children.length; index++)
        assert.ok(
            geometry.children[index - 1].right <= geometry.children[index].left ||
                geometry.children[index - 1].bottom <= geometry.children[index].top,
            'Composer controls overlap'
        )
    await page.screenshot({ path: path.join(BUILD, `dictation-ready-${width}.png`) })
    // Holding uses the same recording gesture and keeps its status card inside the chat pane.
    const box = await mic.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    const card = page.getByTestId('ramble-hold-card')
    await card.waitFor({ state: 'visible' })
    const cardBox = await card.boundingBox()
    const chatBox = await page.locator('.anna-conversation').boundingBox()
    assert.ok(cardBox.x >= chatBox.x && cardBox.x + cardBox.width <= chatBox.x + chatBox.width)
    await page.screenshot({ path: path.join(BUILD, `dictation-hold-${width}.png`) })
    await page.mouse.move(box.x - 130, box.y - 130)
    await page.mouse.up()
    await mic.waitFor({ state: 'visible' })
    assert.equal(await readInput(input), 'Please remember: Call Sam tomorrow.')
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.anna-composer .ql-editor').textContent === '')
    await page.getByText('Please remember: Call Sam tomorrow.', { exact: true }).waitFor({ state: 'visible' })
    // AT-2929: holding and releasing in place sends the take as soon as it is transcribed,
    // with no click on Send. The fake recorder reports the take on stop().
    await page.evaluate(() => {
        window.__annaDictationRequest = null
    })
    const sendsBefore = await page.locator('.anna-messages').getByText('Book the train.', { exact: true }).count()
    assert.equal(sendsBefore, 0)
    // AT-3025: the composer is empty now, so the mic sits in Send's place, not where it was above.
    await page.getByRole('button', { name: 'Send message', exact: true }).waitFor({ state: 'hidden' })
    const sendSlotBox = await mic.boundingBox()
    assert.ok(sendSlotBox.x >= box.x + box.width, `Mic in Send's place: ${JSON.stringify([box, sendSlotBox])}`)
    await page.mouse.move(sendSlotBox.x + sendSlotBox.width / 2, sendSlotBox.y + sendSlotBox.height / 2)
    await page.mouse.down()
    await page.getByTestId('ramble-hold-card').waitFor({ state: 'visible' })
    await page.waitForTimeout(500)
    await page.mouse.up()
    await page.waitForFunction(() => !!window.__annaDictationRequest)
    await page.evaluate(() => window.__annaFinishDictation('Book the train.'))
    await page.locator('.anna-messages').getByText('Book the train.', { exact: true }).waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.querySelector('.anna-composer .ql-editor').textContent === '')
    assert.equal(
        await page.locator('.anna-messages').getByText('Book the train.', { exact: true }).count(),
        1,
        'A held take is sent exactly once'
    )
    console.info(
        `PASS ${width}px: dictation inserts editable text; call exclusion, cancellation, hold-to-send and layout work`
    )
}

async function checkLaunchLayout(page, width) {
    const origin = `http://127.0.0.1:${server.address().port}`
    const preferenceKey = 'anna-mobile-layout:v1'
    const wide = width > 760
    // What is in front, by what a person can use: the chat, Alldone, or both.
    const shown = async () => {
        const chat = await page.getByLabel('Message Carl Code Mentor').isVisible()
        const alldone = await page.getByLabel('Workspace draft').isVisible()
        return chat && alldone ? 'split' : chat ? 'chat' : alldone ? 'alldone' : 'none'
    }
    const expectShown = async (expected, reason) => {
        const selector = { split: '.anna-stage-bar', chat: '.anna-conversation[aria-hidden="false"]' }
        await page.locator(selector[expected] || '.anna-fullscreen').waitFor()
        assert.equal(await shown(), expected, reason)
        const layout = expected === 'split' ? '1' : expected === 'chat' ? 'chat' : null
        // A phone has one pane: its Both shows the chat.
        if (wide) assert.equal(new URL(page.url()).searchParams.get('assistant'), layout, reason)
    }
    const saved = () => page.evaluate(key => localStorage.getItem(key), preferenceKey)
    for (const layout of ['split', 'chat', 'alldone']) {
        // An explicit layout link is authoritative, even with an older preference, and survives a reload.
        const setting = layout === 'split' ? '1' : layout === 'chat' ? 'chat' : '0'
        await page.goto(`${origin}/?assistant=${setting}`)
        await page.locator('.anna-shell').waitFor()
        assert.equal(await saved(), layout)
        await page.reload()
        await page.locator('.anna-shell').waitFor()
        assert.equal(await shown(), layout === 'split' && !wide ? 'chat' : layout, `A reload keeps ${layout}`)

        // A fresh document at the installed PWA's start_url has no layout parameter: the saved home mode
        // decides (AT-3356; the assistant when none is set), whatever this device showed last. Never Both.
        await page.goto(`${origin}/?utm_source=web_app_manifest`)
        await expectShown('chat', `No mode set, last shown ${layout}`)
        assert.equal(await saved(), 'chat')
        await page.goto(`${origin}/?assistant=${setting}`)
        await page.goto(`${origin}/?utm_source=web_app_manifest&homeMode=app`)
        await expectShown('alldone', `App first, last shown ${layout}`)
        await page.goto(`${origin}/?assistant=${setting}`)
        await page.goto(`${origin}/?utm_source=web_app_manifest&homeMode=assistant`)
        await expectShown('chat', `Agent first, last shown ${layout}`)
        // An opened link is not a start: it shows its page.
        await page.goto(`${origin}/projects/tasks/open`)
        await expectShown('alldone', 'A link to a page opens the page')
    }

    // The actual controls, then cold launches again.
    await page.goto(`${origin}/`)
    await expectShown('chat', 'Start')
    if (wide) {
        await openBoth(page)
        await expectShown('split', 'Both in the dropdown')
        await page.goto(`${origin}/`)
        await expectShown('chat', 'Both is not restored by a start')
        await openBoth(page)
        await page.getByTestId('anna-screen-close').click()
        await expectShown('chat', "The screen's X leaves the assistant alone")
        await openBoth(page)
        await page.getByTestId('anna-chat-close').click()
        await expectShown('alldone', "The chat's X leaves Alldone alone")
        await page.goto(`${origin}/`)
        await expectShown('chat', 'Start')
    }
    await closeChat(page)
    await expectShown('alldone', 'Alldone in the picker leaves the chat')
    assert.equal(await saved(), 'alldone')
    console.info(
        `PASS ${width}px: links and reloads keep their layout; a cold launch follows the home mode, never Both`
    )
}

async function checkAssistantLayouts(page, width) {
    const wide = width > 760
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&vm=1`)
    const chat = page.getByLabel('Message Carl Code Mentor')
    await chat.fill('Keep the conversation draft')
    const chatNode = await chat.elementHandle()
    if (wide) {
        const strip = await page.getByTestId('anna-top-strip').boundingBox()
        const card = await page.locator('.anna-conversation').boundingBox()
        const stage = await page.locator('.anna-stage').boundingBox()
        const bar = await page.locator('.anna-stage-bar').boundingBox()
        assert.equal(strip.y, 0, 'The strip is the first line of the window')
        assert.ok(strip.y + strip.height <= stage.y, 'Both cards start below the strip')
        assert.equal(stage.y, card.y, 'Both cards start at the same height')
        assert.ok(card.x + card.width <= stage.x, 'The cards do not overlap')
        assert.equal(await page.locator('.anna-header').count(), 0, 'The chat card has no header (AT-3308)')
        assert.ok(bar.height <= 64, "The screen's bar is one compact row")
        assert.ok(bar.x >= stage.x && bar.x + bar.width <= stage.x + stage.width, 'and belongs to the screen')
    } else {
        // The phone's own bar, then the chat's row across the window.
        const bar = await page.locator('.anna-phone-bar').boundingBox()
        const header = await page.locator('.anna-shell > .anna-header').boundingBox()
        assert.equal(bar.y, 0)
        assert.equal(header.y, bar.y + bar.height)
        assert.ok(header.height <= 80, 'The header fits in one compact row')
        assert.equal(await page.locator('.anna-pane-toggle').count(), 0, 'No Both on a phone')
        await showWorkspace(page)
    }
    await page.getByLabel('Workspace draft').fill('Keep the workspace draft')
    const editorNode = await page.getByLabel('Workspace draft').elementHandle()
    await showChat(page)
    const showChatAlone = async () => {
        await page.getByTestId('anna-screen-close').click()
        await page.locator('.anna-chat-only').waitFor()
    }
    if (wide) {
        await showChatAlone()
        assert.equal(await page.getByLabel('Workspace draft').isVisible(), false)
        assert.equal(await page.locator('.anna-divider').isVisible(), false)
        const header = await page.locator('.anna-header').boundingBox()
        const layout = await page.locator('.anna-layout').boundingBox()
        assert.ok(header.height <= 64, 'The header fits in one compact row')
        assert.ok(header.x >= layout.x && header.x + header.width <= layout.x + layout.width)
        await page.evaluate(() => window.__annaBrowserFixture('running'))
        await page.waitForTimeout(300)
        assert.equal(await page.locator('.anna-chat-only').count(), 1, 'Background activity cannot reopen the pane')
        await openBoth(page)
        await assertSelectedSurface(page, 'alldone')
        assert.equal(await readInput(chatNode), 'Keep the conversation draft')
        await page.getByText('Open global dialog', { exact: true }).click()
        await page.getByLabel('Global dialog draft').fill('Keep this dialog draft')
        const dialogNode = await page.getByLabel('Global dialog draft').elementHandle()
        await showChatAlone()
        assert.equal(await page.getByLabel('Global dialog draft').isVisible(), false)
        await openBoth(page)
        assert.equal(await readInput(dialogNode), 'Keep this dialog draft')
        await page.getByText('Close dialog', { exact: true }).click()
    }
    await selectWorkspaceSurface(page, 'browser')
    await closeChat(page)
    assert.equal(await page.getByLabel('Workspace draft').isVisible(), true)
    assert.equal(await chat.isVisible(), false)
    await page.getByText('Zoom out to assistant', { exact: true }).click()
    assert.equal(await readInput(chatNode), 'Keep the conversation draft')
    assert.equal(await readInput(editorNode), 'Keep the workspace draft')
    if (wide) {
        const divider = page.locator('.anna-divider')
        const initial = await divider.getAttribute('aria-valuenow')
        await divider.focus()
        await page.keyboard.press('ArrowRight')
        const preferred = await divider.getAttribute('aria-valuenow')
        assert.notEqual(preferred, initial, 'The arrow key moves the divider')
        await showChatAlone()
        await page.screenshot({ path: path.join(BUILD, `chat-only-${width}.png`) })
        await page.reload()
        await page.locator('.anna-chat-only').waitFor()
        await openBoth(page)
        assert.equal(await divider.getAttribute('aria-valuenow'), preferred)
    }
    const geometry = await page
        .locator(wide ? '.anna-stage-bar' : '.anna-header')
        .evaluate(el => ({ width: el.clientWidth, scrollWidth: el.scrollWidth }))
    assert.ok(geometry.scrollWidth <= geometry.width + 1, JSON.stringify(geometry))
    await page.screenshot({ path: path.join(BUILD, `new-layout-${width}.png`) })
    console.log(
        `PASS ${width}px: pane controls, top alignment, persistent drafts, hidden dialogs, chat-only reload and saved width`
    )
}

async function checkActivityNotices(page, width) {
    const wide = width > 760
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1`)
    await page.getByLabel('Message Carl Code Mentor').waitFor()
    const tasksToday = page.getByTestId('anna-tasks-pill')
    // The task pill is in the chat's header row; Both has none, Alldone beside the chat shows the tasks.
    if (wide) assert.equal(await tasksToday.count(), 0)
    else {
        assert.equal(await tasksToday.getAttribute('aria-label'), '20 open tasks today. Open task list')
        assert.equal(await tasksToday.locator('.anna-tasks-today-count').textContent(), '20')
    }
    await page.evaluate(() => {
        const now = Date.now()
        window.__annaActivity({
            sidebarNumbers: { p1: { demo: 123 } },
            // A card opens only objects of a project this session can select.
            loggedUserProjectsMap: { p1: { id: 'p1', name: 'Launch', index: 0 } },
            followedFeedsAmount: 1,
            followedFeedsData: {
                p1: [
                    {
                        id: 'feed1',
                        creatorId: 'a1',
                        objectId: 'task1',
                        objectTypes: 'tasks',
                        lastChangeDate: now,
                        entryText: 'created task',
                    },
                ],
            },
            projectChatNotifications: {
                p1: {
                    totalFollowed: 1,
                    chat1: { totalFollowed: 1, followedNotifications: [{ commentId: 'message1', date: now }] },
                },
            },
        })
    })
    // One card per object (AT-3046): its name, what happened, and the message's text.
    const cardOf = name =>
        page.locator('.anna-activity-notice').filter({
            has: page.locator('.anna-activity-title').getByText(name, { exact: true }),
        })
    const taskCard = cardOf('Discuss the visit with Daniela')
    const chatCard = cardOf('Sprint planning')
    await taskCard.getByText('created task', { exact: true }).waitFor()
    await chatCard.getByText('Reply', { exact: true }).waitFor()
    await chatCard
        .getByText('Review finished. Two decisions need your input before we can release the next version.', {
            exact: true,
        })
        .waitFor()
    assert.equal(await page.locator('.anna-activity-notice').count(), 2)
    if (wide) {
        const bar = await page.locator('.anna-stage-bar').boundingBox()
        const picker = await screenPicker(page).boundingBox()
        const close = await page.getByTestId('anna-screen-close').boundingBox()
        assert.ok(picker.x >= bar.x && picker.x + picker.width <= close.x, 'The picker does not reach the X')
        assert.ok(close.x + close.width <= bar.x + bar.width, "The X stays inside the screen's bar")
    } else {
        assert.equal(await tasksToday.locator('.anna-tasks-today-count').textContent(), '123')
        const header = await page.locator('.anna-header').boundingBox()
        const tasks = await tasksToday.boundingBox()
        const picker = await page.locator('.anna-header-picker').boundingBox()
        assert.ok(tasks.x >= header.x, 'The task pill starts inside the header')
        assert.ok(tasks.x + tasks.width <= picker.x, 'The task pill does not reach the picker')
        assert.ok(picker.x + picker.width <= header.x + header.width, 'The picker stays inside the header (AT-3045)')
    }
    assert.deepEqual(await chatOverflow(page), { overflow: 0 }, 'Nothing is wider than the chat card')
    await page.screenshot({ path: path.join(BUILD, `activity-${width}.png`) })
    // A card about messages opens the task's chat popup in place (AT-3244): no navigation, same view.
    const before = page.url()
    await chatCard.locator('a').click()
    const popup = page.getByTestId('task-chat-popup')
    await popup.waitFor()
    assert.equal(await popup.getAttribute('data-target'), 'p1/tasks/chat1')
    assert.equal(page.url(), before)
    assert.equal(await page.locator('.anna-conversation').getAttribute('aria-hidden'), 'false')
    await popup.getByRole('button', { name: 'Close popup' }).click()
    await popup.waitFor({ state: 'detached' })
    // A card about a change opens the object itself: beside the chat, or in front of it on a phone.
    await taskCard.locator('a').click()
    await page.waitForURL(url => url.pathname === '/projects/p1/tasks/task1/properties')
    await page.locator('.anna-stage[aria-hidden="false"]').waitFor()
    assert.equal(
        await page.locator('.anna-conversation').getAttribute('aria-hidden'),
        String(!wide),
        'Both on desktop, the task in front on a phone'
    )
    await closeChat(page)
    assert.equal(new URL(page.url()).pathname, '/projects/p1/tasks/task1/properties', 'Leaving the chat keeps the page')
    console.info(`PASS ${width}px: activity cards, chat popup in place, object link, task count and header geometry`)
}

// AT-3442: messages that were unread before the chat was open, from threads in another project.
const showUnreadBacklog = page =>
    page.evaluate(() => {
        const old = Date.now() - 2 * 24 * 60 * 60 * 1000
        const chat = (...ids) => ({
            totalFollowed: ids.length,
            followedNotifications: ids.map((commentId, index) => ({ commentId, date: old + index * 60000 })),
        })
        window.__annaActivity({
            loggedUserProjects: [
                { id: 'p1', name: 'Launch' },
                { id: 'p2', name: 'Alldone Product' },
            ],
            projectChatNotifications: {
                p2: { totalFollowed: 3, newThread: chat('m1', 'm2'), otherThread: chat('m3') },
            },
        })
    })

async function checkUnreadBacklog(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1`)
    await page.getByLabel('Message Carl Code Mentor').waitFor()
    await showUnreadBacklog(page)
    const unread = page.locator('.anna-activity-card-unread')
    await unread.nth(1).waitFor()
    assert.equal(await page.locator('.anna-activity-notice').count(), 2, 'One card per chat')
    assert.deepEqual((await unread.evaluateAll(cards => cards.map(card => card.getAttribute('href')))).sort(), [
        '/projects/p2/chats/newThread/chat',
        '/projects/p2/chats/otherThread/chat',
    ])
    for (const time of await unread.locator('.anna-activity-head > time').allTextContents())
        assert.match(time, /^\d\d\.\d\d\.\d{4} \d\d:\d\d$/, 'A card from another day names its date')
    await page.locator('.anna-unread-toggle').waitFor()
    assert.deepEqual(await chatOverflow(page), { overflow: 0 }, 'Nothing is wider than the chat card')
    await unread.first().scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(BUILD, `unread-backlog-${width}.png`) })
    console.info(`PASS ${width}px: older unread messages of another project, one dated card per chat`)
}

// AT-3451: the red number of the iOS widget, tapped while Alldone is in front. What is unread arrives later.
async function checkUnreadLaunch(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.waitForFunction(() => document.querySelector('.anna-shell'))
    await page.evaluate(() => window.__followIosWidgetLaunch({ target: 'chat', unreadOnly: true, ageMs: 100 }))
    await page.locator('.anna-conversation[aria-hidden="false"]').waitFor()
    assert.equal(await page.locator('.anna-unread-toggle').count(), 0, 'Nothing is unread yet')
    const messages = page.locator('.anna-conversation [data-anna-message-id]')
    const before = await messages.count()
    await showUnreadBacklog(page)
    await page.locator('.anna-unread-toggle[aria-pressed="true"]').waitFor()
    assert.equal(await page.locator('.anna-activity-notice').count(), 2, 'Both unread chats')
    assert.equal(await messages.count(), 0, `None of the ${before} read messages`)
    await page.screenshot({ path: path.join(BUILD, `unread-launch-${width}.png`) })
    await page.locator('.anna-unread-toggle').click()
    await page.locator('.anna-unread-toggle[aria-pressed="false"]').waitFor()
    assert.equal(await messages.count(), before, 'The whole chat again')
    console.info(`PASS ${width}px: the widget's red number opens the chat with "Unread only" on`)
}

async function checkNoteWidth(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&noteWidth=1`)
    await page.getByLabel('Message Carl Code Mentor').waitFor()
    if (width <= 760) await showWorkspace(page)
    const editor = page.locator('[data-note-editor] .ql-editor')
    await editor.waitFor({ state: 'visible' })
    const editorNode = await editor.elementHandle()
    const checkGeometry = async () => {
        // Responsive store updates follow the pane's ResizeObserver. Wait for
        // the heading and editor to settle before comparing their content edges.
        await page.waitForFunction(() => {
            const header = document
                .querySelector('[data-testid="note-header"]')
                .firstElementChild.getBoundingClientRect()
            const editor = document.querySelector('[data-note-editor] .ql-editor')
            const style = getComputedStyle(editor)
            return Math.abs(header.left - editor.getBoundingClientRect().left - parseFloat(style.paddingLeft)) <= 2
        })
        const geometry = await page.locator('[data-note-editor]').evaluate(note => {
            const editor = note.querySelector('.ql-editor')
            const toolbar = note.querySelector('.ql-toolbar-container')
            const rect = node => node.getBoundingClientRect().toJSON()
            const paddings = node => [getComputedStyle(node).paddingLeft, getComputedStyle(node).paddingRight]
            const contentRect = node => {
                const box = node.getBoundingClientRect()
                const style = getComputedStyle(node)
                return {
                    left: box.left + parseFloat(style.paddingLeft),
                    right: box.right - parseFloat(style.paddingRight),
                }
            }
            return {
                note: rect(note),
                heading: rect(document.querySelector('[data-testid="note-header"]').firstElementChild),
                editor: rect(editor),
                toolbar: rect(toolbar),
                editorContent: contentRect(editor),
                toolbarContent: contentRect(toolbar),
                editorPadding: paddings(editor),
                toolbarPadding: paddings(toolbar),
                containerPadding: paddings(note.querySelector('.ql-container')),
                placeholderLeft: editor.classList.contains('ql-blank')
                    ? getComputedStyle(editor, '::before').left
                    : null,
            }
        })
        for (const content of [geometry.editorContent, geometry.toolbarContent]) {
            assert.ok(Math.abs(content.left - geometry.heading.left) <= 2, JSON.stringify(geometry))
            assert.ok(Math.abs(content.right - geometry.heading.right) <= 2, JSON.stringify(geometry))
        }
        assert.deepEqual(geometry.containerPadding, ['0px', '0px'])
        assert.ok(Math.abs(geometry.note.width - geometry.editor.width) <= 2, JSON.stringify(geometry))
        assert.ok(Math.abs(geometry.note.width - geometry.toolbar.width) <= 2, JSON.stringify(geometry))
        if (geometry.placeholderLeft !== null) assert.equal(geometry.placeholderLeft, geometry.editorPadding[0])
    }
    await checkGeometry()
    await editor.fill(
        '09.10.2026\nThe note uses the available workspace width. Keep this unsaved draft while resizing.'
    )
    if (width > 760) {
        await page.locator('.anna-divider').focus()
        await page.keyboard.press('End')
        await checkGeometry()
        assert.equal(await editor.evaluate((node, original) => node === original, editorNode), true)
    }
    await page.screenshot({ path: path.join(BUILD, `note-width-${width}.png`) })
    if (width <= 760) await showChat(page)
    await closeChat(page)
    assert.equal(await editor.evaluate((node, original) => node === original, editorNode), true)
    assert.ok((await readInput(editorNode)).includes('Keep this unsaved draft'))
    await checkGeometry()
    await page.screenshot({ path: path.join(BUILD, `note-width-alldone-${width}.png`) })
    await page.getByText('Zoom out to assistant', { exact: true }).click()
    if (width <= 760) await showWorkspace(page)
    await checkGeometry()
    assert.ok((await readInput(editorNode)).includes('Keep this unsaved draft'))
    console.info(
        `PASS ${width}px: note body, toolbar and placeholder align with the heading in both layouts; resizing and toggling preserve drafts`
    )
}

async function checkAssistantOpenFocus(page, width) {
    const mobile = width <= 760
    // Resolve the account's conversation once, as on a returning installation.
    // A genuinely uncached network load cannot create an input inside the tap.
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&assistantFocus=1`)
    await page.getByLabel('Message Carl Code Mentor').waitFor({ state: 'visible' })
    await page.waitForFunction(() => !!localStorage.getItem('alldone.annaConversation.v1:demo:p1'))
    for (const entry of ['top-bar']) {
        await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=0&assistantFocus=1`)
        const button = page.getByTestId('top-bar-assistant-mode')
        const open = async () => {
            await page.evaluate(() => (window.__assistantOpeningTap = null))
            if (mobile) await button.tap()
            else await button.click()
            await page.getByLabel('Message Carl Code Mentor').waitFor({ state: 'visible' })
        }
        // First opening mounts the cached composer synchronously.
        await open()
        const input = page.getByLabel('Message Carl Code Mentor')
        // On a touch screen the keyboard would cover the chat that just opened: the chat itself takes the
        // focus and the person taps the composer to type (iPhone Duo, 2026-12-11).
        await page.waitForFunction(
            selector => document.querySelector(selector) === document.activeElement,
            mobile ? '.anna-conversation' : '.anna-rich-composer .ql-editor'
        )
        assert.equal((await page.evaluate(() => window.__assistantOpeningTap)).focused, !mobile)
        const chatNode = await input.elementHandle()
        await input.fill('Keep my unsent message')
        const draft = await readInput(chatNode)
        assert.ok(draft.includes('Keep my unsent message'))
        await page.locator('.anna-messages').evaluate(log => {
            log.scrollTop = 0
            log.dispatchEvent(new Event('scroll'))
        })
        await closeChat(page)
        const workspace = page.getByLabel('Workspace draft')
        // This plain textarea stands in for the route's mounted document editor.
        await workspace.evaluate(node => {
            node.value = 'Keep my workspace edit'
            node.dispatchEvent(new Event('input', { bubbles: true }))
        })
        const workspaceNode = await workspace.elementHandle()
        assert.equal(
            await readInput(workspaceNode),
            'Keep my workspace edit',
            'Workspace draft must be set before opening'
        )
        await open()
        const tap = await page.evaluate(() => window.__assistantOpeningTap)
        assert.deepEqual(tap, { focused: !mobile, latest: true })
        assert.equal(await input.evaluate((node, original) => node === original, chatNode), true)
        assert.equal(await readInput(chatNode), draft)
        assert.equal(
            await readInput(workspaceNode),
            'Keep my workspace edit',
            `${width}px ${entry} preserves workspace draft`
        )
        // Late attachment/image layout must follow too, even though no message
        // id/text changed and the fixed-height viewport stayed the same size.
        await page.locator('.anna-messages > div').evaluate(content => {
            const lateImage = document.createElement('div')
            lateImage.style.height = '600px'
            content.appendChild(lateImage)
        })
        await page.waitForFunction(() => {
            const log = document.querySelector('.anna-messages')
            return log.scrollHeight - log.scrollTop - log.clientHeight < 2
        })
        await page.locator('.anna-messages').evaluate(log => {
            log.scrollTop = 0
            log.dispatchEvent(new Event('scroll'))
            const lateImage = document.createElement('div')
            lateImage.style.height = '300px'
            log.firstElementChild.appendChild(lateImage)
        })
        await page.waitForTimeout(100)
        assert.equal(await page.locator('.anna-messages').evaluate(log => log.scrollTop), 0)
        // Repeated deactivation/reactivation on the same mounted conversation.
        for (let cycle = 0; cycle < 2; cycle++) {
            await page.locator('.anna-messages').evaluate(log => {
                log.scrollTop = 0
                log.dispatchEvent(new Event('scroll'))
            })
            await closeChat(page)
            await open()
            assert.deepEqual(await page.evaluate(() => window.__assistantOpeningTap), {
                focused: !mobile,
                latest: true,
            })
        }
        // The global mode switch is used by zoom/URL-based navigation, outside
        // the shared top-bar/sidebar action. It must also discard old positions.
        await page.locator('.anna-messages').evaluate(log => {
            log.scrollTop = 0
            log.dispatchEvent(new Event('scroll'))
        })
        await closeChat(page)
        await page.evaluate(() => window.zoomAnna(true))
        await page.waitForFunction(() => {
            const log = document.querySelector('.anna-messages')
            return log.scrollHeight - log.scrollTop - log.clientHeight < 2
        })
        // Back or Forward to an entry of the chat shows its latest message; one left in Both never turns
        // Both on by itself, Alldone stays in front (AT-3361).
        for (const layout of ['1', 'chat']) {
            await page.locator('.anna-messages').evaluate(log => {
                log.scrollTop = 0
                log.dispatchEvent(new Event('scroll'))
            })
            await closeChat(page)
            await page.evaluate(next => {
                const url = new URL(location.href)
                url.searchParams.set('assistant', next)
                history.replaceState(null, '', url)
                window.dispatchEvent(new PopStateEvent('popstate'))
            }, layout)
            if (layout === '1') {
                await page.waitForTimeout(100)
                assert.equal(await page.locator('.anna-fullscreen').count(), 1, 'Going back never opens Both')
                assert.equal(new URL(page.url()).searchParams.has('assistant'), false)
                continue
            }
            await page.waitForFunction(() => {
                const log = document.querySelector('.anna-messages')
                return log.clientHeight > 0 && log.scrollHeight - log.scrollTop - log.clientHeight < 2
            })
        }
        if (mobile) {
            // Simulate the message viewport shrinking as the keyboard opens.
            // This checks layout/following, not a physical software keyboard.
            await page.setViewportSize({ width, height: 540 })
            await page.waitForFunction(() => {
                const log = document.querySelector('.anna-messages')
                return log.scrollHeight - log.scrollTop - log.clientHeight < 2
            })
            await page.screenshot({ path: path.join(BUILD, `assistant-focus-${entry}-${width}.png`) })
            // The top-bar entry is also used when the mobile workspace hides chat.
            await showWorkspace(page)
            await page.evaluate(() => (window.__assistantOpeningTap = null))
            await page.getByTestId('top-bar-assistant-mode').tap()
            assert.deepEqual(await page.evaluate(() => window.__assistantOpeningTap), {
                focused: !mobile,
                latest: true,
            })
            // Resizing must respect a user who deliberately reads older messages.
            await page.locator('.anna-messages').evaluate(log => {
                log.scrollTop = 0
                log.dispatchEvent(new Event('scroll'))
            })
            await page.setViewportSize({ width, height: 900 })
            await page.waitForTimeout(100)
            assert.equal(await page.locator('.anna-messages').evaluate(log => log.scrollTop), 0)
        }
    }
    // Cold load: neither conversation nor composer exists inside the gesture.
    // Scroll must still complete if focus has moved to the workspace meanwhile.
    for (const retainFocus of [true, false]) {
        await page.evaluate(() => localStorage.removeItem('alldone.annaConversation.v1:demo:p1'))
        await page.goto(
            `http://127.0.0.1:${server.address().port}/?assistant=0&assistantFocus=1&slowConversation=1&coldConversation=1`
        )
        await page.getByTestId('top-bar-assistant-mode').click()
        // AT-3119: the cold chat shows its skeleton and an inert composer, never an empty card.
        await page.getByTestId('anna-conversation-skeleton').waitFor({ state: 'visible' })
        await page.locator('.anna-composer-skeleton').waitFor({ state: 'visible' })
        if (!retainFocus) {
            if (mobile) await showWorkspace(page)
            else await openBoth(page)
            await page.getByLabel('Workspace draft').focus()
        }
        await page.getByLabel('Message Carl Code Mentor').waitFor({ state: 'attached' })
        if (retainFocus) {
            await page.waitForFunction(
                selector => document.querySelector(selector) === document.activeElement,
                mobile ? '.anna-conversation' : '.anna-rich-composer .ql-editor'
            )
        } else {
            assert.equal(
                await page.getByLabel('Workspace draft').evaluate(node => node === document.activeElement),
                true
            )
            if (mobile) await showChat(page)
        }
        await page.waitForFunction(() => {
            const log = document.querySelector('.anna-messages')
            return log.clientHeight > 0 && log.scrollHeight - log.scrollTop - log.clientHeight < 2
        })
    }
    console.info(
        `PASS ${width}px: every assistant entry/reactivation scrolls to bottom; focus, drafts and late layout follow verified`
    )
}

async function checkCallAudioControls(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1`)
    const editor = page.getByLabel('Message Carl Code Mentor')
    await editor.waitFor()
    const originalEditor = await editor.elementHandle()
    const geometry = () =>
        page.evaluate(() => {
            const rect = selector => {
                const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect()
                return { x, y, width, height }
            }
            return { field: rect('.anna-composer-field'), form: rect('.anna-composer'), log: rect('.anna-messages') }
        })
    const sameGeometry = async (before, state) =>
        assert.deepEqual(await geometry(), before, `${width}px ${state}: no layout jump`)
    const inputMeter = page.getByRole('progressbar', { name: 'Microphone level', exact: true })
    const outputMeter = page.getByRole('progressbar', { name: 'Audio output level', exact: true })
    for (const draft of ['', 'Keep this draft\nwith several lines\nand its exact footprint']) {
        await editor.fill(draft.split('\n')[0])
        for (const line of draft.split('\n').slice(1)) {
            await editor.press('ControlOrMeta+End')
            await editor.press('Shift+Enter')
            await page.keyboard.insertText(line)
        }
        const savedDraft = await readInput(originalEditor)
        if (draft)
            assert.ok(savedDraft.includes('and its exact footprint'), 'Multiline draft was entered through Quill')
        await page.waitForTimeout(300)
        const before = await geometry()
        await page.evaluate(() => window.__annaVoiceCall({ status: 'connecting' }))
        await page.getByTestId('voice-call-connecting').waitFor()
        await sameGeometry(before, 'connecting')
        await page.evaluate(() => window.__annaVoiceCall({ status: 'connected', voiceSeconds: 65 }))
        await inputMeter.waitFor()
        assert.equal(await editor.isVisible(), false)
        assert.equal(await page.locator('.anna-composer-footer').isVisible(), false)
        assert.equal(await page.getByRole('timer').textContent(), '1:05')
        await sameGeometry(before, 'connected')
        if (!draft) {
            const meterBoxes = await Promise.all([inputMeter.boundingBox(), outputMeter.boundingBox()])
            meterBoxes.forEach(box =>
                // AT-3262: the composer's call summary is one 24px row, so its meters are 22px.
                assert.deepEqual({ width: box.width, height: box.height }, { width: 7, height: 22 })
            )
            for (const node of await page.locator('.anna-call-audio button, .anna-call-meter').all()) {
                const box = await node.boundingBox()
                const field = before.field
                assert.ok(
                    box.x >= field.x &&
                        box.y >= field.y &&
                        box.x + box.width <= field.x + field.width + 1 &&
                        box.y + box.height <= field.y + field.height + 1,
                    JSON.stringify({ field, box })
                )
            }
            await page.waitForTimeout(150)
            await page.screenshot({ path: path.join(BUILD, `call-audio-${width}.png`) })
            console.info(JSON.stringify({ width, emptyComposer: before.field, verticalMeters: meterBoxes }))
        }
        await page.getByRole('button', { name: 'Audio settings', exact: true }).click()
        const settings = page.getByRole('dialog', { name: 'Audio settings', exact: true })
        await settings.waitFor()
        // The shared mobile sheet animates in; measure its settled bounds.
        await page.waitForFunction(() => {
            const node = document.querySelector('.anna-call-settings')
            const rect = node?.getBoundingClientRect()
            return rect && rect.y >= 0 && rect.bottom <= innerHeight + 1
        })
        await sameGeometry(before, 'device settings open')
        const box = await settings.boundingBox()
        assert.ok(
            box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= 901,
            JSON.stringify(box)
        )
        for (const selector of await settings.locator('select').all()) {
            const selectBox = await selector.boundingBox()
            assert.ok(selectBox.x + selectBox.width <= box.x + box.width, 'device dropdown fits popup')
        }
        await page.getByLabel('Audio input', { exact: true }).selectOption('headset')
        await page.getByLabel('Audio output', { exact: true }).selectOption('headphones')
        await page.waitForFunction(
            () =>
                document.querySelector('select[aria-label="Audio input"]').value === 'headset' &&
                document.querySelector('select[aria-label="Audio output"]').value === 'headphones'
        )
        await settings.getByRole('button', { name: 'Close', exact: true }).focus()
        await page.keyboard.press('Escape')
        await settings.waitFor({ state: 'hidden' })
        assert.equal(
            await page
                .getByRole('button', { name: 'Audio settings', exact: true })
                .evaluate(node => document.activeElement === node),
            true
        )
        await page.getByLabel('Mute assistant call', { exact: true }).click()
        await page.waitForFunction(
            () => document.querySelector('.anna-call-meter').getAttribute('aria-valuenow') === '0'
        )
        assert.equal(await outputMeter.getAttribute('aria-valuenow'), '80')
        await page.getByLabel('Unmute assistant call', { exact: true }).click()
        await page.getByLabel('Mute assistant call', { exact: true }).focus()
        await page.keyboard.press('Space')
        assert.equal(
            await page.getByLabel('Unmute assistant call', { exact: true }).getAttribute('aria-pressed'),
            'true'
        )
        await page.keyboard.press('Enter')
        assert.equal(
            await page.getByLabel('Mute assistant call', { exact: true }).getAttribute('aria-pressed'),
            'false'
        )
        await page.evaluate(() => window.__annaVoiceLevels({ input: { level: 0 }, output: { level: 0 } }))
        await page.waitForFunction(() =>
            Array.from(document.querySelectorAll('.anna-call-meter')).every(
                n => n.getAttribute('aria-valuenow') === '0'
            )
        )
        await page.evaluate(() => window.__annaVoiceLevels({ input: { level: 0.25 }, output: { level: 0.64 } }))
        await page.evaluate(() => window.__annaVoiceCall({ needsAudioPlayback: true }))
        await sameGeometry(before, 'audio recovery')
        await page.getByLabel('Enable call audio').click()
        await page.evaluate(() => window.__annaVoiceCall({ status: 'ending' }))
        await sameGeometry(before, 'ending')
        assert.equal(await page.getByLabel('End call', { exact: true }).isDisabled(), true)
        await page.evaluate(() => window.__annaVoiceCall({ status: 'connected' }))
        await page.getByLabel('End call', { exact: true }).click()
        await editor.waitFor({ state: 'visible' })
        assert.equal(await readInput(originalEditor), savedDraft)
        assert.equal(
            await originalEditor.evaluate(node => node === document.querySelector('.anna-rich-composer .ql-editor')),
            true
        )
        await sameGeometry(before, 'ended')
    }
    if (width === 1440) {
        // The "Hide workspace — chat only" button is gone (the top strip leads there).
        await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=chat`)
        await editor.waitFor()
        await page.locator('.anna-chat-only').waitFor()
        await page.waitForTimeout(300)
        const wideBefore = await geometry()
        await page.evaluate(() => window.__annaVoiceCall({ status: 'connected' }))
        await inputMeter.waitFor()
        await sameGeometry(wideBefore, 'wide chat call')
        await page.setViewportSize({ width: 800, height: 900 })
        await page.waitForTimeout(300)
        const resizedCall = await geometry()
        await page.getByLabel('End call', { exact: true }).click()
        await editor.waitFor({ state: 'visible' })
        await sameGeometry(resizedCall, 'resize during call, then return to text')
        await page.setViewportSize({ width, height: 900 })
        await page.waitForTimeout(300)
    }
    // A platform without device APIs still shows both meters and explains system routing.
    await page.evaluate(() => {
        window.__annaVoiceLevels({ devices: { supportsInputSelection: false, supportsOutputSelection: false } })
        window.__annaVoiceCall({ status: 'connected' })
    })
    await page.getByRole('button', { name: 'Audio settings', exact: true }).click()
    await page.getByText('Choose audio devices in your browser or system settings', { exact: true }).waitFor()
    assert.equal(await page.locator('.anna-call-settings select').count(), 0)
    assert.equal(await page.getByRole('progressbar').count(), 2)
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByLabel('End call', { exact: true }).click()
    if (width === 390) {
        await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&language=de`)
        await page.getByLabel('Nachricht an Carl Code Mentor').waitFor()
        await page.waitForTimeout(300)
        const before = await geometry()
        await page.locator('.anna-composer').screenshot({ path: path.join(BUILD, 'composer-before-de-390.png') })
        await page.evaluate(() => window.__annaVoiceCall({ status: 'connected', voiceSeconds: 65 }))
        await page.getByRole('progressbar', { name: 'Audioausgangspegel', exact: true }).waitFor()
        await sameGeometry(before, 'German connected')
        await page.waitForTimeout(150)
        await page.locator('.anna-composer').screenshot({ path: path.join(BUILD, 'call-compact-de-390.png') })
        await page.getByRole('button', { name: 'Audioeinstellungen', exact: true }).click()
        await page.getByLabel('Audioeingang', { exact: true }).waitFor()
        await page.getByLabel('Audioausgang', { exact: true }).waitFor()
        await page.waitForFunction(
            () => document.querySelector('.anna-call-settings').getBoundingClientRect().bottom <= innerHeight + 1
        )
        await page.screenshot({ path: path.join(BUILD, 'call-settings-de-390.png') })
    }
    console.info(
        `PASS ${width}px: exact composer/form/transcript geometry through every call state, multiline draft, vertical meters, device popup, routing fallback, mute/recovery/hangup`
    )
}

// AT-2903/AT-3034: the assistant picker switches the chat to another project and its assistant. It sits
// first in the composer's toolbar. AT-3055: it is the only switch; the composer shows no project chip.
async function checkProjectSwitcher(page, width) {
    await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&projects=1`)
    const picker = page.locator('.anna-composer-toolbar .anna-assistant-picker')
    await picker.waitFor({ state: 'visible' })
    await page.locator('.anna-composer-toolbar').waitFor({ state: 'visible' })
    // AT-3024: "Automatic" (the default assistant) is the default selection.
    assert.equal(await picker.getAttribute('aria-label'), 'Assistant: Carl Code Mentor')
    // AT-3029/AT-3032/AT-3162: the assistant, +, the model and Templates on the left; mic, call and send on
    // the right. An empty draft shows its mic in Send's place instead (AT-3025), so it has no Send button.
    const TEMPLATES = '[data-testid="assistant-task-search-button"]'
    const EMPTY_ORDER = [
        '.anna-assistant-picker',
        '[aria-label="Select kind of file to add"]',
        '[aria-label^="Select model"]',
        TEMPLATES,
        '.anna-voice-button',
        '[aria-label="Dictate"]',
    ]
    const TYPED_ORDER = [
        '.anna-assistant-picker',
        '[aria-label="Select kind of file to add"]',
        '[aria-label^="Select model"]',
        TEMPLATES,
        '[aria-label="Dictate"]',
        '.anna-voice-button',
        '.anna-send',
    ]
    const fits = selectors =>
        page.evaluate(selectors => {
            const toolbar = document.querySelector('.anna-composer-toolbar')
            const box = toolbar.getBoundingClientRect()
            const shown = node => {
                const rect = node.getBoundingClientRect()
                return rect.width > 0 && rect.height > 0
            }
            const items = [...toolbar.querySelectorAll('button, [role="button"]')]
                .filter(shown)
                .map(node => node.getBoundingClientRect())
            const order = selectors.map(selector =>
                [...toolbar.querySelectorAll(selector)].find(shown)?.getBoundingClientRect()
            )
            const last = order[order.length - 1]
            const tools = toolbar.querySelector('.anna-composer-tools').getBoundingClientRect()
            const actions = toolbar.querySelector('.anna-composer-actions').getBoundingClientRect()
            // AT-3055: no project chip (nor its slot) anywhere in the composer.
            const chipInComposer = !!document.querySelector(
                '.anna-composer .anna-project-chip, .anna-composer .anna-composer-project'
            )
            const composer = document.querySelector('.anna-composer').getBoundingClientRect()
            const templates = toolbar.querySelector('[data-testid="assistant-task-search-button"]')
            return {
                chipInComposer,
                templatesLabel: templates.textContent.replace(/\p{Co}/gu, '').trim(),
                // Icon only in a composer narrower than 460px while it carries the assistant picker.
                templatesExpected: composer.width < 460 ? '' : 'Templates',
                composerWidth: composer.width,
                templatesName: templates.getAttribute('aria-label'),
                inside: items.every(item => item.left >= box.left - 1 && item.right <= box.right + 1),
                toolbarOverflow: toolbar.scrollWidth - toolbar.clientWidth,
                pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                send: !!last && last.right <= box.right + 1,
                micCount: [...toolbar.querySelectorAll('[aria-label="Dictate"]')].filter(shown).length,
                ordered:
                    order.every(Boolean) &&
                    order.every((rect, index) => index === 0 || rect.left >= order[index - 1].right - 1),
                aligned: tools.left <= box.left + 1 && actions.right >= box.right - 1,
                sameRow: order.every(
                    rect => rect && Math.abs(rect.top + rect.height / 2 - (box.top + box.height / 2)) <= 2
                ),
            }
        }, selectors)
    const assertToolbar = async selectors => {
        const geometry = await fits(selectors)
        assert.ok(
            !geometry.chipInComposer &&
                geometry.templatesName === 'Templates' &&
                geometry.templatesLabel === geometry.templatesExpected &&
                geometry.inside &&
                geometry.send &&
                geometry.micCount === 1 &&
                geometry.ordered &&
                geometry.aligned &&
                geometry.sameRow &&
                geometry.toolbarOverflow <= 1 &&
                geometry.pageOverflow <= 0,
            `${width}px ${JSON.stringify(geometry)}`
        )
    }
    await assertToolbar(EMPTY_ORDER)
    await page.screenshot({ path: path.join(BUILD, `project-switcher-toolbar-${width}.png`) })
    const input = page.getByLabel('Message Carl Code Mentor')
    await input.fill('Unsent for the product team')
    await page.locator('.anna-send').waitFor({ state: 'visible' })
    await assertToolbar(TYPED_ORDER)
    await page.screenshot({ path: path.join(BUILD, `project-switcher-toolbar-typed-${width}.png`) })
    // AT-3032: Templates (the assistant line's button and list) opens from the composer: upwards
    // next to its button on desktop, not pushed into the workspace pane; a bottom sheet on phones.
    await page.locator(TEMPLATES).click()
    await page.getByPlaceholder('Search pre-configured tasks').waitFor({ state: 'visible' })
    await page.waitForTimeout(400)
    const templatesPlacement = await page.evaluate(() => {
        const button = document.querySelector('[data-testid="assistant-task-search-button"]').getBoundingClientRect()
        const search = [...document.querySelectorAll('input')].find(
            node => node.placeholder === 'Search pre-configured tasks'
        )
        const card = (search.closest('.react-tiny-popover-container') || search).getBoundingClientRect()
        return {
            popover: !!search.closest('.react-tiny-popover-container'),
            above: card.bottom <= button.top + 1,
            nearButton: Math.abs(card.left - button.left) <= 24,
            inWindow:
                card.left >= -1 && card.right <= innerWidth + 1 && card.top >= -1 && card.bottom <= innerHeight + 1,
            card: card.toJSON(),
            button: button.toJSON(),
        }
    })
    if (templatesPlacement.popover)
        assert.ok(
            templatesPlacement.above && templatesPlacement.nearButton && templatesPlacement.inWindow,
            `${width}px ${JSON.stringify(templatesPlacement)}`
        )
    else assert.ok(templatesPlacement.inWindow, `${width}px ${JSON.stringify(templatesPlacement)}`)
    await page.screenshot({ path: path.join(BUILD, `templates-open-${width}.png`) })
    await page.keyboard.press('Escape')
    await page.getByPlaceholder('Search pre-configured tasks').waitFor({ state: 'detached' })
    await picker.click()
    const menu = page.locator('.anna-project-menu')
    await menu.waitFor({ state: 'visible' })
    const placement = await page.evaluate(() => {
        const menu = document.querySelector('.anna-project-menu').getBoundingClientRect()
        return {
            inside: menu.left >= -1 && menu.right <= innerWidth + 1 && menu.top >= 0 && menu.bottom <= innerHeight,
            menu: menu.toJSON(),
        }
    })
    assert.ok(placement.inside, JSON.stringify(placement))
    // The assistant list: "Automatic" and each project with an assistant of its own (AT-3034).
    // Project assistants load once the menu is open (AT-2386).
    await menu.locator('.anna-project-option', { hasText: 'Alldone CTO' }).waitFor()
    const rows = await menu.locator('.anna-project-option-text').allTextContents()
    assert.deepEqual(rows, [
        'Carl Code MentorLet Alldone pick the project for you',
        'Alldone CTOAlldone Product with a rather long project name · Visible to project members',
    ])
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(BUILD, `project-switcher-menu-${width}.png`) })
    await menu.locator('.anna-project-option', { hasText: 'Alldone Product' }).click()
    await menu.waitFor({ state: 'detached' })
    const product = page.getByLabel('Message Alldone CTO')
    await product.waitFor()
    assert.equal(await readInput(product), 'Unsent for the product team', 'The draft survives the switch')
    assert.equal(await picker.getAttribute('aria-label'), 'Assistant: Alldone CTO')
    assert.equal(await picker.locator('.anna-composer-assistant-avatar').textContent(), 'A')
    await page.waitForFunction(() =>
        [...document.querySelectorAll('.anna-date-divider')].some(node => node.textContent.includes('Alldone CTO'))
    )
    // The draft survived, so Send is back after the switch.
    await assertToolbar(TYPED_ORDER)
    await page.screenshot({ path: path.join(BUILD, `project-switcher-switched-${width}.png`) })
    // Reloading on the same day keeps the selection.
    await page.reload()
    await page.getByLabel('Message Alldone CTO').waitFor()
    // And switching back ("Automatic") returns to the default project's assistant.
    await picker.click()
    await page.locator('.anna-project-option', { hasText: 'Carl Code Mentor' }).click()
    await page.getByLabel('Message Carl Code Mentor').waitFor()
    // The chat shows only the chosen project's own thread (AT-3036). The default project's needs no
    // project name above it, so the other project's divider goes.
    assert.equal(await picker.getAttribute('aria-label'), 'Assistant: Carl Code Mentor')
    await page.locator('.anna-date-divider', { hasText: 'Alldone Product' }).waitFor({ state: 'detached' })
    await page.getByText('Please organize the launch and keep me updated.', { exact: true }).waitFor()
    console.info(
        `PASS ${width}px: no composer chip, assistant picker menu in the window, assistant switch, draft kept, reload and switch back`
    )
}

async function main() {
    const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const browser = await chromium.launch({
        headless: true,
        ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
        ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}),
    })
    try {
        for (const width of process.env.MOBILE_NAVIGATION_ONLY ||
        process.env.FLOATING_WORKSPACE_ONLY ||
        process.env.LAUNCH_LAYOUT_ONLY ||
        process.env.LAYOUT_ONLY ||
        process.env.ACTIVITY_ONLY ||
        process.env.UNREAD_BACKLOG_ONLY ||
        process.env.SENDING_ONLY ||
        process.env.NOTE_WIDTH_ONLY ||
        process.env.ASSISTANT_FOCUS_ONLY ||
        process.env.CALL_AUDIO_ONLY ||
        process.env.VM_ONLY ||
        process.env.PROJECT_SWITCH_ONLY
            ? [1440, 1024, 390, 320]
            : [1440, 1024, 390]) {
            const page = await browser.newPage({
                viewport: { width, height: 900 },
                hasTouch: !!process.env.ASSISTANT_FOCUS_ONLY && width <= 760,
            })
            const errors = []
            page.setDefaultTimeout(15000)
            page.on('pageerror', error => {
                errors.push(error.message)
                console.error(error.stack)
            })
            if (process.env.PROJECT_SWITCH_ONLY) {
                await checkProjectSwitcher(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.CALL_AUDIO_ONLY) {
                await checkCallAudioControls(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.ASSISTANT_FOCUS_ONLY) {
                await checkAssistantOpenFocus(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.LAUNCH_LAYOUT_ONLY) {
                await checkLaunchLayout(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.VM_ONLY) {
                await checkVmWorkspace(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.NOTE_WIDTH_ONLY) {
                await checkNoteWidth(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.ACTIVITY_ONLY) {
                await checkActivityNotices(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.UNREAD_BACKLOG_ONLY) {
                await checkUnreadBacklog(page, width)
                await checkUnreadLaunch(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.SENDING_ONLY) {
                await checkImmediateSending(page, width)
                assert.deepEqual(errors, [])
                console.info(`PASS ${width}px: immediate live activity card, follow-up, retry and preserved drafts`)
                await page.close()
                continue
            }
            if (process.env.REVEAL_ONLY) {
                await checkWorkspaceReveal(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.LAYOUT_ONLY) {
                await checkLaunchLayout(page, width)
                await checkAssistantLayouts(page, width)
                await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1`)
                await page.getByLabel('Message Carl Code Mentor').waitFor()
                if (width <= 760) await showWorkspace(page)
                await checkWorkspaceOverlays(page, width)
                await checkSurfaceSelectorLayout(page, width)
                await checkBrowserReturn(page, width)
                await checkVmWorkspace(page, width)
                await checkBrowserLogin(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.MOBILE_NAVIGATION_ONLY || process.env.FLOATING_WORKSPACE_ONLY) {
                await checkSurfaceSelectorLayout(page, width)
                await checkBrowserReturn(page, width)
                await checkVmWorkspace(page, width)
                await checkBrowserLogin(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            if (process.env.SHARED_WORKSPACE_ONLY) {
                await checkImmediateSending(page, width)
                await checkWorkspaceReveal(page, width)
                await checkBrowserLogin(page, width)
                assert.deepEqual(errors, [])
                console.info(`PASS ${width}px: workspace editing keeps assistant work available without locks`)
                await page.close()
                continue
            }
            await checkDictation(page, width)
            if (process.env.DICTATION_ONLY) {
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            await checkBrowserReturn(page, width)
            if (process.env.BROWSER_RETURN_ONLY) {
                await checkBrowserLogin(page, width)
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            await checkVmWorkspace(page, width)
            await checkBrowserLogin(page, width)
            if (process.env.LOGIN_ONLY) {
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            await checkWorkspaceReveal(page, width)
            if (process.env.REVEAL_ONLY) {
                assert.deepEqual(errors, [])
                await page.close()
                continue
            }
            const validated =
                width === 1440
                    ? page.waitForEvent('console', {
                          predicate: message => message.text() === 'Anna fixture conversation validated',
                      })
                    : null
            // Preserve the actual UI failure if it happens before this event;
            // closing the page must not replace it with an unhandled rejection.
            validated?.catch(() => {})
            await page.goto(`http://127.0.0.1:${server.address().port}/?assistant=1&slowConversation=1`)
            // The transport takes six seconds; the cached chat and composer
            // must already be usable before either backend request completes.
            await page.getByLabel('Message Carl Code Mentor').waitFor({ state: 'visible', timeout: 2000 })
            assert.equal(await page.getByText('Loading conversation…', { exact: true }).count(), 0)
            await page.getByLabel('Message Carl Code Mentor').fill('Unsent conversation draft')
            if (validated) {
                await validated
                assert.equal(await readInput(page.getByLabel('Message Carl Code Mentor')), 'Unsent conversation draft')
            }
            if (width <= 760) await showWorkspace(page)
            await page.getByLabel('Workspace draft').fill('Unsaved workspace edit')
            await checkWorkspaceOverlays(page, width)
            await page.screenshot({ path: path.join(BUILD, `workspace-${width}.png`) })
            const workspace = await page.getByLabel('Workspace draft').elementHandle()
            const chat = await page.getByLabel('Message Carl Code Mentor').elementHandle()
            await closeChat(page)
            assert.equal(await readInput(workspace), 'Unsaved workspace edit')
            await page.getByText('Zoom out to assistant', { exact: true }).click()
            if (width <= 760) await showChat(page)
            assert.equal(await readInput(chat), 'Unsent conversation draft')
            assert.equal(await readInput(workspace), 'Unsaved workspace edit')
            const geometry = await page.evaluate(() => ({
                width: document.documentElement.clientWidth,
                scrollWidth: document.documentElement.scrollWidth,
                chat: document.querySelector('.anna-conversation').getBoundingClientRect().toJSON(),
                workspace: document.querySelector('.anna-stage').getBoundingClientRect().toJSON(),
            }))
            assert.ok(geometry.scrollWidth <= geometry.width + 1, JSON.stringify(geometry))
            if (width > 760) assert.ok(geometry.chat.right <= geometry.workspace.left, 'Desktop panes overlap')
            else assert.equal(await page.locator('.anna-stage').getAttribute('aria-hidden'), 'true')
            await page.screenshot({ path: path.join(BUILD, `chat-${width}.png`) })
            assert.equal(new URL(page.url()).searchParams.get('assistant'), '1')
            await page.reload()
            // A reload keeps the view: on desktop both cards (the picker sits above the screen), on a phone the chat.
            await screenPicker(page).waitFor({ state: 'visible' })
            assert.equal(await page.locator('.anna-stage').getAttribute('aria-hidden'), String(width <= 760))
            await closeChat(page)
            assert.equal(new URL(page.url()).searchParams.has('assistant'), false)
            // Without a layout in the address the saved home mode decides the view (AT-3356): the assistant alone
            // for an account that has not set one, Alldone alone for "app first".
            await page.reload()
            await page.locator('.anna-chat-only').waitFor({ state: 'attached' })
            assert.equal(await page.locator('.anna-stage').getAttribute('aria-hidden'), 'true', 'never opens Both')
            assert.equal(new URL(page.url()).searchParams.get('assistant'), 'chat')
            await page.goto(`http://127.0.0.1:${server.address().port}/?homeMode=app`)
            await page.reload()
            await page.getByText('Zoom out to assistant', { exact: true }).waitFor({ state: 'visible' })
            assert.equal(await page.locator('.anna-fullscreen').count(), 1, 'Alldone alone survives the reload')
            assert.equal(await page.locator('.anna-header, .anna-stage-bar').count(), 0, 'and shows no chat header')
            assert.equal(new URL(page.url()).searchParams.has('assistant'), false)
            await checkImmediateSending(page, width)
            assert.deepEqual(errors, [])
            console.log(
                `PASS ${width}px: cached chat opens during a six-second server delay; editors survive zoom; layouts survive reload; dialogs, popups and notifications stay inside Alldone; immediate messages, follow-up sends and retry preserve drafts; no overflow or runtime errors`
            )
            await page.close()
        }
    } finally {
        await browser.close()
        server.close()
    }
}
main().catch(error => {
    console.error(error)
    server.close()
    process.exitCode = 1
})
