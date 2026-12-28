// Synthetic content for the AT-3395 harness, shaped like the screenshot in the task: a workflow card and
// Anna's notices about a task of "Alldone Product", read in the chat of another project ("Privat").
import { PROJECT_COLOR_SYSTEM } from '../../Themes/Modern/ProjectColors'

export const params = new URLSearchParams(window.location.search)
export const UID = 'user-1'
export const HOME = 'home'
const COLORS = Object.keys(PROJECT_COLOR_SYSTEM)
const [BLUE, , RED, , GREEN] = COLORS
const VIOLET = COLORS[COLORS.length - 1]

export const PROJECTS = [
    { id: HOME, name: 'Privat', color: GREEN },
    { id: 'product', name: 'Alldone Product', color: VIOLET },
    { id: 'juno', name: 'Juno', color: RED },
    { id: 'blue', name: 'Blaues Projekt', color: BLUE },
    { id: 'nocolor', name: 'Ohne gültige Farbe', color: '#123456' },
    {
        id: 'long',
        name: 'Ein Projekt mit einem wirklich sehr langen Namen, der nirgends in eine Zeile passt',
        color: VIOLET,
    },
    ...COLORS.map((color, index) => ({ id: `color${index}`, name: `Projektfarbe ${index + 1}`, color })),
].map((project, index) => ({ userIds: [UID], index, ...project }))

