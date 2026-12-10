// The briefing topic's one message, as dailyNewsBriefing.js posts it (German). Synthetic content only.
import { HARNESS_PROJECT_ID, HARNESS_TOPIC_ID } from './topicLeaf'

const now = Date.now()
export const BRIEFING_FIRST_LINE =
    '☀️ Guten Morgen! Das ist seit dem letzten Briefing rund um deine Projekte passiert (2 Projekte):'
const MESSAGES = [
    {
        id: 'daily-briefing-2026-12-10',
        creatorId: 'cto',
        fromAssistant: true,
        source: 'daily_briefing',
        isSystemNotice: true,
        briefingDate: '2026-12-10',
        commentText: [
            BRIEFING_FIRST_LINE,
            '',
            '**Demo Product**',
            '• Beispiel-Behörde veröffentlicht Arbeitspapier zu KI-Agenten: Ein synthetischer Eintrag für den Test.',
            '',
            '**Demo Research**',
            '• Neue Studie zu Assistenzsystemen: Ebenfalls synthetisch.',
            '',
            'Aus dem täglichen News-Screening deiner Projekt-Wikis.',
        ].join('\n'),
        lastChangeDate: now - 5 * 60000,
        created: now - 5 * 60000,
    },
]

export default (_withLoading, _a, projectId, objectId) =>
    Object.assign(projectId === HARNESS_PROJECT_ID && objectId === HARNESS_TOPIC_ID ? [...MESSAGES] : [], {
        loaded: true,
    })
