'use strict'

// The `ui://alldone/card` MCP Apps view and the cards it is handed (AT-3209, docs/claude/mcp.md
// "Chat cards over MCP"). The server wiring is in mcpChatCardServer.test.js.

const fs = require('fs')
const path = require('path')

const { createFakeFirestore } = require('../Tests/fakeFirestore')
const { CHAT_UI_CATALOG_ID, validateChatUi } = require('../Assistant/chatUi/chatUiCatalog')
const {
    CARD_RESOURCE_URI,
    CARD_VIEW_TOOLS,
    MCP_APP_MIME_TYPE,
    MCP_UI_EXTENSION,
    buildCardStructuredContent,
    clientRendersMcpApps,
    formatDate,
    readCardResource,
    withCardView,
} = require('./mcpChatCardApp')

const VIEW_HTML = fs.readFileSync(path.join(__dirname, 'mcpChatCardView.html'), 'utf8')
const APP_ORIGIN = 'https://my.alldone.app'

beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => jest.restoreAllMocks())

const componentsOf = content => content.alldoneCard.surface.createSurface.components
const byType = (content, type) => componentsOf(content).find(component => component.component === type)

describe('the resource', () => {
    test('is an MCP App page, served with an empty CSP', () => {
        expect(readCardResource()).toEqual({
            contents: [
                {
                    uri: 'ui://alldone/card',
                    mimeType: 'text/html;profile=mcp-app',
                    text: VIEW_HTML,
                    _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } },
                },
            ],
        })
    })

    test('is pointed at only from the card tools', () => {
        const tool = { name: 'get_tasks', description: 'x', inputSchema: { type: 'object' } }
        expect(withCardView(tool)).toEqual({
            ...tool,
            _meta: { ui: { resourceUri: CARD_RESOURCE_URI }, 'ui/resourceUri': CARD_RESOURCE_URI },
        })
        expect(tool._meta).toBeUndefined()
        const other = { name: 'get_notes', inputSchema: {} }
        expect(withCardView(other)).toBe(other)
        expect([...CARD_VIEW_TOOLS].sort()).toEqual([
            'add_chat_comment',
            'create_task',
            'get_goals',
            'get_tasks',
            'update_task',
        ])
    })

    test('is for clients that list the MCP App mime type under the UI extension', () => {
        expect(clientRendersMcpApps({ extensions: { [MCP_UI_EXTENSION]: { mimeTypes: [MCP_APP_MIME_TYPE] } } })).toBe(
            true
        )
        expect(clientRendersMcpApps({ extensions: { [MCP_UI_EXTENSION]: { mimeTypes: ['text/html'] } } })).toBe(false)
        expect(clientRendersMcpApps({ extensions: { [MCP_UI_EXTENSION]: {} } })).toBe(false)
        expect(clientRendersMcpApps({ experimental: {} })).toBe(false)
        expect(clientRendersMcpApps(undefined)).toBe(false)
    })
})

