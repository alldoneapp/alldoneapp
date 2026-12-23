// The VM session listener, answering like a run that waits for the user ("Wartet auf dich").
export * from '../../utils/backends/Assistants/vmSessionStatus.js'

export const watchVmSessionStatus = (projectId, taskId, callback) => {
    const timer = setTimeout(() => callback({ status: 'busy', blockedByCorrelationId: 'harness' }))
    return () => clearTimeout(timer)
}
