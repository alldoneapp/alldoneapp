// AT-3341 scenarios; run.js documents the setup. Every MCP call is signed by user-1, who also has the
// note open: that combination is what used to be mistaken for the editor's own save.
const BASE = 'Launch plan\nFirst paragraph.\nSecond paragraph.\nThird paragraph.\n'
const target = noteId => ({ noteId, projectId: 'proj-1' })

exports['clean editor: an MCP edit appears live'] = async h => {
    await h.seedNote('clean', 'Launch plan', BASE)
    const editor = await h.openNote('clean')
    await editor.shot('1-before')
    const prepend = await h.mcp('update_note', { ...target('clean'), content: 'Added over MCP' })
    h.check('MCP confirms the prepend', prepend.ok, prepend.message)
    const shown = await h.until(() => editor.shows('Added over MCP'))
    h.check('the open editor shows it without a reload', shown !== null && editor.navigations === 0, {
        text: await editor.text(),
        navigations: editor.navigations,
    })
    if (shown !== null) console.log(`       visible ${shown} ms after the MCP confirmation`)

    const patch = await h.mcp('update_note', {
        ...target('clean'),
        mode: 'patch',
        edits: [
            { type: 'replace_text', find: 'Second paragraph.', replaceWith: 'Second paragraph, revised over MCP.' },
        ],
    })
    h.check('MCP confirms the patch', patch.ok, patch.message)
    h.check(
        'the open editor shows the patch, once',
        (await h.until(() => editor.shows('Second paragraph, revised over MCP.'))) !== null &&
            (await editor.text()).split('Second paragraph').length === 2,
        await editor.text()
    )
    await editor.shot('2-after')
    await editor.context.close()
}

exports['dirty editor: unsaved typing and the MCP edit both survive'] = async h => {
    await h.seedNote('dirty', 'Launch plan', BASE)
    const editor = await h.openNote('dirty')
    await editor.typeAt('Third paragraph', ' UNSAVED')
    const patch = await h.mcp('update_note', {
        ...target('dirty'),
        mode: 'patch',
        edits: [{ type: 'replace_text', find: 'First paragraph.', replaceWith: 'First paragraph from MCP.' }],
    })
    h.check('MCP confirms while the editor is dirty', patch.ok, patch.message)
    await editor.page.keyboard.type(' LOCAL')
    h.check(
        'the editor shows both edits',
        (await h.until(() => editor.shows('First paragraph from MCP.'))) !== null &&
            (await editor.shows('Third paragraph UNSAVED LOCAL')),
        await editor.text()
    )
    await editor.page.keyboard.type(' STILL HERE')
    h.check(
        'the caret stayed where the user was typing',
        await editor.shows('Third paragraph UNSAVED LOCAL STILL HERE'),
        await editor.text()
    )
    await editor.shot('3-both-edits')
    h.check(
        'after the autosave Storage holds both edits',
        (await h.until(async () => {
            const stored = await h.storedText('dirty')
            return stored.includes('UNSAVED LOCAL STILL HERE') && stored.includes('First paragraph from MCP.')
        }, 20000)) !== null,
        await h.storedText('dirty')
    )
    await editor.context.close()
}

exports['autosave race: a save that starts before the MCP edit does not erase it'] = async h => {
    await h.seedNote('race', 'Launch plan', BASE)
    const editor = await h.openNote('race')
    // The server holds the save between its read of the note and its commit when the MCP edit lands.
    await h.controlServer('stall')
    await editor.typeAt('Third paragraph', ' TYPED')
    await h.controlServer('stalled')
    const prepend = await h.mcp('update_note', { ...target('race'), content: 'Racing MCP edit' })
    h.check('MCP confirms during the autosave', prepend.ok, prepend.message)
    await h.controlServer('release')
    h.check(
        'Storage ends with both edits',
        (await h.until(async () => {
            const stored = await h.storedText('race')
            return stored.includes('Racing MCP edit') && stored.includes('TYPED')
        }, 15000)) !== null,
        await h.storedText('race')
    )
    h.check(
        'the editor shows both edits',
        (await h.until(() => editor.shows('Racing MCP edit'))) !== null && (await editor.shows('TYPED')),
        await editor.text()
    )
    await editor.context.close()
}

