import { getDb, getFirebaseProjectId, runHttpsCallableFunction } from '../firestore'

/**
 * The client half of MCP Apps views under an assistant answer (functions/MCP/mcpAppViews.js).
 *
 * The views of a comment are READ over a live listener (equality filters only, no composite index):
 * the run writes one while the answer is still streaming. Everything the frame needs from its
 * server goes through `mcpAppSecondGen` with the view id; the frame never holds a token.
 */
export function watchMcpAppViews(commentId, userId, callback) {
    if (!commentId || !userId) return () => {}
    return getDb()
        .collection('mcpAppViews')
        .where('userId', '==', userId)
        .where('assistantCommentId', '==', commentId)
        .onSnapshot(
            snapshot => {
                const views = []
                snapshot.forEach(doc => views.push({ ...doc.data(), viewId: doc.id }))
                views.sort((first, second) => (first.createdAt || 0) - (second.createdAt || 0))
                callback(views)
            },
            error => {
                // A thread that cannot read its views still has to show the conversation.
                console.warn('watchMcpAppViews failed', error?.message)
                callback([])
            }
        )
}

/**
 * One view's document, live (AT-3209): a view recorded while the model still writes the tool call
 * changes from `streaming` (partial arguments) to `running` to its result, or to `cancelled`.
 */
export function watchMcpAppView(viewId, callback) {
    if (!viewId) return () => {}
    return getDb()
        .collection('mcpAppViews')
        .doc(viewId)
        .onSnapshot(
            snapshot => callback(snapshot.exists ? { ...snapshot.data(), viewId: snapshot.id } : null),
            error => console.warn('watchMcpAppView failed', error?.message)
        )
}

/** The Firebase project this app talks to; it picks the MCP Apps sandbox settings (mcpAppSandbox.js). */
export const getMcpSandboxProjectId = () => getFirebaseProjectId()

export function loadMcpAppResource(viewId) {
    return runHttpsCallableFunction('mcpAppSecondGen', { viewId, action: 'resource' })
}

export function callMcpAppTool(viewId, name, args) {
    return runHttpsCallableFunction('mcpAppSecondGen', { viewId, action: 'callTool', name, arguments: args || {} })
}

/**
 * The view's "connect again" button (AT-2952): adds the view's own server back to its assistant,
 * as an ordinary connect by the signed-in person. Idempotent on the server.
 */
export function reconnectMcpApp(viewId) {
    return runHttpsCallableFunction('mcpAppSecondGen', { viewId, action: 'reconnect' })
}
