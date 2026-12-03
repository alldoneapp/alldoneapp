'use strict'

// Alldone chat cards in MCP Apps hosts (AT-3209, docs/claude/mcp.md "Chat cards over MCP").
//
// The server serves one view, `ui://alldone/card` (mcpChatCardView.html, mimeType
// `text/html;profile=mcp-app`). It draws a card in the Alldone chat catalog v1, the same A2UI 1.0
// surface the app draws under an assistant's answer. A few object tools point at it
// (`_meta.ui.resourceUri`). Their result keeps its text content unchanged and adds
// `structuredContent.alldoneCard`, which the host hands to the view and not to the model.
//
// Only a client that says it renders MCP Apps sees any of this. It says so in `initialize`
// (`capabilities.extensions["io.modelcontextprotocol/ui"].mimeTypes`), and the server keeps that on
// the client's token, because the HTTP transport is stateless (mcpServerSimple.js,
// rememberMcpUiSupport). Every other client gets the same tools/list, resources/list and tool results
// as before.
//
// Cards come from two places:
// - the result of get_tasks, get_goals, create_task and update_task, built here from the data the
//   tool returned for this user (no extra reads);
// - the card an MCP client posts with `add_chat_comment` (`ui`), already validated and stored by
//   chatUi/chatUiCommentCard.js. The view shows it as it will look in Alldone. The objects it shows
//   are read again here as the user, for their titles.
//
// Every card passes the catalog validator before it is sent. A card is an extra: building one never
// fails the tool call.

const fs = require('fs')
const path = require('path')

const { objectReferencesOf, validateChatUi, LIMITS } = require('../Assistant/chatUi/chatUiCatalog')

const CARD_RESOURCE_URI = 'ui://alldone/card'
const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app'
const MCP_UI_EXTENSION = 'io.modelcontextprotocol/ui'
const CARD_VIEW_TOOLS = new Set(['get_tasks', 'get_goals', 'create_task', 'update_task', 'add_chat_comment'])
const MAX_RESOLVED_OBJECTS = 24

const OBJECT_PATHS = { task: 'tasks', note: 'notes', goal: 'goals', contact: 'contacts', artifact: 'artifacts' }

const CARD_RESOURCE = Object.freeze({
    uri: CARD_RESOURCE_URI,
    name: 'Alldone card',
    description: 'Shows Alldone tasks, goals and chat cards from tool results (MCP Apps view).',
    mimeType: MCP_APP_MIME_TYPE,
})

let viewHtml = null
function readViewHtml() {
    if (viewHtml === null) viewHtml = fs.readFileSync(path.join(__dirname, 'mcpChatCardView.html'), 'utf8')
    return viewHtml
}

/** Does this `initialize` capabilities object say the client renders MCP Apps views? */
function clientRendersMcpApps(capabilities) {
    const extension = capabilities?.extensions?.[MCP_UI_EXTENSION]
    return Array.isArray(extension?.mimeTypes) && extension.mimeTypes.includes(MCP_APP_MIME_TYPE)
}

/** The resources/read result for the view. The empty CSP lists allow no outside origin at all. */
function readCardResource() {
    return {
        contents: [
            {
                uri: CARD_RESOURCE_URI,
                mimeType: MCP_APP_MIME_TYPE,
                text: readViewHtml(),
                _meta: {
                    ui: {
                        csp: { connectDomains: [], resourceDomains: [] },
                        prefersBorder: true,
                    },
                },
            },
        ],
    }
}

/** The tool as tools/list shows it to a client that renders views. Older hosts read the flat key. */
function withCardView(tool) {
    if (!tool || !CARD_VIEW_TOOLS.has(tool.name)) return tool
    return {
        ...tool,
        _meta: { ...(tool._meta || {}), ui: { resourceUri: CARD_RESOURCE_URI }, 'ui/resourceUri': CARD_RESOURCE_URI },
    }
}

