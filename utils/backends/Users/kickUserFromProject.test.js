/**
 * AT-3189: removing a member must not delete their content unless the remover explicitly asked
 * and is allowed to (the member themselves or the project creator). The project update carries
 * that decision as `memberRemoval`, which firestore.rules binds to the writer and
 * functions/Users/memberRemovalRequest.js re-checks before onUpdateProject deletes anything.
 */
jest.mock('firebase/compat/app', () => ({
    __esModule: true,
    default: {
        auth: () => ({ currentUser: { uid: 'actor', getIdToken: () => Promise.resolve('token') } }),
        firestore: {
            FieldValue: {
                arrayRemove: value => ({ arrayRemove: value }),
                arrayUnion: value => ({ arrayUnion: value }),
                delete: () => 'delete-field',
            },
        },
    },
}))

const mockProject = { id: 'p', creatorId: 'creator', userIds: ['creator', 'actor', 'removed'], templateCreatorId: '' }
const mockUserDoc = { exists: true, id: 'removed', data: () => ({ displayName: 'Removed', projectIds: ['p'] }) }
const mockDb = {
    doc: path => ({ path, get: async () => mockUserDoc, update: jest.fn() }),
    collection: () => ({ where: () => ({ get: async () => ({ docs: [] }) }) }),
}
jest.mock('../firestore', () => ({
    getDb: () => mockDb,
    mapUserData: (uid, data) => ({ uid, ...data }),
    restartFirestoreNetwork: jest.fn(() => Promise.resolve()),
    addFollower: jest.fn(),
    addFollowerWithoutFeeds: jest.fn(),
    addWorkflowStepFeedChain: jest.fn(),
    createDefaultProject: jest.fn(),
    forceUsersToReloadApp: jest.fn(),
    getAllUserProjects: jest.fn(),
    getId: jest.fn(),
    getObjectFollowersIds: jest.fn(),
    getProjectData: jest.fn(async () => mockProject),
    getUserDataByUidOrEmail: jest.fn(),
    globalWatcherUnsub: {},
    inProductionEnvironment: jest.fn(),
    selectAndSetNewDefaultProject: jest.fn(),
}))
jest.mock('../firestoreDirectRead', () => ({ readDocumentDirectlyFromServer: jest.fn() }))

let mockLoggedUid = 'actor'
jest.mock('../../../redux/store', () => ({
    __esModule: true,
    default: {
        getState: () => ({ loggedUser: { uid: mockLoggedUid }, administratorUser: { uid: 'admin' } }),
        dispatch: jest.fn(),
    },
}))
jest.mock('../../../redux/actions', () => ({}))
const mockBatches = []
jest.mock('../../../functions/BatchWrapper/batchWrapper', () => ({
    BatchWrapper: class {
        constructor() {
            this.updates = []
            mockBatches.push(this)
        }
        update(ref, data) {
            this.updates.push({ path: ref.path, data })
        }
        set() {}
        async commit() {}
    },
}))
jest.mock('../../BackendBridge', () => ({ __esModule: true, default: {} }))
jest.mock('../../InitialLoad/initialLoadHelper', () => ({
    getInitialProjectData: jest.fn(),
    watchProjectData: jest.fn(),
    watchProjectDataThatIsOnlyForProjectMembers: jest.fn(),
}))
jest.mock('../../defaultProjectAuthorization', () => ({}))
jest.mock('../../workflowOrder', () => ({ getWorkflowSortIndexUpdates: jest.fn() }))
jest.mock('../Assistants/assistantsFirestore', () => ({}))
jest.mock('../Chats/chatsFirestore', () => ({}))
jest.mock('../Notes/notesFirestore', () => ({}))
jest.mock('../Projects/guidesFirestore', () => ({}))
jest.mock('../Workstreams/workstreamsFirestore', () => ({
    getUserWorkstreams: jest.fn(async () => []),
    removeWorkstreamMember: jest.fn(),
}))
jest.mock('../Contacts/contactsFirestore', () => ({}))
jest.mock('./userUpdates', () => ({}))
jest.mock('../../../components/AdminPanel/Assistants/assistantsHelper', () => ({
    GLOBAL_PROJECT_ID: 'globalProject',
    isGlobalAssistant: jest.fn(),
}))
jest.mock('../../../components/Followers/FollowerConstants', () => ({}))
jest.mock('../../../components/Guides/guidesHelper', () => ({}))
jest.mock('../../../components/SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { checkIfProjectIsLastActiveProjectOfUser: () => false },
}))
jest.mock('../../../components/SettingsView/SettingsHelper', () => ({}))
jest.mock('../../../components/TaskListView/Utils/TasksHelper', () => ({ __esModule: true, default: {} }))
jest.mock('../../../components/Workstreams/WorkstreamHelper', () => ({ DEFAULT_WORKSTREAM_ID: 'ws' }))

const { kickUserFromProject, canDeleteMemberContent } = require('./usersFirestore')

const projectUpdate = () => mockBatches[mockBatches.length - 1].updates.find(u => u.path === 'projects/p').data

beforeEach(() => {
    mockBatches.length = 0
    mockLoggedUid = 'actor'
})

describe('kickUserFromProject (AT-3189)', () => {
    it('removes membership and asks to keep content by default', async () => {
        await kickUserFromProject('p', 'removed')
        expect(projectUpdate()).toMatchObject({
            userIds: { arrayRemove: 'removed' },
            'usersData.removed': 'delete-field',
            memberRemoval: { userId: 'removed', actorId: 'actor', deleteContent: false },
        })
    })

    it('never sends a deletion request for a member who is not allowed to delete', async () => {
        await kickUserFromProject('p', 'removed', { deleteContent: true })
        expect(projectUpdate().memberRemoval.deleteContent).toBe(false)
    })

    it('sends the deletion request when the project creator explicitly asks', async () => {
        mockLoggedUid = 'creator'
        await kickUserFromProject('p', 'removed', { deleteContent: true })
        expect(projectUpdate().memberRemoval).toMatchObject({ actorId: 'creator', deleteContent: true })
    })

    it('lets a member leaving ask to delete their own content', async () => {
        mockLoggedUid = 'removed'
        await kickUserFromProject('p', 'removed', { deleteContent: true })
        expect(projectUpdate().memberRemoval).toMatchObject({ actorId: 'removed', deleteContent: true })
    })

    it('limits deletion to the member themselves and the project creator', () => {
        expect(canDeleteMemberContent(mockProject, 'creator', 'removed')).toBe(true)
        expect(canDeleteMemberContent(mockProject, 'removed', 'removed')).toBe(true)
        expect(canDeleteMemberContent(mockProject, 'actor', 'removed')).toBe(false)
        expect(canDeleteMemberContent(null, 'creator', 'removed')).toBe(false)
    })
})
