// AT-3350: one assistant answer per case, with every component of the chat card catalog as the
// server stores it. Used instead of at3317/cards.js (setup.js). Synthetic data only.
//
//   ?case=calendar   two calendar event tool cards (what create_calendar_event attaches)
//   ?case=controls   object cards, choices, buttons, a confirm card and a form
//   ?case=data       key figures, a table, a chart and links
//   ?case=artifact   an artifact with its preview, changed since the answer (artifactsLeaf.js)
//   ?case=states     answered, done (with Undo) and failed cards, an object that is not available
const CATALOG = 'https://alldone.app/a2ui/catalogs/chat/v1'
export const PROJECT_ID = 'proj-1'
const card = (surfaceId, components, actions) => ({
    version: 1,
    catalogId: CATALOG,
    fallbackText: surfaceId,
    toolCallId: surfaceId,
    createdAt: Date.parse('2026-12-23T16:00:00Z'),
    surface: { version: '1.0', createSurface: { surfaceId, catalogId: CATALOG, components } },
    ...(actions ? { actions } : {}),
})
const text = (id, value, variant) => ({ id, component: 'Text', text: value, ...(variant ? { variant } : {}) })
const reply = (id, label, variant) => [
    { id, component: 'Button', child: `${id}_label`, variant, action: { event: { name: 'reply', context: {} } } },
    text(`${id}_label`, label),
]

const eventCard = (surfaceId, title, when, place) =>
    card(surfaceId, [
        { id: 'root', component: 'Card', child: 'body' },
        { id: 'body', component: 'Column', children: ['title', 'when', 'place', 'open'] },
        text('title', title, 'title'),
        text('when', when, 'body'),
        text('place', place, 'caption'),
        { id: 'open', component: 'Link', label: 'Im Kalender öffnen', url: 'https://calendar.example.com/event' },
    ])

const OWNER = { ownerUserId: 'user-1', ownerName: 'Demo User' }
const SEND = {
    name: 'sendEmailDraft',
    personal: true,
    ...OWNER,
    host: { kind: 'sendEmailDraft', subject: 'Einladung zum Sommerfest', to: ['team@example.com'] },
}
const DONE = {
    name: 'completeTask',
    personal: false,
    ...OWNER,
    host: { kind: 'completeTask', taskName: 'Design-Review vorbereiten' },
}
const taskRef = { projectId: PROJECT_ID, taskId: 'task-b' }