const face = (letter, fill) =>
    `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" rx="20" fill="${fill}"/><text x="20" y="26" font-size="18" text-anchor="middle" fill="#fff" font-family="Arial">${letter}</text></svg>`
    )}`
export const PEOPLE = {
    [UID]: { displayName: 'Demo User', photoURL: face('D', '#7a9cc6'), isProjectUser: true },
    colleague: { displayName: 'Erika Beispiel', photoURL: face('E', '#9a7ac6'), isProjectUser: true },
    anna: { displayName: 'Anna Alldone', photoURL: face('A', '#c69a7a'), isAssistant: true },
    cto: { displayName: 'Alldone CTO', photoURL: face('C', '#4c6a8a'), isAssistant: true },
}
export const ASSISTANTS = ['anna', 'cto'].map(uid => ({ uid, ...PEOPLE[uid], photoURL50: PEOPLE[uid].photoURL }))

const start = Date.now() - 30 * 60000
const at = minutes => start + minutes * 60000
const task = projectId => ({ projectId, objectType: 'tasks', objectId: 't1' })
const answer = (id, minutes, commentText, fields) => ({
    id,
    creatorId: 'anna',
    fromAssistant: true,
    commentText,
    created: at(minutes),
    lastChangeDate: at(minutes),
    ...fields,
})
const mine = (id, minutes, commentText, fields) =>
    answer(id, minutes, commentText, { creatorId: UID, fromAssistant: false, ...fields })

const LINKS = 'Mehr: https://example.com/review und info@example.com #release'
const REFERENCE = [
    mine('own', 0, 'Bitte merge AT-3391, sobald die Pipeline grün ist.'),
    answer('plain', 1, 'Mache ich. Ich sage dir hier Bescheid, sobald der Fix live ist.'),
    answer(
        'review',
        9,
        [
            '📋 AT-3391 „Assistant-Chat: „Neue Nachrichten anzeigen“ scrollt mobil nicht nach unten“ ist bei „Test on Production once build is ready“ bereit für dich.',
            '',
            'Der Fix ist gemergt und im Web live. Bitte teste ihn noch auf dem iPhone.',
            '',
            LINKS,
        ].join('\n'),
        { replyTarget: { ...task('product'), reason: 'workflow_review' }, sourceObject: task('product') }
    ),
    answer(
        'done',
        10,
        '✅ AT-3391 „Assistant-Chat: „Neue Nachrichten anzeigen“ scrollt mobil nicht nach unten“ ist erledigt (vorher bei „Test on Production once build is ready“).\nDu hast ihn selbst abgeschlossen.',
        { sourceObject: task('product') }
    ),
    answer('juno', 11, '✅ JU-12 „Roadmap Q1“ ist erledigt (vorher bei „Review“).', { sourceObject: task('juno') }),
]
const EDGE = [
    answer('blue', 12, '🚀 Ich habe BL-7 „Historischer Fakt des Tages“ für dich gestartet.', {
        sourceObject: task('blue'),
    }),
    answer('same', 13, '✅ PR-3 „Belege an die Buchhaltung“ ist erledigt.', { sourceObject: task(HOME) }),
    answer('old', 14, '✅ AT-3380 ist erledigt (ältere Meldung ohne gespeichertes Projekt).'),
    answer('nocolor', 15, '✅ OF-1 ist erledigt.', { sourceObject: task('nocolor') }),
    answer('unknown', 16, '✅ XX-1 ist erledigt (Projekt in dieser Sitzung nicht bekannt).', {
        sourceObject: task('left-project'),
    }),
    answer('long', 17, '✅ LA-1 ist erledigt.', { sourceObject: task('long') }),
    mine('own-other', 18, 'Danke, passt so! #erledigt', { sourceObject: task('product') }),
    answer('colleague', 19, 'Sieht gut aus.', {
        creatorId: 'colleague',
        fromAssistant: false,
        sourceObject: task('juno'),
    }),
    answer('mirror', 20, '| Bereich | Status |\n| --- | --- |\n| Design | fertig |\n\n- [x] Geprüft\n- [ ] Offen', {
        source: 'whatsapp',
        isWhatsAppResultMirror: true,
        mirroredFrom: task('juno'),
    }),
]
const PALETTE = COLORS.map((_, index) =>
    answer(`color${index}`, index, `✅ PF-${index + 1} ist erledigt. ${LINKS}`, { sourceObject: task(`color${index}`) })
).flatMap((message, index) => [
    message,
    mine(`own-color${index}`, index + 0.5, 'Danke, passt so!', { sourceObject: message.sourceObject }),
])

const content = params.get('content') || 'reference'
export const MESSAGES = { reference: REFERENCE, edge: EDGE, palette: PALETTE }[content]

const card = (id, projectId, minutes, saved, unread = false) => ({
    id: `chat/${projectId}/${id}/c1`,
    // Not the logged user: rows render from saved content and never enrich or publish.
    userId: 'someone-else',
    kind: 'chat',
    projectId: HOME,
    chatId: 'today',
    sourceProjectId: projectId,
    projectName: PROJECTS.find(project => project.id === projectId)?.name || 'Verlassenes Projekt',
    created: at(minutes),
    path: '/',
    unread,
    content: {
        version: 1,
        objectType: 'tasks',
        actorName: 'Alldone CTO',
        actorAssistantId: 'cto',
        vmRun: '',
        ...saved,
    },
})
const CARDS = {
    reference: [
        card('t1', 'product', 8, {
            objectName: 'Assistant-Chat: „Neue Nachrichten anzeigen“ scrollt mobil nicht nach unten',
            preview:
                'MR !1124 ist gemergt, und der Fix ist im Web live. Merge - MR: https://gitlab.com/demo/app/-/merge_requests/1124 wurde heute um 23:10 Uhr geprüft.',
        }),
        card('t2', 'juno', 10.5, { objectName: 'Roadmap Q1', preview: 'Bitte einmal prüfen.' }, true),
    ],
    edge: [
        card('t3', HOME, 12.5, { objectName: 'Belege an die Buchhaltung', preview: 'Alle Belege sind verschickt.' }),
        card('t4', 'left-project', 15.5, { objectName: 'Projekt nicht bekannt', preview: 'Neutrale Karte.' }),
    ],
    palette: [],
}
export const NOTICES = content === 'palette' ? [] : CARDS[content]
