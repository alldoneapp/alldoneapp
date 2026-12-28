// Synthetic artifacts for both AT-3373 bundles. Their pages are served by run.js (`/artifact/<id>`).
export const PROJECT_ID = 'p1'
const base = { kind: 'web', entryPath: 'index.html', currentVersionId: 'v1', assistantId: 'a1', userId: 'demo' }
export const ARTIFACTS = {
    art1: { ...base, id: 'art1', title: 'Review: Demo-Dashboard mit einem ziemlich langen Titel' },
    art2: { ...base, id: 'art2', title: 'Wochenbericht', isPrivate: true },
    art3: { ...base, id: 'art3', title: 'Notizen.md', kind: 'markdown', entryPath: 'notes.md' },
}
export const watchArtifact = (projectId, artifactId, callback) => {
    const timer = setTimeout(() => callback(ARTIFACTS[artifactId] || null), 60)
    return () => clearTimeout(timer)
}
export const getArtifactUrl = (projectId, artifact) => `${window.location.origin}/artifact/${artifact.id}`
export const getArtifactPublicUrl = () => null
