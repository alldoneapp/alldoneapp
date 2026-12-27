// The artifacts backend for the real-AnnaShell bundle; the target check reads the same documents.
import { getDb } from '../anna-workspace/services'
import { withSheetHistoryLayers } from '../../utils/sheetHistoryLayers'
import { ARTIFACTS, PROJECT_ID } from './artifacts'

// As AppContent does: a back press closes the open sheet instead of navigating.
window.onpopstate = withSheetHistoryLayers(() => {
    window.__historyPops = (window.__historyPops || 0) + 1
})

Object.values(ARTIFACTS).forEach(artifact =>
    getDb().doc(`artifactItems/${PROJECT_ID}/artifacts/${artifact.id}`).set(artifact)
)
getDb().doc(`items/${PROJECT_ID}/tasks/task1`).set({ name: 'Demo task' })
export * from '../at2718/dependencies'
export { watchArtifact, getArtifactUrl, getArtifactPublicUrl } from './artifacts'
