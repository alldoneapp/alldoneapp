// Chat cards (generative UI, AT-3209): the catalog an assistant may compose a card from, and
// the validator every card passes before it is stored on an answer.
//
// The payload follows A2UI 1.0 (https://a2ui.org/specification/v1.0-a2ui/): a flat list of
// components linked by id, exactly one with the id `root`, type-specific properties on the same
// object, an optional data model that `{ "@path": "/…" }` bindings read from. What is stored is one
// A2UI `createSurface` message. The catalog is ours (`CHAT_UI_CATALOG_ID`), not A2UI's basic catalog:
// `ObjectCard` / `ObjectList` point at Alldone objects by id and are rendered live with the viewer's
// own access; a `ChoicePicker` chip, a `Button` or a `Form` answers in the thread (`reply`) with what
// the person picked; and a `Button`, `ConfirmCard` or `Form` may carry one host action from a closed
// allowlist (`ACTION_NAMES`), which the app runs when pressed (chatUiActions.js prepares and runs it,
// chatUiActionCallable.js is the only entry point).
//
// Catalog v1 (2026-12-03): Card, Column, Row, Text, ObjectCard, ObjectList, ChoicePicker, Button,
// ConfirmCard, Form, Chart, Kpi, Table, Link. Everything a model writes is plain text: the renderer
// never reads markdown or HTML from a card, and a Link opens only an in-app path or an https address.
//
// Dependency-free apart from zod, and pure: the eval script (eval/runChatUiEval.js) validates model
// output with exactly this code, without Firestore.

const { z } = require('zod')

const CHAT_UI_CATALOG_ID = 'https://alldone.app/a2ui/catalogs/chat/v1'
const A2UI_VERSION = '1.0'
const CHAT_UI_STORAGE_VERSION = 1

const LIMITS = Object.freeze({
    maxComponents: 30,
    maxDepth: 8,
    maxChildren: 20,
    maxRowChildren: 6,
    maxTextLength: 1000,
    maxLabelLength: 60,
    minOptions: 2,
    maxOptions: 8,
    maxListObjects: 10,
    maxFormFields: 6,
    maxChartLabels: 12,
    maxChartSeries: 4,
    maxKpis: 4,
    maxTableColumns: 5,
    maxTableRows: 12,
    maxCellLength: 120,
    maxPrimaryActions: 2,
    maxHostActions: 6,
    maxPlanTasks: 50,
    maxAttendees: 20,
    maxFallbackLength: 2000,
    maxDataModelBytes: 4096,
    maxPayloadBytes: 16384,
})

// A2UI ids are free strings; this ASCII subset is all a model needs. Hyphens are in because GPT 6.2
// Sol writes `yes-text` style ids (AT-3209 eval).
const ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/
const FIRESTORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
// An `artifact` may pin one version (`versionId`): a card under the answer that wrote version 2
// keeps showing version 2 after a version 3 exists (AT-3209, docs/claude/artifacts.md).
const OBJECT_TYPES = ['task', 'note', 'goal', 'contact', 'artifact']

// The host actions a card may carry (closed allowlist, Karsten's decision 2026-12-03). `reply` is
// not one: it posts what the person picked as their own message and changes nothing else.
const REPLY_ACTION = 'reply'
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
// Actions only the server puts on a card, never a model or an MCP client writing one (AT-3354): the
// validator knows them, the tool schemas do not list them, and preparing one needs what the server's own
// tool pinned for it (`runtime.dayPlanSelection`, chatUiActions.js).
const SERVER_ACTION_NAMES = ['applyDayPlan']
// Form fields a `createTask` form may carry: each one fills that part of the task draft.
const CREATE_TASK_FORM_FIELDS = { name: 'text', description: 'text', dueDate: 'date', projectId: 'project' }
const FORM_FIELD_KINDS = ['text', 'date', 'project', 'assignee', 'select']
const POSTPONE_TARGETS = ['tomorrow', 'nextWeek']
const PLAN_PRIORITIES = ['must_do', 'should_do', 'could_do']

const componentId = z.string().regex(ID_PATTERN, 'must be a letter or _ followed by letters, digits, _ or -')
const plainText = max => z.string().trim().min(1).max(max)
const dataBinding = z.object({ '@path': z.string().regex(/^\/[^\s]{0,200}$/, 'must be a JSON Pointer') }).strict()
const firestoreId = what =>
    z.string().trim().regex(FIRESTORE_ID_PATTERN, `must be the exact ${what} from a tool result`)
