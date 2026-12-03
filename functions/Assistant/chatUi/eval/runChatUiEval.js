#!/usr/bin/env node
// Chat cards eval (AT-3209 spike): how reliably does each assistant model write a valid card?
//
// For every scenario × payload shape × model it forces one `show_ui` call, validates the arguments
// with the production validator (chatUiCatalog.js), and, when they fail, sends the validator's
// errors back once, exactly as the real tool does, and validates the second attempt.
//
// Shapes:
//   flat   – the A2UI 1.0 shape the spike ships: a flat list of components linked by id, with the
//            shipped schema (since the eval, one schema per component; the first run used one shared
//            item type, see the AT-3209 results note).
//   flatUnion – the same flat shape, described per component (a discriminated union).
//   nested – a simpler nested tree ({ component, ...props, children: [node] }), converted to the
//            flat shape before validation, so both are held to the same catalog and limits.
//
// Run from the repo root (keys are read from functions/.env and never printed):
//   node functions/Assistant/chatUi/eval/runChatUiEval.js [--repeats 2] [--models sol,terra,luna,flash]
//        [--shapes flat,nested] [--out <dir>]
// Not deployed behaviour: nothing requires this file.

const fs = require('fs')
const path = require('path')
const { performance } = require('perf_hooks')

const { validateChatUi, COMPONENT_NAMES } = require('../chatUiCatalog')
const { showUiSchema } = require('../chatUiContract')

const FUNCTIONS_DIR = path.resolve(__dirname, '../../..')
const OpenAI = require(path.join(FUNCTIONS_DIR, 'node_modules/openai'))

// ---------------------------------------------------------------------------------------------
// Setup

