// The AT-3244 harness task under the name the reported chip shows (AT-3314), so the popup's header
// matches the chip that opened it. Shaped by the app's own mapTaskData like the AT-3244 leaf.
import { mapTaskData } from '../../utils/backends/firestore'

export const HARNESS_TASK_ID = 'task-1'
export const getHarnessTask = () =>
    mapTaskData(HARNESS_TASK_ID, {
        name: 'Alle Texteingabefelder mit Ein-Klick-Löschen ausstatten',
        extendedName: 'Alle Texteingabefelder mit Ein-Klick-Löschen ausstatten',
        userId: 'user-1',
        userIds: ['user-1'],
        creatorId: 'user-1',
        isPublicFor: [0, 'user-1'],
        assistantId: 'cto',
        isAssistantEnabled: true,
        humanReadableId: 'AT-1',
        commentsData: { amount: 3, lastComment: '💬 Claude needs your input before continuing.' },
        created: Date.now() - 3600000,
    })
