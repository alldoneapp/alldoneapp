// Dependency-free contract of the `show_ui` tool (chat cards, AT-3209), so toolSchemas.js can list
// it without loading the validator. The names and limits repeat chatUiCatalog.js;
// chatUiContract.test.js keeps the two in step.
//
// Size matters: the schema rides along on every app chat request (it is never deferred behind tool
// search), so it is written tersely and the contract test caps its JSON (`SCHEMA_CHAR_BUDGET`,
// about 2,000 o200k tokens). Measured with the providers on 2026-12-03 (runChatUiEval.js --measure):
// 1,090 extra input tokens on the GPT models (731 before catalog v1), 2,620 on DeepSeek V4.1 Flash
// through OpenRouter (1,508 before). The per-action arguments are described in one line of the
// description instead of one schema each; the validator checks them and its errors name what is
// wrong, which a model fixes in one repair (AT-3209 eval, catalog v1).
const CHAT_UI_TOOL_NAME = 'show_ui'
const MAX_COMPONENTS = 30

const ACTION_NAMES = [
    'completeTask',
    'postponeTask',
    'startTaskWorkflow',
    'createTask',
    'applyDailyPlan',
    'undoDailyPlan',
    'createCalendarEvent',
    'sendEmailDraft',
    'archiveEmail',
]

// One schema per component (a union on `component`), not one item type listing every property as
// optional: with the shared type DeepSeek V4.1 Flash mixed properties across components (a Card with
// `text` and no `child`) and wrote a valid card only 75% of the time; with this it wrote 100%, and
// the GPT models stayed at 92-100% (AT-3209 eval, chatUi/eval/runChatUiEval.js). The payload is the
// same A2UI flat list either way.
const component = (name, properties, required) => ({
    type: 'object',
    properties: { id: { type: 'string' }, component: { type: 'string', enum: [name] }, ...properties },
    required: ['id', 'component', ...required],
    additionalProperties: false,
})

const str = { type: 'string' }
const strings = { type: 'array', items: str }
const ids = strings
const objectType = { type: 'string', enum: ['task', 'note', 'goal', 'contact', 'artifact'] }
const options = {
    type: 'array',
    items: {
        type: 'object',
        properties: { label: str, value: str },
        required: ['label', 'value'],
        additionalProperties: false,
    },
}
const action = names => ({
    type: 'object',
    properties: {
        event: {
            type: 'object',
            properties: { name: { type: 'string', enum: names }, context: { type: 'object' } },
            required: ['name'],
            additionalProperties: false,
        },
    },
    required: ['event'],
    additionalProperties: false,
})

const COMPONENT_SCHEMAS = [
    component('Card', { child: str }, ['child']),
    component('Column', { children: ids }, ['children']),
    component('Row', { children: ids }, ['children']),
    component('Text', { text: str, variant: { type: 'string', enum: ['title', 'body', 'caption'] } }, ['text']),
    // No `versionId` for the model (the validator accepts it): only the server pins an artifact version.
    component('ObjectCard', { objectType, objectId: str, projectId: str }, ['objectType', 'objectId', 'projectId']),
    component(
        'ObjectList',
        {
            objectType,
            items: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: { objectId: str, projectId: str },
                    required: ['objectId', 'projectId'],
                    additionalProperties: false,
                },
            },
        },
        ['objectType', 'items']
    ),
    component('ChoicePicker', { options }, ['options']),
    component(
        'Button',
        {
            child: str,
            variant: { type: 'string', enum: ['primary', 'default', 'borderless'] },
            action: action(['reply', ...ACTION_NAMES]),
        },
        ['child', 'action']
    ),
    component('ConfirmCard', { text: str, action: action(ACTION_NAMES) }, ['text', 'action']),
    component(
        'Form',
        {
            fields: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        name: str,
                        kind: { type: 'string', enum: ['text', 'date', 'project', 'assignee', 'select'] },
                        label: str,
                        required: { type: 'boolean' },
                        options,
                        value: str,
                    },
                    required: ['name', 'kind', 'label'],
                    additionalProperties: false,
                },
            },
            action: action(['reply', 'createTask']),
        },
        ['fields']
    ),
    component(
        'Chart',
        {
            chartType: { type: 'string', enum: ['bar', 'line', 'pie'] },
            title: str,
            labels: strings,
            series: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: { name: str, values: { type: 'array', items: { type: 'number' } } },
                    required: ['name', 'values'],
                    additionalProperties: false,
                },
            },
        },
        ['chartType', 'labels', 'series']
    ),
    component(
        'Kpi',
        {
            items: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: { label: str, value: str, caption: str },
                    required: ['label', 'value'],
                    additionalProperties: false,
                },
            },
        },
        ['items']
    ),
    component('Table', { columns: strings, rows: { type: 'array', items: strings } }, ['columns', 'rows']),
    component('Link', { label: str, url: str }, ['label', 'url']),
]