const dateKey = z.string().trim().regex(DATE_KEY_PATTERN, 'must be a date as YYYY-MM-DD')
// An ISO 8601 date-time; without an offset it is read in the owner's time zone (or `timeZone`).
const isoDateTime = z
    .string()
    .trim()
    .regex(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/,
        'must be an ISO 8601 date-time such as 2026-12-10T14:00:00+01:00'
    )
const cellText = z
    .union([z.string(), z.number().finite()])
    .transform(value => String(value).trim())
    .pipe(z.string().max(LIMITS.maxCellLength))
const taskRef = z.object({ projectId: firestoreId('projectId'), taskId: firestoreId('taskId') }).strict()

// The arguments each host action takes. Ids only from tool results; the executor checks that every
// referenced object exists and the action fits it before the card is stored (chatUiActions.js).
const ACTION_CONTEXT_SCHEMAS = {
    completeTask: taskRef,
    startTaskWorkflow: taskRef,
    postponeTask: taskRef.extend({ to: z.union([z.enum(POSTPONE_TARGETS), dateKey]) }).strict(),
    // `name` may be left out on a Form whose required `name` field supplies it (checkComponentRules).
    createTask: z
        .object({
            name: plainText(200).optional(),
            projectId: firestoreId('projectId'),
            dueDate: dateKey.optional(),
            description: plainText(2000).optional(),
        })
        .strict(),
    applyDailyPlan: z
        .object({
            plan: z
                .array(taskRef.extend({ priority: z.enum(PLAN_PRIORITIES).optional() }).strict())
                .max(LIMITS.maxPlanTasks)
                .default([]),
            postpone: z.array(taskRef).max(LIMITS.maxPlanTasks).default([]),
        })
        .strict()
        .refine(value => value.plan.length + value.postpone.length > 0, 'needs at least one task in plan or postpone')
        .refine(
            value => value.plan.length + value.postpone.length <= LIMITS.maxPlanTasks,
            `at most ${LIMITS.maxPlanTasks} tasks`
        ),
    undoDailyPlan: z.object({}).strict(),
    applyDayPlan: z.object({ step: z.enum(['postpone', 'must']), localDateKey: dateKey }).strict(),
    createCalendarEvent: z
        .object({
            summary: plainText(200),
            start: isoDateTime,
            end: isoDateTime,
            attendees: z.array(z.string().trim().email()).max(LIMITS.maxAttendees).optional(),
            timeZone: z.string().trim().min(1).max(64).optional(),
        })
        .strict(),
    sendEmailDraft: z.object({ draftId: firestoreId('draftId') }).strict(),
    archiveEmail: z.object({ messageId: firestoreId('messageId') }).strict(),
}

// `action: { event: { name, context } }` as A2UI writes it. `allowed` lists the action names a
// component accepts; a `userMessage` a model still writes on a reply is accepted and dropped (a
// Button posts its own label, never a hidden text, since 2026-12-03).
const actionSchema = allowed =>
    z
        .object({
            event: z
                .object({
                    name: z.string().trim().min(1),
                    context: z.unknown().optional(),
                    userMessage: z.unknown().optional(),
                })
                .strict(),
        })
        .strict()
        .superRefine((value, ctx) => {
            const { name, context } = value.event
            if (!allowed.includes(name)) {
                const offered = allowed.filter(candidate => !SERVER_ACTION_NAMES.includes(candidate))
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['event', 'name'],
                    message: `must be one of ${offered.join(', ')}`,
                })
                return
            }
            if (name === REPLY_ACTION) return
            const parsed = ACTION_CONTEXT_SCHEMAS[name].safeParse(context === undefined ? {} : context)
            if (!parsed.success) {
                parsed.error.issues.forEach(issue =>
                    ctx.addIssue({ ...issue, path: ['event', 'context', ...issue.path] })
                )
            }
        })
        .transform(({ event }) =>
            event.name === REPLY_ACTION
                ? { event: { name: REPLY_ACTION } }
                : {
                      event: {
                          name: event.name,
                          context: ACTION_CONTEXT_SCHEMAS[event.name].parse(event.context ?? {}),
                      },
                  }
        )