// ---------------------------------------------------------------------------------------------
// Cards from tool results.

const STRINGS = {
    en: {
        tasks: 'Tasks',
        goals: 'Goals',
        task: 'Task',
        goal: 'Goal',
        project: 'Project',
        due: 'Due',
        progress: 'Progress',
        none: 'Nothing found.',
        more: count => `and ${count} more`,
        created: project => (project ? `New task in ${project}` : 'New task'),
        updated: 'Task updated',
        updatedMany: count => `${count} tasks updated`,
        done: 'done',
    },
    de: {
        tasks: 'Aufgaben',
        goals: 'Ziele',
        task: 'Aufgabe',
        goal: 'Ziel',
        project: 'Projekt',
        due: 'Fällig',
        progress: 'Fortschritt',
        none: 'Nichts gefunden.',
        more: count => `und ${count} weitere`,
        created: project => (project ? `Neue Aufgabe in ${project}` : 'Neue Aufgabe'),
        updated: 'Aufgabe geändert',
        updatedMany: count => `${count} Aufgaben geändert`,
        done: 'erledigt',
    },
    es: {
        tasks: 'Tareas',
        goals: 'Objetivos',
        task: 'Tarea',
        goal: 'Objetivo',
        project: 'Proyecto',
        due: 'Vence',
        progress: 'Progreso',
        none: 'No se encontró nada.',
        more: count => `y ${count} más`,
        created: project => (project ? `Nueva tarea en ${project}` : 'Nueva tarea'),
        updated: 'Tarea actualizada',
        updatedMany: count => `${count} tareas actualizadas`,
        done: 'hecha',
    },
}

const stringsFor = language =>
    STRINGS[
        String(language || '')
            .slice(0, 2)
            .toLowerCase()
    ] || STRINGS.en

const clip = (value, max) =>
    String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)

const cell = value => clip(value, LIMITS.maxCellLength)

/** A due date as YYYY-MM-DD in the user's time zone (`offsetMinutes` east of UTC). */
function formatDate(ms, offsetMinutes) {
    const value = Number(ms)
    if (!Number.isFinite(value) || value <= 0) return ''
    const offset = Number.isFinite(Number(offsetMinutes)) ? Number(offsetMinutes) : 0
    return new Date(value + offset * 60 * 1000).toISOString().slice(0, 10)
}

const objectKey = (objectType, projectId, objectId) => `${objectType}:${projectId}:${objectId}`
const objectPath = (objectType, projectId, objectId) =>
    `/projects/${encodeURIComponent(projectId)}/${OBJECT_PATHS[objectType]}/${encodeURIComponent(objectId)}`

const isId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)

function listCard(title, columns, rows, total, strings) {
    const shown = rows.slice(0, LIMITS.maxTableRows)
    if (!shown.length) {
        return {
            fallbackText: `${title}: ${strings.none}`,
            components: [
                { id: 'root', component: 'Column', children: ['title', 'none'] },
                { id: 'title', component: 'Text', text: title, variant: 'title' },
                { id: 'none', component: 'Text', text: strings.none, variant: 'caption' },
            ],
        }
    }
    const rest = Math.max(total, rows.length) - shown.length
    return {
        fallbackText: `${title}: ${shown.map(row => row[0]).join(', ')}`,
        components: [
            { id: 'root', component: 'Column', children: ['title', 'table', ...(rest > 0 ? ['more'] : [])] },
            { id: 'title', component: 'Text', text: `${title} (${Math.max(total, rows.length)})`, variant: 'title' },
            { id: 'table', component: 'Table', columns, rows: shown },
            ...(rest > 0 ? [{ id: 'more', component: 'Text', text: strings.more(rest), variant: 'caption' }] : []),
        ],
    }
}

