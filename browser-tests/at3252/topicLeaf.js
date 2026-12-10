// The harness's Daily Briefing topic, shaped like the chat object ensureNoticeTopic writes
// (functions/KnowledgeBase/knowledgeBaseCapNotice.js). Synthetic content only.
export const HARNESS_PROJECT_ID = 'proj-1'
export const HARNESS_TOPIC_ID = 'DailyBriefing_user-1_2026-12-10'
const created = Date.now() - 5 * 60000
export const getHarnessTopic = () => ({
    id: HARNESS_TOPIC_ID,
    title: 'Daily Briefing (10. Dezember 2026)',
    type: 'topics',
    isPublicFor: ['user-1'],
    assistantId: 'cto',
    creatorId: 'user-1',
    created,
    lastEditionDate: created,
    lastEditorId: 'user-1',
    usersFollowing: ['user-1'],
    members: ['user-1'],
    hasStar: '#ffffff',
    stickyData: { days: 0, stickyEndDate: 0 },
    commentsData: {
        amount: 1,
        lastComment: '☀️ Guten Morgen! Das ist seit dem letzten Briefing rund um deine Projekte passiert',
        lastCommentOwnerId: 'cto',
        lastCommentType: 'STAYWARD_COMMENT',
    },
    isAssistantEnabled: true,
})
