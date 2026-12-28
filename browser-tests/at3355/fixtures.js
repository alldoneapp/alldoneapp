import { PROJECT_COLOR_PELOROUS, PROJECT_COLOR_PINK, PROJECT_COLOR_YELLOW } from '../../Themes/Modern/ProjectColors'

// Synthetic unread emails of three projects. No real data.
export const PROJECTS = [
    { id: 'p-private', name: 'Privat', color: PROJECT_COLOR_PELOROUS, emails: 18 },
    { id: 'p-product', name: 'Alldone Product mit einem langen Projektnamen', color: PROJECT_COLOR_PINK, emails: 14 },
    { id: 'p-team', name: 'Team', color: PROJECT_COLOR_YELLOW, emails: 12 },
]

const SENDERS = ['Paketdienst', 'Musterladen', 'Reiseportal', 'Möbelhaus', 'Spielewelt', 'Jobbörse']
const TEXTS = [
    'Ihre Sendung kommt heute zwischen 14 und 16 Uhr an',
    'Ihr Festtagsgeschenk: 50 % Rabatt auf alles, nur heute und nur solange der Vorrat reicht',
    'Frohe Weihnachten wünscht das ganze Team',
]
const KINDS = ['notification', 'ads', 'newsletter']

export const messagesByProject = {}
PROJECTS.forEach(({ id, emails }) => {
    messagesByProject[id] = Array.from({ length: emails }, (_, index) => ({
        id: `${id}-mail-${index}`,
        commentText: TEXTS[index % TEXTS.length],
        creatorId: 'assistant-1',
        fromAssistant: true,
        created: new Date(2026, 11, 24, 9, 40).getTime() - index * 9 * 60000,
        gmailData: {
            messageId: `${id}-gmail-${index}`,
            connectionId: 'demo-connection',
            fromName: SENDERS[index % SENDERS.length],
            fromEmail: 'demo@example.test',
            emailKind: KINDS[index % KINDS.length],
        },
    }))
})

export const chatOf = projectId => ({
    id: `${projectId}-chat`,
    type: 'topics',
    title: 'Daily emails 24.12.2026',
    lastEditionDate: Date.now(),
    created: Date.now(),
    creatorId: 'assistant-1',
    members: ['user-1'],
    usersFollowing: ['user-1'],
    isPublicFor: [0, 'user-1'],
    hasStar: '#FFFFFF',
    stickyData: { days: 0, stickyEndDate: 0 },
    commentsData: { amount: 1, lastComment: 'Demo', lastCommentOwnerId: 'assistant-1' },
})
