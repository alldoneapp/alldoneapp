import { useEffect, useState } from 'react'

import { translate } from '../../../../../i18n/TranslationService'
import {
    TASK_CARD_ACTIONS,
    TASK_CARD_POSITIONS,
    taskCardActionFits,
    taskCardWorkflowState,
} from '../../../../../functions/shared/taskCardWorkflow'

// Task cards in assistant chats follow the task's real workflow (AT-3241). The rules are the
// server's own (functions/shared/taskCardWorkflow.js); this module reads the live task and its
// workflow in the app, words the current step and decides which task buttons a stored card may
// still show. A card stored before the task moved (or before this change) is drawn with the task as
// it is NOW: no Done on a task an assistant is building, no Done that would skip the workflow.

// Lazy for the same reason as ChatUiObjectCard.js: tests that render a message need no Firebase client.
const tasksBackend = () => require('../../../../../utils/backends/Tasks/tasksFirestore')
const firestoreBackend = () => require('../../../../../utils/backends/firestore')
const lookups = () => require('./chatUiTaskLookups')

export const isTaskCardAction = name => TASK_CARD_ACTIONS.has(name)

let watcherSequence = 0

/** The task, live, with the viewer's own access: `{ status: loading|ready|missing, task }`. */
export function useLiveTask(projectId, taskId, enabled = true) {
    const [state, setState] = useState({ status: 'loading', task: null })
    useEffect(() => {
        if (!enabled) return undefined
        if (!projectId || !taskId) {
            setState({ status: 'missing', task: null })
            return undefined
        }
        let active = true
        const watcherKey = `chatUiTaskAction_${taskId}_${++watcherSequence}`
        const done = task => active && setState({ status: task ? 'ready' : 'missing', task: task || null })
        const failed = () => active && setState({ status: 'missing', task: null })
        try {
            tasksBackend().watchTask(projectId, taskId, watcherKey, done, failed)
        } catch (_) {
            failed()
        }
        return () => {
            active = false
            try {
                firestoreBackend().unwatch(watcherKey)
            } catch (_) {}
        }
    }, [projectId, taskId, enabled])
    return state
}

/**
 * Where the task stands, or null while that cannot be told (no task, or its owner's workflow is not
 * known to this app): then a card shows no task action at all rather than a wrong one.
 */
export function taskCardStateOf(projectId, task) {
    if (!task) return null
    const workflow = lookups().taskWorkflowFor(projectId, task)
    if (workflow === null) {
        // Without the workflow only a finished task, a subtask or a task already on a step is certain.
        const partial = taskCardWorkflowState(task, {})
        return partial.kind === TASK_CARD_POSITIONS.OPEN && !task.parentId ? null : partial
    }
    return taskCardWorkflowState(task, workflow)
}

/** Whether a stored task action still fits the live task for this viewer. */
export function taskActionFits(name, spec, task, state, viewerUid) {
    return taskCardActionFits(name, state, {
        viewerUid,
        taskOwnerUid: task?.userId || '',
        pinnedStepId: name === 'startTaskWorkflow' ? (spec?.check?.stepId ?? null) : null,
    })
}

const stepName = (label, fallbackKey) => label || translate(fallbackKey)

/** The status line under a task card: its current workflow step, or '' when there is none to show. */
export function taskWorkflowStatusText(state, viewerUid) {
    if (!state) return ''
    switch (state.kind) {
        case TASK_CARD_POSITIONS.AI_STEP: {
            const name = lookups().personName(state.reviewerUid)
            const step = stepName(state.stepLabel, 'Unknown step')
            return name
                ? translate('chat_ui_task_step_ai', { step, name })
                : translate('chat_ui_task_step_ai_unnamed', { step })
        }
        case TASK_CARD_POSITIONS.HUMAN_STEP: {
            const step = stepName(state.stepLabel, 'Unknown step')
            if (state.reviewerUid && state.reviewerUid === viewerUid)
                return translate('chat_ui_task_step_you', { step })
            const name = lookups().personName(state.reviewerUid)
            return name
                ? translate('chat_ui_task_step_other', { step, name })
                : translate('chat_ui_task_step_unnamed', { step })
        }
        case TASK_CARD_POSITIONS.UNKNOWN_STEP:
            return translate('chat_ui_task_step_unknown')
        case TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW:
            return translate('chat_ui_task_open_next', { step: stepName(state.nextStepLabel, 'Unknown step') })
        default:
            return ''
    }
}