exports['autosave race: a save already in flight does not erase the MCP edit'] = async h => {
    await h.seedNote('inflight', 'Launch plan', BASE)
    const editor = await h.openNote('inflight')
    const hold = editor.holdNext(h.isUpload)
    await editor.typeAt('Third paragraph', ' TYPED')
    await hold.reached
    const prepend = await h.mcp('update_note', { ...target('inflight'), content: 'In-flight MCP edit' })
    h.check('MCP confirms during the upload', prepend.ok, prepend.message)
    h.check(
        'the editor shows it',
        (await h.until(() => editor.shows('In-flight MCP edit'))) !== null,
        await editor.text()
    )
    hold.release()
    await h.wait(1500)
    const landed = await h.storedText('inflight')
    h.check('the late save lands beside it', landed.includes('In-flight MCP edit') && landed.includes('TYPED'), landed)
    await editor.page.evaluate(() => window.__closeNote())
    h.check(
        'closing the note leaves both edits in Storage',
        (await h.until(async () => {
            const stored = await h.storedText('inflight')
            return stored.includes('In-flight MCP edit') && stored.includes('TYPED')
        }, 15000)) !== null,
        await h.storedText('inflight')
    )
    await editor.context.close()
}

exports['ordinary editing: own autosaves do not download the note again'] = async h => {
    await h.seedNote('ordinary', 'Launch plan', BASE)
    const editor = await h.openNote('ordinary')
    await editor.typeAt('Third paragraph', ' ONE')
    h.check(
        'the first autosave lands',
        (await h.until(async () => (await h.storedText('ordinary')).includes('ONE'), 15000)) !== null
    )
    await h.wait(1000)
    editor.downloads = 0
    await editor.page.keyboard.type(' TWO')
    h.check(
        'the next autosave lands',
        (await h.until(async () => (await h.storedText('ordinary')).includes('ONE TWO'), 15000)) !== null
    )
    await h.wait(1000)
    h.check('without a download', editor.downloads === 0, editor.downloads)
    h.check('and stamps the user as editor', (await h.noteDocument('ordinary')).lastEditorId === 'user-1')
    await editor.context.close()
}

exports['focus: an MCP edit neither expands the canvas nor takes the keyboard'] = async h => {
    await h.seedNote('focus', 'Launch plan', BASE)
    const editor = await h.openNote('focus')
    const state = () =>
        editor.page.evaluate(() => ({
            inEditor: !!document.activeElement.closest('.ql-editor'),
            fullHeader: document.body.innerText.includes('Backlinks'),
            outside: document.getElementById('outside')?.value,
        }))
    await h.mcp('update_note', { ...target('focus'), content: 'While reading' })
    await h.until(() => editor.shows('While reading'))
    await h.wait(300)
    const reading = await state()
    h.check('a reader keeps the full header and no caret appears', reading.fullHeader && !reading.inEditor, reading)

    // Somebody types next to the note, as in the side chat, after having had the caret in the text.
    await editor.page.evaluate(() => {
        const input = document.createElement('input')
        input.id = 'outside'
        input.style.cssText = 'position:fixed;top:0;right:0;z-index:9999'
        document.body.appendChild(input)
    })
    await editor.page.click('#outside')
    await editor.page.keyboard.type('before ')
    await h.mcp('update_note', { ...target('focus'), content: 'While chatting' })
    await h.until(() => editor.shows('While chatting'))
    await h.wait(300)
    await editor.page.keyboard.type('after')
    const chatting = await state()
    h.check('typing next to the note goes on where it was', chatting.outside === 'before after', chatting)
    await editor.context.close()
}