const option = z.object({ label: plainText(LIMITS.maxLabelLength), value: plainText(LIMITS.maxLabelLength) }).strict()

const formField = z
    .object({
        name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/, 'must be a short name of letters, digits or _'),
        kind: z.enum(FORM_FIELD_KINDS),
        label: plainText(LIMITS.maxLabelLength),
        required: z.boolean().optional(),
        options: z.array(option).min(LIMITS.minOptions).max(LIMITS.maxOptions).optional(),
        value: z.string().trim().max(500).optional(),
    })
    .strict()
    .superRefine((field, ctx) => {
        if (field.kind === 'select' && !field.options) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'a select field needs options' })
        }
        if (field.kind !== 'select' && field.options) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'only a select field has options' })
        }
        if (field.kind === 'date' && field.value && !DATE_KEY_PATTERN.test(field.value)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: 'must be a date as YYYY-MM-DD' })
        }
    })

// An in-app path ("/projects/…") or an https address. The client opens either only through
// utils/safeUrl.js and the app's own router.
const linkUrl = z
    .string()
    .trim()
    .max(500)
    .refine(value => {
        if (/^\/(?!\/)[^\s\\]*$/.test(value)) return true
        try {
            const url = new URL(value)
            return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password
        } catch (_) {
            return false
        }
    }, 'must be an in-app path starting with / or an https:// address')

const COMPONENT_SCHEMAS = {
    Column: z
        .object({
            id: componentId,
            component: z.literal('Column'),
            children: z.array(componentId).min(1).max(LIMITS.maxChildren),
        })
        .strict(),
    Row: z
        .object({
            id: componentId,
            component: z.literal('Row'),
            children: z.array(componentId).min(1).max(LIMITS.maxRowChildren),
        })
        .strict(),
    Card: z
        .object({
            id: componentId,
            component: z.literal('Card'),
            child: componentId,
        })
        .strict(),
    Text: z
        .object({
            id: componentId,
            component: z.literal('Text'),
            text: z.union([plainText(LIMITS.maxTextLength), dataBinding]),
            variant: z.enum(['title', 'body', 'caption']).optional(),
        })
        .strict(),
    ObjectCard: z
        .object({
            id: componentId,
            component: z.literal('ObjectCard'),
            objectType: z.enum(OBJECT_TYPES),
            objectId: z.string().regex(FIRESTORE_ID_PATTERN, 'must be the exact id of an existing object'),
            projectId: z.string().regex(FIRESTORE_ID_PATTERN, 'must be the exact id of the project'),
            versionId: z.string().regex(FIRESTORE_ID_PATTERN, 'must be the exact id of a version').optional(),
        })
        .strict()
        .superRefine((card, context) => {
            if (card.versionId !== undefined && card.objectType !== 'artifact') {
                context.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['versionId'],
                    message: 'only an artifact has versions; leave versionId out',
                })
            }
        }),
    ObjectList: z
        .object({
            id: componentId,
            component: z.literal('ObjectList'),
            objectType: z.enum(OBJECT_TYPES),
            items: z
                .array(
                    z
                        .object({
                            objectId: z
                                .string()
                                .regex(FIRESTORE_ID_PATTERN, 'must be the exact id of an existing object'),
                            projectId: z.string().regex(FIRESTORE_ID_PATTERN, 'must be the exact id of the project'),
                        })
                        .strict()
                )
                .min(1)
                .max(LIMITS.maxListObjects),
        })
        .strict(),
    ChoicePicker: z
        .object({
            id: componentId,
            component: z.literal('ChoicePicker'),
            options: z.array(option).min(LIMITS.minOptions).max(LIMITS.maxOptions),
            variant: z.literal('mutuallyExclusive').optional(),
            displayStyle: z.literal('chips').optional(),
        })
        .strict(),
    Button: z
        .object({
            id: componentId,
            component: z.literal('Button'),
            child: componentId,
            variant: z.enum(['primary', 'default', 'borderless']).optional(),
            action: actionSchema([REPLY_ACTION, ...ACTION_NAMES]),
        })
        .strict(),
    ConfirmCard: z
        .object({
            id: componentId,
            component: z.literal('ConfirmCard'),
            text: plainText(LIMITS.maxTextLength),
            action: actionSchema([...ACTION_NAMES, ...SERVER_ACTION_NAMES]),
        })
        .strict(),
    Form: z
        .object({
            id: componentId,
            component: z.literal('Form'),
            fields: z.array(formField).min(1).max(LIMITS.maxFormFields),
            action: actionSchema([REPLY_ACTION, 'createTask']).optional(),
        })
        .strict(),
    Chart: z
        .object({
            id: componentId,
            component: z.literal('Chart'),
            chartType: z.enum(['bar', 'line', 'pie']),
            title: plainText(120).optional(),
            labels: z.array(plainText(40)).min(1).max(LIMITS.maxChartLabels),
            series: z
                .array(
                    z
                        .object({
                            name: plainText(40),
                            values: z.array(z.number().finite()).min(1).max(LIMITS.maxChartLabels),
                        })
                        .strict()
                )
                .min(1)
                .max(LIMITS.maxChartSeries),
        })
        .strict(),
    Kpi: z
        .object({
            id: componentId,
            component: z.literal('Kpi'),
            items: z
                .array(
                    z
                        .object({
                            label: plainText(40),
                            value: z
                                .union([z.string(), z.number().finite()])
                                .transform(value => String(value).trim())
                                .pipe(z.string().min(1).max(24)),
                            caption: plainText(LIMITS.maxLabelLength).optional(),
                        })
                        .strict()
                )
                .min(1)
                .max(LIMITS.maxKpis),
        })
        .strict(),
    Table: z
        .object({
            id: componentId,
            component: z.literal('Table'),
            columns: z.array(plainText(40)).min(1).max(LIMITS.maxTableColumns),
            rows: z.array(z.array(cellText).min(1).max(LIMITS.maxTableColumns)).min(1).max(LIMITS.maxTableRows),
        })
        .strict(),
    Link: z
        .object({
            id: componentId,
            component: z.literal('Link'),
            label: plainText(LIMITS.maxLabelLength),
            url: linkUrl,
        })
        .strict(),
}

