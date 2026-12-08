'use strict'

// Where a task stands in its workflow, for the task cards of assistant chats (AT-3241), and which
// card actions fit that position. Pure and dependency-free, shared by the server (chatUiActions.js,
// chatUiResultCards.js) and the app (ChatUi/chatUiTaskWorkflow.js), so the card the server stores,
// the buttons the app shows and the check at the press follow one rule set.
//
// `workflow` is the workflow the task actually runs through: its owner's saved steps for the
// project plus any delegation review (`withDelegationReviewStep`; server `loadTaskWorkflow`, app
// `getDelegatedTaskWorkflow`). Product decisions (Karsten, 2026-12-08):
//
// - Done ("completeTask") only for a task that is not in a workflow: no workflow in the project, a
//   direct task or a subtask (subtasks follow their parent; the app's checkbox completes them).
// - An OPEN task with a workflow is handed to its first step ("startTaskWorkflow"), exactly like
//   ticking its checkbox in the app (moveTasksFromOpen to the first step). Never "Done": that would
//   skip every step. Only the task owner may move a task off Open (workflowStepMove.js).
// - While a step is active (an assistant's or a person's) the card shows the step and "Open" only.
//   Review happens in the task, where the result is.
// - Postpone stays for open tasks and is offered on an active step only to that step's own human
//   reviewer (their review moves a day). Never on an assistant's step or someone else's step.

const OPEN_STEP = -1
const LEGACY_OPEN_STEP = 'Open'
const REVIEWER_TYPE_ASSISTANT = 'assistant'

const TASK_CARD_POSITIONS = {
    DONE: 'done',
    OPEN: 'open',
    OPEN_WITH_WORKFLOW: 'openWithWorkflow',
    AI_STEP: 'aiStep',
    HUMAN_STEP: 'humanStep',
    UNKNOWN_STEP: 'unknownStep',
}

const isOpenStepId = stepId => stepId === OPEN_STEP || stepId === LEGACY_OPEN_STEP

// Same order as the app's getWorkflowStepsIdsSorted and the server's getSortedWorkflowStepIds.
const sortedWorkflowStepIds = workflow =>
    Object.entries(workflow && typeof workflow === 'object' ? workflow : {})
        .sort((a, b) => {
            const aHas = Number.isFinite(a[1] && a[1].sortIndex)
            const bHas = Number.isFinite(b[1] && b[1].sortIndex)
            if (aHas || bHas) {
                if (!aHas) return 1
                if (!bHas) return -1
                if (a[1].sortIndex !== b[1].sortIndex) return a[1].sortIndex - b[1].sortIndex
            }
            return a[0] < b[0] ? -1 : 1
        })
        .map(([stepId]) => stepId)

const stepLabel = step => (step && typeof step.description === 'string' ? step.description.trim() : '')

/**
 * Where `task` stands: `{ kind, stepId?, stepLabel?, reviewerUid?, nextStepId?, nextStepLabel?,
 * nextStepIsAi? }`, `kind` one of TASK_CARD_POSITIONS. Null without a task.
 */
function taskCardWorkflowState(task, workflow) {
    if (!task || typeof task !== 'object') return null
    if (task.done || task.inDone) return { kind: TASK_CARD_POSITIONS.DONE }
    // Subtasks mirror their parent's position, but they are checklist items: they keep Done.
    if (task.parentId) return { kind: TASK_CARD_POSITIONS.OPEN }
    const history = Array.isArray(task.stepHistory) ? task.stepHistory : []
    const position = history.length ? history[history.length - 1] : OPEN_STEP
    const stepIds = sortedWorkflowStepIds(workflow)

    if (isOpenStepId(position)) {
        if (task.executionMode === 'direct' || stepIds.length === 0) return { kind: TASK_CARD_POSITIONS.OPEN }
        const nextStepId = stepIds[0]
        return {
            kind: TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW,
            nextStepId,
            nextStepLabel: stepLabel(workflow[nextStepId]),
            nextStepIsAi: workflow[nextStepId]?.reviewerType === REVIEWER_TYPE_ASSISTANT,
        }
    }

    const step = workflow && typeof workflow === 'object' ? workflow[position] : null
    if (!step) return { kind: TASK_CARD_POSITIONS.UNKNOWN_STEP, stepId: position, stepLabel: '' }
    return {
        kind:
            step.reviewerType === REVIEWER_TYPE_ASSISTANT
                ? TASK_CARD_POSITIONS.AI_STEP
                : TASK_CARD_POSITIONS.HUMAN_STEP,
        stepId: position,
        stepLabel: stepLabel(step),
        reviewerUid: typeof step.reviewerUid === 'string' ? step.reviewerUid : '',
    }
}

const TASK_CARD_ACTIONS = new Set(['completeTask', 'postponeTask', 'startTaskWorkflow'])

/**
 * Whether a task action fits the task's position for `viewerUid` (the person who would press it).
 * `taskOwnerUid` is `task.userId`; `pinnedStepId` is the first step a startTaskWorkflow button was
 * made for (`spec.check.stepId`): when the workflow changed since, the button's wording is stale.
 * Other actions are not task actions and always fit.
 */
function taskCardActionFits(name, state, { viewerUid = '', taskOwnerUid = '', pinnedStepId = null } = {}) {
    if (!TASK_CARD_ACTIONS.has(name)) return true
    if (!state) return false
    switch (name) {
        case 'completeTask':
            return state.kind === TASK_CARD_POSITIONS.OPEN
        case 'startTaskWorkflow':
            return (
                state.kind === TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW &&
                !!viewerUid &&
                viewerUid === taskOwnerUid &&
                (pinnedStepId === null || pinnedStepId === undefined || pinnedStepId === state.nextStepId)
            )
        case 'postponeTask':
            return (
                state.kind === TASK_CARD_POSITIONS.OPEN ||
                state.kind === TASK_CARD_POSITIONS.OPEN_WITH_WORKFLOW ||
                (state.kind === TASK_CARD_POSITIONS.HUMAN_STEP && !!viewerUid && state.reviewerUid === viewerUid)
            )
        default:
            return false
    }
}

/** True while a workflow step (not Open, not Done) holds the task. */
const isActiveWorkflowStep = state =>
    !!state &&
    (state.kind === TASK_CARD_POSITIONS.AI_STEP ||
        state.kind === TASK_CARD_POSITIONS.HUMAN_STEP ||
        state.kind === TASK_CARD_POSITIONS.UNKNOWN_STEP)

module.exports = {
    TASK_CARD_ACTIONS,
    TASK_CARD_POSITIONS,
    isActiveWorkflowStep,
    taskCardActionFits,
    taskCardWorkflowState,
}
