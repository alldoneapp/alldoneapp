const { A2UI_VERSION, CHAT_UI_CATALOG_ID, LIMITS, objectReferencesOf, validateChatUi } = require('./chatUiCatalog')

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
        expect(errorsOf(card)).toMatch(/unknown component "Image"; use one of Column, Card, Text/)
    })

    test('refuses properties a component does not have, so a typo is reported rather than ignored', () => {
        const card = choiceCard()
        card.components[2] = { id: 'q', component: 'Text', text: 'Which?', colour: 'red' }
        expect(errorsOf(card)).toMatch(/\(q\): unknown property "colour"/)
    })

    test('refuses actions other than reply', () => {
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
