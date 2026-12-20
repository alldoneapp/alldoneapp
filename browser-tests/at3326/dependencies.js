// Synthetic account and transport for AT-3326. The New Day popup, its host and styles are real.
// No app imports here: this module also stands in for `appResume`, and an app import would load
// the safe-area watcher, which subscribes to `appResume` while this module is still evaluating.
import { createStore } from 'redux'
import { reduxBatch } from '@manaflair/redux-batch'

const params = new URLSearchParams(window.location.search)
const DAY = 86400000
// The cached account the device boots with: its day was last started yesterday.
export const CACHED_DATE = Date.now() - DAY

const initialState = {
    loggedUser: {
        uid: 'browser-user',
        projectIds: [],
        templateProjectIds: [],
        archivedProjectIds: [],
        guideProjectIds: [],
        statisticsModalDate: CACHED_DATE,
    },
    loggedUserProjects: [],
    showNewDayNotification: false,
    showNewVersionMandtoryNotifcation: false,
    connectionState: params.get('offline') ? 'offline' : 'online',
    connectionHealth: params.get('offline') ? 'offline' : 'live',
}
export const store = createStore((state = initialState, action) => {
    if (action.type === 'fixture') return { ...state, ...action.patch }
    if (action.type === 'Store logged user') return { ...state, loggedUser: action.loggedUser }
    return state
}, reduxBatch)

// The independent server read (`readNewDayAcknowledgement`). Every call waits until the test
// answers it through `window.answerServer`.
window.serverReads = []
export const readNewDayAcknowledgement = userId =>
    new Promise((resolve, reject) => window.serverReads.push({ userId, resolve, reject }))
window.answerServer = answer => {
    const read = window.serverReads.find(candidate => !candidate.done)
    if (!read) throw new Error('No server read is waiting')
    read.done = true
    if (answer === 'error') read.reject(Object.assign(new Error('Failed to fetch'), { name: 'TypeError' }))
    else read.resolve({ statisticsModalDate: answer === 'today' ? Date.now() - 3600000 : CACHED_DATE })
}
window.setConnection = online =>
    store.dispatch({
        type: 'fixture',
        patch: { connectionState: online ? 'online' : 'offline', connectionHealth: online ? 'live' : 'offline' },
    })

const noop = () => {}
export const deleteCacheAndRefresh = () => {
    window.reloadClicks = (window.reloadClicks || 0) + 1
}
export const translate = text => text
export const getDateFormat = () => 'DD.MM.YYYY'
export const getIfLoggedUserReachedEmptyInbox = () => false
export const setUserStatisticsModalDate = () => {
    window.serverWrites = (window.serverWrites || 0) + 1
    return Promise.resolve()
}
export const reportNewDayStatisticsError = () => Promise.resolve(true)
export const subscribePageVisible = () => noop
export const normalizeDayRateTimeLogConfig = () => ({ enabled: false })
export const catchUpDayRateDays = () => Promise.resolve({ status: 'complete', days: 0 })
export const getEstimationTypeByProjectId = () => 'points'
export const ESTIMATION_TYPE_POINTS = 'points'
export const ESTIMATION_TYPE_TIME = 'time'
export const getEndDayMoneyEarnedSummary = () => null
export const getHappinessProjects = () => []
export const CONNECTION_HEALTH_LIVE = 'live'
export const CONNECTION_HEALTH_OFFLINE = 'offline'
export const CONNECTION_HEALTH_RECONNECTING = 'reconnecting'
export const CONNECTION_HEALTH_STALE = 'stale'
export const isManualOfflineMode = () => false
export const reconnectNow = () => Promise.resolve('live')
export const subscribeConnectionHealth = () => noop
export const storeLoggedUser = loggedUser => ({ type: 'Store logged user', loggedUser })
export const setShowNewDayNotification = () => ({ type: 'noop' })
export const getCachedUserData = () => null
export default {
    ...store,
    getUserStatistics: noop,
    setProjectHappiness: () => Promise.resolve(),
    watchProjectHappinessByRange: noop,
    unwatch: noop,
    setCachedUserData: noop,
    getCachedUserData: () => null,
}