const COMPONENT_NAMES = Object.keys(COMPONENT_SCHEMAS)

// Where a component may point to others: one child or a list of children.
const childIdsOf = component => {
    if (Array.isArray(component.children)) return component.children
    if (typeof component.child === 'string') return [component.child]
    return []
}

const byteSize = value => {
    try {
        return Buffer.byteLength(JSON.stringify(value ?? null))
    } catch (_) {
        return Infinity
    }
}

const formatZodIssue = (componentLabel, issue) => {
    const where = issue.path.length ? `.${issue.path.join('.')}` : ''
    if (issue.code === 'unrecognized_keys') {
        return `${componentLabel}${where}: unknown propert${issue.keys.length === 1 ? 'y' : 'ies'} ${issue.keys
            .map(key => `"${key}"`)
            .join(', ')}`
    }
    return `${componentLabel}${where}: ${issue.message}`
}

const actionNameOf = component => component?.action?.event?.name || null
const isHostAction = name => !!name && name !== REPLY_ACTION

// Rules that need more than one component's own schema: the shapes of a Chart, a Table and a
// createTask form, and how many actions a card carries.
function checkComponentRules(parsed, byId, errors) {
    let primaryActions = 0
    let hostActions = 0
    for (const component of parsed) {
        const name = actionNameOf(component)
        if (isHostAction(name)) hostActions += 1
        if (name === 'createTask' && !component.action.event.context.name) {
            const nameField = component.component === 'Form' && component.fields.find(field => field.name === 'name')
            if (!nameField) {
                errors.push(
                    `${component.id}.action.event.context.name: Required (or put the action on a Form with a required "name" field).`
                )
            } else if (!nameField.required) {
                errors.push(
                    `${component.id}: the "name" field must be required, since the action's context has no name.`
                )
            }
        }
        if (component.component === 'Button') {
            const label = byId.get(component.child)
            if (label && label.component !== 'Text') {
                errors.push(`${component.id}: a Button's child must be a Text, not a ${label.component}.`)
            }
            if (component.variant === 'primary') primaryActions += 1
        }
        if (component.component === 'ConfirmCard' || component.component === 'Form') primaryActions += 1
        if (component.component === 'Chart') {
            component.series.forEach((series, index) => {
                if (series.values.length !== component.labels.length) {
                    errors.push(
                        `${component.id}.series.${index}: has ${series.values.length} values for ${component.labels.length} labels; give one value per label.`
                    )
                }
            })
            if (component.chartType === 'pie' && component.series.length !== 1) {
                errors.push(`${component.id}: a pie chart has exactly one series.`)
            }
        }
        if (component.component === 'Table') {
            component.rows.forEach((row, index) => {
                if (row.length !== component.columns.length) {
                    errors.push(
                        `${component.id}.rows.${index}: has ${row.length} cells for ${component.columns.length} columns.`
                    )
                }
            })
        }
        if (component.component === 'Form') {
            const names = new Set()
            component.fields.forEach((field, index) => {
                if (names.has(field.name))
                    errors.push(`${component.id}.fields.${index}: duplicate name "${field.name}".`)
                names.add(field.name)
            })
            if (name === 'createTask') {
                component.fields.forEach((field, index) => {
                    const expectedKind = CREATE_TASK_FORM_FIELDS[field.name]
                    if (!expectedKind) {
                        errors.push(
                            `${component.id}.fields.${index}: a createTask form takes only the fields ${Object.keys(
                                CREATE_TASK_FORM_FIELDS
                            ).join(', ')} (the task goes to whoever submits it).`
                        )
                    } else if (expectedKind !== field.kind) {
                        errors.push(`${component.id}.fields.${index}: "${field.name}" must be a ${expectedKind} field.`)
                    }
                })
            }
        }
    }
    if (primaryActions > LIMITS.maxPrimaryActions) {
        errors.push(
            `A card has at most ${LIMITS.maxPrimaryActions} primary actions (primary Buttons, ConfirmCards and Forms); this one has ${primaryActions}. Make the other Buttons variant "default", or offer the choice as a ChoicePicker.`
        )
    }
    if (hostActions > LIMITS.maxHostActions) {
        errors.push(
            `A card has at most ${LIMITS.maxHostActions} actions other than reply; this one has ${hostActions}.`
        )
    }
}