exports['two people: both open editors follow, nobody is stamped as author of received text'] = async h => {
    await h.seedNote('shared', 'Launch plan', BASE)
    const first = await h.openNote('shared', 'user-1')
    const second = await h.openNote('shared', 'user-2')
    const prepend = await h.mcp('update_note', { ...target('shared'), content: 'For both editors' })
    h.check('MCP confirms', prepend.ok, prepend.message)
    for (const [name, editor] of [
        ['user-1', first],
        ['user-2', second],
    ]) {
        const shown = await h.until(() => editor.shows('For both editors'))
        await h.wait(500)
        h.check(
            `${name} sees it exactly once`,
            shown !== null && (await editor.text()).split('For both editors').length === 2,
            await editor.text()
        )
    }
    h.check('the last editor is the MCP user', (await h.noteDocument('shared')).lastEditorId === 'user-1')
    await first.context.close()
    await second.context.close()
}

exports['lifecycle: a closed note stops following and reopens with the edit'] = async h => {
    await h.seedNote('closed', 'Launch plan', BASE)
    const editor = await h.openNote('closed')
    await editor.page.evaluate(() => window.__closeNote())
    await h.wait(500)
    editor.downloads = 0
    const prepend = await h.mcp('update_note', { ...target('closed'), content: 'While closed' })
    h.check('MCP confirms', prepend.ok, prepend.message)
    await h.wait(2000)
    h.check('the closed editor downloads nothing', editor.downloads === 0, editor.downloads)
    h.check(
        'and raises no error',
        editor.errors.filter(message => !/not-found|^Event$/.test(message)).length === 0,
        editor.errors
    )
    await editor.context.close()
    const reopened = await h.openNote('closed')
    h.check('reopening shows the edit', await reopened.shows('While closed'), await reopened.text())
    await reopened.context.close()
}

exports['leaving the page right after typing: nothing is lost, also not the MCP edit'] = async h => {
    await h.seedNote('leave', 'Launch plan', BASE)
    const editor = await h.openNote('leave')
    // The browser never hears of the MCP edit: it is stored in the moment the page goes away.
    await editor.typeAt('Third paragraph', ' LAST WORDS')
    await h.wait(500) // y-indexeddb stores a keystroke asynchronously
    await Promise.all([
        h.mcp('update_note', { ...target('leave'), content: 'While leaving' }),
        editor.page.goto('about:blank'),
    ])
    await editor.page.close()
    await h.wait(1500)
    h.check('Storage keeps the MCP edit', (await h.storedText('leave')).includes('While leaving'))
    const reopened = await h.openNote('leave', 'user-1', editor.context)
    h.check(
        'the next open in this browser shows both',
        (await reopened.shows('LAST WORDS')) && (await reopened.shows('While leaving')),
        await reopened.text()
    )
    await reopened.page.evaluate(() => window.__closeNote())
    h.check(
        'and Storage has both once that note is closed',
        (await h.until(async () => {
            const stored = await h.storedText('leave')
            return stored.includes('LAST WORDS') && stored.includes('While leaving')
        }, 20000)) !== null,
        await h.storedText('leave')
    )
    await editor.context.close()
}

