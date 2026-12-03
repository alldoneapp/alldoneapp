// Chat cards (generative UI, AT-3209): the catalog an assistant may compose a card from, and
// the validator every card passes before it is stored on an answer.
//
// The payload follows A2UI 1.0 (https://a2ui.org/specification/v1.0-a2ui/): a flat list of
// components linked by id, exactly one with the id `root`, type-specific properties on the same
// object, an optional data model that `{ "@path": "/…" }` bindings read from. What is stored is one
// A2UI `createSurface` message. The catalog is ours (`CHAT_UI_CATALOG_ID`), not A2UI's basic catalog:
// `ObjectCard` points at an Alldone object by id and is rendered live with the viewer's own access,
// and a `ChoicePicker` chip or a `Button` answers in the thread (`reply`) with the label the person
// tapped, which is the only action so far.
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
    maxTextLength: 1000,
    maxLabelLength: 60,
    minOptions: 2,
    maxOptions: 8,
    maxFallbackLength: 2000,
    maxDataModelBytes: 4096,
    maxPayloadBytes: 16384,
})

// A2UI ids are free strings; this ASCII subset is all a model needs. Hyphens are in because GPT 6.2
// Sol writes `yes-text` style ids (AT-3209 eval).
const ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/
const FIRESTORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
// An `artifact` may pin one version (`versionId`): a card under the answer that wrote version 2
// keeps showing version 2 after a version 3 exists (AT-3209, docs/claude/artifacts.md).
const OBJECT_TYPES = ['task', 'note', 'goal', 'contact', 'artifact']

const componentId = z.string().regex(ID_PATTERN, 'must be a letter or _ followed by letters, digits, _ or -')
const plainText = max => z.string().trim().min(1).max(max)
const dataBinding = z.object({ '@path': z.string().regex(/^\/[^\s]{0,200}$/, 'must be a JSON Pointer') }).strict()

// A Button posts its own label, never a hidden text: what the person sees on it is what is posted in
// their name, and what the assistant then reads as their turn (before 2026-12-03 a `userMessage`
// was posted instead, so a run steered by an email could put "Yes" on a button that posts something
// else). A `userMessage` a model still writes is accepted and dropped, so it costs no retry.
const replyAction = z
    .object({
        event: z
            .object({
                name: z.literal('reply'),
                userMessage: z.unknown().optional(),
            })
            .strict()
            .transform(({ name }) => ({ name })),
    })
    .strict()

const COMPONENT_SCHEMAS = {
    Column: z
        .object({
            id: componentId,
            component: z.literal('Column'),
            children: z.array(componentId).min(1).max(LIMITS.maxChildren),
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
    ChoicePicker: z
        .object({
            id: componentId,
            component: z.literal('ChoicePicker'),
            options: z
                .array(
                    z
                        .object({
                            label: plainText(LIMITS.maxLabelLength),
                            value: plainText(LIMITS.maxLabelLength),
                        })
                        .strict()
                )
                .min(LIMITS.minOptions)
                .max(LIMITS.maxOptions),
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
            action: replyAction,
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
        return `${componentLabel}: unknown propert${issue.keys.length === 1 ? 'y' : 'ies'} ${issue.keys
            .map(key => `"${key}"`)
            .join(', ')}`
    }
    return `${componentLabel}${where}: ${issue.message}`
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
                errors.push(`"${childId}" is used by both "${parentOf.get(childId)}" and "${component.id}".`)
            } else {
                parentOf.set(childId, component.id)
            }
        }
        if (component.component === 'Button') {
            const label = byId.get(component.child)
            if (label && label.component !== 'Text') {
                errors.push(`${component.id}: a Button's child must be a Text, not a ${label.component}.`)
            }
        }
    }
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

/** The objects an `ObjectCard` points at, for the executor's existence check. */
function objectReferencesOf(ui) {
    const components = ui?.surface?.createSurface?.components || []
    return components
        .filter(component => component.component === 'ObjectCard')
        .map(({ id, objectType, objectId, projectId, versionId }) => ({
            id,
            objectType,
            objectId,
            projectId,
            ...(versionId ? { versionId } : {}),
        }))
}

module.exports = {
    A2UI_VERSION,
    CHAT_UI_CATALOG_ID,
    CHAT_UI_STORAGE_VERSION,
    COMPONENT_NAMES,
    LIMITS,
    OBJECT_TYPES,
    objectReferencesOf,
    validateChatUi,
}