describe('cards from tool results', () => {
    const build = (toolName, result, more = {}) =>
        buildCardStructuredContent({ toolName, args: {}, result, appOrigin: APP_ORIGIN, ...more })

    test('get_tasks: a table in the user’s language and time zone, with how many more there are', async () => {
        const tasks = Array.from({ length: 14 }, (_, index) => ({
            id: `t${index}`,
            name: `Task ${index}`,
            projectName: 'Alldone',
            dueDate: Date.UTC(2026, 11, 3, 23, 30),
            completed: index === 1,
        }))
        const content = await build(
            'get_tasks',
            { tasks, count: 14, totalCount: 30 },
            { language: 'de', offsetMinutes: 60 }
        )
        expect(byType(content, 'Text').text).toBe('Aufgaben (30)')
        const table = byType(content, 'Table')
        expect(table.columns).toEqual(['Aufgabe', 'Projekt', 'Fällig'])
        expect(table.rows).toHaveLength(12)
        expect(table.rows[0]).toEqual(['Task 0', 'Alldone', '2026-12-04'])
        expect(table.rows[1][0]).toBe('Task 1 (erledigt)')
        expect(componentsOf(content).find(component => component.id === 'more').text).toBe('und 18 weitere')
        expect(content.appOrigin).toBe(APP_ORIGIN)

        const empty = await build('get_tasks', { tasks: [] })
        expect(empty.alldoneCard.fallbackText).toBe('Tasks: Nothing found.')
    })

    test('get_goals: a table with progress', async () => {
        const content = await build('get_goals', {
            goals: [{ id: 'g1', name: 'Launch', projectId: 'p1', projectName: 'Alldone', progress: 40 }],
            count: 1,
        })
        expect(byType(content, 'Table').rows).toEqual([['Launch', 'Alldone', '40%']])
    })

    test('create_task and update_task: the task, opening in the app', async () => {
        const created = await build('create_task', {
            success: true,
            taskId: 'T1',
            projectId: 'p1',
            projectName: 'Inbox',
            task: { name: 'Call Tina', dueDate: Date.UTC(2026, 11, 4, 8) },
        })
        expect(byType(created, 'ObjectCard')).toEqual(
            expect.objectContaining({ objectType: 'task', objectId: 'T1', projectId: 'p1' })
        )
        expect(created.objects).toEqual({
            'task:p1:T1': { title: 'Call Tina', done: false, detail: 'Due 2026-12-04', url: '/projects/p1/tasks/T1' },
        })
        expect(byType(created, 'Text').text).toBe('New task in Inbox')

        const updated = await build('update_task', {
            success: true,
            taskId: 'T1',
            project: { id: 'p1', name: 'Inbox' },
            changes: ['completed'],
            task: { name: 'Call Tina', done: true },
        })
        expect(byType(updated, 'Text').text).toBe('Task updated: completed')
        expect(updated.objects['task:p1:T1']).toEqual(expect.objectContaining({ done: true }))

        const many = await build('update_task', { success: true, updated: [{ name: 'A' }, { taskName: 'B' }] })
        expect(byType(many, 'Table').rows).toEqual([['A'], ['B']])
    })

    test('every card passes the catalog validator', async () => {
        const results = [
            ['get_tasks', { tasks: [{ name: 'x'.repeat(400), projectName: 'p'.repeat(300) }] }],
            ['get_goals', { goals: [{ name: 'Goal' }] }],
            ['create_task', { success: true, taskId: 'T1', projectId: 'p1', task: { name: 'A' } }],
            ['update_task', { success: true, taskId: 'T1', project: { id: 'p1' }, task: { name: 'A' } }],
        ]
        for (const [toolName, result] of results) {
            const content = await build(toolName, result)
            const again = validateChatUi(
                { fallbackText: content.alldoneCard.fallbackText, components: componentsOf(content) },
                { surfaceId: 'x' }
            )
            expect(again.errors).toBeUndefined()
        }
    })

    test('no card for another tool, a failed call, an odd result or bad ids, and never a throw', async () => {
        expect(await build('get_notes', { notes: [] })).toBeNull()
        expect(await build('create_task', { success: false })).toBeNull()
        expect(await build('create_task', { success: true, taskId: '../x', projectId: 'p1' })).toBeNull()
        expect(await build('get_tasks', { tasks: 'none' })).toBeNull()
        expect(await build('get_tasks', null)).toBeNull()
        const hostile = {
            get tasks() {
                throw new Error('boom')
            },
        }
        expect(await build('get_tasks', hostile)).toBeNull()
    })

    test('dates are days in the user’s zone', () => {
        expect(formatDate(Date.UTC(2026, 11, 3, 23, 30), 60)).toBe('2026-12-04')
        expect(formatDate(Date.UTC(2026, 11, 4, 3, 0), -300)).toBe('2026-12-03')
        expect(formatDate(null, 60)).toBe('')
        expect(formatDate('soon', 60)).toBe('')
    })
})