/**
 * Checks a card the model wrote. Returns `{ ok: true, ui }` with the payload to store, or
 * `{ ok: false, errors }` with messages a model can act on. Never throws.
 */
function validateChatUi(input, { surfaceId = 'chat_card' } = {}) {
    const errors = []
    const args = input && typeof input === 'object' ? input : {}
    const fallbackText = typeof args.fallbackText === 'string' ? args.fallbackText.trim() : ''
    if (!fallbackText) errors.push('fallbackText is required: the plain-text version of the card.')
    else if (fallbackText.length > LIMITS.maxFallbackLength)
        errors.push(`fallbackText is longer than ${LIMITS.maxFallbackLength} characters.`)

    const components = Array.isArray(args.components) ? args.components : null
    if (!components || components.length === 0) {
        errors.push('components must be a non-empty array.')
        return { ok: false, errors }
    }
    if (components.length > LIMITS.maxComponents) {
        errors.push(`A card has at most ${LIMITS.maxComponents} components; this one has ${components.length}.`)
        return { ok: false, errors }
    }
    if (byteSize(args.components) + byteSize(args.dataModel) > LIMITS.maxPayloadBytes) {
        errors.push(`The card is larger than ${LIMITS.maxPayloadBytes} bytes.`)
        return { ok: false, errors }
    }

    let dataModel
    if (args.dataModel !== undefined && args.dataModel !== null) {
        if (typeof args.dataModel !== 'object' || Array.isArray(args.dataModel)) {
            errors.push('dataModel must be a JSON object.')
        } else if (byteSize(args.dataModel) > LIMITS.maxDataModelBytes) {
            errors.push(`dataModel is larger than ${LIMITS.maxDataModelBytes} bytes.`)
        } else {
            dataModel = args.dataModel
        }
    }

    const parsed = []
    const byId = new Map()
    components.forEach((raw, index) => {
        const name = raw && typeof raw === 'object' ? raw.component : undefined
        const label = `components[${index}]${raw && typeof raw.id === 'string' ? ` (${raw.id})` : ''}`
        const schema = COMPONENT_SCHEMAS[name]
        if (!schema) {
            errors.push(
                `${label}: unknown component ${JSON.stringify(name)}; use one of ${COMPONENT_NAMES.join(', ')}.`
            )
            return
        }
        const result = schema.safeParse(raw)
        if (!result.success) {
            result.error.issues.forEach(issue => errors.push(formatZodIssue(label, issue)))
            return
        }
        if (byId.has(result.data.id)) {
            errors.push(`${label}: duplicate id "${result.data.id}".`)
            return
        }
        byId.set(result.data.id, result.data)
        parsed.push(result.data)
    })
    if (errors.length) return { ok: false, errors }

    if (!byId.has('root')) errors.push('Exactly one component must have the id "root".')

    // References: every child must exist, have one parent, and the tree must be reachable from root.
    const parentOf = new Map()
    for (const component of parsed) {
        for (const childId of childIdsOf(component)) {
            if (!byId.has(childId)) {
                errors.push(`${component.id}: refers to "${childId}", which is not in components.`)
            } else if (childId === 'root') {
                errors.push(`${component.id}: "root" cannot be a child.`)
            } else if (parentOf.has(childId)) {
                errors.push(
                    `"${childId}" is used by both "${parentOf.get(childId)}" and "${component.id}"; each component has one parent, so give the second its own component with a new id.`
                )
            } else {
                parentOf.set(childId, component.id)
            }
        }
    }
    checkComponentRules(parsed, byId, errors)
    if (errors.length) return { ok: false, errors }

    const reached = new Set()
    const walk = (id, depth) => {
        if (reached.has(id)) return
        if (depth > LIMITS.maxDepth) {
            errors.push(`The card is nested deeper than ${LIMITS.maxDepth} levels.`)
            return
        }
        reached.add(id)
        childIdsOf(byId.get(id)).forEach(childId => walk(childId, depth + 1))
    }
    walk('root', 1)
    const unreachable = parsed.filter(component => !reached.has(component.id)).map(component => component.id)
    if (unreachable.length) {
        errors.push(`Not reachable from "root": ${unreachable.map(id => `"${id}"`).join(', ')}.`)
    }
    if (errors.length) return { ok: false, errors }

    const createSurface = {
        surfaceId,
        catalogId: CHAT_UI_CATALOG_ID,
        components: parsed,
        ...(dataModel ? { dataModel } : {}),
    }
    return {
        ok: true,
        ui: {
            version: CHAT_UI_STORAGE_VERSION,
            catalogId: CHAT_UI_CATALOG_ID,
            fallbackText,
            surface: { version: A2UI_VERSION, createSurface },
        },
    }
}

