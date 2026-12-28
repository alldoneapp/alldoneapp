/**
 * AT-3323 scenarios, run once per viewport by run.js. See run.js for what is asserted and why.
 * Desktop uses the real mouse/keyboard; the phone viewport uses real touch input (Playwright
 * touchscreen taps and CDP touch scroll gestures), so a touch that scrolls the note produces the
 * browser's own pointercancel, exactly as on a device.
 */
const path = require('path')

const settle = page => page.waitForTimeout(350)

exports.run = async ({ page, ctx, kind, check, shotsDir, expandedDelta, browserName = 'chromium' }) => {
    const mobile = kind === 'mobile'
    // CDP (raw touch swipes) is Chromium-only; WebKit scrolls the canvas programmatically instead.
    const cdp = browserName === 'chromium' ? await ctx.newCDPSession(page) : null
    const layout = () => page.evaluate(() => window.__layout())
    const shots = []
    const shot = async (id, caption) => {
        if (!shotsDir) return
        const file = `${kind}-${id}.png`
        await page.screenshot({ path: path.join(shotsDir, file) })
        shots.push({ file, caption })
    }

    const base = await layout()
    const isExpanded = state => state.canvasTop <= base.canvasTop - expandedDelta
    const isFull = state => Math.abs(state.canvasTop - base.canvasTop) <= 2

    const press = async point => {
        if (mobile) await page.touchscreen.tap(point.x, point.y)
        else await page.mouse.click(point.x, point.y)
    }
    const pressSelector = async selector => {
        const box = await page.evaluate(sel => window.__rectOf(sel), selector)
        if (!box || !box.width) return false
        await press({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
        return true
    }
    const pressText = async word => {
        let point = await page.evaluate(w => window.__textPoint(w), word)
        if (!point) {
            await page.evaluate(w => window.__revealText(w), word)
            await page.waitForTimeout(100)
            point = await page.evaluate(w => window.__textPoint(w), word)
        }
        if (!point) {
            await page.screenshot({ path: `/tmp/at3323-fail-${kind}.png` })
            console.log(JSON.stringify(await layout()))
            throw new Error(`${kind}: "${word}" not visible`)
        }
        await press(point)
    }
    // A real scroll gesture over the note: wheel on desktop, a finger swipe on the phone.
    const scrollBy = async dy => {
        const box = await page.evaluate(() => window.__rectOf('.ql-editor'))
        const x = Math.round(box.x + Math.min(box.width / 2, 180))
        const y = Math.round(Math.min(box.y + box.height, 700) / 2 + 200)
        if (mobile && !cdp) {
            await page.evaluate(delta => {
                const { scrollTop } = window.__layout()
                window.__setCanvasScrollTop(Math.max(0, scrollTop + delta))
            }, dy)
        } else if (mobile) {
            // Finger swipes made of raw touch events (CDP's synthesized gesture does not reach a
            // react-native-web ScrollView in headless Chromium). The browser cancels the pointer
            // as soon as it starts panning, exactly as on a phone.
            const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
            const swipe = Math.sign(dy) * 400
            for (let left = Math.abs(dy); left > 0; left -= 400) {
                const startY = swipe > 0 ? 760 : 360
                await touch('touchStart', [{ x, y: startY }])
                for (let step = 1; step <= 10; step++) {
                    await touch('touchMove', [{ x, y: startY - (swipe * step) / 10 }])
                    await page.waitForTimeout(16)
                }
                await touch('touchEnd', [])
                await page.waitForTimeout(60)
            }
        } else {
            await page.mouse.move(x, y)
            await page.mouse.wheel(0, dy)
        }
        await settle(page)
    }
    const timeline = async action => {
        await page.evaluate(() => window.__startTimeline())
        await action()
        await page.waitForTimeout(400)
        return page.evaluate(() => window.__stopTimeline())
    }
    const caretParagraph = () =>
        page.evaluate(() => {
            const selection = window.getSelection()
            const node = selection && selection.anchorNode
            const block = node && (node.nodeType === 1 ? node : node.parentElement).closest('p, h1, h2, h3')
            return block ? block.textContent.slice(0, 13) : null
        })

    // 1. Open: full header. The editor's own focus on open is not editing.
    check(`${kind}: opens with the full header`, base.canvasTop > 150, base)
    await shot('01-open', 'Note opened: full header with tags and tab bar; nothing changes until the user edits.')

    // 2. Reading: scrolling without editing keeps the full header (the old scroll trigger is gone).
    await scrollBy(700)
    let state = await layout()
    check(`${kind}: scrolling without editing keeps the full header`, isFull(state) && state.scrollTop > 200, state)
    await shot(
        '02-scrolled-reading',
        'Scrolled while only reading: the header stays big (before AT-3323 this collapsed it).'
    )
    await page.evaluate(() => window.__setCanvasScrollTop(0))
    await settle(page)

    // 3. Click/tap into the text at the very top: expanded at once, in one step, caret where pressed.
    const samples = await timeline(() => pressText('Paragraph 2.'))
    state = await layout()
    const changes = samples.filter((value, index) => index > 0 && value !== samples[index - 1]).length
    check(
        `${kind}: a ${mobile ? 'tap' : 'click'} into the text expands the canvas at the top of the note`,
        isExpanded(state) && state.scrollTop === 0,
        state
    )
    check(`${kind}: the expand is a single layout step (no bounce)`, changes <= 1, {
        changes,
        samples: samples.slice(0, 12),
    })
    check(`${kind}: the editor has focus`, state.editorFocused, state)
    const caret = await caretParagraph()
    check(`${kind}: the caret is in the paragraph that was pressed`, caret === 'Paragraph 2. ', { caret })
    await shot('03-editing-top', 'Click/tap into the text at the top: expanded canvas and compact header right away.')

    // 4. While editing, scroll position is irrelevant — down and back to the very top.
    await scrollBy(900)
    state = await layout()
    check(`${kind}: editing + scrolled down stays expanded`, isExpanded(state) && state.scrollTop > 300, state)
    await shot('04-editing-scrolled', 'Editing and scrolled down: still expanded.')
    await scrollBy(-3000)
    state = await layout()
    check(
        `${kind}: editing + scrolled back to the top stays expanded`,
        isExpanded(state) && state.scrollTop === 0,
        state
    )

    // 5. Editor controls keep the editing flow: no frame of full header while using them.
    await pressText('Paragraph 3.')
    const controlSamples = await timeline(async () => {
        await pressSelector('#toolbar button.ql-bold')
        await page.waitForTimeout(150)
        await pressSelector('#toolbar .ql-header .ql-picker-label')
        await page.waitForTimeout(250)
    })
    state = await layout()
    const pickerOpen = await page.evaluate(() => !!document.querySelector('.ql-header.ql-picker.ql-expanded'))
    if (pickerOpen)
        await shot('05-heading-picker', 'Heading picker open while editing: the header stays compact (no flicker).')
    const afterPicker = await timeline(async () => {
        if (pickerOpen) {
            await pressSelector('.ql-header.ql-picker.ql-expanded .ql-picker-item:nth-child(2)')
            await page.waitForTimeout(150)
        }
        await pressSelector('#toolbar .ql-background .ql-picker-label')
        await page.waitForTimeout(200)
        await page.keyboard.press('Escape')
        await page.waitForTimeout(100)
        await pressText('Paragraph 4.')
    })
    const all = [...controlSamples, ...afterPicker]
    check(
        `${kind}: bold / heading / colour controls never flicker the header`,
        all.length > 0 && Math.max(...all) <= base.canvasTop - expandedDelta,
        {
            max: Math.max(...all),
            min: Math.min(...all),
            frames: all.length,
            pickerOpen,
        }
    )
    check(`${kind}: still editing after using the controls`, isExpanded(state), state)

    // 6. Typing keeps it expanded.
    await page.keyboard.type('Typed by the harness. ')
    state = await layout()
    check(`${kind}: typing keeps the canvas expanded`, isExpanded(state) && state.editorFocused, state)

    // 7. Leaving while scrolled restores the full header and keeps the scroll position.
    await scrollBy(600)
    const scrolledBefore = (await layout()).scrollTop
    if (mobile) {
        // What dismissing the on-screen keyboard does on iOS: the editor blurs, nothing else focuses.
        await page.evaluate(() => document.activeElement && document.activeElement.blur())
    } else {
        await pressSelector('#sidebar-link')
    }
    await settle(page)
    state = await layout()
    check(
        `${kind}: leaving the editor (${mobile ? 'keyboard dismissed / blur' : 'sidebar click'}) restores the full header while still scrolled`,
        isFull(state) && state.scrollTop > 200 && Math.abs(state.scrollTop - scrolledBefore) < 5,
        { ...state, scrolledBefore }
    )
    await shot(
        '06-left-scrolled',
        'Focus left the editor while the note is scrolled: the big header is back, scroll position kept.'
    )

    // 7b. Leaving by pressing the header (title row) — the other way out on both layouts.
    await pressText('Paragraph')
    state = await layout()
    check(`${kind}: re-entering the text expands again`, isExpanded(state), state)
    const titlePoint = await page.evaluate(() => {
        const walker = document.createTreeWalker(document.getElementById('note-dv'), NodeFilter.SHOW_TEXT)
        let node
        while ((node = walker.nextNode())) {
            if (!node.textContent.includes('Quarterly')) continue
            const range = document.createRange()
            range.selectNodeContents(node)
            const box = range.getBoundingClientRect()
            return { x: box.left + Math.min(40, box.width / 2), y: box.top + box.height / 2 }
        }
        return null
    })
    if (titlePoint) {
        await press(titlePoint)
        await settle(page)
        state = await layout()
        check(`${kind}: pressing the note header restores the full header`, isFull(state) || !isExpanded(state), state)
        await page.keyboard.press('Escape')
        await settle(page)
    }

    // 8. Keyboard while editing. (Tab is not a way into the editor in this app: NavigationBar binds
    //    it globally to switch the detail tabs, and inside Quill it indents.) Formatting shortcuts and
    //    the Alt+1 heading popup must not flicker; F11 is the manual toggle.
    if (!mobile) {
        await pressText('Paragraph 8.')
        const keySamples = await timeline(async () => {
            await page.keyboard.press('Control+b')
            await page.keyboard.press('Control+b')
            await page.keyboard.press('Alt+1')
            await page.waitForTimeout(200)
            await page.keyboard.press('Escape')
            await page.keyboard.press('ArrowDown')
            await page.keyboard.press('End')
        })
        state = await layout()
        check(
            `${kind}: keyboard shortcuts while editing (Ctrl+B, Alt+1 popup, Escape, arrows) never flicker`,
            Math.max(...keySamples) <= base.canvasTop - expandedDelta && isExpanded(state) && state.editorFocused,
            { max: Math.max(...keySamples), frames: keySamples.length, ...state }
        )
        await page.keyboard.press('F11')
        await settle(page)
        state = await layout()
        check(`${kind}: F11 while editing shows the full header`, isFull(state), state)
        await page.keyboard.press('F11')
        await settle(page)
        state = await layout()
        check(`${kind}: F11 again expands the canvas`, isExpanded(state), state)
        await pressSelector('#toolbar .ql-toolbar-item button') // minimize: end the F11 override
        await pressSelector('#sidebar-link')
        await settle(page)
    }

    // 9. Manual override: minimize / maximize.
    const toggleSelector = '#toolbar .ql-toolbar-item button'
    await pressText('Paragraph 5.')
    await pressSelector(toggleSelector) // minimize while editing
    await settle(page)
    state = await layout()
    check(`${kind}: minimize while editing shows the full header`, isFull(state), state)
    await page.keyboard.type('x')
    await settle(page)
    state = await layout()
    check(`${kind}: typing after minimize does not undo it`, isFull(state), state)
    await pressText('Paragraph 6.')
    await settle(page)
    state = await layout()
    check(`${kind}: a fresh click/tap into the text expands again after minimize`, isExpanded(state), state)
    if (mobile) await page.evaluate(() => document.activeElement && document.activeElement.blur())
    else await pressSelector('#sidebar-link')
    await settle(page)
    await pressSelector(toggleSelector) // maximize without focus
    await settle(page)
    state = await layout()
    check(`${kind}: maximize without focus expands the canvas`, isExpanded(state), state)
    await pressText('Paragraph 7.')
    if (mobile) await page.evaluate(() => document.activeElement && document.activeElement.blur())
    else await pressSelector('#sidebar-link')
    await settle(page)
    state = await layout()
    check(`${kind}: maximize stays when focus leaves`, isExpanded(state), state)
    await pressSelector(toggleSelector) // minimize
    await settle(page)
    state = await layout()
    check(`${kind}: minimize ends the override`, isFull(state), state)

    return shots
}
