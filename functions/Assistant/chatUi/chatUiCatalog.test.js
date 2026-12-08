const {
    A2UI_VERSION,
    ACTION_NAMES,
    CHAT_UI_CATALOG_ID,
    LIMITS,
    actionReferencesOf,
    objectReferencesOf,
    validateChatUi,
} = require('./chatUiCatalog')

const choiceCard = () => ({
    fallbackText: 'Which project? Alldone Product or Privat',
    components: [
        { id: 'root', component: 'Card', child: 'col' },
        { id: 'col', component: 'Column', children: ['q', 'pick'] },
        { id: 'q', component: 'Text', text: 'Which project?', variant: 'title' },
        {
            id: 'pick',
            component: 'ChoicePicker',
            options: [
                { label: 'Alldone Product', value: 'p1' },
                { label: 'Privat', value: 'p2' },
            ],
        },
    ],
})

const errorsOf = input => {
    const result = validateChatUi(input)
    expect(result.ok).toBe(false)
    return result.errors.join('\n')
}

describe('validateChatUi', () => {
    test('stores a valid card as one A2UI createSurface message from our catalog', () => {
        const result = validateChatUi(choiceCard(), { surfaceId: 'card_call_1' })

        expect(result.ok).toBe(true)
        expect(result.ui).toEqual({
            version: 1,
            catalogId: CHAT_UI_CATALOG_ID,
            fallbackText: 'Which project? Alldone Product or Privat',
            surface: {
                version: A2UI_VERSION,
                createSurface: {
                    surfaceId: 'card_call_1',
                    catalogId: CHAT_UI_CATALOG_ID,
                    components: choiceCard().components,
                },
            },
        })
    })

    test('accepts a yes/no confirmation with buttons, an object card and a data binding', () => {
        const result = validateChatUi({
            fallbackText: 'Move "Release notes" to tomorrow? Yes / No',
            dataModel: { task: { title: 'Release notes' } },
            components: [
                { id: 'root', component: 'Card', child: 'col' },
                { id: 'col', component: 'Column', children: ['t', 'obj', 'yes', 'no'] },
                { id: 't', component: 'Text', text: { '@path': '/task/title' }, variant: 'caption' },
                { id: 'obj', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'P1' },
                {
                    id: 'yes',
                    component: 'Button',
                    child: 'yes_label',
                    variant: 'primary',
                    action: { event: { name: 'reply', userMessage: 'Yes, move it' } },
                },
                { id: 'yes_label', component: 'Text', text: 'Yes' },
                {
                    id: 'no',
                    component: 'Button',
                    child: 'no_label',
                    action: { event: { name: 'reply', userMessage: 'No, keep it' } },
                },
                { id: 'no_label', component: 'Text', text: 'No' },
            ],
        })

        expect(result.ok).toBe(true)
        expect(result.ui.surface.createSurface.dataModel).toEqual({ task: { title: 'Release notes' } })
        // A button posts its label; a userMessage a model still writes is accepted but never stored.
        const buttons = result.ui.surface.createSurface.components.filter(c => c.component === 'Button')
        expect(buttons.map(button => button.action)).toEqual([
            { event: { name: 'reply' } },
            { event: { name: 'reply' } },
        ])
        expect(objectReferencesOf(result.ui)).toEqual([
            { id: 'obj', objectType: 'task', objectId: 'T1', projectId: 'P1' },
        ])
    })

    test('requires the plain-text fallback', () => {
        expect(errorsOf({ ...choiceCard(), fallbackText: '  ' })).toMatch(/fallbackText is required/)
    })

    test('names an unknown component and the ones that exist', () => {
        const card = choiceCard()
        card.components[2] = { id: 'q', component: 'Image', url: 'https://example.com/x.png' }
        expect(errorsOf(card)).toMatch(/unknown component "Image"; use one of Column, Row, Card, Text, .*Link\./)
    })

    test('refuses properties a component does not have, so a typo is reported rather than ignored', () => {
        const card = choiceCard()
        card.components[2] = { id: 'q', component: 'Text', text: 'Which?', colour: 'red' }
        expect(errorsOf(card)).toMatch(/\(q\): unknown property "colour"/)
    })

    test('refuses actions outside the allowlist', () => {
        const errors = errorsOf({
            fallbackText: 'Delete?',
            components: [
                {
                    id: 'root',
                    component: 'Button',
                    child: 'l',
                    action: { event: { name: 'delete_task', userMessage: 'x' } },
                },
                { id: 'l', component: 'Text', text: 'Delete' },
            ],
        })
        expect(errors).toMatch(/root\)\.action\.event\.name/)
    })

    test('needs exactly one root, unique ids and existing references', () => {
        const noRoot = choiceCard()
        noRoot.components[0].id = 'top'
        expect(errorsOf(noRoot)).toMatch(/id "root"/)

        const duplicate = choiceCard()
        duplicate.components[3].id = 'q'
        expect(errorsOf(duplicate)).toMatch(/duplicate id "q"/)

        const dangling = choiceCard()
        dangling.components[1].children = ['q', 'pick', 'missing']
        expect(errorsOf(dangling)).toMatch(/col: refers to "missing"/)
    })

    test('keeps the components a tree: no shared children, no root as a child, nothing unreachable', () => {
        const shared = choiceCard()
        shared.components[1].children = ['q', 'pick', 'q']
        expect(errorsOf(shared)).toMatch(/"q" is used by both "col" and "col"/)

        const rootChild = choiceCard()
        rootChild.components[1].children = ['q', 'pick', 'root']
        expect(errorsOf(rootChild)).toMatch(/"root" cannot be a child/)

        const orphan = choiceCard()
        orphan.components.push({ id: 'stray', component: 'Text', text: 'Never shown' })
        expect(errorsOf(orphan)).toMatch(/Not reachable from "root": "stray"/)
    })

    test('a button is labelled by a Text', () => {
        const errors = errorsOf({
            fallbackText: 'x',
            components: [
                {
                    id: 'root',
                    component: 'Button',
                    child: 'inner',
                    action: { event: { name: 'reply', userMessage: 'x' } },
                },
                { id: 'inner', component: 'Column', children: ['t'] },
                { id: 't', component: 'Text', text: 'x' },
            ],
        })
        expect(errors).toMatch(/a Button's child must be a Text, not a Column/)
    })

    test('bounds size, nesting and options', () => {
        const tooMany = {
            fallbackText: 'x',
            components: Array.from({ length: LIMITS.maxComponents + 1 }, (_, index) => ({
                id: index ? `t${index}` : 'root',
                component: 'Text',
                text: 'x',
            })),
        }
        expect(errorsOf(tooMany)).toMatch(/at most 30 components/)

        const deep = { fallbackText: 'x', components: [] }
        for (let level = 0; level <= LIMITS.maxDepth; level += 1) {
            deep.components.push({ id: level ? `c${level}` : 'root', component: 'Card', child: `c${level + 1}` })
        }
        deep.components.push({ id: `c${LIMITS.maxDepth + 1}`, component: 'Text', text: 'deep' })
        expect(errorsOf(deep)).toMatch(/nested deeper than 8 levels/)

        const oneOption = choiceCard()
        oneOption.components[3].options = [{ label: 'Only', value: 'only' }]
        expect(errorsOf(oneOption)).toMatch(/\(pick\)\.options/)

        expect(errorsOf({ ...choiceCard(), dataModel: [1, 2] })).toMatch(/dataModel must be a JSON object/)
    })

    test('an ObjectCard needs exact ids, not names', () => {
        const errors = errorsOf({
            fallbackText: 'x',
            components: [
                { id: 'root', component: 'ObjectCard', objectType: 'task', objectId: 'Release notes', projectId: 'P1' },
            ],
        })
        expect(errors).toMatch(/objectId: must be the exact id/)
    })

    test('an artifact card may pin a version; no other object has versions (AT-3209)', () => {
        const artifact = {
            id: 'root',
            component: 'ObjectCard',
            objectType: 'artifact',
            objectId: 'A1',
            projectId: 'P1',
        }
        const pinned = validateChatUi({ fallbackText: 'Dashboard', components: [{ ...artifact, versionId: 'v2' }] })
        expect(pinned.ok).toBe(true)
        expect(objectReferencesOf(pinned.ui)).toEqual([
            { id: 'root', objectType: 'artifact', objectId: 'A1', projectId: 'P1', versionId: 'v2' },
        ])
        // Without a version it shows the current one.
        const current = validateChatUi({ fallbackText: 'Dashboard', components: [artifact] })
        expect(objectReferencesOf(current.ui)).toEqual([
            { id: 'root', objectType: 'artifact', objectId: 'A1', projectId: 'P1' },
        ])

        expect(
            errorsOf({
                fallbackText: 'x',
                components: [{ ...artifact, objectType: 'task', versionId: 'v2' }],
            })
        ).toMatch(/\(root\)\.versionId: only an artifact has versions/)
        expect(errorsOf({ fallbackText: 'x', components: [{ ...artifact, versionId: 'version 2' }] })).toMatch(
            /versionId: must be the exact id of a version/
        )
    })

    test('never throws on garbage', () => {
        expect(validateChatUi(null).ok).toBe(false)
        expect(validateChatUi({ fallbackText: 'x', components: 'root' }).ok).toBe(false)
        expect(validateChatUi({ fallbackText: 'x', components: [null, 3, 'a'] }).ok).toBe(false)
    })
})