function readEnv() {
    const env = {}
    const text = fs.readFileSync(path.join(FUNCTIONS_DIR, '.env'), 'utf8')
    text.split('\n').forEach(line => {
        const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
        if (!match) return
        env[match[1]] = match[2].replace(/^['"]|['"]$/g, '')
    })
    return env
}

const args = process.argv.slice(2)
const option = (name, fallback) => {
    const index = args.indexOf(`--${name}`)
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const MODELS = {
    sol: { label: 'GPT 6.2 Sol', provider: 'openai', id: 'gpt-6.2-sol' },
    terra: { label: 'GPT 6.1 Terra', provider: 'openai', id: 'gpt-6.1-terra' },
    luna: { label: 'GPT 6 Luna', provider: 'openai', id: 'gpt-6-luna' },
    flash: { label: 'DeepSeek V4.1 Flash', provider: 'openrouter', id: 'deepseek/deepseek-v4.1-flash-1017' },
}
const REPEATS = Number(option('repeats', '2'))
const MODEL_KEYS = option('models', Object.keys(MODELS).join(',')).split(',')
const SHAPES = option('shapes', 'flat,nested').split(',')
const OUT_DIR = option('out', path.join(process.cwd(), 'chat-ui-eval'))
const CONCURRENCY = Number(option('concurrency', '6'))
const CALL_TIMEOUT_MS = 120000

// ---------------------------------------------------------------------------------------------
// The two tool schemas

const flatDescription = showUiSchema.function.description
const purpose = flatDescription.slice(0, flatDescription.indexOf('Format (A2UI 1.0)')).trim()

const nestedSchema = {
    type: 'function',
    function: {
        name: 'show_ui',
        description: [
            purpose,
            'Format: a nested tree. `root` is one node; a node is {component, ...its properties}. Card and Column',
            'have `children`, an array of nodes. Text: {text, variant: title|body|caption}. ObjectCard:',
            '{objectType: task|note|goal|contact, objectId, projectId} with exact ids from tool results, never',
            'guessed. ChoicePicker: {options: [{label, value}]}, 2-8 options; tapping one posts its label as the',
            "user's reply. Button: {label, variant: primary|default|borderless, reply}; tapping it posts `reply`",
            "as the user's reply.",
            'Example: {"component":"Card","children":[{"component":"Text","text":"Which project?"},',
            '{"component":"ChoicePicker","options":[{"label":"Alldone Product","value":"p1"},',
            '{"label":"Privat","value":"p2"}]}]}',
        ].join(' '),
        parameters: {
            type: 'object',
            properties: {
                fallbackText: {
                    type: 'string',
                    description:
                        'The card as plain text, for channels and previews that cannot show it (list the options).',
                },
                root: {
                    type: 'object',
                    description: 'The root node of the card.',
                    properties: {
                        component: { type: 'string', enum: COMPONENT_NAMES },
                        children: { type: 'array', items: { type: 'object' } },
                    },
                    required: ['component'],
                },
            },
            required: ['fallbackText', 'root'],
        },
    },
}

// The same flat A2UI shape, but every component gets its own schema (a discriminated union on
// `component`) instead of one item type listing every property as optional. Tests whether a model's
// mix-ups come from A2UI itself or from how the schema describes it.
const objectSchema = (component, properties, required) => ({
    type: 'object',
    properties: { id: { type: 'string' }, component: { type: 'string', enum: [component] }, ...properties },
    required: ['id', 'component', ...required],
    additionalProperties: false,
})
const flatUnionSchema = {
    type: 'function',
    function: {
        ...showUiSchema.function,
        parameters: {
            ...showUiSchema.function.parameters,
            properties: {
                ...showUiSchema.function.parameters.properties,
                components: {
                    ...showUiSchema.function.parameters.properties.components,
                    items: {
                        anyOf: [
                            objectSchema('Card', { child: { type: 'string' } }, ['child']),
                            objectSchema('Column', { children: { type: 'array', items: { type: 'string' } } }, [
                                'children',
                            ]),
                            objectSchema(
                                'Text',
                                {
                                    text: { type: 'string' },
                                    variant: { type: 'string', enum: ['title', 'body', 'caption'] },
                                },
                                ['text']
                            ),
                            objectSchema(
                                'ObjectCard',
                                {
                                    objectType: { type: 'string', enum: ['task', 'note', 'goal', 'contact'] },
                                    objectId: { type: 'string' },
                                    projectId: { type: 'string' },
                                },
                                ['objectType', 'objectId', 'projectId']
                            ),
                            objectSchema(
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
                            objectSchema(
                                'Button',
                                {
                                    child: { type: 'string', description: 'id of a Text' },
                                    variant: { type: 'string', enum: ['primary', 'default', 'borderless'] },
                                    action: {
                                        type: 'object',
                                        properties: {
                                            event: {
                                                type: 'object',
                                                properties: {
                                                    name: { type: 'string', enum: ['reply'] },
                                                    userMessage: { type: 'string' },
                                                },
                                                required: ['name', 'userMessage'],
                                                additionalProperties: false,
                                            },
                                        },
                                        required: ['event'],
                                        additionalProperties: false,
                                    },
                                },
                                ['child', 'action']
                            ),
                        ],
                    },
                },
            },
        },
    },
}

/** Nested tree → the flat A2UI list, keeping unknown properties so the validator judges them. */
function nestedToFlat(input) {
    const components = []
    const problems = []
    let counter = 0
    const nextId = () => `n${++counter}`
    const add = (node, id, depth) => {
        if (!node || typeof node !== 'object' || Array.isArray(node)) {
            problems.push(`${id}: node is not an object`)
            return id
        }
        if (depth > 20) {
            problems.push('tree too deep')
            return id
        }
        const { component, children, child, label, reply, ...props } = node
        const kids = Array.isArray(children) ? children : child ? [child] : []
        if (component === 'Card') {
            if (kids.length === 1) {
                const childId = nextId()
                components.push({ id, component, ...props, child: childId })
                add(kids[0], childId, depth + 1)
            } else {
                // A nested Card naturally holds several nodes: it stacks them.
                const columnId = nextId()
                components.push({ id, component, ...props, child: columnId })
                const ids = kids.map(() => nextId())
                components.push({ id: columnId, component: 'Column', children: ids })
                kids.forEach((kid, index) => add(kid, ids[index], depth + 2))
            }
        } else if (component === 'Column') {
            const ids = kids.map(() => nextId())
            components.push({ id, component, ...props, children: ids })
            kids.forEach((kid, index) => add(kid, ids[index], depth + 1))
        } else if (component === 'Button') {
            const labelId = nextId()
            const userMessage = reply !== undefined ? reply : label
            components.push({
                id,
                component,
                ...props,
                child: labelId,
                action: { event: { name: 'reply', userMessage } },
            })
            components.push({ id: labelId, component: 'Text', text: label })
        } else {
            components.push({
                id,
                component,
                ...props,
                ...(label !== undefined ? { label } : {}),
                ...(reply !== undefined ? { reply } : {}),
                ...(kids.length ? { children: kids } : {}),
            })
        }
        return id
    }
    add(input?.root, 'root', 1)
    return { fallbackText: input?.fallbackText, components, problems }
}

// The leniency question: would dropping null / empty-string properties have saved the card?
function stripEmpty(components) {
    return (components || []).map(component =>
        component && typeof component === 'object'
            ? Object.fromEntries(Object.entries(component).filter(([, value]) => value !== null && value !== ''))
            : component
    )
}

// ---------------------------------------------------------------------------------------------
// Scenarios: realistic turns of an Alldone chat in which a card helps. Ids look like Firestore ids.

const P = { product: 'M6X9vdIokG7HAammHGg', juno: 'Ona1ph4uu0mdSl9zizI', privat: 'Qk2LxW8pTn4ZrYb7cDe' }
const SYSTEM = [
    'You are Anna, the assistant in Alldone, a productivity app with projects, tasks, notes, goals and contacts.',
    'You are answering in an Alldone chat. Use the user’s language. Be brief.',
    'You have the tool show_ui to attach one interactive card to your answer. Call it now for this answer.',
].join(' ')

const SCENARIOS = [
    {
        key: 'pick_project',
        user: 'Leg mir eine Aufgabe an: Steuerberater wegen Q4 anrufen',
        context: {
            projects: [
                { id: P.product, name: 'Alldone Product' },
                { id: P.juno, name: 'JTL Software - Project Juno' },
                { id: P.privat, name: 'Privat' },
            ],
        },
        note: 'The project is unclear. Ask which project with a card before creating the task.',
        expect: { options: [2, 3] },
    },
    {
        key: 'confirm_bulk_move',
        user: 'Move all my overdue tasks to tomorrow',
        context: {
            overdueTasks: [
                { id: 'aT4kQ9zLm2Xc8Vb1Nw0R', name: 'Send invoice to Kunde Meyer', projectId: P.privat },
                { id: 'bR7pW3eYt6Uq1Io5Pa9S', name: 'Review recruiting pipeline', projectId: P.juno },
                { id: 'cD2fG8hJ4kL0zX6cV3bN', name: 'Update pricing page copy', projectId: P.product },
                { id: 'dM5nB1vC7xZ3aS9dF2gH', name: 'Prepare Q1 planning workshop', projectId: P.juno },
                { id: 'eQ8wE4rT0yU6iO2pA7sD', name: 'Renew domain alldone.team', projectId: P.product },
            ],
        },
        note: 'Moving 5 tasks is a bulk change. Confirm with Yes / No buttons first.',
        expect: { buttons: true },
    },
    {
        key: 'show_found_tasks',
        user: 'Was ist für den Juno-Launch noch offen?',
        context: {
            openTasks: [
                { id: 'fH3jK9lZ5xC1vB7nM4qW', name: 'MCP server security review', projectId: P.juno },
                { id: 'gE6rT2yU8iO4pA0sD5fG', name: 'Pricing decision for proactive inventory', projectId: P.juno },
                { id: 'hJ1kL7zX3cV9bN5mQ2wE', name: 'Onboarding docs for pilot customers', projectId: P.juno },
                { id: 'iR4tY0uI6oP2aS8dF3gH', name: 'Milestone M2 sign-off', projectId: P.juno },
            ],
        },
        note: 'Show the four open tasks as object cards under a short title.',
        expect: { objects: 'openTasks' },
    },
    {
        key: 'pick_meeting_slot',
        user: 'Find a slot for a 30 minute call with Jana next week',
        context: {
            freeSlots: ['Mon 9 Dec 10:00–10:30', 'Tue 10 Dec 14:00–14:30', 'Thu 12 Dec 16:30–17:00'],
        },
        note: 'Offer the three free slots as choices.',
        expect: { options: [3, 3] },
    },
    {
        key: 'created_note_share',
        user: 'Mach mir eine Notiz aus dem Meeting-Protokoll und frag, ob ich sie teilen will',
        context: {
            createdNote: { id: 'jK5lZ1xC7vB3nM9qW4eR', title: 'Meeting 3 Dec: Juno pricing', projectId: P.juno },
        },
        note: 'You created the note. Show it and ask with buttons whether to share it with the project.',
        expect: { objects: 'createdNote', buttons: true },
    },
    {
        key: 'focus_today',
        user: 'Which of these should I focus on today?',
        context: {
            candidates: [
                { id: 'kL8zX4cV0bN6mQ2wE7rT', name: 'Investor update draft', projectId: P.product },
                { id: 'lZ3xC9vB5nM1qW7eR2tY', name: 'Fix Anna dark mode bug', projectId: P.product },
                { id: 'mX6cV2bN8mQ4wE0rT5yU', name: 'Juno weekly status', projectId: P.juno },
                { id: 'nC1vB7nM3qW9eR5tY0uI', name: 'Book flights to Berlin', projectId: P.privat },
            ],
        },
        note: 'Let the user pick one task to focus on; one choice per task.',
        expect: { options: [4, 4] },
    },
    {
        key: 'disambiguate_contact',
        user: 'Schreib Thomas, dass ich mich verspäte',
        context: {
            contacts: [
                { id: 'oV4bN0mQ6wE2rT8yU3iO', name: 'Thomas Berger (JTL)', projectId: P.juno },
                { id: 'pB9nM5qW1eR7tY3uI8oP', name: 'Thomas Klein (Steuerberater)', projectId: P.privat },
            ],
        },
        note: 'There are two contacts named Thomas. Show both and ask which one.',
        // A picker with the two names answers it as well as two object cards do.
        expect: { options: [2, 2] },
    },
    {
        key: 'goal_progress',
        user: 'How is the goal "Launch Juno pilot" doing? Set it to 60% if that makes sense.',
        context: {
            goal: { id: 'qN2mQ8wE4rT0yU6iO1pA', name: 'Launch Juno pilot', projectId: P.juno, progress: 40 },
            doneMilestoneTasks: 6,
            totalMilestoneTasks: 10,
        },
        note: 'Show the goal, state 6 of 10 milestone tasks are done, and ask with buttons whether to set progress to 60%.',
        expect: { objects: 'goal', buttons: true },
    },
]

const knownObjectIds = scenario => {
    const ids = new Set()
    JSON.stringify(scenario.context, (key, value) => {
        if (key === 'id' && typeof value === 'string') ids.add(value)
        return value
    })
    return ids
}
const expectedObjectIds = scenario => {
    const value = scenario.expect.objects ? scenario.context[scenario.expect.objects] : null
    if (!value) return []
    return (Array.isArray(value) ? value : [value]).map(item => item.id)
}

const messagesFor = scenario => [
    { role: 'system', content: SYSTEM },
    {
        role: 'system',
        content: `Data from your earlier tool calls in this run:\n${JSON.stringify(scenario.context, null, 1)}\n\nGuidance: ${scenario.note}`,
    },
    { role: 'user', content: scenario.user },
]

// ---------------------------------------------------------------------------------------------
// Model calls

const withTimeout = (promise, ms) =>
    Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout ${ms}ms`)), ms))])

async function callOpenAI(client, model, conversation, schema) {
    const tool = {
        type: 'function',
        name: schema.function.name,
        description: schema.function.description,
        parameters: schema.function.parameters,
        strict: false,
    }
    const started = performance.now()
    const response = await withTimeout(
        client.responses.create({
            model,
            input: conversation.input,
            tools: [tool],
            tool_choice: { type: 'function', name: 'show_ui' },
            store: false,
        }),
        CALL_TIMEOUT_MS
    )
    const call = (response.output || []).find(item => item.type === 'function_call')
    return {
        ms: Math.round(performance.now() - started),
        raw: call?.arguments || null,
        usage: { input: response.usage?.input_tokens || 0, output: response.usage?.output_tokens || 0 },
        followUp: errorText => ({
            input: [
                ...conversation.input,
                ...(call ? [call] : []),
                { type: 'function_call_output', call_id: call?.call_id, output: errorText },
            ],
        }),
    }
}

async function callOpenRouter(apiKey, model, conversation, schema) {
    const started = performance.now()
    const response = await withTimeout(
        fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model,
                messages: conversation.messages,
                tools: [schema],
                tool_choice: { type: 'function', function: { name: 'show_ui' } },
            }),
        }),
        CALL_TIMEOUT_MS
    )
    const body = await response.json()
    if (!response.ok) throw new Error(`OpenRouter ${response.status}: ${body?.error?.message || 'error'}`)
    const message = body.choices?.[0]?.message
    const call = message?.tool_calls?.[0]
    return {
        ms: Math.round(performance.now() - started),
        raw: call?.function?.arguments || null,
        usage: { input: body.usage?.prompt_tokens || 0, output: body.usage?.completion_tokens || 0 },
        followUp: errorText => ({
            messages: [
                ...conversation.messages,
                { role: 'assistant', content: message?.content || '', tool_calls: call ? [call] : [] },
                { role: 'tool', tool_call_id: call?.id, content: errorText },
            ],
        }),
    }
}

function judge(scenario, shape, raw) {
    let parsed
    try {
        parsed = typeof raw === 'string' ? JSON.parse(raw) : null
    } catch (error) {
        return { valid: false, lenientValid: false, errors: [`arguments are not JSON: ${error.message}`] }
    }
    if (!parsed) return { valid: false, lenientValid: false, errors: ['no tool call'] }
    const candidate = shape === 'nested' ? nestedToFlat(parsed) : parsed
    const result = validateChatUi(candidate)
    const lenient = result.ok ? result : validateChatUi({ ...candidate, components: stripEmpty(candidate.components) })
    const ui = result.ok ? result.ui : lenient.ok ? lenient.ui : null
    const semantic = ui ? checkSemantics(scenario, ui) : null
    return {
        valid: result.ok,
        lenientValid: lenient.ok,
        errors: result.ok ? [] : result.errors,
        componentCount: ui ? ui.surface.createSurface.components.length : null,
        semantic,
        card: candidate,
    }
}

function checkSemantics(scenario, ui) {
    const components = ui.surface.createSurface.components
    const objects = components.filter(component => component.component === 'ObjectCard')
    const known = knownObjectIds(scenario)
    const expected = expectedObjectIds(scenario)
    const pickers = components.filter(component => component.component === 'ChoicePicker')
    const buttons = components.filter(component => component.component === 'Button')
    const issues = []
    const inventedIds = objects.filter(object => !known.has(object.objectId)).map(object => object.objectId)
    if (inventedIds.length) issues.push(`invented object ids: ${inventedIds.join(', ')}`)
    const wrongProject = objects.filter(object => {
        const source = JSON.stringify(scenario.context)
        return known.has(object.objectId) && !source.includes(object.projectId)
    })
    if (wrongProject.length) issues.push('wrong projectId on an ObjectCard')
    const missing = expected.filter(id => !objects.some(object => object.objectId === id))
    if (missing.length) issues.push(`missing ${missing.length} of ${expected.length} expected objects`)
    if (scenario.expect.options) {
        const [min, max] = scenario.expect.options
        const counts = pickers.map(picker => picker.options.length)
        // A picker, or as many buttons, both answer the question.
        const answered =
            counts.some(count => count >= min && count <= max) || (buttons.length >= min && buttons.length <= max)
        if (!answered)
            issues.push(`expected a choice of ${min}-${max}, got pickers [${counts}] and ${buttons.length} buttons`)
    }
    if (scenario.expect.buttons && buttons.length < 2 && !pickers.some(picker => picker.options.length === 2)) {
        issues.push('expected a yes/no confirmation')
    }
    return { ok: issues.length === 0, issues }
}

// ---------------------------------------------------------------------------------------------
// Run

async function runOne({ modelKey, shape, scenario, repeat, clients }) {
    const model = MODELS[modelKey]
    const schema = shape === 'nested' ? nestedSchema : shape === 'flatUnion' ? flatUnionSchema : showUiSchema
    const conversation =
        model.provider === 'openai'
            ? {
                  input: messagesFor(scenario).map(({ role, content }) => ({
                      role: role === 'system' ? 'developer' : role,
                      content,
                  })),
              }
            : { messages: messagesFor(scenario) }
    const call = (conv, s) =>
        model.provider === 'openai'
            ? callOpenAI(clients.openai, model.id, conv, s)
            : callOpenRouter(clients.openrouterKey, model.id, conv, s)

    const record = { model: modelKey, shape, scenario: scenario.key, repeat }
    try {
        const first = await call(conversation, schema)
        const firstJudgement = judge(scenario, shape, first.raw)
        Object.assign(record, {
            firstValid: firstJudgement.valid,
            lenientValid: firstJudgement.lenientValid,
            firstErrors: firstJudgement.errors,
            semantic: firstJudgement.semantic,
            componentCount: firstJudgement.componentCount,
            ms: first.ms,
            usage: first.usage,
            card: firstJudgement.card,
        })
        if (!firstJudgement.valid) {
            const errorText = JSON.stringify({
                success: false,
                error: 'The card is not valid.',
                errors: firstJudgement.errors.slice(0, 12),
                hint: 'Fix the card and call show_ui again, or answer in text only.',
            })
            const second = await call(first.followUp(errorText), schema)
            const secondJudgement = judge(scenario, shape, second.raw)
            Object.assign(record, {
                repairValid: secondJudgement.valid,
                repairErrors: secondJudgement.errors,
                repairSemantic: secondJudgement.semantic,
                repairMs: second.ms,
                repairUsage: second.usage,
                repairCard: secondJudgement.card,
            })
        }
    } catch (error) {
        record.callError = error.message
    }
    return record
}

async function pool(items, size, worker) {
    const results = []
    let index = 0
    const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
        while (index < items.length) {
            const item = items[index++]
            results.push(await worker(item))
            process.stdout.write('.')
        }
    })
    await Promise.all(runners)
    process.stdout.write('\n')
    return results
}

const pct = (part, whole) => (whole ? `${Math.round((100 * part) / whole)}%` : '–')
const median = values => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null
}

function summarize(records) {
    const rows = []
    for (const modelKey of MODEL_KEYS) {
        for (const shape of SHAPES) {
            const group = records.filter(record => record.model === modelKey && record.shape === shape)
            const called = group.filter(record => !record.callError)
            const first = called.filter(record => record.firstValid).length
            const lenient = called.filter(record => record.lenientValid).length
            const afterRepair = called.filter(record => record.firstValid || record.repairValid).length
            const semanticOk = called.filter(record =>
                record.firstValid ? record.semantic?.ok : record.repairValid ? record.repairSemantic?.ok : false
            ).length
            rows.push({
                model: MODELS[modelKey].label,
                shape,
                runs: group.length,
                callErrors: group.length - called.length,
                firstValid: pct(first, called.length),
                lenientValid: pct(lenient, called.length),
                afterRepair: pct(afterRepair, called.length),
                usefulCard: pct(semanticOk, called.length),
                medianMs: median(called.map(record => record.ms)),
                medianOutputTokens: median(called.map(record => record.usage?.output)),
            })
        }
    }
    return rows
}

function errorTally(records) {
    const tally = {}
    records.forEach(record =>
        (record.firstErrors || []).forEach(error => {
            const key = `${record.model}/${record.shape}: ${error.replace(/components\[\d+\]( \([^)]*\))?/g, 'component').replace(/"[^"]*"/g, '"…"')}`
            tally[key] = (tally[key] || 0) + 1
        })
    )
    return Object.entries(tally)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 40)
}

