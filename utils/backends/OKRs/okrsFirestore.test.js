const mockDispatch = jest.fn()
const mockGetState = jest.fn(() => ({
    loggedUser: { uid: 'user-1', isAnonymous: false },
}))
const mockSetOKRsInProjectInTasks = jest.fn((projectId, okrs) => ({ type: 'SET_OKRS', projectId, okrs }))
const mockScheduleTaskColdStartCachePersist = jest.fn()
let mockSnapshotHandler
let mockErrorHandler
const mockUnsubscribe = jest.fn()

const mockQuery = {
    where: jest.fn(() => mockQuery),
    onSnapshot: jest.fn((handler, onError) => {
        mockSnapshotHandler = handler
        mockErrorHandler = onError
        return mockUnsubscribe
    }),
}

jest.mock('../firestore', () => ({
    getDb: jest.fn(() => ({ collection: jest.fn(() => mockQuery) })),
    getId: jest.fn(),
    globalWatcherUnsub: {},
}))
jest.mock('../../../redux/store', () => ({
    __esModule: true,
    default: { dispatch: (...args) => mockDispatch(...args), getState: mockGetState },
}))
jest.mock('../../../redux/actions', () => ({
    setOKRsInProjectInTasks: (...args) => mockSetOKRsInProjectInTasks(...args),
}))
jest.mock('../../InitialLoad/taskColdStartCache', () => ({
    scheduleTaskColdStartCachePersist: (...args) => mockScheduleTaskColdStartCachePersist(...args),
}))
jest.mock('../../../components/TaskListView/OKRs/okrHelper', () => ({
    OKR_TYPE_MANUAL: 'manual',
    OKR_TYPE_TIME_LOGGED_REVENUE: 'time_logged_revenue',
    OKR_STATUS_ACTIVE: 'active',
    buildOkrRecapChatId: jest.fn(),
    canUserSeeOkr: jest.fn(() => true),
    calculateOkrProgress: jest.fn(() => 0.5),
    getOkrIsPublicFor: jest.fn(() => ['all']),
    isOkrPrivate: jest.fn(() => false),
    getOkrPeriodForCadence: jest.fn(),
    normalizeOkrType: jest.fn(type => type || 'manual'),
    normalizeOkrNumber: jest.fn(value => Number(value) || 0),
}))
jest.mock('../Chats/chatsFirestore', () => ({ getChatMeta: jest.fn() }))
jest.mock('../../../components/Feeds/Utils/FeedsConstants', () => ({ FEED_PUBLIC_FOR_ALL: 'all' }))

const { watchProjectOKRs } = require('./okrsFirestore')
const { globalWatcherUnsub } = require('../firestore')

describe('watchProjectOKRs cold-start projection', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockSnapshotHandler = null
    })

    it('persists the normalized live OKR array for the next cold start', () => {
        watchProjectOKRs('project-1', 'user-1', 'watcher-1')

        mockSnapshotHandler({
            forEach: callback =>
                callback({
                    id: 'okr-1',
                    data: () => ({
                        id: 'okr-1',
                        label: 'Grow revenue',
                        currentValue: 5,
                        targetValue: 10,
                        ownerId: 'user-1',
                        projectId: 'project-1',
                    }),
                }),
        })

        expect(mockSetOKRsInProjectInTasks).toHaveBeenCalledWith(
            'project-1',
            expect.arrayContaining([expect.objectContaining({ id: 'okr-1', label: 'Grow revenue' })])
        )
        expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_OKRS' }))
        expect(mockScheduleTaskColdStartCachePersist).toHaveBeenCalledWith(mockGetState)
    })
})

// A failed listener is final in the SDK: without a new one the OKRs stayed away until a reload.
describe('watchProjectOKRs after a listener error', () => {
    const fail = () => mockErrorHandler({ code: 'permission-denied' })

    beforeEach(() => {
        jest.clearAllMocks()
        jest.useFakeTimers()
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        watchProjectOKRs('project-1', 'user-1', 'watcher-1')
    })
    afterEach(() => {
        jest.useRealTimers()
        console.warn.mockRestore()
    })

    it('listens again and leaves the OKRs on screen alone', () => {
        fail()
        expect(mockQuery.onSnapshot).toHaveBeenCalledTimes(1)
        jest.advanceTimersByTime(2000)
        expect(mockQuery.onSnapshot).toHaveBeenCalledTimes(2)
        expect(mockDispatch).not.toHaveBeenCalled()

        mockSnapshotHandler({ forEach: () => {} })
        expect(mockSetOKRsInProjectInTasks).toHaveBeenCalledWith('project-1', [])
    })

    it('gives up on a lasting denial, but counts afresh after a snapshot', () => {
        for (let i = 0; i < 4; i++) {
            fail()
            jest.advanceTimersByTime(60000)
        }
        expect(mockQuery.onSnapshot).toHaveBeenCalledTimes(4)

        mockSnapshotHandler({ forEach: () => {} })
        fail()
        jest.advanceTimersByTime(2000)
        expect(mockQuery.onSnapshot).toHaveBeenCalledTimes(5)
    })

    it('does not come back once it is unwatched', () => {
        fail()
        globalWatcherUnsub['watcher-1']()
        jest.advanceTimersByTime(60000)
        expect(mockUnsubscribe).toHaveBeenCalledTimes(1)
        expect(mockQuery.onSnapshot).toHaveBeenCalledTimes(1)
    })
})
