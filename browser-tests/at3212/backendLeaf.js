// The task read of the link (`getTaskData`), answered from the synthetic tasks of the harness the
// way the Firestore client would: the document, null when it does not exist, or a
// permission-denied rejection when the viewer's rules refuse it.
export async function getTaskData(projectId, taskId) {
    window.taskReads = (window.taskReads || 0) + 1
    await new Promise(resolve => setTimeout(resolve, 20))
    const entry = (window.harnessTasks || {})[`${projectId}/${taskId}`]
    if (entry === 'denied') {
        const error = new Error('Missing or insufficient permissions.')
        error.code = 'permission-denied'
        throw error
    }
    return entry || null
}