const CASES = {
    calendar: {
        commentText: 'Beide Termine sind eingetragen. Bitte 30 Minuten vorher da sein.',
        toolCards: [
            eventCard(
                'card_event_1',
                'Musterkonzert – Familien mit kleinen Kindern',
                'Do., 24. Dez. 2026, 11:00–12:00 Uhr MEZ',
                'Konzerthalle Musterstadt'
            ),
            eventCard(
                'card_event_2',
                'Theaterprobe – Kulturhaus Beispiel',
                'Do., 24. Dez. 2026, 15:00–16:00 Uhr MEZ',
                'Kulturhaus Beispiel, Musterstadt'
            ),
        ],
    },
    controls: {
        commentText: 'Wie soll ich weitermachen?',
        toolCards: [
            card('card_choice', [
                { id: 'root', component: 'Card', child: 'col' },
                { id: 'col', component: 'Column', children: ['title', 'hint', 'task', 'pick', 'row'] },
                text('title', 'Release planen', 'title'),
                text('hint', 'Eine Antwort genügt.', 'caption'),
                { id: 'task', component: 'ObjectCard', objectType: 'task', objectId: 'task-a', projectId: PROJECT_ID },
                {
                    id: 'pick',
                    component: 'ChoicePicker',
                    options: [
                        { label: 'Diese Woche', value: 'a' },
                        { label: 'Nächste Woche', value: 'b' },
                    ],
                },
                { id: 'row', component: 'Row', children: ['go', 'later', 'skip'] },
                ...reply('go', 'Jetzt planen', 'primary'),
                ...reply('later', 'Später', 'default'),
                ...reply('skip', 'Überspringen', 'borderless'),
            ]),
            card(
                'card_confirm',
                [
                    { id: 'root', component: 'Card', child: 'mail' },
                    {
                        id: 'mail',
                        component: 'ConfirmCard',
                        text: 'Soll ich die Einladung senden?',
                        action: { event: { name: 'sendEmailDraft', context: { draftId: 'draft-1' } } },
                    },
                ],
                { mail: SEND }
            ),
        ],
        ui: card('card_form', [
            { id: 'root', component: 'Card', child: 'form' },
            {
                id: 'form',
                component: 'Form',
                fields: [
                    { name: 'topic', kind: 'text', label: 'Thema', required: true, value: 'Team-Frühstück' },
                    { name: 'day', kind: 'date', label: 'Tag', value: '2026-12-29' },
                    {
                        name: 'size',
                        kind: 'select',
                        label: 'Größe',
                        value: 's',
                        options: [
                            { label: 'Klein', value: 's' },
                            { label: 'Groß', value: 'l' },
                        ],
                    },
                ],
            },
        ]),
    },
    data: {
        commentText: 'So lief die Woche:',
        ui: card('card_data', [
            { id: 'root', component: 'Card', child: 'col' },
            { id: 'col', component: 'Column', children: ['title', 'kpi', 'table', 'chart', 'in', 'out'] },
            text('title', 'Wochenbericht', 'title'),
            {
                id: 'kpi',
                component: 'Kpi',
                items: [
                    { label: 'Erledigt', value: '31', caption: 'diese Woche' },
                    { label: 'Offen', value: '12', caption: 'heute' },
                ],
            },
            {
                id: 'table',
                component: 'Table',
                columns: ['Aufgabe', 'Fällig'],
                rows: [
                    ['Release-Notizen', '29. Dez.'],
                    ['Design-Review', '30. Dez.'],
                ],
            },
            {
                id: 'chart',
                component: 'Chart',
                chartType: 'bar',
                title: 'Erledigte Aufgaben',
                labels: ['Mo', 'Di', 'Mi', 'Do'],
                series: [
                    { name: 'Erledigt', values: [6, 9, 7, 9] },
                    { name: 'Neu', values: [4, 5, 8, 3] },
                ],
            },
            { id: 'in', component: 'Link', label: 'Projekt öffnen', url: `/projects/${PROJECT_ID}/tasks/open` },
            { id: 'out', component: 'Link', label: 'Dokumentation', url: 'https://docs.example.com/' },
        ]),
    },
    artifact: {
        commentText: 'Der Bericht ist fertig:',
        toolCards: [
            card('card_artifact', [
                {
                    id: 'root',
                    component: 'ObjectCard',
                    objectType: 'artifact',
                    objectId: 'artifact-1',
                    projectId: PROJECT_ID,
                    versionId: 'version-1',
                },
            ]),
        ],
    },
    states: {
        commentText: 'Der Stand der Karten:',
        toolCards: [
            card('card_answered', [
                { id: 'root', component: 'Card', child: 'pick' },
                {
                    id: 'pick',
                    component: 'ChoicePicker',
                    options: [
                        { label: 'Diese Woche', value: 'a' },
                        { label: 'Nächste Woche', value: 'b' },
                    ],
                },
            ]),
            card(
                'card_done',
                [
                    { id: 'root', component: 'Column', children: ['task', 'done'] },
                    {
                        id: 'task',
                        component: 'ObjectCard',
                        objectType: 'task',
                        objectId: 'task-b',
                        projectId: PROJECT_ID,
                    },
                    {
                        id: 'done',
                        component: 'Button',
                        child: 'done_label',
                        variant: 'primary',
                        action: { event: { name: 'completeTask', context: taskRef } },
                    },
                    text('done_label', 'Erledigt'),
                ],
                { done: DONE }
            ),
            card(
                'card_failed',
                [
                    { id: 'root', component: 'Card', child: 'mail' },
                    {
                        id: 'mail',
                        component: 'ConfirmCard',
                        text: 'Soll ich die Einladung senden?',
                        action: { event: { name: 'sendEmailDraft', context: { draftId: 'draft-1' } } },
                    },
                ],
                { mail: SEND }
            ),
            card('card_missing', [
                {
                    id: 'root',
                    component: 'ObjectCard',
                    objectType: 'task',
                    objectId: 'no-access',
                    projectId: PROJECT_ID,
                },
            ]),
        ],
        uiState: {
            card_answered: {
                status: 'answered',
                kind: 'reply',
                componentId: 'pick',
                value: 'a',
                label: 'Diese Woche',
                by: { uid: 'user-1', name: 'Demo User' },
                at: Date.now(),
            },
            card_done: {
                status: 'done',
                kind: 'action',
                componentId: 'done',
                action: 'completeTask',
                undo: { taskId: 'task-b' },
                by: { uid: 'user-1', name: 'Demo User' },
                at: Date.now(),
            },
            card_failed: {
                status: 'failed',
                kind: 'action',
                componentId: 'mail',
                errorReason: 'draftGone',
                error: 'Der Entwurf existiert nicht mehr.',
                by: { uid: 'user-1', name: 'Demo User' },
                at: Date.now(),
            },
        },
    },
}

const now = Date.now()
const name = new URLSearchParams(window.location.search).get('case') || 'calendar'
export const MESSAGES = [
    {
        id: 'a-1',
        creatorId: 'cto',
        fromAssistant: true,
        lastChangeDate: now - 60000,
        created: now - 60000,
        assistantRun: { kind: 'chat', status: 'done', requestUserId: 'user-1' },
        ...CASES[name],
    },
]
