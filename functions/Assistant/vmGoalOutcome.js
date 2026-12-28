'use strict'

/**
 * Whether a VM run reached what it was asked for (AT-3391 follow-up, 2026-12-28).
 *
 * A VM job is `completed` when its agent ends cleanly, and a workflow step advanced on that alone. A
 * run that was asked to merge and reported "not merged: conflict with master" therefore moved its
 * task from "Merge" to "Test on production". Only the agent knows whether the goal was reached, so it
 * says so: one machine-readable line at the end of its report. The runner removes the line from the
 * text people read and stores the answer on the job (`goalNotReached`), and the workflow then treats
 * the step as failed (Tasks/workflowAiStep.js): the task stays on it and is shown to the user.
 *
 * Silence means reached. An agent that forgets the line behaves as before.
 */

const GOAL_NOT_REACHED_FAILURE_REASON = 'goal_not_reached'
const GOAL_NOT_REACHED_TAG = 'ALLDONE_GOAL_NOT_REACHED'
const MAX_REASON_LENGTH = 300

// The marker alone on its line; agents like to wrap such a line in backticks or bold.
const MARKER_LINE = new RegExp(
    `^[ \\t]*[\`*_]*\\[\\[${GOAL_NOT_REACHED_TAG}(?::[ \\t]*(.*?))?[ \\t]*\\]\\][\`*_]*[ \\t]*$`,
    'gm'
)

const FALLBACK_OUTPUT = 'The requested result was not reached.'

/** The agent's report without the marker, and what the marker said. */
const extractVmGoalOutcome = output => {
    const text = String(output || '')
    const markers = [...text.matchAll(MARKER_LINE)]
    if (markers.length === 0) return { output: text.trim(), goalNotReached: false, reason: '' }
    const reason = (markers[markers.length - 1][1] || '').trim().slice(0, MAX_REASON_LENGTH)
    return {
        output: text.replace(MARKER_LINE, '').trim() || reason || FALLBACK_OUTPUT,
        goalNotReached: true,
        reason,
    }
}

/** Removes the marker from live progress text. */
const stripVmGoalMarker = text => String(text || '').replace(MARKER_LINE, '')

/**
 * Told to every run hosted in a task: a step can also wait on a run that was started in the chat, so
 * the runner cannot know up front which report will decide about a workflow step.
 */
const buildGoalOutcomePromptLines = vmJob => {
    if ((vmJob?.objectType || 'tasks') !== 'tasks') return []
    return [
        '',
        '# Reporting a goal you did not reach',
        "This task can be a step of a workflow that moves on as soon as you finish. If the main outcome the objective asks for was NOT achieved (for example: asked to merge, but the merge request is not merged because of a conflict or a failed pipeline; asked to deploy, but the deployment failed; asked to build something, but you could not build it), explain it in your final message as usual and end that message with this line, alone on the last line, with a short reason in the user's language:",
        `[[${GOAL_NOT_REACHED_TAG}: <short reason>]]`,
        'The host removes the line and keeps the task on its current step. Leave the line out when the main outcome was achieved, also when there are remarks, open follow-ups, tests you could not run or a result that waits for review, when nothing had to be done because the outcome already existed, and when the objective was only to find something out and you did.',
    ]
}

module.exports = {
    GOAL_NOT_REACHED_FAILURE_REASON,
    GOAL_NOT_REACHED_TAG,
    buildGoalOutcomePromptLines,
    extractVmGoalOutcome,
    stripVmGoalMarker,
}
