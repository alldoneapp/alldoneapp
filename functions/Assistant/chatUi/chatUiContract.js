// Dependency-free contract of the `show_ui` tool (chat cards, AT-3209), so toolSchemas.js can list
// it without loading the validator. The limits repeat chatUiCatalog.js; chatUiContract.test.js
// keeps the two in step.
const CHAT_UI_TOOL_NAME = 'show_ui'
const MAX_COMPONENTS = 30

// One schema per component (a union on `component`), not one item type listing every property as
// optional: with the shared type DeepSeek V4.1 Flash mixed properties across components (a Card with
// `text` and no `child`) and wrote a valid card only 75% of the time; with this it wrote 100%, and
// the GPT models stayed at 92-100% (AT-3209 eval, chatUi/eval/runChatUiEval.js). The payload is the
// same A2UI flat list either way.
const component = (name, properties, required) => ({
    type: 'object',
    properties: {
        id: { type: 'string', description: 'Unique in this card; exactly one component is "root".' },
        component: { type: 'string', enum: [name] },
        ...properties,
    },
    required: ['id', 'component', ...required],
    additionalProperties: false,
})

const COMPONENT_SCHEMAS = [
    component('Card', { child: { type: 'string', description: 'id of the one child.' } }, ['child']),
    component(
        'Column',
        { children: { type: 'array', items: { type: 'string' }, description: 'ids of the children, in order.' } },
        ['children']
    ),
    component('Text', { text: { type: 'string' }, variant: { type: 'string', enum: ['title', 'body', 'caption'] } }, [
        'text',
    ]),
    component(
        'ObjectCard',
        {
            objectType: { type: 'string', enum: ['task', 'note', 'goal', 'contact', 'artifact'] },
            objectId: { type: 'string', description: 'Exact id from a tool result.' },
            projectId: { type: 'string', description: 'Exact id of its project.' },
            versionId: { type: 'string', description: 'Artifacts only, optional: pin this exact version.' },
        },
        ['objectType', 'objectId', 'projectId']
    ),
    component(
        'ChoicePicker',
        {
            options: {
                type: 'array',
                minItems: 2,
                maxItems: 8,
                items: {
                    type: 'object',
                    properties: { label: { type: 'string' }, value: { type: 'string' } },
                    required: ['label', 'value'],
                    additionalProperties: false,
                },
            },
        },
        ['options']
    ),
    component(
        'Button',
        {
            child: { type: 'string', description: 'id of a Text: the label.' },
            variant: { type: 'string', enum: ['primary', 'default', 'borderless'] },
            action: {
                type: 'object',
                properties: {
                    event: {
                        type: 'object',
                        properties: { name: { type: 'string', enum: ['reply'] } },
                        required: ['name'],
                        additionalProperties: false,
                    },
                },
                required: ['event'],
                additionalProperties: false,
            },
        },
        ['child', 'action']
    ),
]

const showUiSchema = {
    type: 'function',
    function: {
        name: CHAT_UI_TOOL_NAME,
        description: [
            'Attach one interactive card to your answer in this chat. Use it only when it saves the user typing or',
            'captures a decision: a choice between a few options (ChoicePicker), a yes/no confirmation (Buttons),',
            'or showing tasks, notes, goals, contacts or artifacts you found or changed (ObjectCard). Otherwise',
            'answer in text. Always also write your normal text answer: the card adds to it, it never replaces it,',
            'and on other channels only fallbackText is seen. One card per answer; calling again replaces it.',
            'Format (A2UI 1.0): a FLAT list of components linked by id, exactly one with id "root". Card has one',
            '`child`; Column has `children` (ids). Text: {text, variant: title|body|caption}. ObjectCard:',
            '{objectType: task|note|goal|contact|artifact, objectId, projectId, versionId (artifacts only)} with',
            'exact ids from tool results, never guessed. An artifact you create or update is already shown under',
            'your answer: no card for it. ChoicePicker: {options: [{label, value}]}, 2-8 options; tapping one',
            "posts its label as the user's reply. Button: {child: id of a Text, variant:",
            'primary|default|borderless, action: {event: {name: "reply"}}}; tapping it posts its label as the',
            "user's reply, so write the label as that reply",
            '(e.g. "Yes, send it").',
            'Example: [{"id":"root","component":"Card","child":"col"},{"id":"col","component":"Column",',
            '"children":["q","pick"]},{"id":"q","component":"Text","text":"Which project?"},{"id":"pick",',
            '"component":"ChoicePicker","options":[{"label":"Alldone Product","value":"p1"},',
            '{"label":"Privat","value":"p2"}]}]',
        ].join(' '),
        parameters: {
            type: 'object',
            properties: {
                fallbackText: {
                    type: 'string',
                    description:
                        'The card as plain text, for channels and previews that cannot show it (list the options).',
                },
                components: {
                    type: 'array',
                    minItems: 1,
                    maxItems: MAX_COMPONENTS,
                    description: 'Flat list of components; one has id "root".',
                    items: { anyOf: COMPONENT_SCHEMAS },
                },
            },
            required: ['fallbackText', 'components'],
        },
    },
}

module.exports = { CHAT_UI_TOOL_NAME, showUiSchema }