// Catalog v1 (AT-3209): Row, ObjectList, ConfirmCard, Form, Chart, Kpi, Table, Link, and host actions.
describe('catalog v1', () => {
    const card = (components, extra = {}) => ({ fallbackText: 'x', components, ...extra })
    const button = (id, name, context, variant) => [
        {
            id,
            component: 'Button',
            child: `${id}_l`,
            ...(variant ? { variant } : {}),
            action: { event: { name, ...(context ? { context } : {}) } },
        },
        { id: `${id}_l`, component: 'Text', text: id },
    ]
    const confirm = (id, name, context) => ({
        id,
        component: 'ConfirmCard',
        text: 'Sure?',
        action: { event: { name, context } },
    })

    test('accepts every new component in one card', () => {
        const result = validateChatUi(
            card([
                { id: 'root', component: 'Column', children: ['row', 'list', 'kpi', 'chart', 'table', 'link', 'form'] },
                { id: 'row', component: 'Row', children: ['done', 'later'] },
                ...button('done', 'completeTask', { projectId: 'P1', taskId: 'T1' }, 'primary'),
                ...button('later', 'postponeTask', { projectId: 'P1', taskId: 'T1', to: 'nextWeek' }),
                {
                    id: 'list',
                    component: 'ObjectList',
                    objectType: 'task',
                    items: [
                        { objectId: 'T1', projectId: 'P1' },
                        { objectId: 'T2', projectId: 'P1' },
                    ],
                },
                { id: 'kpi', component: 'Kpi', items: [{ label: 'Open', value: 12, caption: 'this week' }] },
                {
                    id: 'chart',
                    component: 'Chart',
                    chartType: 'bar',
                    title: 'Done per day',
                    labels: ['Mon', 'Tue'],
                    series: [{ name: 'Done', values: [3, 5] }],
                },
                { id: 'table', component: 'Table', columns: ['Task', 'Due'], rows: [['Release', 3]] },
                { id: 'link', component: 'Link', label: 'Open the project', url: '/projects/P1/tasks/open' },
                {
                    id: 'form',
                    component: 'Form',
                    fields: [
                        { name: 'topic', kind: 'text', label: 'Topic', required: true },
                        { name: 'day', kind: 'date', label: 'Day', value: '2026-12-10' },
                        {
                            name: 'size',
                            kind: 'select',
                            label: 'Size',
                            options: [
                                { label: 'Small', value: 's' },
                                { label: 'Large', value: 'l' },
                            ],
                        },
                        { name: 'who', kind: 'assignee', label: 'Who' },
                        { name: 'where', kind: 'project', label: 'Project' },
                    ],
                },
            ])
        )

        expect(result.ok).toBe(true)
        const byId = Object.fromEntries(result.ui.surface.createSurface.components.map(c => [c.id, c]))
        // Numbers in a table cell and a KPI are stored as text.
        expect(byId.table.rows).toEqual([['Release', '3']])
        expect(byId.kpi.items[0].value).toBe('12')
        expect(objectReferencesOf(result.ui)).toEqual([
            { id: 'list.items.0', objectType: 'task', objectId: 'T1', projectId: 'P1' },
            { id: 'list.items.1', objectType: 'task', objectId: 'T2', projectId: 'P1' },
        ])
        expect(actionReferencesOf(result.ui)).toEqual([
            {
                componentId: 'done',
                component: 'Button',
                name: 'completeTask',
                context: { projectId: 'P1', taskId: 'T1' },
                host: true,
            },
            {
                componentId: 'later',
                component: 'Button',
                name: 'postponeTask',
                context: { projectId: 'P1', taskId: 'T1', to: 'nextWeek' },
                host: true,
            },
        ])
    })

    test('every allowlisted action has a context schema the validator applies', () => {
        const contexts = {
            completeTask: { projectId: 'P1', taskId: 'T1' },
            postponeTask: { projectId: 'P1', taskId: 'T1', to: '2026-12-24' },
            startTaskWorkflow: { projectId: 'P1', taskId: 'T1' },
            createTask: { name: 'Call Anna', projectId: 'P1', dueDate: '2026-12-10' },
            applyDailyPlan: { plan: [{ projectId: 'P1', taskId: 'T1', priority: 'must_do' }], postpone: [] },
            undoDailyPlan: {},
            createCalendarEvent: { summary: 'Sync', start: '2026-12-10T14:00:00+01:00', end: '2026-12-10T14:30' },
            sendEmailDraft: { draftId: 'r-123' },
            archiveEmail: { messageId: '18c2f0a1b2' },
        }
        expect(Object.keys(contexts).sort()).toEqual([...ACTION_NAMES].sort())
        for (const [name, context] of Object.entries(contexts)) {
            const result = validateChatUi(card([confirm('root', name, context)]))
            expect({ name, ok: result.ok, errors: result.errors }).toEqual({ name, ok: true, errors: undefined })
        }
    })

    test('names a wrong action argument by its path, so one repair fixes it', () => {
        const errors = errorsOf(
            card([confirm('root', 'postponeTask', { projectId: 'P1', taskId: 'Release notes', to: 'soon' })])
        )
        expect(errors).toMatch(/root\)\.action\.event\.context\.taskId: must be the exact taskId from a tool result/)
        expect(errors).toMatch(/root\)\.action\.event\.context\.to/)

        const extra = errorsOf(card([confirm('root', 'sendEmailDraft', { draftId: 'r1', to: 'x@example.com' })]))
        expect(extra).toMatch(/context: unknown property "to"/)
    })

    test('a ConfirmCard never only replies, and a Form only replies or creates a task', () => {
        expect(errorsOf(card([confirm('root', 'reply')]))).toMatch(/must be one of completeTask/)
        expect(
            errorsOf(
                card([
                    {
                        id: 'root',
                        component: 'Form',
                        fields: [{ name: 'x', kind: 'text', label: 'X' }],
                        action: { event: { name: 'sendEmailDraft', context: { draftId: 'r1' } } },
                    },
                ])
            )
        ).toMatch(/must be one of reply, createTask/)
    })

    test('a createTask form takes only the fields that fill the task, with their kinds', () => {
        const form = fields =>
            card([
                {
                    id: 'root',
                    component: 'Form',
                    fields,
                    action: { event: { name: 'createTask', context: { name: 'Draft', projectId: 'P1' } } },
                },
            ])
        expect(
            validateChatUi(
                form([
                    { name: 'name', kind: 'text', label: 'Title', value: 'Draft', required: true },
                    { name: 'dueDate', kind: 'date', label: 'Due' },
                    { name: 'projectId', kind: 'project', label: 'Project' },
                ])
            ).ok
        ).toBe(true)
        expect(errorsOf(form([{ name: 'assignee', kind: 'assignee', label: 'Who' }]))).toMatch(
            /a createTask form takes only the fields name, description, dueDate, projectId/
        )
        expect(errorsOf(form([{ name: 'dueDate', kind: 'text', label: 'Due' }]))).toMatch(
            /"dueDate" must be a date field/
        )
    })

    test('a createTask form may leave the name to its required name field; elsewhere the name is required', () => {
        // All four eval models wrote the "new task" form this way (AT-3209 eval, catalog v1).
        const nameless = { event: { name: 'createTask', context: { projectId: 'P1' } } }
        const form = fields => card([{ id: 'root', component: 'Form', fields, action: nameless }])
        const result = validateChatUi(
            form([
                { name: 'name', kind: 'text', label: 'Task', required: true },
                { name: 'dueDate', kind: 'date', label: 'Due' },
            ])
        )
        expect(result.ok).toBe(true)
        expect(result.ui.surface.createSurface.components[0].action.event.context).toEqual({ projectId: 'P1' })

        expect(errorsOf(form([{ name: 'name', kind: 'text', label: 'Task' }]))).toMatch(
            /root: the "name" field must be required/
        )
        expect(errorsOf(form([{ name: 'dueDate', kind: 'date', label: 'Due' }]))).toMatch(
            /root\.action\.event\.context\.name: Required \(or put the action on a Form/
        )
        expect(errorsOf(card([confirm('root', 'createTask', { projectId: 'P1' })]))).toMatch(
            /root\.action\.event\.context\.name: Required/
        )
    })

    test('a shared child and too many primary actions say how to fix them', () => {
        const button = (id, child, variant) => ({
            id,
            component: 'Button',
            child,
            variant,
            action: { event: { name: 'reply' } },
        })
        const text = id => ({ id, component: 'Text', text: id })
        expect(
            errorsOf(
                card(
                    [
                        { id: 'root', component: 'Column', children: ['a', 'b', 't'] },
                        button('a', 't'),
                        button('b', 't'),
                    ].concat([text('t')])
                )
            )
        ).toMatch(/each component has one parent, so give the second its own component with a new id/)
        expect(
            errorsOf(
                card([
                    { id: 'root', component: 'Row', children: ['a', 'b', 'c'] },
                    button('a', 'ta', 'primary'),
                    button('b', 'tb', 'primary'),
                    button('c', 'tc', 'primary'),
                    text('ta'),
                    text('tb'),
                    text('tc'),
                ])
            )
        ).toMatch(/this one has 3\. Make the other Buttons variant "default", or offer the choice as a ChoicePicker/)
    })

    test('form fields: select needs options, only select has them, names are unique, dates are dates', () => {
        const form = fields => card([{ id: 'root', component: 'Form', fields }])
        const twoOptions = [
            { label: '1', value: '1' },
            { label: '2', value: '2' },
        ]
        expect(errorsOf(form([{ name: 'a', kind: 'select', label: 'A' }]))).toMatch(/a select field needs options/)
        expect(errorsOf(form([{ name: 'a', kind: 'text', label: 'A', options: twoOptions }]))).toMatch(
            /only a select field has options/
        )
        expect(
            errorsOf(
                form([
                    { name: 'a', kind: 'text', label: 'A' },
                    { name: 'a', kind: 'text', label: 'B' },
                ])
            )
        ).toMatch(/duplicate name "a"/)
        expect(errorsOf(form([{ name: 'a', kind: 'date', label: 'A', value: 'tomorrow' }]))).toMatch(
            /fields\.0\.value: must be a date as YYYY-MM-DD/
        )
    })

    test('a chart has one value per label and a pie one series', () => {
        const chart = extra =>
            card([
                {
                    id: 'root',
                    component: 'Chart',
                    chartType: 'line',
                    labels: ['a', 'b', 'c'],
                    series: [{ name: 's', values: [1, 2, 3] }],
                    ...extra,
                },
            ])
        expect(validateChatUi(chart()).ok).toBe(true)
        expect(errorsOf(chart({ series: [{ name: 's', values: [1, 2] }] }))).toMatch(
            /series\.0: has 2 values for 3 labels/
        )
        const twoSeries = [
            { name: 's', values: [1, 2, 3] },
            { name: 't', values: [1, 2, 3] },
        ]
        expect(errorsOf(chart({ chartType: 'pie', series: twoSeries }))).toMatch(/a pie chart has exactly one series/)
        expect(errorsOf(chart({ chartType: 'radar' }))).toMatch(/\(root\)\.chartType/)
    })

    test('a table is small and rectangular', () => {
        const table = extra =>
            card([{ id: 'root', component: 'Table', columns: ['a', 'b'], rows: [['1', '2']], ...extra }])
        expect(errorsOf(table({ rows: [['1']] }))).toMatch(/rows\.0: has 1 cells for 2 columns/)
        const tooManyRows = Array.from({ length: LIMITS.maxTableRows + 1 }, () => ['1', '2'])
        expect(errorsOf(table({ rows: tooManyRows }))).toMatch(/\(root\)\.rows/)
        expect(errorsOf(table({ columns: ['a', 'b', 'c', 'd', 'e', 'f'] }))).toMatch(/\(root\)\.columns/)
    })

    test('a link opens an in-app path or an https address, nothing else', () => {
        const link = url => card([{ id: 'root', component: 'Link', label: 'Open', url }])
        expect(validateChatUi(link('/projects/P1')).ok).toBe(true)
        expect(validateChatUi(link('https://example.com/a?b=1')).ok).toBe(true)
        for (const url of [
            'javascript:alert(1)',
            'http://example.com',
            '//evil.example.com',
            'https://user:pw@example.com',
            'data:text/html,x',
            '/\\evil.example.com',
        ]) {
            expect({ url, ok: validateChatUi(link(url)).ok }).toEqual({ url, ok: false })
        }
    })

    test('at most two primary actions per card', () => {
        const errors = errorsOf(
            card([
                { id: 'root', component: 'Column', children: ['a', 'b', 'c'] },
                ...button('a', 'reply', null, 'primary'),
                ...button('b', 'reply', null, 'primary'),
                confirm('c', 'undoDailyPlan', {}),
            ])
        )
        expect(errors).toMatch(/at most 2 primary actions/)
    })

    test('an applied plan names at least one task and no more than the service takes', () => {
        const plan = context => card([confirm('root', 'applyDailyPlan', context)])
        expect(errorsOf(plan({ plan: [], postpone: [] }))).toMatch(/needs at least one task/)
        const many = Array.from({ length: LIMITS.maxPlanTasks + 1 }, (_, index) => ({
            projectId: 'P1',
            taskId: `T${index}`,
        }))
        expect(errorsOf(plan({ plan: many }))).toMatch(/context\.plan/)
    })
})