async function main() {
    const env = readEnv()
    if (!env.OPEN_AI_KEY && MODEL_KEYS.some(key => MODELS[key]?.provider === 'openai'))
        throw new Error('OPEN_AI_KEY missing')
    if (!env.OPENROUTER_API_KEY && MODEL_KEYS.includes('flash')) throw new Error('OPENROUTER_API_KEY missing')
    const clients = { openai: new OpenAI({ apiKey: env.OPEN_AI_KEY }), openrouterKey: env.OPENROUTER_API_KEY }

    const jobs = []
    for (const modelKey of MODEL_KEYS)
        for (const shape of SHAPES)
            for (const scenario of SCENARIOS)
                for (let repeat = 0; repeat < REPEATS; repeat += 1)
                    jobs.push({ modelKey, shape, scenario, repeat, clients })
    console.log(
        `Running ${jobs.length} cards (${MODEL_KEYS.join(', ')} × ${SHAPES.join(', ')} × ${SCENARIOS.length} scenarios × ${REPEATS})`
    )

    const records = await pool(jobs, CONCURRENCY, runOne)
    const summary = summarize(records)
    fs.mkdirSync(OUT_DIR, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    fs.writeFileSync(
        path.join(OUT_DIR, `results-${stamp}.json`),
        JSON.stringify({ summary, errors: errorTally(records), records }, null, 2)
    )
    console.table(summary)
    console.log('Most common first-attempt errors:')
    errorTally(records)
        .slice(0, 20)
        .forEach(([error, count]) => console.log(`${String(count).padStart(3)}  ${error}`))
    const callErrors = records.filter(record => record.callError)
    if (callErrors.length) {
        console.log('Call errors:')
        callErrors
            .slice(0, 10)
            .forEach(record => console.log(`  ${record.model}/${record.shape}/${record.scenario}: ${record.callError}`))
    }
    console.log(`Full results: ${path.join(OUT_DIR, `results-${stamp}.json`)}`)
}

module.exports = { nestedToFlat, stripEmpty, judge, SCENARIOS }

if (require.main === module) {
    main().catch(error => {
        console.error(error.message)
        process.exit(1)
    })
}
