const { CHAT_UI_TOOL_NAME, showUiSchema } = require('./chatUiContract')
const { COMPONENT_NAMES, LIMITS, OBJECT_TYPES } = require('./chatUiCatalog')

// The schema a model sees repeats the catalog's names and limits by hand (it must stay free of zod);
// these keep the two from drifting apart.
describe('show_ui contract', () => {
    const item = showUiSchema.function.parameters.properties.components.items

    test('offers exactly the catalog’s components, one schema each, and its object types', () => {
        const names = item.anyOf.map(schema => schema.properties.component.enum)
        expect(names.every(enumValues => enumValues.length === 1)).toBe(true)
        expect(names.flat().sort()).toEqual([...COMPONENT_NAMES].sort())
        const objectCard = item.anyOf.find(schema => schema.properties.component.enum[0] === 'ObjectCard')
        expect(objectCard.properties.objectType.enum).toEqual(OBJECT_TYPES)
    })

    test('each component schema accepts its own example and the validator agrees', () => {
        const { validateChatUi } = require('./chatUiCatalog')
        // Every schema lists exactly the properties the validator allows for that component.
        for (const schema of item.anyOf) {
            expect(schema.additionalProperties).toBe(false)
            expect(schema.required).toEqual(expect.arrayContaining(['id', 'component']))
        }
        expect(
            validateChatUi({
                fallbackText: 'Yes or no?',
                components: [
                    { id: 'root', component: 'Card', child: 'col' },
                    { id: 'col', component: 'Column', children: ['yes'] },
                    {
                        id: 'yes',
                        component: 'Button',
                        child: 'yes-text',
                        action: { event: { name: 'reply' } },
                    },
                    { id: 'yes-text', component: 'Text', text: 'Yes' },
                ],
            }).ok
        ).toBe(true)
    })

    test('a Button has no hidden reply text: it posts its label', () => {
        const button = showUiSchema.function.parameters.properties.components.items.anyOf.find(
            schema => schema.properties.component.enum[0] === 'Button'
        )
        expect(Object.keys(button.properties.action.properties.event.properties)).toEqual(['name'])
        expect(showUiSchema.function.description).toContain('posts its label')
        expect(showUiSchema.function.description).not.toContain('userMessage')
    })

    test('offers artifacts with an optional pinned version, and says their preview is automatic (AT-3209)', () => {
        const objectCard = item.anyOf.find(schema => schema.properties.component.enum[0] === 'ObjectCard')
        expect(objectCard.properties.objectType.enum).toContain('artifact')
        expect(objectCard.properties.versionId).toEqual(expect.objectContaining({ type: 'string' }))
        expect(objectCard.required).not.toContain('versionId')
        expect(showUiSchema.function.description).toMatch(/artifact you create or update is already shown/)
    })

    test('states the catalog’s component limit', () => {
        expect(showUiSchema.function.parameters.properties.components.maxItems).toBe(LIMITS.maxComponents)
    })

    test('is listed in toolSchemas under its name', () => {
        const { toolSchemas } = require('../toolSchemas')
        expect(showUiSchema.function.name).toBe(CHAT_UI_TOOL_NAME)
        expect(toolSchemas[CHAT_UI_TOOL_NAME]).toBe(showUiSchema)
    })

    test('its own example is a valid card', () => {
        const { validateChatUi } = require('./chatUiCatalog')
        const description = showUiSchema.function.description
        const example = JSON.parse(description.slice(description.indexOf('Example: ') + 9))
        expect(
            validateChatUi({ fallbackText: 'Which project? Alldone Product or Privat', components: example })
        ).toEqual(expect.objectContaining({ ok: true }))
    })
})
