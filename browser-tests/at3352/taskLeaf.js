// The task from IMG_0357.png (AT-3352) in a synthetic project: a two-line title, a description tag,
// "Waiting for you" and a workflow whose step names need room. No real data.
import { mapTaskData } from '../../utils/backends/firestore'

export const HARNESS_TASK_ID = 'task-1'
export const WORKFLOW = {
    build: { description: 'AI: please build', sortIndex: 1, reviewerUid: 'user-1' },
    check: { description: 'Check what AI did', sortIndex: 2, reviewerUid: 'user-1' },
    merge: { description: 'AI: Please merge', sortIndex: 3, reviewerUid: 'user-1' },
    test: { description: 'Test on Production once build is ready', sortIndex: 4, reviewerUid: 'user-1' },
}
const SHORT = 'iPhone: Upload von Bildern und „Take photo“ crasht App'
const LONG = `${SHORT}, danach startet Alldone neu und der Entwurf im Kommentarfeld ist nicht mehr da`

export const getHarnessTask = () => {
    const params = new URLSearchParams(window.location.search)
    const step = params.get('step') || 'build'
    const name = params.has('longTitle') ? LONG : SHORT
    return mapTaskData(HARNESS_TASK_ID, {
        name,
        extendedName: name,
        description: 'Auf dem iPhone reproduzierbar',
        userId: 'user-1',
        userIds: step === 'open' ? ['user-1'] : ['user-1', 'user-1'],
        stepHistory: step === 'open' ? [-1] : [-1, step],
        currentReviewerId: 'user-1',
        creatorId: 'user-1',
        isPublicFor: [0, 'user-1'],
        assistantId: 'cto',
        isAssistantEnabled: true,
        humanReadableId: 'AT-3351',
        workflowTask: true,
        hasVmSession: true,
        commentsData: { amount: 3, lastComment: 'Synthetischer Kommentar' },
        created: Date.now() - 3600000,
    })
}
