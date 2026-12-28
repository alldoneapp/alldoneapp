// Reading a chat card (AT-3209) as the server stored it: one A2UI 1.0 `createSurface` message
// from our own catalog (functions/Assistant/chatUi/chatUiCatalog.js validates it before it is
// stored). The renderer is defensive anyway: a card that does not match is not drawn, and an unknown
// component or a dangling reference simply renders nothing, so a newer catalog never breaks an
// older app.

export const CHAT_UI_CATALOG_ID = 'https://alldone.app/a2ui/catalogs/chat/v1'
export const MAX_RENDER_DEPTH = 8

export function readChatUiSurface(ui) {
    const surface = ui?.surface?.createSurface
    if (!surface || surface.catalogId !== CHAT_UI_CATALOG_ID || !Array.isArray(surface.components)) return null
    const byId = new Map()
    surface.components.forEach(component => {
        if (
            component &&
            typeof component.id === 'string' &&
            typeof component.component === 'string' &&
            !byId.has(component.id)
        ) {
            byId.set(component.id, component)
        }
    })
    if (!byId.has('root')) return null
    const dataModel =
        surface.dataModel && typeof surface.dataModel === 'object' && !Array.isArray(surface.dataModel)
            ? surface.dataModel
            : {}
    return { byId, dataModel, surfaceId: surface.surfaceId || null }
}

// RFC 6901, as A2UI uses it for `{ "@path": "/…" }` bindings.
export function resolvePointer(dataModel, pointer) {
    if (typeof pointer !== 'string' || !pointer.startsWith('/')) return undefined
    return pointer
        .slice(1)
        .split('/')
        .map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
        .reduce((value, key) => (value !== null && typeof value === 'object' ? value[key] : undefined), dataModel)
}

// A2UI interpolation: numbers and booleans as text, null and missing as '', objects as JSON.
export function resolveText(value, dataModel) {
    const resolved =
        value && typeof value === 'object' && typeof value['@path'] === 'string'
            ? resolvePointer(dataModel, value['@path'])
            : value
    if (resolved === null || resolved === undefined) return ''
    if (typeof resolved === 'string') return resolved
    if (typeof resolved === 'number' || typeof resolved === 'boolean') return String(resolved)
    try {
        return JSON.stringify(resolved)
    } catch (_) {
        return ''
    }
}

export function childIdsOf(component) {
    if (Array.isArray(component?.children)) return component.children.filter(id => typeof id === 'string')
    if (typeof component?.child === 'string') return [component.child]
    return []
}

// Where an ObjectCard opens, per the app's object type names.
export const OBJECT_CARD_TYPES = {
    task: { collection: 'tasks', icon: 'check-square' },
    note: { collection: 'notes', icon: 'file-text' },
    goal: { collection: 'goals', icon: 'target' },
    contact: { collection: 'contacts', icon: 'user' },
}

// Stored cards are immutable: a new one replaces the old one with a new createdAt/toolCallId.
export const sameChatUi = (a, b) =>
    a === b || (!!a && !!b && a.createdAt === b.createdAt && a.toolCallId === b.toolCallId)

// ---------------------------------------------------------------------------------------------
// Saved card state (`uiState` on the answer, server-written, keyed by surface id) and actions.

export const REPLY_ACTION = 'reply'
export const HOST_ACTIONS = [
    'completeTask',
    'postponeTask',
    'startTaskWorkflow',
    'createTask',
    'applyDailyPlan',
    'undoDailyPlan',
    'applyDayPlan',
    'createCalendarEvent',
    'sendEmailDraft',
    'archiveEmail',
]
// Actions that cannot be taken back once they ran; the card says so next to them.
export const IRREVERSIBLE_ACTIONS = new Set(['sendEmailDraft'])

export const actionNameOf = component => {
    const name = component?.action?.event?.name
    return typeof name === 'string' ? name : null
}
export const isHostAction = name => HOST_ACTIONS.includes(name)

/** This card's own entry of the answer's `uiState` map, or null. */
export function cardStateOf(uiState, surfaceId) {
    const state = surfaceId && uiState && typeof uiState === 'object' ? uiState[surfaceId] : null
    return state && typeof state === 'object' && typeof state.status === 'string' ? state : null
}

export const isFinalState = state => state?.status === 'answered' || state?.status === 'done'

// The newer of the stored state and the one a press just returned (the snapshot may lag behind).
export const newerState = (stored, local) => {
    if (!local) return stored || null
    if (!stored) return local
    if (local.undone && !stored.undone) return local
    return Number(local.at || 0) > Number(stored.at || 0) ? local : stored
}

// `uiState` is a small map rebuilt on every snapshot; compare it by value.
export const sameUiState = (a, b) => {
    if (a === b) return true
    if (!a || !b) return false
    try {
        return JSON.stringify(a) === JSON.stringify(b)
    } catch (_) {
        return false
    }
}