// The ordering of the reviewed defect: an autosave stalls, the note is closed before it hears of the
// MCP edit, MCP commits and confirms, and only then does the stale save go through. `stall` decides
// where it is held. The stored file is sampled all along: not even a moment without the MCP edit.
const closeDuringAutosave = async (h, noteId, stall) => {
    await h.seedNote(noteId, 'Launch plan', BASE)
    const editor = await h.openNote(noteId)
    const release = await stall(editor, () => editor.typeAt('Third paragraph', ' TYPED'))
    await editor.page.keyboard.type(' UNSAVED') // typed while the save hangs: saved by closing, if at all
    await editor.shot(`${noteId}-1-stalled`)
    await editor.page.evaluate(() => window.__closeNote())
    // Strictly before the MCP edit: from here on no editor is left that could receive it.
    h.check('the note is closed', (await h.until(async () => (await editor.text()) === '')) !== null)

    const edit = await h.mcp('update_note', { ...target(noteId), content: 'Confirmed MCP edit' })
    h.check('MCP confirms its edit after the note was closed', edit.ok, edit.message)
    const confirmed = await h.storedText(noteId)
    h.check(
        'at that point Storage has the MCP edit and not yet the stalled typing',
        confirmed.includes('Confirmed MCP edit') && !confirmed.includes('TYPED'),
        confirmed
    )

    await release()
    let missing = null
    const settled = await h.until(async () => {
        const stored = await h.storedText(noteId)
        if (!stored.includes('Confirmed MCP edit')) missing = stored
        return stored.includes('TYPED UNSAVED')
    }, 15000)
    await h.wait(1500)
    const stored = await h.storedText(noteId)
    h.check('the MCP edit was never gone from Storage', missing === null, missing)
    h.check('Storage ends with the MCP edit, once', stored.split('Confirmed MCP edit').length === 2, stored)
    h.check('and with everything typed before closing', settled !== null && stored.includes('TYPED UNSAVED'), stored)
    h.check(
        'nothing is left waiting for a retry',
        (await editor.page.evaluate(() => localStorage.getItem('alldone_notes_pending_upload_v1') || '{}')) === '{}'
    )

    // A different browser: what it shows can only come from the server.
    const elsewhere = await h.openNote(noteId)
    const shown = await elsewhere.text()
    h.check(
        'the note opened in another browser shows both',
        shown.includes('Confirmed MCP edit') && shown.includes('TYPED UNSAVED'),
        shown
    )
    await elsewhere.shot(`${noteId}-2-reopened`)
    await elsewhere.context.close()
    await editor.context.close()
}

exports['closed during an autosave: the save is stalled on its way to the server'] = h =>
    closeDuringAutosave(h, 'closed-wire', async (editor, type) => {
        const hold = editor.holdNext(h.isUpload)
        await type()
        await hold.reached
        return async () => hold.release()
    })

exports['closed during an autosave: the save is stalled at the commit, after it read the old note'] = h =>
    closeDuringAutosave(h, 'closed-commit', async (editor, type) => {
        await h.controlServer('stall')
        await type()
        await h.controlServer('stalled')
        return async () => {
            await h.controlServer('release')
            const refused = await h.until(async () =>
                (await h.controlServer('refused')).includes('notesData/proj-1/closed-commit')
            )
            h.check('Storage refused the stale commit', refused !== null)
        }
    })

exports['closed while saving fails: the text is kept, the user is told, and it is saved later'] = async h => {
    await h.seedNote('failing', 'Launch plan', BASE)
    const editor = await h.openNote('failing')
    editor.failSaves = true
    await editor.typeAt('Third paragraph', ' TYPED')
    await editor.page.evaluate(() => window.__closeNote())
    const edit = await h.mcp('update_note', { ...target('failing'), content: 'Confirmed MCP edit' })
    h.check('MCP confirms', edit.ok, edit.message)
    const says = text => editor.page.evaluate(value => document.body.innerText.includes(value), text)
    h.check(
        'the app says that a note is not synced',
        (await h.until(() => says('A note is not synced yet'), 15000)) !== null
    )
    await editor.shot('failing-1-notice')
    h.check('Storage has only the MCP edit so far', !(await h.storedText('failing')).includes('TYPED'))

    editor.failSaves = false
    const saved = await h.until(async () => (await h.storedText('failing')).includes('TYPED'), 30000)
    const stored = await h.storedText('failing')
    h.check(
        'without the note being opened again both edits end up in Storage',
        saved !== null && stored.includes('Confirmed MCP edit'),
        stored
    )
    h.check(
        'and the notice goes away',
        (await h.until(async () => !(await says('A note is not synced yet')), 5000)) !== null
    )
    await editor.context.close()
}
