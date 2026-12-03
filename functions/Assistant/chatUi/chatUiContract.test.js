const { CHAT_UI_TOOL_NAME, showUiSchema } = require('./chatUiContract')
const { ACTION_NAMES, COMPONENT_NAMES, LIMITS, OBJECT_TYPES, REPLY_ACTION } = require('./chatUiCatalog')

// About 2,000 o200k tokens of JSON; the providers bill less for the GPT models (see chatUiContract.js).
const SCHEMA_CHAR_BUDGET = 8000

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

    const schemaOf = name => item.anyOf.find(schema => schema.properties.component.enum[0] === name)
    const actionNamesOf = name => schemaOf(name).properties.action.properties.event.properties.name.enum

    test('a Button has no hidden reply text: it posts its label', () => {
        const event = schemaOf('Button').properties.action.properties.event
        expect(Object.keys(event.properties)).toEqual(['name', 'context'])
        expect(showUiSchema.function.description).toContain('posts its label')
        expect(showUiSchema.function.description).not.toContain('userMessage')
    })

    test('offers artifacts, leaves version pinning to the server, and says their preview is automatic (AT-3209)', () => {
        const objectCard = item.anyOf.find(schema => schema.properties.component.enum[0] === 'ObjectCard')
        expect(objectCard.properties.objectType.enum).toContain('artifact')
        expect(objectCard.properties.versionId).toBeUndefined()
        expect(showUiSchema.function.description).toMatch(/Artifacts you create\/update are shown already/)
    })

    test('offers the catalog’s action allowlist, per component as the validator accepts it', () => {
        expect(actionNamesOf('Button')).toEqual([REPLY_ACTION, ...ACTION_NAMES])
        expect(actionNamesOf('ConfirmCard')).toEqual(ACTION_NAMES)
        expect(actionNamesOf('Form')).toEqual([REPLY_ACTION, 'createTask'])
        // Each action's arguments are described once, in the description.
        for (const name of ACTION_NAMES) expect(showUiSchema.function.description).toContain(`${name} {`)
    })

    test('stays small: it is sent with every app chat request', () => {
        expect(JSON.stringify(showUiSchema).length).toBeLessThanOrEqual(SCHEMA_CHAR_BUDGET)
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

// AT-3209: the `ui` of add_chat_comment over MCP (docs/claude/mcp.md, "Chat cards over MCP"). An MCP
// client has no show_ui description, so this schema carries the same components and guide.
describe('the card input of add_chat_comment over MCP', () => {
    const { CHAT_CARD_INPUT_SCHEMA } = require('./chatUiContract')

    test('has exactly show_ui’s components and limits', () => {
        expect(CHAT_CARD_INPUT_SCHEMA.properties.components).toEqual(
            showUiSchema.function.parameters.properties.components
        )
        expect(CHAT_CARD_INPUT_SCHEMA.required).toEqual(['fallbackText', 'components'])
    })

    test('carries show_ui’s guide, without the parts that only apply to an assistant’s answer', () => {
        const { description } = CHAT_CARD_INPUT_SCHEMA
        const guide = showUiSchema.function.description
        expect(description).toContain(guide.slice(guide.indexOf('A2UI 1.0:'), guide.indexOf('Artifacts you')))
        expect(description).toContain(guide.slice(guide.indexOf('ChoicePicker:')))
        expect(description).not.toMatch(/Artifacts you create/)
        expect(description).not.toMatch(/https?:\/\//)
        expect(JSON.stringify(CHAT_CARD_INPUT_SCHEMA).length).toBeLessThanOrEqual(SCHEMA_CHAR_BUDGET + 500)
    })
})