const SHOW_UI_DESCRIPTION = [
    'Attach one interactive card to your answer, only when it saves typing, captures a decision or shows',
    'data better than prose. Still write your text answer; other channels see only fallbackText. One card',
    'per answer. A2UI 1.0: a FLAT list of components linked by id, exactly one id "root". Row: side by',
    'side. Each id has one parent. ObjectCard/ObjectList: ids exactly from tool results, never guessed.',
    'Artifacts you create/update are shown already: no card for them.',
    'ChoicePicker: 2-8 options; a',
    "tap posts its label as the user's reply. Button: child is the id of a Text, its label. ConfirmCard:",
    "Approve/Reject of its action. Form: submitted as the user's reply, or with action createTask (fields",
    'name, description, dueDate, projectId fill the task). Chart: one value per label, pie has 1 series.',
    'Kpi max 4, Table max 5 columns x 12 rows. Link url: in-app /path or https. All text is plain.',
    'action.event.name "reply" posts the label as the user\'s reply (e.g. "Yes, send it"); any other',
    'name runs in the app when pressed.',
    'context, ids only from tool results: completeTask {projectId, taskId}; startTaskWorkflow {projectId,',
    'taskId}; postponeTask {projectId,',
    'taskId, to: tomorrow|nextWeek|YYYY-MM-DD}; createTask {name (on a Form: its required name field),',
    'projectId, dueDate?, description?};',
    'applyDailyPlan {plan: [{projectId, taskId, priority?: must_do|should_do|could_do}], postpone:',
    '[{projectId, taskId}]}; undoDailyPlan {}; createCalendarEvent {summary, start, end (ISO with offset),',
    'attendees?: [email]}; sendEmailDraft {draftId}; archiveEmail {messageId}. At most 2 primary actions',
    '(primary Buttons, ConfirmCards, Forms) per card.',
    'Example: [{"id":"root","component":"Column","children":["q","pick"]},{"id":"q","component":"Text",',
    '"text":"Which project?"},{"id":"pick","component":"ChoicePicker","options":[{"label":"Alldone",',
    '"value":"p1"},{"label":"Privat","value":"p2"}]}]',
].join(' ')

const componentsSchema = {
    type: 'array',
    minItems: 1,
    maxItems: MAX_COMPONENTS,
    items: { anyOf: COMPONENT_SCHEMAS },
}

const showUiSchema = {
    type: 'function',
    function: {
        name: CHAT_UI_TOOL_NAME,
        description: SHOW_UI_DESCRIPTION,
        parameters: {
            type: 'object',
            properties: {
                fallbackText: {
                    type: 'string',
                    description: 'The card as plain text for channels that cannot show it (list the options).',
                },
                components: componentsSchema,
            },
            required: ['fallbackText', 'components'],
        },
    },
}

// The `ui` of `add_chat_comment` as MCP clients see it (AT-3209, docs/claude/mcp.md "Chat cards over
// MCP"): the whole component schema and the catalog guide of show_ui, since an MCP client has no
// show_ui description to learn the format from. Assistants get a short `ui` (toolSchemas.js), because
// that schema rides along with every assistant that has the tool.
const CATALOG_GUIDE = SHOW_UI_DESCRIPTION.slice(SHOW_UI_DESCRIPTION.indexOf('A2UI 1.0:')).replace(
    'Artifacts you create/update are shown already: no card for them. ',
    ''
)
const CHAT_CARD_INPUT_SCHEMA = {
    type: 'object',
    description:
        'Optional: one interactive card under the comment, shown in the Alldone app to everybody who can read the ' +
        "topic; a press runs there as the person who pressed, and a reply is posted as that person's message in " +
        'the topic. Write the comment text as well: other channels see only fallbackText. Objects must be ones ' +
        'you can read; an invalid card is refused and nothing is posted. ' +
        CATALOG_GUIDE,
    properties: {
        fallbackText: {
            type: 'string',
            description: 'The card as plain text for channels that cannot show it (list the options).',
        },
        components: componentsSchema,
    },
    required: ['fallbackText', 'components'],
}

module.exports = { CHAT_CARD_INPUT_SCHEMA, CHAT_UI_ACTION_NAMES: ACTION_NAMES, CHAT_UI_TOOL_NAME, showUiSchema }
