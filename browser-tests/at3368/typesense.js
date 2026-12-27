const task = (id, projectId, name) => ({
    id,
    objectID: `${id}${projectId}`,
    projectId,
    name,
    extendedName: name,
    userId: 'demo',
    userIds: ['demo'],
    creatorId: 'demo',
    isPublicFor: [0],
    isPrivate: false,
    done: false,
})
const HITS = {
    tasks: [
        task('t1', 'p1', 'Prepare the launch announcement'),
        task('t2', 'p1', 'Launch checklist for the app stores'),
        task('t3', 'p2', 'Ask Anna for a launch summary'),
        task('t9', 'p9', 'Launch retrospective 2025'),
    ],
}
window.__searches = []
export const warmTypesenseSearchCredentials = () => {}
export const multiSearchTypesense = async searches => {
    window.__searches.push(...searches)
    return searches.map(({ collection }) => {
        const hits = /task/.test(collection) ? HITS.tasks : []
        return { hits, found: hits.length }
    })
}
