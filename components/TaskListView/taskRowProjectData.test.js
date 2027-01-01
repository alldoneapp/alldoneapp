import { selectTaskRowRevision } from './taskRowProjectData'

const PROJECT_ID = 'project-1'
const member = { uid: 'user-1', displayName: 'Ada', photoURL: 'a.png', gold: 1, workflow: { [PROJECT_ID]: {} } }
const baseState = {
    projectUsers: { [PROJECT_ID]: [member] },
    projectContacts: { [PROJECT_ID]: [] },
    projectWorkstreams: { [PROJECT_ID]: [] },
    projectAssistants: {},
    globalAssistants: [],
    administratorUser: { uid: 'admin' },
    loggedUser: { uid: 'user-1', realTemplateProjectIds: [] },
    loggedUserProjectsMap: { [PROJECT_ID]: { name: 'Project' } },
}
const withMember = changes => ({ ...baseState, projectUsers: { [PROJECT_ID]: [{ ...member, ...changes }] } })
const changed = (from, to) => selectTaskRowRevision(from, PROJECT_ID) !== selectTaskRowRevision(to, PROJECT_ID)

describe('selectTaskRowRevision', () => {
    it('stays the same when a member changes in a way no row shows', () => {
        expect(changed(baseState, withMember({ gold: 2, inFocusTaskId: 'task-1' }))).toBe(false)
    })

    it.each([
        ['name', { displayName: 'Grace' }],
        ['photo', { photoURL: 'b.png' }],
        ['workflow', { workflow: { [PROJECT_ID]: { step: { reviewerUid: 'user-2' } } } }],
    ])('changes with the %s of a member', (_, changes) => {
        expect(changed(baseState, withMember(changes))).toBe(true)
    })

    it('changes when members, contacts or assistants arrive after the tasks', () => {
        expect(changed({ ...baseState, projectUsers: {} }, baseState)).toBe(true)
        const contacts = { [PROJECT_ID]: [{ uid: 'contact-1', displayName: 'Bob', photoURL: '' }] }
        expect(changed(baseState, { ...baseState, projectContacts: contacts })).toBe(true)
        expect(changed(baseState, { ...baseState, globalAssistants: [{ uid: 'assistant-1' }] })).toBe(true)
    })

    it('ignores the workflow in other projects and the members of other projects', () => {
        expect(changed(baseState, withMember({ workflow: { [PROJECT_ID]: {}, other: { step: {} } } }))).toBe(false)
        const projectUsers = { ...baseState.projectUsers, other: [{ uid: 'user-9' }] }
        expect(changed(baseState, { ...baseState, projectUsers })).toBe(false)
    })
})
