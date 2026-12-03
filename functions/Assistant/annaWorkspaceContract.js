// Shared, dependency-free contract for the Anna presentation surface.
const TOOL_NAME = 'show_workspace'
const showWorkspaceSchema = {
    type: 'function',
    function: {
        name: TOOL_NAME,
        description:
            "Show a real alldone task, note, goal, artifact, project list, or the conversation in the user's Anna workspace. Prefer tasks, notes or goals list views when showing created or updated items. New tasks are automatically scrolled into view and highlighted in their task list; do not open task details to confirm creation, even if the list is still loading. Open an individual detail view when the user asks for details or needs its content. Successful mutations already reveal the saved item; do not repeat that confirmation. Does not mutate the displayed work. Use verified IDs; projectId is required for individual objects and optional for cross-project lists. A successful result only queues presentation; the user may keep their current view open.",
        parameters: {
            type: 'object',
            properties: {
                view: { type: 'string', enum: ['anna', 'tasks', 'notes', 'goals', 'task', 'note', 'goal', 'artifact'] },
                projectId: { type: 'string', description: 'Exact project ID. Omit for all-project lists.' },
                objectId: {
                    type: 'string',
                    description:
                        'Exact ID for a single task, note, goal or artifact. An artifact opens at its current version.',
                },
                assigneeId: {
                    type: 'string',
                    description: 'For a project task list, filter to this exact user or assistant ID.',
                },
                tab: {
                    type: 'string',
                    enum: ['properties', 'chat'],
                    description: 'Task or goal tab. Use chat to show progress and results.',
                },
            },
            required: ['view'],
            additionalProperties: false,
        },
    },
}

function isAnnaWorkspacePath(path) {
    return (
        typeof path === 'string' &&
        path.length <= 700 &&
        (/^\/projects\/(tasks\/(open|done)|notes\/all|goals\/open|contacts\/all)$/.test(path) ||
            /^\/projects\/[a-zA-Z0-9_-]+\/user\/[a-zA-Z0-9_-]+\/(tasks\/(open|done)|notes\/all|goals\/open|contacts\/all)$/.test(
                path
            ) ||
            /^\/projects\/[a-zA-Z0-9_-]+\/(tasks\/[a-zA-Z0-9_-]+\/(properties|chat)|notes\/[a-zA-Z0-9_-]+\/editor|goals\/[a-zA-Z0-9_-]+\/(properties|chat)|contacts\/[a-zA-Z0-9_-]+\/properties)$/.test(
                path
            ) ||
            // One artifact (AT-3209): `show_workspace` and an artifact card in the chat open it here.
            /^\/projects\/[a-zA-Z0-9_-]+\/artifacts\/[a-zA-Z0-9_-]+$/.test(path))
    )
}
const highlightWorkspaceSchema = {
    type: 'function',
    function: {
        name: 'highlight_workspace',
        description:
            'Point to visible workspace text without editing it. First inspect the current screen to get screenId and targetId, then mark one target or an exact unique quote within it. Never invent target IDs. Inspect again after navigation or a stale target. Returns queued, not proof the user saw it. Clear removes the marker.',
        parameters: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['inspect', 'mark', 'clear'] },
                screenId: { type: 'string' },
                targetId: { type: 'string' },
                quote: {
                    type: 'string',
                    maxLength: 240,
                    description: 'Optional exact, unique substring of the inspected target.',
                },
                label: { type: 'string', maxLength: 80, description: 'Short explanation, in the user language.' },
                style: { type: 'string', enum: ['marker', 'outline'] },
                durationSeconds: { type: 'number', minimum: 3, maximum: 20 },
            },
            required: ['action'],
            additionalProperties: false,
        },
    },
}
module.exports = { TOOL_NAME, showWorkspaceSchema, highlightWorkspaceSchema, isAnnaWorkspacePath }
