// The assistant's answer with a generated card (show_ui), as the server stores it: one ObjectCard and
// one ObjectList of tasks, plus a task tool card with its Done / Postpone actions (AT-3243), so the
// screenshots show that the card's own action controls stay as they are. Synthetic data only.
const CATALOG = 'https://alldone.app/a2ui/catalogs/chat/v1'
export const PROJECT_ID = 'proj-1'
const card = (surfaceId, components, actions) => ({
    version: 1,
    catalogId: CATALOG,
    fallbackText: 'Offene Aufgaben',
    toolCallId: surfaceId,
    createdAt: 1797530000000,
    surface: { version: '1.0', createSurface: { surfaceId, catalogId: CATALOG, components } },
    ...(actions ? { actions } : {}),
})

export const MODEL_CARD = card('card_list', [
    { id: 'root', component: 'Card', child: 'col' },
    { id: 'col', component: 'Column', children: ['title', 'one', 'list'] },
    { id: 'title', component: 'Text', text: 'Release', variant: 'title' },
    { id: 'one', component: 'ObjectCard', objectType: 'task', objectId: 'task-a', projectId: PROJECT_ID },
    {
        id: 'list',
        component: 'ObjectList',
        objectType: 'task',
        items: [
            { objectId: 'task-b', projectId: PROJECT_ID },
            { objectId: 'task-c', projectId: PROJECT_ID },
        ],
    },
])

const ref = { projectId: PROJECT_ID, taskId: 'task-b' }
export const TOOL_CARD = card(
    'card_task',
    [
        { id: 'root', component: 'Column', children: ['task', 'done', 'postpone'] },
        { id: 'task', component: 'ObjectCard', objectType: 'task', objectId: 'task-b', projectId: PROJECT_ID },
        {
            id: 'done',
            component: 'Button',
            child: 'done_label',
            variant: 'primary',
            action: { event: { name: 'completeTask', context: ref } },
        },
        { id: 'done_label', component: 'Text', text: 'Erledigt' },
        {
            id: 'postpone',
            component: 'Button',
            child: 'postpone_label',
            action: { event: { name: 'postponeTask', context: { ...ref, to: 'tomorrow' } } },
        },
        { id: 'postpone_label', component: 'Text', text: 'Verschieben' },
    ],
    {
        done: {
            name: 'completeTask',
            personal: false,
            ownerUserId: 'user-1',
            ownerName: 'Demo User',
            host: { kind: 'completeTask', taskName: 'Design-Review vorbereiten' },
        },
        postpone: {
            name: 'postponeTask',
            personal: false,
            ownerUserId: 'user-1',
            ownerName: 'Demo User',
            host: { kind: 'postponeTask', taskName: 'Design-Review vorbereiten', to: 'tomorrow' },
        },
    }
)

const now = Date.now()
export const MESSAGES = [
    {
        id: 'u-1',
        creatorId: 'user-1',
        commentText: 'Welche Aufgaben sind für den Release noch offen?',
        lastChangeDate: now - 120000,
        created: now - 120000,
    },
    {
        id: 'a-1',
        creatorId: 'cto',
        fromAssistant: true,
        commentText: 'Hier sind die offenen Aufgaben:',
        lastChangeDate: now - 60000,
        created: now - 60000,
        assistantRun: { kind: 'chat', status: 'done', requestUserId: 'user-1' },
        toolCards: [TOOL_CARD],
        ui: MODEL_CARD,
    },
]
