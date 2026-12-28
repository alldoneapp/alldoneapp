'use strict'

/**
 * AT-3327: a task the user asked their assistant for is not news to them.
 *
 * create_task writes its feeds with the assistant as actor, and every unread counter skips only the
 * actor, so the requesting user (owner and follower of the new task) got a red Updates badge and a
 * red activity card for a task they had just asked for. The user is acknowledged (feed stored, not
 * counted as unread) only when all of this holds:
 *
 *   - an Alldone assistant made the task (over MCP without one the user is the actor anyway, and an
 *     MCP client's change is meant to notify the user, see shared/mcpActor.js);
 *   - it is not the assistant's own suggestion (taskOrigin 'assistant_suggestion', Gmail follow-ups);
 *   - the run answers a message this user typed (isHumanTurn, as for move_task_workflow_step):
 *     workflow steps, heartbeats, scheduled tasks and replies to another assistant's comment do not.
 *
 * Other members are never acknowledged here.
 */
async function isRequesterOwnTaskCreation({
    db,
    toolRuntimeContext,
    requestUserId,
    assistantId,
    isAssistantSuggestion,
}) {
    if (!requestUserId || !assistantId || isAssistantSuggestion) return false
    if (!toolRuntimeContext || toolRuntimeContext.sourceChannel === 'mcp') return false
    try {
        const { isHumanTurn } = require('./workflowStepMoveTool')
        return await isHumanTurn(db, toolRuntimeContext, requestUserId)
    } catch (error) {
        // When in doubt the user is notified, as before.
        console.warn('create_task: could not tell whether the user typed this request', { error: error.message })
        return false
    }
}

module.exports = { isRequesterOwnTaskCreation }