function taskObjectCard({ heading, projectId, task, taskId, offsetMinutes, strings }) {
    if (!isId(projectId) || !isId(taskId)) return null
    const due = formatDate(task?.dueDate, offsetMinutes)
    return {
        fallbackText: `${heading}: ${clip(task?.name, 200)}`,
        components: [
            { id: 'root', component: 'Card', child: 'body' },
            { id: 'body', component: 'Column', children: ['heading', 'task'] },
            { id: 'heading', component: 'Text', text: clip(heading, LIMITS.maxTextLength), variant: 'caption' },
            { id: 'task', component: 'ObjectCard', objectType: 'task', objectId: taskId, projectId },
        ],
        objects: {
            [objectKey('task', projectId, taskId)]: {
                title: clip(task?.extendedName || task?.name, 200),
                done: !!(task?.done || task?.completed),
                ...(due ? { detail: `${strings.due} ${due}` } : {}),
                url: objectPath('task', projectId, taskId),
            },
        },
    }
}

const CARD_BUILDERS = {
    get_tasks({ result, strings, offsetMinutes }) {
        const tasks = Array.isArray(result?.tasks) ? result.tasks : null
        if (!tasks) return null
        const rows = tasks.map(task => [
            cell(`${task?.name || ''}${task?.completed ? ` (${strings.done})` : ''}`),
            cell(task?.projectName),
            cell(formatDate(task?.dueDate, offsetMinutes)),
        ])
        const total = Number(result.totalCount) || Number(result.count) || tasks.length
        return listCard(strings.tasks, [strings.task, strings.project, strings.due], rows, total, strings)
    },
    get_goals({ result, strings }) {
        const goals = Array.isArray(result?.goals) ? result.goals : null
        if (!goals) return null
        const rows = goals.map(goal => [
            cell(goal?.name),
            cell(goal?.projectName),
            Number.isFinite(Number(goal?.progress)) ? `${Number(goal.progress)}%` : '',
        ])
        const total = Number(result.count) || goals.length
        return listCard(strings.goals, [strings.goal, strings.project, strings.progress], rows, total, strings)
    },
    create_task({ result, args, strings, offsetMinutes }) {
        if (!result || result.success === false || result.suggested) return null
        const task = { name: args?.name, ...(result.task || {}) }
        return taskObjectCard({
            heading: strings.created(clip(result.projectName, 80)),
            projectId: result.projectId,
            taskId: result.taskId,
            task,
            offsetMinutes,
            strings,
        })
    },
    update_task({ result, strings, offsetMinutes }) {
        if (!result || result.success === false) return null
        if (Array.isArray(result.updated)) {
            if (!result.updated.length) return null
            const rows = result.updated.map(item => [cell(item?.name || item?.taskName)])
            return listCard(strings.updatedMany(result.updated.length), [strings.task], rows, rows.length, strings)
        }
        const changes = Array.isArray(result.changes) ? result.changes.filter(change => typeof change === 'string') : []
        return taskObjectCard({
            heading: changes.length ? `${strings.updated}: ${changes.join(', ')}` : strings.updated,
            projectId: result.project?.id,
            taskId: result.taskId,
            task: result.task,
            offsetMinutes,
            strings,
        })
    },
}

// ---------------------------------------------------------------------------------------------
// The card an MCP client posted with add_chat_comment.

const TITLE_FIELDS = {
    task: ['extendedName', 'name'],
    goal: ['extendedName', 'name'],
    note: ['extendedTitle', 'title'],
    contact: ['displayName', 'name'],
    artifact: ['title', 'name'],
}

/**
 * The titles of the objects a card shows, read as `userId`: project membership and the object's
 * own visibility, as the app checks them when it draws the card. An object the user cannot read is
 * left out, and the view shows it without a title.
 */