describe('the card an MCP client posted with add_chat_comment', () => {
    const ui = {
        fallbackText: 'Ship? Yes / No',
        components: [
            { id: 'root', component: 'Column', children: ['list', 'pick'] },
            {
                id: 'list',
                component: 'ObjectList',
                objectType: 'task',
                items: [
                    { objectId: 'T1', projectId: 'p1' },
                    { objectId: 'T2', projectId: 'p1' },
                    { objectId: 'T3', projectId: 'p2' },
                ],
            },
            {
                id: 'pick',
                component: 'ChoicePicker',
                options: [
                    { label: 'Yes', value: 'yes' },
                    { label: 'No', value: 'no' },
                ],
            },
        ],
    }
    const db = () =>
        createFakeFirestore({
            'users/u1': { displayName: 'Karsten' },
            'projects/p1': { userIds: ['u1'] },
            'projects/p2': { userIds: ['u2'] },
            'items/p1/tasks/T1': { name: 'Release notes', done: true, isPublicFor: [0] },
            'items/p1/tasks/T2': { name: 'Private to Tina', isPublicFor: ['u2'] },
            'items/p2/tasks/T3': { name: 'Elsewhere', isPublicFor: [0] },
        })
    const result = { success: true, projectId: 'p1', chatId: 'C1', card: { shown: true, surfaceId: 'card_abc' } }

    test('is the stored card, with the titles of the objects the user may read', async () => {
        const content = await buildCardStructuredContent({
            toolName: 'add_chat_comment',
            args: { comment: 'Ship?', ui },
            result,
            appOrigin: APP_ORIGIN,
            db: db(),
            userId: 'u1',
        })
        expect(content.alldoneCard.surface.createSurface.surfaceId).toBe('card_abc')
        expect(content.alldoneCard.catalogId).toBe(CHAT_UI_CATALOG_ID)
        expect(content.objects).toEqual({
            'task:p1:T1': { title: 'Release notes', done: true, url: '/projects/p1/tasks/T1' },
        })
        expect(content.openUrl).toBe('/projects/p1/chats/C1/chat')
    })

    test('no card when none was posted', async () => {
        const base = { toolName: 'add_chat_comment', appOrigin: APP_ORIGIN, db: db(), userId: 'u1' }
        expect(
            await buildCardStructuredContent({ ...base, args: { comment: 'x' }, result: { success: true } })
        ).toBeNull()
        expect(
            await buildCardStructuredContent({
                ...base,
                args: { ui },
                result: { success: true, card: { shown: false, reason: 'cards_switched_off' } },
            })
        ).toBeNull()
    })
})

// ---------------------------------------------------------------------------------------------
// The view itself, in a document of its own. The fake parent frame is the host.

const SAMPLE_COMPONENTS = [
    { id: 'root', component: 'Card', child: 'col' },
    {
        id: 'col',
        component: 'Column',
        children: [
            'title',
            'body',
            'caption',
            'row',
            'obj',
            'list',
            'kpi',
            'table',
            'bar',
            'line',
            'pie',
            'pick',
            'btn',
            'confirm',
            'form',
        ],
    },
    { id: 'title', component: 'Text', text: 'Weekly review', variant: 'title' },
    { id: 'body', component: 'Text', text: '<img src=x onerror="window.pwned=1">' },
    { id: 'caption', component: 'Text', text: 'As of today', variant: 'caption' },
    { id: 'row', component: 'Row', children: ['link', 'applink'] },
    { id: 'link', component: 'Link', label: 'Docs', url: 'https://example.com/docs' },
    { id: 'applink', component: 'Link', label: 'Goals', url: '/projects/p1/goals' },
    { id: 'obj', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'p1' },
    {
        id: 'list',
        component: 'ObjectList',
        objectType: 'goal',
        items: [
            { objectId: 'G1', projectId: 'p1' },
            { objectId: 'G2', projectId: 'p1' },
        ],
    },
    {
        id: 'kpi',
        component: 'Kpi',
        items: [
            { label: 'Open', value: '12', caption: 'tasks' },
            { label: 'Done', value: '30' },
        ],
    },
    {
        id: 'table',
        component: 'Table',
        columns: ['Task', 'Due'],
        rows: [
            ['A', '2026-12-04'],
            ['B', ''],
        ],
    },
    {
        id: 'bar',
        component: 'Chart',
        chartType: 'bar',
        title: 'Per day',
        labels: ['Mon', 'Tue', 'Wed'],
        series: [
            { name: 'Done', values: [1, 2, 3] },
            { name: 'New', values: [2, 0, 1] },
        ],
    },
    {
        id: 'line',
        component: 'Chart',
        chartType: 'line',
        labels: ['W1', 'W2'],
        series: [{ name: 'Gold', values: [5, 8] }],
    },
    {
        id: 'pie',
        component: 'Chart',
        chartType: 'pie',
        labels: ['A', 'B', 'C'],
        series: [{ name: 'Share', values: [1, 1, 2] }],
    },
    {
        id: 'pick',
        component: 'ChoicePicker',
        options: [
            { label: 'Yes', value: 'y' },
            { label: 'No', value: 'n' },
        ],
    },
    { id: 'btn', component: 'Button', child: 'btn_l', action: { event: { name: 'reply' } } },
    { id: 'btn_l', component: 'Text', text: 'Sounds good' },
    {
        id: 'confirm',
        component: 'ConfirmCard',
        text: 'Complete "Release notes"?',
        action: { event: { name: 'completeTask', context: { projectId: 'p1', taskId: 'T1' } } },
    },
    {
        id: 'form',
        component: 'Form',
        fields: [
            { name: 'name', kind: 'text', label: 'Name', required: true, value: 'Call Tina' },
            {
                name: 'size',
                kind: 'select',
                label: 'Size',
                value: 'l',
                options: [
                    { label: 'Small', value: 's' },
                    { label: 'Large', value: 'l' },
                ],
            },
        ],
        action: { event: { name: 'reply' } },
    },
]