/** The objects an `ObjectCard` or `ObjectList` points at, for the executor's existence check. */
function objectReferencesOf(ui) {
    const components = ui?.surface?.createSurface?.components || []
    return components.flatMap(component => {
        if (component.component === 'ObjectCard') {
            const { id, objectType, objectId, projectId, versionId } = component
            return [{ id, objectType, objectId, projectId, ...(versionId ? { versionId } : {}) }]
        }
        if (component.component === 'ObjectList' && Array.isArray(component.items)) {
            return component.items.map((item, index) => ({
                id: `${component.id}.items.${index}`,
                objectType: component.objectType,
                objectId: item.objectId,
                projectId: item.projectId,
            }))
        }
        return []
    })
}

/** Every component that carries an action, with the action's name and its validated arguments. */
function actionReferencesOf(ui) {
    const components = ui?.surface?.createSurface?.components || []
    return components
        .filter(component => !!actionNameOf(component))
        .map(component => ({
            componentId: component.id,
            component: component.component,
            name: actionNameOf(component),
            context: component.action.event.context || {},
            host: isHostAction(actionNameOf(component)),
        }))
}

module.exports = {
    A2UI_VERSION,
    ACTION_CONTEXT_SCHEMAS,
    ACTION_NAMES,
    CHAT_UI_CATALOG_ID,
    CHAT_UI_STORAGE_VERSION,
    COMPONENT_NAMES,
    CREATE_TASK_FORM_FIELDS,
    DATE_KEY_PATTERN,
    FIRESTORE_ID_PATTERN,
    FORM_FIELD_KINDS,
    ID_PATTERN,
    LIMITS,
    OBJECT_TYPES,
    PLAN_PRIORITIES,
    POSTPONE_TARGETS,
    REPLY_ACTION,
    SERVER_ACTION_NAMES,
    actionReferencesOf,
    childIdsOf,
    isHostAction,
    objectReferencesOf,
    validateChatUi,
}
