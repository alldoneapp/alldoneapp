// The artifacts backend for the harness: one synthetic artifact that changed since the answer. The
// frame shows a page of its own; an artifact's content is not themed by the app.
export * from '../../utils/backends/Artifacts/artifactsFirestore.js'

const ARTIFACT = {
    id: 'artifact-1',
    title: 'Wochenbericht',
    kind: 'web',
    entryPath: 'index.html',
    currentVersionId: 'version-2',
}
const PAGE =
    '<body style="font:16px sans-serif;padding:24px;background:#eef4ff">Seite des Artefakts (eigene Farben)</body>'

export const watchArtifact = (projectId, artifactId, callback) => {
    setTimeout(() => callback(ARTIFACT))
    return () => {}
}
export const getArtifactData = async () => ARTIFACT
export const getArtifactVersion = async () => ({ id: 'version-1', versionNumber: 1, entryPath: 'index.html' })
export const getArtifactUrl = () => `data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`