const sampleCard = () => {
    const validated = validateChatUi(
        { fallbackText: 'Weekly review', components: SAMPLE_COMPONENTS },
        { surfaceId: 'card_view' }
    )
    expect(validated.errors).toBeUndefined()
    return validated.ui
}

function loadView() {
    const { JSDOM, ResourceLoader } = require('jsdom')
    const fetched = []
    class RecordingLoader extends ResourceLoader {
        fetch(url) {
            fetched.push(url)
            return null
        }
    }
    const posted = []
    const network = []
    const parent = { postMessage: (message, targetOrigin) => posted.push({ message, targetOrigin }) }
    const dom = new JSDOM(VIEW_HTML, {
        runScripts: 'dangerously',
        resources: new RecordingLoader(),
        pretendToBeVisual: true,
        beforeParse(window) {
            Object.defineProperty(window, 'parent', { get: () => parent })
            window.fetch = (...args) => {
                network.push(['fetch', ...args])
                return Promise.reject(new Error('no network'))
            }
            window.XMLHttpRequest = function () {
                network.push(['xhr'])
            }
            window.WebSocket = function () {
                network.push(['websocket'])
            }
            // jsdom has no layout: the height grows with what is drawn.
            window.HTMLElement.prototype.getBoundingClientRect = function () {
                return { top: 0, height: this.ownerDocument.querySelectorAll('#card *').length * 10 }
            }
        },
    })
    const { window } = dom
    const fromHost = (data, source = parent) =>
        window.dispatchEvent(new window.MessageEvent('message', { data, source }))
    const messages = method => posted.map(entry => entry.message).filter(message => message.method === method)
    const card = () => window.document.getElementById('card')
    const ofComponent = name => [...card().querySelectorAll(`[data-component="${name}"]`)]
    const handshake = async (hostContext = { theme: 'light', locale: 'en-US' }) => {
        const [init] = messages('ui/initialize')
        fromHost({ jsonrpc: '2.0', id: init.id, result: { protocolVersion: '2026-01-26', hostContext } })
        await new Promise(resolve => setTimeout(resolve, 0))
    }
    const showResult = structuredContent =>
        fromHost({
            jsonrpc: '2.0',
            method: 'ui/notifications/tool-result',
            params: { content: [{ type: 'text', text: '{}' }], structuredContent },
        })
    return {
        window,
        dom,
        posted,
        fetched,
        network,
        parent,
        fromHost,
        messages,
        card,
        ofComponent,
        handshake,
        showResult,
    }
}