async function resolveCardObjects({ db, userId, ui }) {
    const { assertProjectAccess, canAccessObject, getObjectDocPath } = require('../shared/privacyAccess')
    const objects = {}
    const memberOf = new Map()
    const references = objectReferencesOf(ui).slice(0, MAX_RESOLVED_OBJECTS)
    for (const { objectType, projectId, objectId } of references) {
        const key = objectKey(objectType, projectId, objectId)
        if (objects[key] || !OBJECT_PATHS[objectType]) continue
        try {
            if (!memberOf.has(projectId)) {
                memberOf.set(
                    projectId,
                    await assertProjectAccess(db, userId, projectId).then(
                        () => true,
                        () => false
                    )
                )
            }
            if (!memberOf.get(projectId)) continue
            const docPath = getObjectDocPath(projectId, objectType, objectId)
            const snapshot = docPath ? await db.doc(docPath).get() : null
            const data = snapshot?.exists ? snapshot.data() || {} : null
            if (!data || !canAccessObject(data, userId)) continue
            const title = TITLE_FIELDS[objectType].map(field => data[field]).find(value => typeof value === 'string')
            objects[key] = {
                title: clip(title, 200),
                ...(objectType === 'task' && data.done ? { done: true } : {}),
                url: objectPath(objectType, projectId, objectId),
            }
        } catch (error) {
            console.warn('[mcp card] object not resolved', { objectType, error: error?.message })
        }
    }
    return objects
}

async function commentCard({ db, userId, args, result }) {
    const surfaceId = result?.card?.shown ? result.card.surfaceId : null
    if (!surfaceId || !args?.ui || result.success === false) return null
    // The input was validated and stored a moment ago; validating it again gives the same surface.
    const validated = validateChatUi(args.ui, { surfaceId })
    if (!validated.ok) return null
    const projectId = result.projectId
    return {
        ui: validated.ui,
        objects: db && userId ? await resolveCardObjects({ db, userId, ui: validated.ui }) : {},
        ...(isId(projectId) && isId(result.chatId)
            ? { openUrl: `/projects/${encodeURIComponent(projectId)}/chats/${encodeURIComponent(result.chatId)}/chat` }
            : {}),
    }
}

/**
 * The `structuredContent` of a tool result for a client that renders views, or null when this
 * call has no card. Never throws.
 *
 *   buildCardStructuredContent({ toolName, args, result, appOrigin, language?, offsetMinutes?, db?, userId? })
 *     → { alldoneCard, objects, appOrigin, openUrl? } | null
 *
 * `appOrigin` is the app's origin (getBaseUrl()); the view opens app paths on it.
 */
async function buildCardStructuredContent({ toolName, args, result, appOrigin, language, offsetMinutes, db, userId }) {
    try {
        if (!CARD_VIEW_TOOLS.has(toolName) || !result || typeof result !== 'object') return null
        if (toolName === 'add_chat_comment') {
            const card = await commentCard({ db, userId, args, result })
            if (!card) return null
            return {
                alldoneCard: card.ui,
                objects: card.objects,
                appOrigin,
                ...(card.openUrl ? { openUrl: card.openUrl } : {}),
            }
        }
        const built = CARD_BUILDERS[toolName]({ result, args, strings: stringsFor(language), offsetMinutes })
        if (!built) return null
        const validated = validateChatUi(
            { fallbackText: clip(built.fallbackText, LIMITS.maxFallbackLength), components: built.components },
            { surfaceId: `mcp_${toolName}` }
        )
        if (!validated.ok) {
            console.warn('[mcp card] tool card is not valid', { toolName, errors: validated.errors.slice(0, 5) })
            return null
        }
        return { alldoneCard: validated.ui, objects: built.objects || {}, appOrigin }
    } catch (error) {
        console.warn('[mcp card] no card for this result', { toolName, error: error?.message })
        return null
    }
}

module.exports = {
    CARD_RESOURCE,
    CARD_RESOURCE_URI,
    CARD_VIEW_TOOLS,
    MCP_APP_MIME_TYPE,
    MCP_UI_EXTENSION,
    buildCardStructuredContent,
    clientRendersMcpApps,
    formatDate,
    readCardResource,
    resolveCardObjects,
    withCardView,
}