describe('the view', () => {
    const structured = (overrides = {}) => ({
        alldoneCard: sampleCard(),
        objects: {
            'task:p1:T1': { title: 'Release notes', done: true, url: '/projects/p1/tasks/T1' },
            'goal:p1:G1': { title: 'Launch', detail: '40%', url: '/projects/p1/goals/G1' },
        },
        appOrigin: APP_ORIGIN,
        openUrl: '/projects/p1/chats/C1/chat',
        ...overrides,
    })

    test('carries no external code: no script, style, font, image or frame from elsewhere', () => {
        expect(VIEW_HTML).not.toMatch(/<script[^>]*\bsrc=/i)
        expect(VIEW_HTML).not.toMatch(/<link\b/i)
        expect(VIEW_HTML).not.toMatch(/@import|url\(\s*['"]?(https?:)?\/\//i)
        expect(VIEW_HTML).not.toMatch(/<(img|iframe|object|embed)\b/i)
        expect(VIEW_HTML).not.toMatch(/\beval\(|new Function|innerHTML|outerHTML|insertAdjacentHTML|document\.write/)
        expect(VIEW_HTML).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|importScripts|\bimport\(/)
        expect(VIEW_HTML).not.toMatch(/(localStorage|sessionStorage|document\.cookie)/)
    })

    test('opens the MCP Apps handshake and takes the host’s theme, locale and safe style variables', async () => {
        const view = loadView()
        const [init] = view.messages('ui/initialize')
        expect(init).toEqual({
            jsonrpc: '2.0',
            id: expect.any(Number),
            method: 'ui/initialize',
            params: {
                appInfo: { name: 'alldone-card', version: '1.0.0' },
                appCapabilities: { availableDisplayModes: ['inline'] },
                protocolVersion: '2026-01-26',
            },
        })
        expect(view.messages('ui/notifications/initialized')).toEqual([])

        await view.handshake({
            theme: 'dark',
            locale: 'de-DE',
            styles: {
                variables: {
                    '--color-text-primary': '#fafafa',
                    '--color-background-secondary': 'url(https://evil.example/x.png)',
                    'color: red; --x': 'red',
                },
            },
        })
        const root = view.window.document.documentElement
        expect(root.getAttribute('data-theme')).toBe('dark')
        expect(root.getAttribute('lang')).toBe('de')
        expect(root.style.getPropertyValue('--color-text-primary')).toBe('#fafafa')
        expect(root.style.getPropertyValue('--color-background-secondary')).toBe('')
        expect(view.messages('ui/notifications/initialized')).toEqual([
            { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} },
        ])

        view.fromHost({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'light' } })
        expect(root.getAttribute('data-theme')).toBe('light')
        view.window.close()
    })

    test('draws every supported component, interactive ones read-only, and says where to answer', async () => {
        const view = loadView()
        await view.handshake({ theme: 'light', locale: 'de' })
        view.showResult(structured())

        const card = view.card()
        expect(view.ofComponent('Card')).toHaveLength(1)
        for (const name of ['Column', 'Row', 'Kpi', 'Table', 'ChoicePicker', 'Button', 'ConfirmCard', 'Form']) {
            expect(view.ofComponent(name).length).toBeGreaterThan(0)
        }
        expect(view.ofComponent('Text').map(node => node.textContent)).toEqual(
            expect.arrayContaining(['Weekly review', 'As of today', 'Sounds good'])
        )
        expect(card.querySelector('h2').textContent).toBe('Weekly review')

        // Untrusted text stays text.
        expect(card.textContent).toContain('<img src=x onerror="window.pwned=1">')
        expect(card.querySelector('img')).toBeNull()
        expect(view.window.pwned).toBeUndefined()

        const [objectCard] = view.ofComponent('ObjectCard')
        expect(objectCard.textContent).toContain('Release notes')
        expect(objectCard.textContent).toContain('Erledigt')
        expect(objectCard.className).toContain('ad-object-done')
        const listed = view.ofComponent('ObjectList')[0].querySelectorAll('button')
        expect([...listed].map(node => node.textContent)).toEqual(['ZielLaunch40%', 'ZielIn Alldone öffnen'])

        expect([...card.querySelectorAll('.ad-kpi-value')].map(node => node.textContent)).toEqual(['12', '30'])
        expect([...card.querySelectorAll('th')].map(node => node.textContent)).toEqual(['Task', 'Due'])
        expect([...card.querySelectorAll('td')].map(node => node.textContent)).toEqual(['A', '2026-12-04', 'B', ''])

        const charts = view.ofComponent('Chart')
        expect(charts).toHaveLength(3)
        expect(charts[0].querySelectorAll('rect')).toHaveLength(6) // 3 labels × 2 series
        expect(charts[0].querySelector('figcaption').textContent).toBe('Per day')
        expect(charts[1].querySelectorAll('polyline')).toHaveLength(1)
        expect(charts[2].querySelectorAll('path')).toHaveLength(3)
        expect(charts[2].querySelector('.ad-legend').textContent).toBe('ABC')

        expect([...view.ofComponent('ChoicePicker')[0].children].map(chip => chip.textContent)).toEqual(['Yes', 'No'])
        const pressable = [...card.querySelectorAll('.ad-button')]
        expect(pressable.map(button => [button.textContent, button.disabled])).toEqual([
            ['Sounds good', true],
            ['Bestätigen', true],
            ['Ablehnen', true],
        ])
        expect(
            [...view.ofComponent('Form')[0].querySelectorAll('.ad-field-value')].map(node => node.textContent)
        ).toEqual(['Call Tina', 'Large'])

        const footer = card.querySelector('.ad-footer')
        expect(footer.textContent).toContain('Beantworte diese Karte in Alldone.')

        // Nothing was fetched and no element points anywhere.
        expect(view.fetched).toEqual([])
        expect(view.network).toEqual([])
        expect(card.querySelectorAll('[src], [href], a, script, iframe, link, img')).toHaveLength(0)

        const [size] = view.messages('ui/notifications/size-changed').slice(-1)
        expect(size.params.height).toBeGreaterThan(0)
        view.window.close()
    })

    test('opens links and objects in the host’s browser, on the app’s origin, and nothing else', async () => {
        const view = loadView()
        await view.handshake()
        const card = sampleCard()
        card.surface.createSurface.components.push({
            id: 'bad',
            component: 'Link',
            label: 'Bad',
            url: 'javascript:alert(1)',
        })
        card.surface.createSurface.components.find(component => component.id === 'row').children.push('bad')
        view.showResult(structured({ alldoneCard: card }))

        const links = view.card().querySelectorAll('[data-component="Link"]')
        expect([...links].map(node => node.tagName)).toEqual(['BUTTON', 'BUTTON', 'SPAN'])
        links[0].click()
        links[1].click()
        links[2].click()
        view.ofComponent('ObjectCard')[0].click()
        view.card().querySelector('.ad-footer button').click()

        expect(view.messages('ui/open-link').map(message => message.params.url)).toEqual([
            'https://example.com/docs',
            `${APP_ORIGIN}/projects/p1/goals`,
            `${APP_ORIGIN}/projects/p1/tasks/T1`,
            `${APP_ORIGIN}/projects/p1/chats/C1/chat`,
        ])
        view.window.close()
    })

    test('a card without an app origin it can trust opens no app paths', async () => {
        const view = loadView()
        await view.handshake()
        view.showResult(structured({ appOrigin: 'javascript://x' }))
        view.ofComponent('ObjectCard')[0].click()
        expect(view.ofComponent('ObjectCard')[0].disabled).toBe(true)
        expect(view.messages('ui/open-link')).toEqual([])
        view.window.close()
    })

    test('ignores messages that are not from the host, and anything that is not a card', async () => {
        const view = loadView()
        await view.handshake()
        view.fromHost(
            { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: structured() } },
            {}
        )
        expect(view.card().children).toHaveLength(0)

        view.showResult({ alldoneCard: { ...sampleCard(), catalogId: 'https://example.com/other' } })
        expect(view.card().children).toHaveLength(0)
        view.showResult(undefined)
        expect(view.card().children).toHaveLength(0)
        view.window.close()
    })

    test('answers the host’s teardown and ping, and refuses other requests', async () => {
        const view = loadView()
        view.fromHost({ jsonrpc: '2.0', id: 'td', method: 'ui/resource-teardown', params: {} })
        view.fromHost({ jsonrpc: '2.0', id: 'pg', method: 'ping' })
        view.fromHost({ jsonrpc: '2.0', id: 'x', method: 'tools/call', params: { name: 'get_tasks' } })
        const answers = view.posted
            .map(entry => entry.message)
            .filter(message => message.id === 'td' || message.id === 'pg' || message.id === 'x')
        expect(answers).toEqual([
            { jsonrpc: '2.0', id: 'td', result: {} },
            { jsonrpc: '2.0', id: 'pg', result: {} },
            { jsonrpc: '2.0', id: 'x', error: { code: -32601, message: 'Method not found' } },
        ])
        // The view itself never calls a tool or sends a message into the conversation.
        expect(view.messages('tools/call')).toEqual([])
        expect(view.messages('ui/message')).toEqual([])
        view.window.close()
    })
})
