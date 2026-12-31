import { runWithLoading, subscribeWithLoading } from '../redux/loadingOperation'
import { markAppReload } from '../bootDiagnostics'
import { reloadIntoLatestBundle } from '../serviceWorkerActivation'
import { whenOptimisticSessionSettled } from '../optimisticSession'

import { readHappinessForSave } from './Projects/happinessRecoveryRead'
// Config file
import { runExclusiveFirestoreRestart } from './firestoreRestartLease'
import moment from 'moment'
import v4 from 'uuid/v4'
import * as Y from 'yjs'
import { has as hasProperty, isEmpty, isEqual, set as setProperty, difference, uniq, chunk, get, forEach } from 'lodash'
import {
    setCalendarSyncStatus,
    CALENDAR_SYNC_SYNCING,
    CALENDAR_SYNC_SYNCED,
    CALENDAR_SYNC_FAILED,
} from '../calendarSyncStatus'

import TasksHelper, {
    BACKLOG_DATE_NUMERIC,
    DONE_STEP,
    GENERIC_NOTE_TYPE,
    GENERIC_TASK_TYPE,
    OPEN_STEP,
    getRecurrenceLabel,
    RECURRENCE_NEVER,
    RECURRENCE_DAILY,
    RECURRENCE_EVERY_WORKDAY,
    RECURRENCE_WEEKLY,
    RECURRENCE_EVERY_2_WEEKS,
    RECURRENCE_EVERY_3_WEEKS,
    RECURRENCE_MONTHLY,
    RECURRENCE_EVERY_3_MONTHS,
    RECURRENCE_EVERY_6_MONTHS,
    RECURRENCE_ANNUALLY,
    TASK_ASSIGNEE_USER_TYPE,
} from '../../components/TaskListView/Utils/TasksHelper'
// BEGIN-ENVS
import {
    GOOGLE_FIREBASE_WEB_API_KEY,
    GOOGLE_FIREBASE_WEB_APP_ID,
    GOOGLE_FIREBASE_WEB_AUTH_DOMAIN,
    GOOGLE_FIREBASE_WEB_CLIENT_ID,
    GOOGLE_FIREBASE_WEB_DATABASE_URL,
    GOOGLE_FIREBASE_WEB_MESSAGING_SENDER_ID,
    GOOGLE_FIREBASE_WEB_PROJECT_ID,
    GOOGLE_FIREBASE_STORAGE_BUCKET,
    SENTRY_DSN,
    HOSTING_URL,
    CURRENT_ENVIORNMENT,
    NOTES_COLLABORATION_SERVER,
    GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET,
} from 'react-native-dotenv'
// END-ENVS
import { updateXpByCreateProject } from '../Levels'
import { enableFirestorePersistence } from './firestorePersistence'
import { applyPendingFirestoreCacheReset, scheduleFirestoreCacheResetCheck } from './firestoreCacheReset'
import { installFirestoreNetworkGate, isFirestoreNetworkParked } from './firestoreNetworkGate'
import { isFirestoreNetworkReleasedToVisibleTab } from './firestoreNetworkRelease'
import { installFirestoreTabHandoff } from './firestoreTabHandoff'
import { scheduleFirestoreWebStorageSweep } from './firestoreWebStorageSweep'
import { installTaskWriteMonitor } from './taskWriteMonitor'
import { installCommentOutbox } from './Chats/commentOutbox'
import { subscribePageVisible as subscribeCommentOutboxVisible } from '../appResume'
import {
    subscribeConnectionHealth as subscribeCommentOutboxHealth,
    isManualOfflineMode as isCommentOutboxOffline,
} from '../connectionHealth'
import { createCachedSnapshotGate } from './cachedSnapshotGate'
import { createFirstSnapshotPerformance } from '../performance/firestoreSnapshotPerformance'
import { startPerformanceTrace } from '../performance/performanceLogger'
import { awaitWriteAck } from './offlineWriteAck'
import { isCallableNotFoundError, resolveCallableRoute } from './callableRouting'
import { primeTypesenseSearchCredentialsFromWarmup, registerAssistantWarmupRunner } from '../assistantWarmup'
import { registerRamblerWarmupRunner } from '../ramblerWarmup'
import { isBrowserOffline } from '../connectionState'
import {
    getIosShareExtensionPlugin,
    getIosPushPlugin,
    getIosWatchPlugin,
    getIosWidgetPlugin,
    getNativeGoogleAuthPlugin,
    invalidateIosShareCredentialProvisioning,
    invalidateIosWatchCredentialProvisioning,
    invalidateIosWidgetCredentialProvisioning,
    isCapacitorShell,
} from '../CapacitorShell'
import { refreshIosPush, registerIosPush, releaseIosPush } from '../iosPush'
import { getServerTimestampNow } from '../serverClock'
import { writeLinkedParentsIfChanged } from './linkedParentsWrite'
import { buildBacklinkToken, getBacklinkIdsVisibleToField } from './firestoreAccess'
import { handleOptionalSnapshotError } from './optionalSnapshotError'
import { isTransientMissingDocSnapshot } from '../InitialLoad/projectsInitialDataHelper'
import { withoutServerAccessProjection } from './accessProjection'
import { ensureMemberWideFeedObjectAudience } from '../../functions/Feeds/memberWideFeedObject'
import { applyVisibleFeedPrivacy, deleteVisibleFollowedFeeds, getFeedPrivacyReaders } from './Feeds/feedPrivacy'
import { isUserAuthoredFeed, queueObjectActivityFeedUnreadClear } from './Feeds/activityFeedReadState'
import { queueSummaryFeedTabClear, subscribeActivitySummary } from './Feeds/activityUnreadSummary'
import { subscribeBacklinksCount } from './backlinksCountRegistry'
import store from '../../redux/store'

import HelperFunctions from '../HelperFunctions'
import { isProjectOwnedByUser } from '../defaultProjectAuthorization'
import { TASK_PRIORITY_NONE, normalizeTaskPriority } from '../TaskPriority'
import { resolveTaskSortIndex } from '../CalendarTaskSortIndex'
import { getTaskMergeRequest } from '../MergeStatus'
import { resolveFirebaseAuthDomain, shouldUseGoogleRedirect } from '../webFirebaseAuth'
import {
    getFirebaseAuthEmulatorUrl,
    getFirebaseFunctionsEndpoint,
    shouldUseFirebaseEmulators,
} from '../firebaseEmulators'
import {
    FOLLOWER_ARTIFACTS_TYPE,
    FOLLOWER_ASSISTANTS_TYPE,
    FOLLOWER_CONTACTS_TYPE,
    FOLLOWER_GOALS_TYPE,
    FOLLOWER_NOTES_TYPE,
    FOLLOWER_PROJECTS_TYPE,
    FOLLOWER_SKILLS_TYPE,
    FOLLOWER_TASKS_TYPE,
    FOLLOWER_TOPICS_TYPE,
    FOLLOWER_USERS_TYPE,
} from '../../components/Followers/FollowerConstants'
import {
    ALL_TAB,
    BOTH_TABS,
    FEED_CONTACT_ADDED,
    FEED_CONTACT_GIVE_KARMA,
    FEED_CONTACT_OBJECT_TYPE,
    FEED_CONTACT_PICTURE_CHANGED,
    FEED_PROJECT_COLOR_CHANGED,
    FEED_PROJECT_GIVE_KARMA,
    FEED_PROJECT_KICKED_MEMBER,
    FEED_PROJECT_OBJECT_TYPE,
    FEED_PROJECT_GUIDE_CHANGED,
    FEED_PUBLIC_FOR_ALL,
    FEED_TASK_ASSIGNEE_CHANGED,
    FEED_TASK_GIVE_KARMA,
    FEED_TASK_MOVED_IN_WORKFLOW,
    FEED_TASK_OBJECT_TYPE,
    FEED_TASK_PROJECT_CHANGED_FROM,
    FEED_TASK_PROJECT_CHANGED_TO,
    FEED_TASK_TO_ANOTHER_USER,
    FEED_TASK_PARENT_GOAL,
    FEED_USER_ALL_MEMBERS_FOLLOWING,
    FEED_USER_FOLLOWING_ALL_MEMBERS,
    FEED_USER_GIVE_KARMA,
    FEED_USER_OBJECT_TYPE,
    FEED_USER_WORKFLOW_ADDED,
    FEED_USER_WORKFLOW_CHANGED,
    FEED_USER_WORKFLOW_REMOVE,
    FOLLOWED_TAB,
    FEED_SKILL_BACKLINK,
    FEED_ASSISTANT_BACKLINK,
} from '../../components/Feeds/Utils/FeedsConstants'
import { getFeedObjectTypes, STAYWARD_COMMENT } from '../../components/Feeds/Utils/HelperFunctions'
import {
    WIKI_FEED_OBJECTS_TYPE,
    generateWikiFeedObjectModel,
} from '../../functions/KnowledgeBase/knowledgeWikiFeedModel'
import {
    ASSISTANT_PROFILE_FEED_OBJECT_TYPE,
    generateAssistantProfileFeedObjectModel,
    getAssistantProfileFeedObjectId,
} from '../../functions/AssistantProfile/assistantProfileFeedModel'
import { ARTIFACT_FEED_OBJECTS_TYPE, generateArtifactObjectModel } from '../../functions/Artifacts/artifactFeedModel'
import { selectNewFeeds } from './Feeds/newFeedsHelper'
import { getFeedObjectDateCandidates, readFeedObjectFromCandidates } from './Feeds/feedObjectDate'
import { getFeedsQueryLimit, MAX_NUMBER_OF_FEEDS_TO_SHOW } from './Feeds/feedQueryLimits'
import { DEFAULT_MAX_STORED_FEEDS } from './Feeds/feedCleanup'
import {
    setAllFeeds,
    setFollowedFeeds,
    setHashtagsColors,
    setNewLocalFeedData,
    setShowNewDayNotification,
    updateAllSelectedTasks,
    setTriggerGoldAnimation,
    setRegisteredNewUser,
    navigateToNewProject,
    setProjectInitialData,
    setChatNotificationsInProject,
} from '../../redux/actions'
import ProjectHelper, {
    checkIfSelectedAllProjects,
    PROJECT_PUBLIC,
} from '../../components/SettingsView/ProjectsSettings/ProjectHelper'
import { ALL_USERS, CAPACITY_NONE, DYNAMIC_PERCENT } from '../../components/GoalsView/GoalsHelper'
import {
    normalizeGoalMilestonesConfig,
    normalizeGoalScheduleMode,
    normalizeMilestoneType,
} from '../GoalMilestonesHelper'
import { getGoalData, updateGoalEditionData, updateGoalNote } from './Goals/goalsFirestore'
import {
    DAILY_GOLD_LIMIT,
    PHOTO_SIZE_300,
    PHOTO_SIZE_50,
    getUserPresentationDataInProject,
} from '../../components/ContactsView/Utils/ContactsHelper'

import firebase from 'firebase/compat/app'
import { readDocumentDirectlyFromServer } from './firestoreDirectRead'
import { readUserStatistics } from './Users/userStatisticsRead'
import { initializeGoogleIdentity } from '../googleIdentityInitialization'
import { resolveAdministratorUser } from './administratorUserResolver'
import { PLAN_STATUS_FREE } from '../../components/Premium/PremiumHelper'
import { AUTO_POSTPONE_AFTER_DAYS_OVERDUE_DEFAULT } from '../../components/SettingsView/Customizations/Properties/autoPostponeAfterDaysOverdueHelper'
import { AUTO_ARCHIVE_PROJECTS_AFTER_DAYS_DEFAULT } from '../../components/SettingsView/Customizations/Properties/autoArchiveProjectsAfterDaysHelper'
import { COLOR_KEY_4 } from '../../components/NotesView/NotesDV/EditorView/HashtagInteractionPopup/HashtagsInteractionPopup'
import { processRestoredNote } from '../../components/NotesView/NotesDV/EditorView/notesHelper'
import { CURRENT_DAY_VERSION_ID } from '../../components/UIComponents/FloatModals/RevisionHistoryModal/RevisionHistoryModal'
import {
    DEFAULT_WORKSTREAM_ID,
    getDefaultMainWorkstream,
    getWorkstreamInProject,
    isWorkstream,
} from '../../components/Workstreams/WorkstreamHelper'
import { COLORS_THEME_MODERN } from '../../Themes/Themes'
import { SIDEBAR_COLLAPSED } from '../../components/SidebarMenu/Collapsible/CollapsibleHelper'
import GoogleApi from '../../apis/google/GoogleApi'
import { setServerTokenInGoogleApi, hasServerSideAuth } from '../../apis/google/GoogleOAuthServerSide'
import { updateQuotaTraffic } from './Premium/premiumFirestore'
import {
    ESTIMATION_0_MIN,
    ESTIMATION_16_HOURS,
    ESTIMATION_TYPE_POINTS,
    ESTIMATION_TYPE_TIME,
    getEstimationIconByValue,
    getEstimationRealValue,
    getEstimationTagText,
} from '../EstimationHelper'
import Backend from '../BackendBridge'
import { getTaskTypeIndex, MAIN_TASK_INDEX } from './openTasks'
import { getHappinessDateKey, getHappinessDay, getHappinessTimestamp } from '../ProjectHappinessHelper'
import { shouldProcessObjectLinkSnapshot } from './objectLinkSnapshot'
import { setAnalyticsUser, trackEvent } from '../analytics/analytics'

import {
    createBacklinkProjectFeed,
    createChangeProjectStatusFeed,
    createProjectCreatedFeed,
    createProjectDescriptionChangedFeed,
    createProjectFollowedFeed,
    createProjectHappinessFeed,
    createProjectInvitationSentFeed,
    createProjectUnfollowedFeed,
    generateProjectObjectModel,
} from './Projects/projectUpdates'
import {
    createBacklinkNoteFeed,
    createNoteCreatedFeed,
    createNoteDeletedFeed,
    createNoteEditingFeed,
    createNoteFollowedFeed,
    createNoteHighlightedChangedFeed,
    createNoteNameChangedFeed,
    createNoteOwnerChangedFeed,
    createNotePrivacyChangedFeed,
    createNoteProjectChangedFeed,
    createNoteStickyFeed,
    createNoteUnfollowedFeed,
    generateNoteObjectModel,
} from './Notes/noteUpdates'
import {
    createBacklinkGoalFeed,
    createGoalAssigeesChangedFeed,
    createGoalCapacityChangedFeed,
    createGoalCreatedFeed,
    createGoalDeletedFeed,
    createGoalDescriptionChangedFeed,
    createGoalFollowedFeed,
    createGoalHighlightedChangedFeed,
    createGoalNameChangedFeed,
    createGoalPrivacyChangedFeed,
    createGoalProgressChangedFeed,
    createGoalProjectChangedFeed,
    createGoalUnfollowedFeed,
    generateGoalObjectModel,
} from './Goals/goalUpdates'
import {
    createBacklinkUserFeed,
    createUserFollowedFeed,
    createUserJoinedFeed,
    createUserUnfollowedFeed,
    createWorkflowStepFeed,
    generateUserObjectModel,
} from './Users/userUpdates'
import {
    createBacklinkContactFeed,
    createContactAddedFeed,
    createContactCompanyChangedFeed,
    createContactDescriptionChangedFeed,
    createContactEmailChangedFeed,
    createContactFollowedFeed,
    createContactHighlightChangedFeed,
    createContactPhoneNumberChangedFeed,
    createContactPictureChangedFeed,
    createContactPrivacyChangedFeed,
    createContactRoleChangedFeed,
    createContactUnfollowedFeed,
    generateContactObjectModel,
} from './Contacts/contactUpdates'
import {
    createBacklinkSkillFeed,
    createSkillFollowedFeed,
    createSkillUnfollowedFeed,
    generateSkillObjectModel,
} from './Skills/skillUpdates'
import {
    createBacklinkTaskFeed,
    createTaskAssigneeChangedFeed,
    createTaskAssigneeEstimationChangedFeed,
    createTaskCheckedDoneFeed,
    createTaskCreatedFeed,
    createTaskDeletedFeed,
    createTaskDescriptionChangedFeed,
    createTaskDueDateChangedFeed,
    createTaskAlertChangedFeed,
    createTaskFollowedFeed,
    createTaskHighlightedChangedFeed,
    createTaskMovedInWorkflowFeed,
    createTaskNameChangedFeed,
    createTaskObservedFeed,
    createTaskObserverEstimationChangedFeed,
    createTaskParentGoalChangedFeed,
    createTaskPrivacyChangedFeed,
    createTaskPriorityChangedFeed,
    createTaskProjectChangedFeed,
    createTaskRecurrenceChangedFeed,
    createTaskReviewerEstimationChangedFeed,
    createTaskToAnotherUserFeed,
    createTaskUnObservedFeed,
    createTaskUncheckedDoneFeed,
    createTaskUnfollowedFeed,
    generateTaskObjectModel,
} from './Tasks/taskUpdates'
import { PROJECT_TYPE_ARCHIVED } from '../../components/SettingsView/ProjectsSettings/ProjectsSettings'
import URLTrigger from '../../URLSystem/URLTrigger'
import NavigationService from '../NavigationService'
import { getUserLanguageIndexForSendinBlue } from '../../i18n/TranslationService'
import { PROJECT_COLOR_DEFAULT } from '../../Themes/Modern/ProjectColors'
import { BatchWrapper } from '../../functions/BatchWrapper/batchWrapper'
import { createBotDailyTopic } from '../assistantHelper'
import {
    addProjectInvitationToUser,
    fetchUserDataResult,
    getUserData,
    getUsersByEmail,
    getUsersInvitedToProject,
    removeProjectInvitationFromUser,
    removeUserInvitationToProject,
    setDefaultProjectId,
    setUserDailyTopicDate,
    setUserNote,
    updateDefaultProjectIfNeeded,
    updateUserEditionData,
    updateUserData,
    updateUserDataDirectly,
} from './Users/usersFirestore'
import { getContactData, updateContactEditionData, updateContactNote } from './Contacts/contactsFirestore'
import { getAssistantData, updateAssistantEditionData, updateAssistantNote } from './Assistants/assistantsFirestore'
import {
    GLOBAL_PROJECT_ID,
    getAssistant,
    isGlobalAssistant,
} from '../../components/AdminPanel/Assistants/assistantsHelper'
import {
    buildWorkflowPayerStamp,
    createGenericTaskWhenMention,
    setTaskDueDate,
    setTaskNote,
    setTaskParentGoal,
    setTaskStatus,
    setTaskToBacklog,
    updateTaskData,
    updateTaskEditionData,
    uploadNewSubTask,
} from './Tasks/tasksFirestore'
import { deleteNote, updateNoteEditionData, uploadNewNote } from './Notes/notesFirestore'
import { getSkillData, updateSkillEditionData, updateSkillNote } from './Skills/skillsFirestore'
import {
    createAssistantFollowedFeed,
    createAssistantUnfollowedFeed,
    createBacklinkAssistantFeed,
    generateAssistantObjectModel,
} from './Assistants/assistantUpdates'
import { getDvMainTabLink, getUrlParts } from '../LinkingHelper'
import { getWorkstreamData, uploadNewMainWorkstream } from './Workstreams/workstreamsFirestore'
import { updateChatEditionData, updateChatNote } from './Chats/chatsFirestore'
import { unwatchProjectData, watchProjectData } from '../InitialLoad/initialLoadHelper'
import { ROOT_ROUTES } from '../TabNavigationConstants'
import { putAttachmentAsUploader } from './attachmentUploads'
import {
    addFollowerToChat,
    ASSISTANT_LAST_COMMENT_ALL_PROJECTS_KEY,
    createObjectMessage,
    removeFollowerFromChat,
} from './Chats/chatsComments'

let firestore
let auth
let database
let storage
export let notesStorage
let functions
let messaging
let db

export const getLoggedUserAccessReaderId = () => {
    const loggedUser = store.getState().loggedUser
    return loggedUser?.isAnonymous ? FEED_PUBLIC_FOR_ALL : loggedUser?.uid
}
let firestoreSettingsApplied = false
let firestorePersistenceRequested = false
let firestoreNetworkRestartPromise = null
let somePrefix = 'Offline'
let someId = -1
let syncToBackend = true

let watchSubtaskList = {}
let karmaPointsUnsub = () => {}
let xpPointsUnsub = () => {}

let singleTaskUnsub = () => {}
let feedsUnsub = () => {}
let followersUnsubs = () => {}
let followersUnsubsList = {}
let userWorkflowUnsub = () => {}
let userChangeUnsub = () => {}
const feedsCountUnsub = { followed: {}, all: {} }
let sortKey = 0
let negativeSortTaskKey = 0
let feedsDetailedViewUnsub
const feedsReduxStoreUnsub = { followed: {}, all: {} }
let notesUnsubs = {}
const notesUnsubs2 = {}
const notesNeedsShowMoreUnsubs = {}
let stickyNotesUnsubs = () => {}
let noteUnsub = {}
const followedUsersUnsubs = {}
const followedContactsUnsubs = {}
const linkedNotesUnsubs = {}
const linkTagsUnsubs = {}
let linkedTasksUnsub = () => {}
const feedObjectsLastStates = {}
export const globalWatcherUnsub = {}
const backlinksCounterUnsub = {}
const unsubHastagsColors = {}
let noteRevisionHistoryCopiesUnsub = () => {}

// Safari 16.1+ partitions the storage used by Firebase's cross-origin redirect helper. Firebase
// Hosting exposes /__/auth/* on the app's custom domain, so use that same-origin handler on the
// configured HTTPS deployment. Local development uses a same-origin Auth emulator proxy.
const firebaseAuthDomain = resolveFirebaseAuthDomain({
    location: typeof window === 'undefined' ? null : window.location,
    hostingUrl: HOSTING_URL,
    fallbackAuthDomain: GOOGLE_FIREBASE_WEB_AUTH_DOMAIN,
})

const firebaseConfig = {
    apiKey: GOOGLE_FIREBASE_WEB_API_KEY,
    authDomain: firebaseAuthDomain,
    projectId: GOOGLE_FIREBASE_WEB_PROJECT_ID,
    storageBucket: GOOGLE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: GOOGLE_FIREBASE_WEB_MESSAGING_SENDER_ID,
    appId: GOOGLE_FIREBASE_WEB_APP_ID,
}

// Resolves once getRedirectResult() has settled, i.e. once a sign-in that came back from the
// Google redirect has been applied to firebase.auth(). Anything that would sign the user in as
// somebody else must wait for this first — see loginWithGoogleWebAnonymously.
let redirectResultSettled = Promise.resolve(null)

// The error a Google redirect came back with, if any. Since every web sign-in is a redirect
// (AT-2919), a failure no longer surfaces on the page that started it: the page that receives
// it is a fresh load of the login screen, so the login button asks for it instead.
let lastGoogleRedirectError = null

// Resolves with the error the last Google redirect came back with (or null), once the redirect
// result has been processed. Reading it clears it, so a reload or a second button does not
// repeat the message.
export async function consumeGoogleRedirectError() {
    await redirectResultSettled.catch(() => null)
    const error = lastGoogleRedirectError
    lastGoogleRedirectError = null
    return error
}

export async function initFirebase(onComplete) {
    // Determine if we should use Firebase emulators BEFORE initializing
    const useEmulator = shouldUseFirebaseEmulators()

    // Load only critical modules first for faster initialization
    require('firebase/compat/auth')
    require('firebase/compat/firestore')

    try {
        // Auth persistence is keyed by API key and app name. Keep emulator
        // sessions separate from staging without deleting browser databases
        // (which also destroys redirect state and can block other open tabs).
        firebase.initializeApp(useEmulator ? { ...firebaseConfig, apiKey: 'local-emulator-only' } : firebaseConfig)
    } catch (error) {
        if (error.code !== 'app/duplicate-app') {
            console.error('Firebase initialization failed:', error)
            throw error
        }
        console.warn('Firebase app already initialized, reusing existing instance')
    }
    db = firebase.firestore()
    if (useEmulator) {
        // Configure before Auth or Firestore can make their first request. A
        // configuration error must abort startup, never fall back to staging.
        firebase.auth().useEmulator(getFirebaseAuthEmulatorUrl())
        db.useEmulator('127.0.0.1', 8080)
        require('firebase/compat/functions')
        functions = firebase.app().functions(getFirebaseFunctionsEndpoint(firebase.app().options.projectId))
    }
    if (!firestoreSettingsApplied) {
        try {
            // firebase 9+ replaces the whole settings object unless merge is set,
            // which resets host and logs "You are overriding the original host".
            db.settings({ ignoreUndefinedProperties: true, merge: true })
            firestoreSettingsApplied = true
        } catch (error) {
            console.warn('Failed to apply Firestore client settings:', error.message)
        }
    }
    if (!firestorePersistenceRequested) {
        firestorePersistenceRequested = true
        // A requested one-time reset of a bloated cache must run before anything else
        // touches Firestore (AT-2860, firestoreCacheReset.js).
        if (!useEmulator) applyPendingFirestoreCacheReset(db)
        // Configure the persistent multi-tab cache before the first real Firestore
        // operation. The helper is intentionally non-blocking and preserves the
        // in-memory fallback for emulator and diagnostic sessions.
        enableFirestorePersistence(db, { useEmulator }).then(enabled => {
            if (!enabled) return
            scheduleFirestoreCacheResetCheck(db, { projectId: firebase.app().options.projectId })
            // Only the multi-tab cache shares one connection between tabs, so only it needs
            // a hidden tab to hand that connection to a visible one (AT-2907). The Capacitor
            // shell uses single-tab persistence (`forceOwnership: true`).
            if (!isCapacitorShell()) {
                installFirestoreTabHandoff(db, { isParked: () => isFirestoreNetworkParked() })
            }
        })
        // Offline is a designed state now, not an error: silence the SDK's WARN
        // chatter (`WebChannelConnection RPC 'Listen' transport errored` on every
        // reconnect attempt, BloomFilter warnings). Real errors still log at 'error'.
        try {
            firebase.firestore.setLogLevel('error')
        } catch (error) {
            // Logging config must never affect boot.
        }
        // Park the SDK's transport entirely while the app is offline — no doomed
        // reconnect attempts, no browser-level network error spam, no battery
        // burn in airplane mode. See firestoreNetworkGate.js.
        installFirestoreNetworkGate(db)
        // Multi-tab mode leaks a localStorage entry per query on every page
        // close; clear the orphans once the initial sync is out of the way.
        if (!useEmulator) scheduleFirestoreWebStorageSweep(db)
    }

    const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
    const forceEmulator = new URLSearchParams(window.location.search).get('emulator') === 'true'

    if (__DEV__) {
        console.log('🔍 Firebase emulator connection check:', {
            hostname: window.location.hostname,
            isLocalhost,
            __DEV__: typeof __DEV__ !== 'undefined' ? __DEV__ : 'undefined',
            NODE_ENV: typeof process !== 'undefined' ? process.env.NODE_ENV : 'undefined',
            forceEmulator,
            useEmulator,
            environment: CURRENT_ENVIORNMENT,
        })
    }

    // Handle redirect result for mobile sign-in (must be called before onAuthStateChanged)
    // Sign-in tracing stays behind __DEV__: it runs on every load and names the user's email.
    redirectResultSettled = firebase
        .auth()
        .getRedirectResult()
        .then(result => {
            if (__DEV__) {
                console.log('🔐 getRedirectResult called:', {
                    hasResult: !!result,
                    hasUser: !!result?.user,
                    email: result?.user?.email,
                    isNewUser: result?.additionalUserInfo?.isNewUser,
                })
            }
            if (result && result.user) {
                if (__DEV__) console.log('✅ User signed in via redirect:', result.user.email)
                if (result.additionalUserInfo && result.additionalUserInfo.isNewUser) {
                    store.dispatch(setRegisteredNewUser(true))
                }
            }
        })
        .catch(error => {
            console.error('❌ Error getting redirect result:', error.code, error.message)
            lastGoogleRedirectError = error
        })

    // Restore pending-write monitoring after persistence/emulator configuration,
    // before the authenticated UI can create tasks.
    installTaskWriteMonitor(db, firebase.auth())
    installCommentOutbox(db, firebase.auth(), store, {
        subscribeVisible: subscribeCommentOutboxVisible,
        subscribeHealth: subscribeCommentOutboxHealth,
        isOffline: () =>
            navigator.onLine === false || isCommentOutboxOffline() || store.getState().connectionState === 'offline',
    })

    firebase.auth().onAuthStateChanged(firebaseUser => {
        if (__DEV__) console.log('🔄 onAuthStateChanged:', firebaseUser ? firebaseUser.email : 'no user')
        const result = onComplete(firebaseUser)
        if (result && typeof result.catch === 'function') {
            result.catch(error => console.error('Error in auth callback:', error))
        }
    })

    // Load non-critical modules in background after authentication
    setTimeout(() => {
        loadDeferredFirebaseModules()
    }, 100)
}

function loadDeferredFirebaseModules() {
    try {
        const useEmulator = shouldUseFirebaseEmulators()
        // Load functions (but don't overwrite if emulator is already set)
        require('firebase/compat/functions')
        if (!functions) {
            functions = firebase.app().functions(getFirebaseFunctionsEndpoint(firebase.app().options.projectId))
            if (__DEV__) console.log('Firebase Functions configured', { useEmulator })
        } else if (__DEV__) {
            console.log('🔧 Functions already configured (emulator), not overwriting')
        }

        // Load storage
        require('firebase/compat/storage')
        notesStorage = firebase.app().storage(`gs://${GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET}`)
        if (useEmulator) {
            firebase.storage().useEmulator('127.0.0.1', 9199)
            notesStorage.useEmulator('127.0.0.1', 9199)
        }
        // The Storage SDK retries failed network requests internally — by default
        // for up to 2 MINUTES per operation (and 10 minutes per upload). In
        // airplane mode that turned every note-content download into a silent
        // two-minute stall that read as an endless spinner: the app's own offline
        // handling never ran because the code was stuck inside getDownloadURL.
        // Bound the retries so offline/degraded requests fail into the app's
        // fallbacks (local y-indexeddb state, catch-up uploads) quickly.
        notesStorage.setMaxOperationRetryTime(15000)
        notesStorage.setMaxUploadRetryTime(60000)

        // Load messaging
        // FCM has no emulator. Local sessions must not register staging tokens.
        if (!useEmulator) {
            require('firebase/compat/messaging')
            if (firebase.messaging && firebase.messaging.isSupported && firebase.messaging.isSupported()) {
                messaging = firebase.messaging()
            }
        }

        if (__DEV__) console.log('Deferred Firebase modules loaded')
    } catch (error) {
        console.warn('Error loading deferred Firebase modules:', error)
    }
}

export function initGoogleTagManager(userId) {
    setAnalyticsUser(userId)
}

/**
 * FCM token acquisition fails for reasons the app cannot fix: the browser's push service
 * rejecting the registration (ad/tracker blockers such as Brave shields or uBlock, corporate
 * policies, networks blocking fcm.googleapis.com) or the user denying the permission. Those are
 * expected environments, not defects. Keep them out of the production warning stream (where
 * they look like app failures) while retaining development diagnostics. console.error remains
 * reserved for genuinely unexpected failures.
 */
const logFcmTokenError = err => {
    const message = (err && err.message) || String(err)
    if ((err && err.name === 'AbortError') || message.includes('push service')) {
        if (__DEV__) {
            console.info(
                'Push notifications unavailable: the browser push service rejected the registration ' +
                    '(common with ad/tracker blockers, privacy browsers, or networks blocking fcm.googleapis.com). ' +
                    'The app continues without push.',
                message
            )
        }
        return
    }
    if (message.toLowerCase().includes('permission')) {
        if (__DEV__) console.info('Push notifications disabled: notification permission was not granted.', message)
        return
    }
    console.error('Failed to get FCM token:', err)
}

export function initFCM(userId) {
    if (shouldUseFirebaseEmulators()) return
    const uid = userId ? userId : store.getState().loggedUser.uid
    const userRef = db.doc(`/users/${uid}`)
    if (getIosPushPlugin()) {
        registerIosPush(runHttpsCallableFunction).catch(error =>
            console.error('Failed to register for iOS push notifications:', error)
        )
    } else if (
        firebase.messaging &&
        firebase.messaging.isSupported &&
        firebase.messaging.isSupported() &&
        typeof Notification !== 'undefined'
    ) {
        // Use modern Notification API instead of deprecated messaging.requestPermission()
        Notification.requestPermission()
            .then(permission => {
                if (permission === 'granted') {
                    return messaging.getToken()
                } else {
                    throw new Error('Notification permission denied')
                }
            })
            .then(token => {
                userRef.get().then(doc => {
                    const user = mapUserData(doc.id, doc.data())
                    if (!user.fcmToken.some(item => item === token)) {
                        doc.ref.update({
                            fcmToken: firebase.firestore.FieldValue.arrayUnion(token),
                        })
                    }
                })
            })
            .catch(err => {
                logFcmTokenError(err)
            })
        // firebase 9+ removed messaging.onTokenRefresh (even in compat); token
        // freshness is covered by calling getToken() on every app load above.
    }
    userRef.update({ pushNotificationsStatus: true })
}

// Helper function to request notification permission - must be called from a user gesture
export async function requestNotificationPermission() {
    if (shouldUseFirebaseEmulators()) return { success: false, reason: 'Messaging is unavailable in the emulator' }
    if (getIosPushPlugin()) {
        try {
            const success = await registerIosPush(runHttpsCallableFunction)
            return success ? { success } : { success, reason: 'Permission denied by user' }
        } catch (error) {
            return { success: false, reason: error.message }
        }
    }
    if (
        !firebase.messaging ||
        !firebase.messaging.isSupported ||
        !firebase.messaging.isSupported() ||
        typeof Notification === 'undefined'
    ) {
        return { success: false, reason: 'Messaging not supported' }
    }

    if (Notification.permission === 'granted') {
        return { success: true, alreadyGranted: true }
    }

    try {
        const permission = await Notification.requestPermission()
        if (permission === 'granted') {
            const token = await messaging.getToken()
            const { fcmToken, uid } = store.getState().loggedUser
            if (!fcmToken.some(item => item === token)) {
                await db.doc(`/users/${uid}`).update({
                    fcmToken: firebase.firestore.FieldValue.arrayUnion(token),
                })
            }
            return { success: true, token }
        } else {
            return { success: false, reason: 'Permission denied by user' }
        }
    } catch (err) {
        logFcmTokenError(err)
        return { success: false, reason: err.message }
    }
}

export function initFCMonLoad() {
    if (getIosPushPlugin()) {
        if (shouldUseFirebaseEmulators()) return
        const { pushNotificationsStatus } = store.getState().loggedUser
        refreshIosPush({ enabled: !!pushNotificationsStatus, callFunction: runHttpsCallableFunction })
        return
    }
    if (
        firebase.messaging &&
        firebase.messaging.isSupported &&
        firebase.messaging.isSupported() &&
        typeof Notification !== 'undefined'
    ) {
        // Check if permission was already granted before requesting
        // Only request permission in response to a user gesture to avoid browser violations
        if (Notification.permission === 'granted') {
            // Permission already granted, get token directly
            messaging
                .getToken()
                .then(token => {
                    const { fcmToken, uid } = store.getState().loggedUser
                    if (!fcmToken.some(item => item === token)) {
                        db.doc(`/users/${uid}`).update({
                            fcmToken: firebase.firestore.FieldValue.arrayUnion(token),
                        })
                    }
                })
                .catch(err => {
                    logFcmTokenError(err)
                })
        } else {
            // Permission not granted yet - wait for user gesture
            console.log(
                'Notification permission not granted yet. Use requestNotificationPermission() from a user action.'
            )
        }
    }
}

export function initGAPIWeb(handlerFunction) {
    // window.google
    // from Google Identity Services ( GSI )
    // is loaded in the web/index.html file
    // as a script tag
    onload = () => {
        initializeGoogleIdentity({
            accountsId: window.google.accounts.id,
            clientId: GOOGLE_FIREBASE_WEB_CLIENT_ID,
            callback: handlerFunction || handleGSICredentialResponse,
        })
        window.google.accounts.id.prompt()
    }
}

const handleGSICredentialResponse = response => {
    console.log('User already logged!')
}

export const getGoogleClientId = () => {
    return GOOGLE_FIREBASE_WEB_CLIENT_ID
}

// Helper to detect if running on mobile
export function isMobileDevice() {
    if (typeof window === 'undefined') return false
    const userAgent = window.navigator.userAgent || ''
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(userAgent)
}

// Helper to detect the local development server.
export function isLocalDevHost() {
    if (typeof window === 'undefined') return false
    const hostname = window.location.hostname
    return hostname === 'localhost' || hostname === '127.0.0.1'
}

// Google sign-in runs in the same window on every web context (AT-2919): popups are blocked by
// iOS, by embedded/built-in browsers and by many desktop popup blockers. Redirect is only
// selected when Firebase's auth handler is same-origin; other hosts keep the popup fallback.
export async function signInWithGoogleRedirect() {
    // Capacitor iOS shell: Google blocks OAuth inside WKWebView (both the
    // popup and the redirect land on disallowed_useragent), so the shell signs
    // in through the native Google Sign-In sheet and hands the resulting token
    // to the same web Firebase Auth session used everywhere else.
    const nativeAuth = getNativeGoogleAuthPlugin()
    if (nativeAuth) {
        if (__DEV__) console.log('🔐 Using native Google sign-in (Capacitor shell)...')
        let nativeResult
        try {
            nativeResult = await nativeAuth.signInWithGoogle()
        } catch (error) {
            // Closing the native sheet is a normal outcome, not a failure.
            if (/cancel/i.test(error?.message || '') || error?.code === 'USER_CANCELLED') return null
            throw error
        }
        const idToken = nativeResult?.credential?.idToken
        if (!idToken) throw new Error('Native Google sign-in returned no ID token')
        const credentials = firebase.auth.GoogleAuthProvider.credential(idToken, nativeResult?.credential?.accessToken)
        await firebase.auth().setPersistence(firebase.auth.Auth.Persistence.LOCAL)
        const result = await firebase.auth().signInWithCredential(credentials)
        if (result?.additionalUserInfo?.isNewUser) {
            store.dispatch(setRegisteredNewUser(true))
        }
        return result?.user || null
    }

    const provider = new firebase.auth.GoogleAuthProvider()
    provider.addScope('email')
    provider.addScope('profile')
    await firebase.auth().setPersistence(firebase.auth.Auth.Persistence.LOCAL)
    return signInWithGoogleRedirectWeb(provider)
}

// Sign in with Apple — only reachable from the Capacitor iOS shell (the
// login screen gates the button on isCapacitorIosShell). The native plugin
// runs the AuthenticationServices flow and hands back an ID token + nonce;
// the web Firebase SDK owns the session exactly as for Google.
export async function signInWithAppleNative() {
    const nativeAuth = getNativeGoogleAuthPlugin()
    if (!nativeAuth) throw new Error('Apple sign-in requires the Capacitor shell')
    let nativeResult
    try {
        nativeResult = await nativeAuth.signInWithApple()
    } catch (error) {
        // Closing the native sheet is a normal outcome, not a failure.
        if (/cancel/i.test(error?.message || '') || error?.code === 'USER_CANCELLED') return null
        throw error
    }
    const idToken = nativeResult?.credential?.idToken
    if (!idToken) throw new Error('Native Apple sign-in returned no ID token')
    const appleProvider = new firebase.auth.OAuthProvider('apple.com')
    const credentials = appleProvider.credential({ idToken, rawNonce: nativeResult?.credential?.nonce })
    await firebase.auth().setPersistence(firebase.auth.Auth.Persistence.LOCAL)
    const result = await firebase.auth().signInWithCredential(credentials)
    if (result?.additionalUserInfo?.isNewUser) {
        store.dispatch(setRegisteredNewUser(true))
    }
    return result?.user || null
}

async function signInWithGoogleRedirectWeb(provider) {
    const useRedirect = shouldUseGoogleRedirect({
        authDomain: firebaseAuthDomain,
        location: typeof window === 'undefined' ? null : window.location,
    })

    if (useRedirect) {
        if (__DEV__) console.log('🔐 Using Google sign-in with same-origin redirect...')
        lastGoogleRedirectError = null
        await firebase.auth().signInWithRedirect(provider)
        return null
    }

    try {
        if (__DEV__) console.log('🔐 Trying Google sign-in with popup...')
        const result = await firebase.auth().signInWithPopup(provider)
        if (__DEV__) console.log('✅ Popup sign-in successful:', result?.user?.email)
        if (result && result.user) {
            if (result.additionalUserInfo && result.additionalUserInfo.isNewUser) {
                store.dispatch(setRegisteredNewUser(true))
            }
            return result.user
        }
        return null
    } catch (error) {
        console.error('❌ Popup sign-in failed:', error.code, error.message)
        throw error
    }
}

// Handle redirect result after returning from Google sign-in
export async function handleGoogleRedirectResult() {
    try {
        console.log('Checking for redirect result...')
        const result = await firebase.auth().getRedirectResult()
        console.log('Redirect result:', result ? 'got result' : 'no result', result?.user?.email)
        if (result && result.user) {
            // User signed in via redirect
            if (result.additionalUserInfo && result.additionalUserInfo.isNewUser) {
                console.log('New user detected from redirect')
                store.dispatch(setRegisteredNewUser(true))
            }
            return result.user
        }
        return null
    } catch (error) {
        console.error('Error handling redirect result:', error)
        return null
    }
}

export function getDb() {
    if (!db) {
        console.warn('Firebase db not yet initialized, this may cause errors')
        return null
    }
    return db
}

/**
 * Re-open the full Firestore client's streams after a direct server read proved that its local
 * view was wrong. Calls are coalesced because several project reads fail in parallel during boot.
 */
export function restartFirestoreNetwork(reason = 'recover inconsistent reads') {
    if (!db) return Promise.reject(new Error('Firebase db is not initialized'))
    if (firestoreNetworkRestartPromise) return firestoreNetworkRestartPromise

    // Mutual exclusion is delegated to the shared lease (PT-4660): the boot integrity
    // healer and connection health restart this same transport, and interleaved
    // disable/enable pairs resolve in SDK call order — one ordering parks the network
    // for the rest of the session while every caller believes it restored it. A restart
    // already in flight is joined rather than duplicated, which is what the local
    // coalescing promise below still does for repeat callers of THIS function.
    let capturedError = null
    firestoreNetworkRestartPromise = runExclusiveFirestoreRestart(async () => {
        let networkDisabled = false
        try {
            await db.disableNetwork()
            networkDisabled = true
            // A hidden tab that handed its connection to a visible tab keeps it handed over.
            if (!isFirestoreNetworkReleasedToVisibleTab()) await db.enableNetwork()
            networkDisabled = false
            console.warn(`[Firestore] Restarted the realtime connection to ${reason}`)
        } catch (error) {
            capturedError = error
            // Never leave the whole app intentionally offline just because the restart failed
            // halfway through. A second enable is harmless if the first one partially succeeded.
            if (networkDisabled && !isFirestoreNetworkReleasedToVisibleTab()) {
                try {
                    await db.enableNetwork()
                } catch (enableError) {
                    console.warn('[Firestore] Failed to re-enable the network after a restart error:', enableError)
                }
            }
            throw error
        }
    })
        .then(succeeded => {
            // The lease resolves `false` instead of rejecting, because most of its
            // callers treat a restart as best-effort. This one has always rejected and
            // its caller logs the reason, so re-raise the original error.
            if (!succeeded) throw capturedError || new Error(`Failed to restart the realtime connection to ${reason}`)
        })
        .finally(() => {
            firestoreNetworkRestartPromise = null
        })

    return firestoreNetworkRestartPromise
}

export function getIsMessagingSupported() {
    return !!getIosPushPlugin() || getIsWebMessagingSupported()
}

function getIsWebMessagingSupported() {
    return (
        firebase.messaging &&
        firebase.messaging.isSupported &&
        firebase.messaging.isSupported() &&
        typeof Notification !== 'undefined'
    )
}

export async function selectAndSetNewDefaultProject(user) {
    const { uid, projectIds, archivedProjectIds, defaultProjectId } = user
    const projectDocs = (
        await db
            .collection('projects')
            .where('userIds', 'array-contains', uid)
            .where('isTemplate', '==', false)
            .where('parentTemplateId', '==', '')
            .orderBy('created', 'asc')
            .get()
    ).docs
    let newDefaultProjectId = ''
    projectDocs.forEach(doc => {
        if (
            !newDefaultProjectId &&
            doc.id !== defaultProjectId &&
            isProjectOwnedByUser(doc.data(), uid) &&
            projectIds.includes(doc.id) &&
            !archivedProjectIds.includes(doc.id)
        ) {
            newDefaultProjectId = doc.id
        }
    })
    await setDefaultProjectId(user.uid, newDefaultProjectId)
}

export async function inviteUserToProject(userEmail, projectId, inviterUserId) {
    const batch = new BatchWrapper(db)
    const { loggedUserProjectsMap } = store.getState()
    const project = loggedUserProjectsMap[projectId]
    await createProjectInvitationSentFeed(projectId, userEmail, project, batch)
    const followProjectData = {
        followObjectsType: FOLLOWER_PROJECTS_TYPE,
        followObjectId: projectId,
        followObject: project,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followProjectData, batch)
    batch.commit()

    const invitations = (
        await db.collection(`projectsInvitation/${projectId}/invitations`).where('userEmail', '==', userEmail).get()
    ).docs

    if (invitations.length === 0) {
        // firestore.rules binds the inviter to the writer (security audit 2026-11): the invitation mail
        // names this person, so it is always the signed-in user, whatever the caller passed.
        let invitedUserData = {
            userEmail: userEmail,
            inviterId: store.getState().loggedUser?.uid || inviterUserId,
            userId: null,
            url: `${window.location.origin}/projects/${projectId}/contacts/${userEmail}/add`,
        }

        const matchedUser = (await getUsersByEmail(userEmail, true))[0]

        if (matchedUser) {
            invitedUserData.userId = matchedUser.id
        }

        db.collection(`projectsInvitation/${projectId}/invitations`).add(invitedUserData)

        if (invitedUserData.userId != null) {
            addProjectInvitationToUser(projectId, invitedUserData.userId)
        }
    }
}

export async function cancelInvitedUserFromProject(userEmail, projectId) {
    let user = null
    const matchedUser = (await getUsersByEmail(userEmail, true))[0]

    if (matchedUser) {
        user = mapUserData(matchedUser.id, matchedUser.data())
    } else {
        user = { email: userEmail }
    }
    removeInvitedUserFromProject(user, projectId)
}

export async function removeInvitedUserFromProject(user, projectId) {
    const invitations = (
        await db.collection(`projectsInvitation/${projectId}/invitations`).where('userEmail', '==', user.email).get()
    ).docs

    if (invitations.length > 0) {
        let key = invitations.shift().id
        firebase.firestore().doc(`projectsInvitation/${projectId}/invitations/${key}`).delete()

        if (user.uid !== undefined) {
            removeProjectInvitationFromUser(projectId, user.uid, null)
        }
    }
}

/**
 * `options.absenceIsExpected` marks a probe — see `fetchUserDataResult`. Pass it when this id may
 * legitimately belong to something other than a user (a contact, an assistant, a workstream) so
 * the lookup does not pay a verification round trip, or log an ERROR, for an ordinary answer.
 */
export async function getUserDataByUidOrEmail(uidOrEmail, options) {
    let user = null

    const emailRegex =
        /^(([^<>()\[\]\\.,;:\s@"]+(\.[^<>()\[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/ // RegExp for email validation when getting the user data
    if (emailRegex.test(String(uidOrEmail).toLowerCase())) {
        // An email with no account is the ordinary case here (this runs on the project-invitation
        // path), and every caller already handles a null user. Dereferencing the empty query
        // result instead threw `Cannot read properties of undefined (reading 'id')` and took the
        // invitation flow down with it.
        const userObj = (await getUsersByEmail(uidOrEmail, true))[0]

        user = userObj ? mapUserData(userObj.id, userObj.data()) : null
    } else {
        user = await getUserData(uidOrEmail, false, options)
    }

    return user
}

export async function declineProjectInvitation(user, project) {
    // The invitee is not a member: only the server may delete the invitation, and the project's
    // feed is not writable either (functions/Projects/joinProject.js).
    await runHttpsCallableFunction('joinProjectSecondGen', { projectId: project.id, decline: true }).catch(error =>
        console.warn('[Join project] Could not decline the invitation:', error)
    )
}

export async function addContactFeedsChain(projectId, contact, photoURL, contactId) {
    const followContactData = {
        followObjectsType: FOLLOWER_CONTACTS_TYPE,
        followObjectId: contactId,
        followObject: contact,
        feedCreator: store.getState().loggedUser,
    }
    const batch = new BatchWrapper(db)
    await createContactAddedFeed(projectId, contact, contactId, photoURL, batch)
    if (contact.company) {
        await createContactCompanyChangedFeed(projectId, contact, contactId, contact.company, '', batch)
    }
    if (contact.role) {
        await createContactRoleChangedFeed(projectId, contact, contactId, contact.role, '', batch)
    }
    if (contact.extendedDescription) {
        await createContactDescriptionChangedFeed(projectId, contact, contactId, contact.extendedDescription, '', batch)
    }
    if (contact.hasStar !== '#FFFFFF') {
        await createContactHighlightChangedFeed(projectId, contact, contactId, contact.hasStar, batch)
    }
    if (!contact.isPublicFor.includes(FEED_PUBLIC_FOR_ALL)) {
        await createContactPrivacyChangedFeed(
            projectId,
            contact,
            contactId,
            contact.isPrivate,
            contact.isPublicFor,
            batch
        )
    }
    if (contact.phone) {
        await createContactPhoneNumberChangedFeed(projectId, contact, contactId, contact.phone, '', batch)
    }
    if (contact.email) {
        await createContactEmailChangedFeed(projectId, contact, contactId, contact.email, '', batch)
    }
    await addFollower(projectId, followContactData, batch)

    batch.commit()
}

export async function deleteFolderFilesInStorage(path) {
    const filesRef = firebase.storage().ref(path)
    const folder = await filesRef.listAll()
    const promises = []
    for (let file of folder.items) {
        promises.push(filesRef.child(file.name).delete())
    }
    await Promise.all(promises)
}

export async function uploadAvatarPhotos(pictures, picturesPath, feedPath) {
    let attachRef = firebase.storage().ref(picturesPath)
    let attach50Ref = firebase.storage().ref(`${picturesPath}_50x50`)
    let attach300Ref = firebase.storage().ref(`${picturesPath}_300x300`)
    let picFeed50Ref = feedPath ? firebase.storage().ref(`${feedPath}_50x50`) : ''

    let promises = []
    promises.push(attachRef.put(pictures[0], { contentType: 'image/png' }))
    promises.push(attach50Ref.put(pictures[1], { contentType: 'image/png' }))
    promises.push(attach300Ref.put(pictures[2], { contentType: 'image/png' }))
    if (feedPath) promises.push(picFeed50Ref.put(pictures[1], { contentType: 'image/png' }))
    await Promise.all(promises)

    promises = []
    promises.push(attachRef.getDownloadURL())
    promises.push(attach50Ref.getDownloadURL())
    promises.push(attach300Ref.getDownloadURL())
    if (feedPath) promises.push(picFeed50Ref.getDownloadURL())
    const urlList = await Promise.all(promises)
    return urlList
}

export async function proccessPictureForAvatar(pictureFile) {
    const src = typeof pictureFile === 'string' ? pictureFile : URL.createObjectURL(pictureFile)

    const resized50 = (await HelperFunctions.resizeImage(src, PHOTO_SIZE_50)).uri
    const resized300 = (await HelperFunctions.resizeImage(src, PHOTO_SIZE_300)).uri

    const photoURL = await HelperFunctions.convertURItoBlob(pictureFile)
    const photoURL50 = await HelperFunctions.convertURItoBlob(resized50)
    const photoURL300 = await HelperFunctions.convertURItoBlob(resized300)

    return [photoURL, photoURL50, photoURL300]
}

export async function updateContactPhotoFeedsChain(projectId, contact, contactId, urlList) {
    const batch = new BatchWrapper(db)
    const followContactData = {
        followObjectsType: FOLLOWER_CONTACTS_TYPE,
        followObjectId: contactId,
        followObject: contact,
        feedCreator: store.getState().loggedUser,
    }

    await createContactPictureChangedFeed(projectId, contact, contactId, urlList[3], contact.photoURL50, batch)
    await tryAddFollower(projectId, followContactData, batch)

    batch.commit()
}

export async function watchFollowedUsers(projectId, userId, callback) {
    const unsub = db.doc(`usersFollowing/${projectId}/entries/${userId}`).onSnapshot(doc => {
        const users = doc.data()?.users || {}
        callback(projectId, users)
    })

    if (followedUsersUnsubs[projectId]) {
        followedUsersUnsubs[projectId][userId] = unsub
    } else {
        followedUsersUnsubs[projectId] = { [userId]: unsub }
    }

    return unsub
}

export async function unwatchFollowedUsers(projectId, userId) {
    if (followedUsersUnsubs && followedUsersUnsubs[projectId] && followedUsersUnsubs[projectId][userId]) {
        followedUsersUnsubs[projectId][userId]()
    }
}

export async function watchFollowedContacts(projectId, userId, callback) {
    const unsub = db.doc(`usersFollowing/${projectId}/entries/${userId}`).onSnapshot(doc => {
        const contacts = doc.data()?.contacts || {}
        callback(projectId, contacts)
    })

    if (followedContactsUnsubs[projectId]) {
        followedContactsUnsubs[projectId][userId] = unsub
    } else {
        followedContactsUnsubs[projectId] = { [userId]: unsub }
    }

    return unsub
}

export async function unwatchFollowedContacts(projectId, userId) {
    if (followedContactsUnsubs && followedContactsUnsubs[projectId] && followedContactsUnsubs[projectId][userId]) {
        followedContactsUnsubs[projectId][userId]()
    }
}

export async function watchProjectInvitations(projectId, callback, watcherKey) {
    globalWatcherUnsub[watcherKey] = firebase
        .firestore()
        .collection(`/projectsInvitation/${projectId}/invitations`)
        .onSnapshot(async invitationList => {
            const invitations = []
            invitationList.forEach(invitation => {
                invitations.push({ id: invitation.id, ...invitation.data() })
            })
            callback(invitations)
        })
}

export function proccessAssistantDialyTopicIfNeeded() {
    const { loggedUser } = store.getState()
    const { dailyTopicDate, previousDailyTopicDate, defaultProjectId } = loggedUser

    const dateIsUpdated = moment(dailyTopicDate).isSame(moment(), 'day')
    if (dateIsUpdated) {
        createBotDailyTopic(defaultProjectId, previousDailyTopicDate)
    } else {
        setUserDailyTopicDate(dailyTopicDate)
        createBotDailyTopic(defaultProjectId, dailyTopicDate)
    }
}

export async function getAllUserProjects(userId) {
    const projectsDocs = (await db.collection('projects').where('userIds', 'array-contains', userId).get()).docs
    const projects = []
    projectsDocs.forEach(doc => {
        projects.push(mapProjectData(doc.id, doc.data()))
    })
    return projects
}

export async function getUserOrContactBy(projectId, userId) {
    if (isWorkstream(userId)) {
        const ws = await getWorkstreamData(projectId, userId)
        return ws
    }

    // This races four collections precisely because the id may belong to any of them, so a missing
    // or denied `users/` probe is an ordinary answer rather than an anomaly. Strict rules deny a
    // speculative users/{id} read when the id actually belongs to a contact or assistant; that
    // must not cost a verification round trip or log a production ERROR (AT-2428).
    const promises = [
        getUserData(userId, false, {
            absenceIsExpected: true,
            permissionDeniedIsExpected: true,
        }),
        getContactData(projectId, userId),
        getAssistantData(projectId, userId),
        getAssistantData(GLOBAL_PROJECT_ID, userId),
    ]
    // These are polymorphic probes, not four assertions that the same id must be readable in every
    // collection. Under the least-privilege rules an id belonging to a user or assistant is not a
    // readable contact document, so that deliberately speculative contact get can be denied. Do
    // not let the expected miss reject a direct-link navigation after the real owner already
    // resolved. Unexpected failures still surface when none of the candidate lookups succeeds.
    const results = await Promise.allSettled(promises)
    const [user, contact, assistant, globalAssistant] = results.map(result =>
        result.status === 'fulfilled' ? result.value : null
    )

    const resolved = user || contact || assistant || globalAssistant
    if (resolved) return resolved

    const unexpectedFailure = results.find(
        result => result.status === 'rejected' && result.reason?.code !== 'permission-denied'
    )
    if (unexpectedFailure) throw unexpectedFailure.reason

    // Nothing explained the absence, so the cheap answer is no longer good enough: escalate to the
    // verified read. That is what still recovers a real user whose realtime read was wrong (the
    // 2026-08-13 incident) and what still reports loudly when the document is genuinely gone.
    return (await getUserData(userId, false)) || null
}

export async function watchLoggedUser(userId, callback) {
    loggedUserUnsub = firebase
        .firestore()
        .doc(`/users/${userId}`)
        .onSnapshot(snapshot => {
            const user = snapshot.data()
            callback(user ? mapUserData(userId, user, true) : null)
        })
}

export async function getGuides(templateId) {
    const projectDocs = (await db.collection('projects').where('parentTemplateId', '==', templateId).get()).docs

    const guides = []
    projectDocs.forEach(doc => {
        const guide = mapProjectData(doc.id, doc.data())
        const userProject = ProjectHelper.getProjectById(doc.id)
        if (userProject) guide.index = userProject.index
        guides.push(guide)
    })
    return guides
}

export async function getProjects() {
    return (await db.collection('/projects').get()).docs
}

export async function getProjectBy(projectId) {
    return (await db.doc(`/projects/${projectId}`).get()).data()
}

export async function getProjectDataResult(projectId) {
    const snapshot = await db.doc(`/projects/${projectId}`).get()
    const project = snapshot.data()

    if (!project) {
        try {
            const directSnapshot = await readDocumentDirectlyFromServer(`projects/${projectId}`)
            if (directSnapshot.exists) {
                console.warn(
                    `[InitialLoad] The realtime Firestore client reported project ${projectId} as missing, ` +
                        'but a direct server read found it. Using the server document and reconnecting the streams.'
                )
                await restartFirestoreNetwork('recover a project omitted during initial load')
                return {
                    project: mapProjectData(projectId, directSnapshot.data),
                    missingFromCache: false,
                }
            }
            return { project: null, missingFromCache: false }
        } catch (error) {
            // A failed independent read cannot confirm absence. Keep this retryable and never let
            // it become a stale-project cleanup candidate.
            console.warn(
                `[InitialLoad] Could not verify missing project ${projectId} with a direct server read:`,
                error
            )
            return { project: null, missingFromCache: true }
        }
    }

    return {
        project: project ? mapProjectData(projectId, project) : null,
        // "missing" answered by the local cache while the backend is unreachable — the doc may
        // exist on the server, so callers must treat it as a failed read, not a deleted doc.
        missingFromCache: isTransientMissingDocSnapshot(snapshot),
    }
}

export async function getProjectData(projectId) {
    const { project } = await getProjectDataResult(projectId)
    return project
}

export function watchBacklinksCount(projectId, linkedParentObject, callback, watcherKey) {
    const { idsField, id: objectId } = linkedParentObject
    const { loggedUser } = store.getState()
    const allowUserIds = loggedUser.isAnonymous ? [FEED_PUBLIC_FOR_ALL] : [FEED_PUBLIC_FOR_ALL, loggedUser.uid]
    const accessReaderId = allowUserIds[allowUserIds.length - 1]
    const backlinkField = getBacklinkIdsVisibleToField(accessReaderId)
    const hasAccess = data => {
        const isPublicFor = Array.isArray(data?.isPublicFor) ? data.isPublicFor : []
        return allowUserIds.some(userId => isPublicFor.includes(userId))
    }

    // One query per project and collection for every object on screen; see backlinksCountRegistry.
    const unsubscribe = subscribeBacklinksCount(projectId, buildBacklinkToken(idsField, objectId), callback, {
        readerKey: String(accessReaderId),
        readerField: {
            read: data => {
                const tokens = data?.backlinkIdsVisibleTo?.[String(accessReaderId)]
                return Array.isArray(tokens) ? tokens : []
            },
        },
        acceptTask: data => data.parentId === null && hasAccess(data),
        acceptNote: data => hasAccess(data),
        mapAlone: (collection, doc) =>
            collection === 'tasks' ? mapTaskData(doc.id, doc.data()) : mapNoteData(doc.id, doc.data()),
        subscribe: (collection, tokens, onDocs, onError) =>
            db
                .collection(collection === 'tasks' ? `items/${projectId}/tasks` : `noteItems/${projectId}/notes`)
                .where(backlinkField, 'array-contains-any', tokens)
                .onSnapshot(snapshot => onDocs(snapshot.docs), onError),
        onError: (collection, error) =>
            handleOptionalSnapshotError(
                collection === 'tasks' ? 'goal task backlinks' : 'goal note backlinks',
                error,
                () => {}
            ),
    })

    // Keep the existing watcher-key contract: unwatchBacklinksCount(objectId, watcherKey).
    const key = watcherKey || objectId
    if (backlinksCounterUnsub[key]) unwatchBacklinksCount(objectId, watcherKey)
    backlinksCounterUnsub[key] = { tasks: unsubscribe, notes: null }
}

export function unwatchBacklinksCount(objectId, watcherKey) {
    if (backlinksCounterUnsub[watcherKey || objectId]) {
        backlinksCounterUnsub[watcherKey || objectId]['tasks']
            ? backlinksCounterUnsub[watcherKey || objectId]['tasks']()
            : null
        backlinksCounterUnsub[watcherKey || objectId]['notes']
            ? backlinksCounterUnsub[watcherKey || objectId]['notes']()
            : null
        delete backlinksCounterUnsub[watcherKey || objectId]
    }
}

export function watchLinkedTasks(projectId, linkedParentObject, callback) {
    const backlinkField = getBacklinkIdsVisibleToField(getLoggedUserAccessReaderId())
    const backlinkToken = buildBacklinkToken(linkedParentObject.idsField, linkedParentObject.id)
    const unsub = subscribeWithLoading(
        'backlink_tasks',
        (next, error) =>
            db
                .collection(`items/${projectId}/tasks`)
                .where(backlinkField, 'array-contains', backlinkToken)
                .onSnapshot(next, error),
        snapshot => {
            callback(snapshot.docs.filter(doc => doc.data().parentId === null))
        }
    )
    linkedTasksUnsub = unsub
}

export function unwatchLinkedTasks() {
    linkedTasksUnsub()
    linkedTasksUnsub = () => {}
}

export function watchProject(projectId, callback, watcherKey) {
    globalWatcherUnsub[watcherKey] = db.doc(`projects/${projectId}`).onSnapshot(doc => {
        // A cache-served "missing" only means the backend is unreachable — the project may exist
        // on the server, so never report it as gone (a real deletion arrives server-confirmed).
        if (isTransientMissingDocSnapshot(doc)) return
        const data = doc.data()
        const project = data ? mapProjectData(projectId, doc.data()) : null
        callback(project)
    })
}

export async function setProjectDescription(projectId, newDescription, project, oldDescription) {
    const batch = new BatchWrapper(db)
    await createProjectDescriptionChangedFeed(projectId, project, newDescription, oldDescription, batch)
    const followProjectData = {
        followObjectsType: FOLLOWER_PROJECTS_TYPE,
        followObjectId: projectId,
        followObject: project,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followProjectData, batch)
    batch.update(db.doc(`projects/${projectId}`), { description: newDescription })
    return batch.commit()
}

export async function createDefaultProject(user) {
    const project = ProjectHelper.getNewDefaultProject()
    project.name = 'Private life'
    project.creatorId = user.uid
    project.userIds = [user.uid]
    await uploadNewProject(project, user, [user.uid], true, false)

    const workProject = ProjectHelper.getNewDefaultProject()
    workProject.name = 'Work'
    workProject.creatorId = user.uid
    workProject.userIds = [user.uid]
    await uploadNewProject(workProject, user, [user.uid], false, false)
}

/** The initialised app's API key: names Firebase Auth's persisted user record. */
export const getFirebaseApiKey = () => firebase.app().options.apiKey

export const reloadApp = () => {
    markAppReload('force-reload')
    URLTrigger.processUrl(NavigationService, '/projects/tasks/open')
    setTimeout(() => {
        reloadIntoLatestBundle()
    })
}

export const watchForceReload = async (userId, deleteOldData) => {
    if (deleteOldData) await db.doc(`userForceReloads/${userId}`).delete()
    db.doc(`userForceReloads/${userId}`).onSnapshot(doc => {
        // With IndexedDB persistence a stale `{reload: true}` doc can be served from
        // cache on boot (e.g. the session that was told to reload never got to delete
        // it). Reloading is only meaningful — and only safe against a reload loop —
        // when the server actually says so right now.
        if (doc.metadata && doc.metadata.fromCache) return
        const data = doc.data()
        if (data && data.reload) reloadApp()
    })
}

export const forceUsersToReloadApp = async (userIds, externalBatch, projectId) => {
    const batch = externalBatch ? externalBatch : new BatchWrapper(db)
    userIds.forEach(uid => {
        batch.set(db.doc(`userForceReloads/${uid}`), { reload: true, ...(projectId ? { projectId } : {}) })
    })
    if (!externalBatch) await batch.commit()
}

export async function removeProject(projectId) {
    unwatchProjectData(projectId)

    const { loggedUserProjectsMap, loggedUser } = store.getState()

    const project = loggedUserProjectsMap[projectId]

    const batch = new BatchWrapper(db)

    if (project.userIds) unlinkDeletedProjectFromMembers(projectId, batch, project.userIds)
    await unlinkDeletedProjectFromInvitedUsers(projectId, batch)

    if (project.parentTemplateId) {
        batch.update(db.doc(`projects/${project.parentTemplateId}`), {
            guideProjectIds: firebase.firestore.FieldValue.arrayRemove(projectId),
        })
    }

    batch.delete(db.doc(`projects/${projectId}`))

    const promises = []
    project.userIds.forEach(userId => {
        const user = TasksHelper.getUserInProject(projectId, userId)
        promises.push(updateDefaultProjectIfNeeded(projectId, user))
    })
    await Promise.all(promises)

    URLTrigger.processUrl(NavigationService, '/projects/tasks/open')

    const userIdsToReload = project.userIds.filter(userId => userId !== loggedUser.uid)
    forceUsersToReloadApp(userIdsToReload, batch, projectId)
    await batch.commit()
    setTimeout(() => {
        window.location.reload()
    })
}

export async function unlinkDeletedProjectFromMembers(projectId, batch, userIds) {
    for (let i = 0; i < userIds.length; i++) {
        const uid = userIds[i]

        let updateData = {
            projectIds: firebase.firestore.FieldValue.arrayRemove(projectId),
            archivedProjectIds: firebase.firestore.FieldValue.arrayRemove(projectId),
            templateProjectIds: firebase.firestore.FieldValue.arrayRemove(projectId),
            guideProjectIds: firebase.firestore.FieldValue.arrayRemove(projectId),
            copyProjectIds: firebase.firestore.FieldValue.arrayRemove(projectId),
            invitedProjectIds: firebase.firestore.FieldValue.arrayRemove(projectId),
            [`workflow.${projectId}`]: firebase.firestore.FieldValue.delete(),
            [`workstreams.${projectId}`]: firebase.firestore.FieldValue.delete(),
            [`lastVisitBoard.${projectId}`]: firebase.firestore.FieldValue.delete(),
            [`lastVisitBoardInGoals.${projectId}`]: firebase.firestore.FieldValue.delete(),
            [`quotaWarnings.${projectId}`]: firebase.firestore.FieldValue.delete(),
            [`statisticsSelectedUsersIds.${projectId}`]: firebase.firestore.FieldValue.delete(),
            [`apisConnected.${projectId}`]: firebase.firestore.FieldValue.delete(),
            [`unlockedKeysByGuides.${projectId}`]: firebase.firestore.FieldValue.delete(),
            [`commentsData.${projectId}`]: firebase.firestore.FieldValue.delete(),
            [`lastAssistantCommentData.${projectId}`]: firebase.firestore.FieldValue.delete(),
            projectMembershipMutation: {
                projectId,
                action: 'delete-project',
                actorId: store.getState().loggedUser.uid,
                updatedAt: Date.now(),
            },
        }

        const user = TasksHelper.getUserInProject(projectId, uid)
        if (user?.lastAssistantCommentData[ASSISTANT_LAST_COMMENT_ALL_PROJECTS_KEY]?.projectId === projectId) {
            updateData = {
                ...updateData,
                [`lastAssistantCommentData.${ASSISTANT_LAST_COMMENT_ALL_PROJECTS_KEY}`]:
                    firebase.firestore.FieldValue.delete(),
            }
        }
        batch.update(db.doc(`users/${uid}`), updateData)
    }
}

export async function unlinkDeletedProjectFromInvitedUsers(projectId, batch) {
    const userDocs = await getUsersInvitedToProject(projectId, true)

    userDocs.forEach(doc => {
        removeUserInvitationToProject(projectId, doc.id, batch)
    })
}

export async function createMentionTasksAfterSetTaskPublic(projectId, task, isPrivate, isPublicFor) {
    if (!isPrivate || !isEqual(task.isPublicFor, isPublicFor)) {
        let newMentions = []
        const mentionedUserIds = TasksHelper.getMentionIdsFromTitle(task.extendedName)

        if (!isPrivate) {
            // mentions after put task public again
            newMentions = mentionedUserIds.filter(userId => !isPublicFor.includes(userId))
        } else if (!isEqual(task.isPublicFor, isPublicFor)) {
            // mentions after add some users to isPublicFor
            newMentions = mentionedUserIds.filter(
                userId => !task.isPublicFor.includes(userId) && isPublicFor.includes(userId)
            )
        }

        if (newMentions.length > 0) {
            createGenericTaskWhenMention(projectId, task.id, newMentions, GENERIC_TASK_TYPE, 'tasks', task.assistantId)
        }
    }
}

async function setFollowersByMentions(projectId, mentionedUserIds, followData, batch) {
    const { loggedUser, projectUsers } = store.getState()

    if (mentionedUserIds) {
        // Not loaded yet right after the app started; without this the whole feed entry would be lost.
        for (const user of projectUsers[projectId] || []) {
            if (mentionedUserIds.includes(user.uid) && user.uid !== loggedUser.uid) {
                followData.feedCreator = user
                await tryAddFollower(projectId, followData, batch)
            }
        }
    }
}

export async function feedsChainInStopObservingTask(
    projectId,
    task,
    userIdStopingObserving,
    assigneeEstimation,
    updateEstimation
) {
    const { loggedUser } = store.getState()

    const feedBatch = new BatchWrapper(db)
    if (updateEstimation) {
        await createTaskAssigneeEstimationChangedFeed(
            projectId,
            task.id,
            task.estimations[OPEN_STEP],
            assigneeEstimation,
            feedBatch
        )
    }

    if (userIdStopingObserving) {
        const observersIds = task.observersIds.filter(observerId => observerId !== userIdStopingObserving)
        await registerTaskObservedFeeds(projectId, { ...task, observersIds }, task, feedBatch)
    }

    const followTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: task.id,
        followObject: task,
        feedCreator: loggedUser,
    }
    await tryAddFollower(projectId, followTaskData, feedBatch)
    feedBatch.commit()
}

export const updateTaskFeedsChain = async (
    projectId,
    task,
    oldTask,
    oldAssignee,
    comment,
    commentMentions,
    taskId,
    newAssignee,
    isObservedTask
) => {
    const { loggedUser, currentUser } = store.getState()
    const batch = new BatchWrapper(db)

    const privacyWasUpdated = task.isPrivate !== oldTask.isPrivate || !isEqual(task.isPublicFor, oldTask.isPublicFor)

    const mentionedUserIds = getMentionedUsersIdsWhenEditText(task.extendedName, oldTask.extendedName)
    insertFollowersUserToFeedChain(
        mentionedUserIds,
        commentMentions,
        [task.userId !== oldTask.userId && task.userId !== loggedUser.uid ? task.userId : ''],
        taskId,
        batch
    )

    await registerTaskObservedFeeds(projectId, task, oldTask, batch)

    if (privacyWasUpdated) {
        await createTaskPrivacyChangedFeed(projectId, taskId, task.isPrivate, task.isPublicFor, batch)
        createMentionTasksAfterSetTaskPublic(projectId, oldTask, task.isPrivate, task.isPublicFor)
    }

    if (task.extendedName !== oldTask.extendedName) {
        await createTaskNameChangedFeed(projectId, task, oldTask.extendedName, task.extendedName, taskId, batch)
        createGenericTaskWhenMentionInTitleEdition(
            projectId,
            taskId,
            task.extendedName,
            oldTask.extendedName,
            GENERIC_TASK_TYPE,
            'tasks',
            task.assistantId
        )
    }

    if (comment) {
        createObjectMessage(projectId, taskId, comment, 'tasks', STAYWARD_COMMENT, null, null)
    }

    if (task.hasStar !== oldTask.hasStar) {
        await createTaskHighlightedChangedFeed(projectId, task, taskId, task.hasStar, batch)
    }

    if (normalizeTaskPriority(task.priority) !== normalizeTaskPriority(oldTask.priority)) {
        await createTaskPriorityChangedFeed(projectId, task, taskId, oldTask.priority, task.priority, batch)
    }

    if (task.recurrence !== oldTask.recurrence) {
        await createTaskRecurrenceChangedFeed(projectId, task, taskId, oldTask.recurrence, task.recurrence, batch)
    }

    const stepId = task.stepHistory[task.stepHistory.length - 1]
    if (stepId === OPEN_STEP) {
        if (task.estimations[OPEN_STEP] !== oldTask.estimations[OPEN_STEP]) {
            await createTaskAssigneeEstimationChangedFeed(
                projectId,
                taskId,
                oldTask.estimations[OPEN_STEP],
                task.estimations[OPEN_STEP],
                batch
            )
        }
    } else {
        const oldEstimation = oldTask.estimations[stepId] ? oldTask.estimations[stepId] : 0
        const newEstimation = task.estimations[stepId] ? task.estimations[stepId] : 0

        if (newEstimation !== oldEstimation) {
            await createTaskReviewerEstimationChangedFeed(
                projectId,
                task,
                taskId,
                oldEstimation,
                newEstimation,
                stepId,
                batch
            )
        }
    }

    if (isObservedTask) {
        const observerOldEstimation = oldTask.estimationsByObserverIds[currentUser.uid] || 0
        const observerNewEstimation = task.estimationsByObserverIds[currentUser.uid] || 0

        const updatedEstimationInObservedTask = observerNewEstimation !== observerOldEstimation

        if (updatedEstimationInObservedTask) {
            await createTaskObserverEstimationChangedFeed(
                projectId,
                taskId,
                observerOldEstimation,
                observerNewEstimation,
                batch
            )
        }
    }

    if (task.userId !== oldTask.userId) {
        if (
            task.userId !== loggedUser.uid &&
            !isWorkstream(newAssignee.uid) &&
            !mentionedUserIds.includes(newAssignee.uid)
        ) {
            const followTaskData = {
                followObjectsType: FOLLOWER_TASKS_TYPE,
                followObjectId: taskId,
                followObject: task,
                feedCreator: newAssignee,
            }
            await tryAddFollower(projectId, followTaskData, batch)
        }
        await createTaskAssigneeChangedFeed(projectId, task, newAssignee, oldAssignee, taskId, batch)
    }

    const updatedDueDate = task.dueDate !== oldTask.dueDate
    const updatedDueDateInObservedTask =
        isObservedTask && task.dueDateByObserversIds[currentUser.uid] !== oldTask.dueDateByObserversIds[currentUser.uid]

    if (updatedDueDate || updatedDueDateInObservedTask) {
        await createTaskDueDateChangedFeed(
            projectId,
            task,
            isObservedTask ? task.dueDateByObserversIds[currentUser.uid] : task.dueDate,
            isObservedTask ? oldTask.dueDateByObserversIds[currentUser.uid] : oldTask.dueDate,
            taskId,
            batch,
            null,
            isObservedTask
                ? task.dueDateByObserversIds[currentUser.uid] === Number.MAX_SAFE_INTEGER
                : task.dueDate === Number.MAX_SAFE_INTEGER,
            isObservedTask
                ? oldTask.dueDateByObserversIds[currentUser.uid] === Number.MAX_SAFE_INTEGER
                : oldTask.dueDate === Number.MAX_SAFE_INTEGER,
            isObservedTask
        )
    }

    if (task.parentGoalId !== oldTask.parentGoalId) {
        await createTaskParentGoalChangedFeed(
            projectId,
            task,
            task.parentGoalId,
            oldTask.parentGoalId,
            taskId,
            true,
            batch
        )
    }

    await processFollowersWhenEditTexts(projectId, FOLLOWER_TASKS_TYPE, taskId, task, mentionedUserIds, true, batch)
    batch.commit()
}

export function logDoneTasks(taskOwnerUid, effectingUserUid, isInWorkflow) {
    logEvent('done_task', { taskOwnerUid, effectingUserUid, isInWorkflow })
}

const getAllTasksFromGoalInBoardInTodayOrOverdue = async (projectId, goalId, userId) => {
    const { loggedUser } = store.getState()
    const endOfDay = moment().endOf('day').valueOf()
    const tasksDocs = (
        await db
            .collection(`items/${projectId}/tasks`)
            .where('parentGoalId', '==', goalId)
            .where('done', '==', false)
            .where('completed', '==', null)
            .where('isSubtask', '==', false)
            .where('currentReviewerId', '==', userId)
            .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
            .where('dueDate', '<=', endOfDay)
            .get()
    ).docs
    const tasks = []
    tasksDocs.forEach(doc => {
        tasks.push(mapTaskData(doc.id, doc.data()))
    })
    return tasks
}

export const moveToTomorrowGoalReminderDateIfThereAreNotMoreTasks = async (projectId, task) => {
    const { dueDate, userId, parentGoalId } = task
    const endOfDay = moment().endOf('day').valueOf()
    const taskType = getTaskTypeIndex(task, false, false)
    // AT-3301: email tasks are main-list tasks again, so no extra bucket needs to count here.
    if (parentGoalId && dueDate <= endOfDay && taskType === MAIN_TASK_INDEX) {
        const promises = []
        promises.push(Backend.getGoalData(projectId, parentGoalId))
        promises.push(getAllTasksFromGoalInBoardInTodayOrOverdue(projectId, parentGoalId, userId))
        const [goal, tasks] = await Promise.all(promises)
        const tasksLeft = tasks.filter(t => t.id !== task.id)

        const { assigneesReminderDate, assigneesIds } = goal
        if (tasksLeft.length === 0 && assigneesIds.includes(userId) && assigneesReminderDate[userId] <= endOfDay) {
            const tomorrow = moment().add(1, 'day').valueOf()
            Backend.updateGoalAssigneeReminderDate(projectId, parentGoalId, userId, tomorrow)
        }
    }
}

export async function moveTasksinWorkflowFeedsChain(
    projectId,
    task,
    stepToMoveId,
    workflow,
    estimations,
    undoActionId
) {
    const { loggedUser } = store.getState()
    const followTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: task.id,
        followObject: task,
        feedCreator: loggedUser,
    }

    const batch = new BatchWrapper(db)
    if (undoActionId) batch.currentUndoActionId = undoActionId

    batch.feedChainFollowersIds = { [task.id]: [loggedUser.uid] }

    await tryAddFollower(projectId, followTaskData, batch)

    if (!task.done) {
        const currentStepId = task.stepHistory[task.stepHistory.length - 1]
        const oldEstimation = task.estimations[currentStepId] ? task.estimations[currentStepId] : 0
        const newEstimation = estimations[currentStepId] ? estimations[currentStepId] : 0
        if (oldEstimation !== newEstimation) {
            currentStepId === OPEN_STEP
                ? await createTaskAssigneeEstimationChangedFeed(projectId, task.id, oldEstimation, newEstimation, batch)
                : await createTaskReviewerEstimationChangedFeed(
                      projectId,
                      task.id,
                      oldEstimation,
                      newEstimation,
                      currentStepId,
                      batch
                  )
        }
    }

    if (stepToMoveId === OPEN_STEP) {
        await createTaskUncheckedDoneFeed(projectId, task, task.id, batch, null)
    } else if (stepToMoveId === DONE_STEP) {
        await createTaskCheckedDoneFeed(projectId, task, task.id, batch, null)
    } else {
        await createTaskMovedInWorkflowFeed(projectId, task, task.id, workflow, stepToMoveId, batch, null)
    }

    await batch.commit()
}

export async function spentGold(userId, goldToReduce, context = {}) {
    return await runHttpsCallableFunction('deductGoldSecondGen', {
        gold: goldToReduce,
        source: context.source || 'unknown_spend',
        projectId: context.projectId,
        goalId: context.goalId,
        objectId: context.objectId,
        objectType: context.objectType,
        channel: context.channel,
        note: context.note,
    })
}

// Must stay identical to getRewardGoldAmount in functions/Gold/serverGoldRewards.js: the server pays
// exactly this amount for the same reward key, so the coins the animation shows are the coins paid.
export function getRewardGoldAmount(maxGold, rewardKey) {
    const normalizedMaxGold = Number(maxGold)
    if (!Number.isFinite(normalizedMaxGold) || normalizedMaxGold <= 0 || !rewardKey) return 0

    let hash = 0
    for (let i = 0; i < rewardKey.length; i++) {
        hash = (hash * 31 + rewardKey.charCodeAt(i)) % 2147483647
    }

    return (Math.abs(hash) % normalizedMaxGold) + 1
}

// Gold rewards are granted by the server from the task and comment triggers (AT-2978,
// functions/Gold/serverGoldRewards.js). The browser only plays the coin animation for the reward the
// server is about to pay; it no longer asks for anything.
export function showGoldRewardAnimation(userId, maxGold, checkBoxId, rewardKey) {
    const { loggedUser } = store.getState()
    if (userId !== loggedUser.uid || !checkBoxId) return

    const gold = getRewardGoldAmount(maxGold, rewardKey)
    const goldToShow = Math.min(gold, Number(loggedUser.dailyGold) || 0)
    if (goldToShow > 0) store.dispatch(setTriggerGoldAnimation(goldToShow, checkBoxId))
}

export async function updateStatistics(
    projectId,
    taskOwnerUid,
    estimation,
    subtract,
    onlyEstimation,
    completed,
    batch
) {
    // "estimation" comes in minutes
    const date = completed ? moment(completed) : moment()
    const slimDate = date.format('DDMMYYYY')
    const dayDate = parseInt(date.format('YYYYMMDD'))
    const timestamp = date.valueOf()

    let donePoints = 0
    if (estimation > ESTIMATION_16_HOURS) {
        donePoints = estimation / 60
    } else {
        donePoints = getEstimationRealValue(null, estimation, ESTIMATION_TYPE_POINTS)
    }

    const statistics = {
        doneTasks: firebase.firestore.FieldValue.increment(subtract ? -1 : 1),
        donePoints: firebase.firestore.FieldValue.increment(subtract ? -donePoints : donePoints),
        doneTime: firebase.firestore.FieldValue.increment(subtract ? -estimation : estimation),
        timestamp,
        day: dayDate,
    }

    if (onlyEstimation) {
        delete statistics.doneTasks
    }
    batch.set(db.doc(`statistics/${projectId}/${taskOwnerUid}/${slimDate}`), statistics, { merge: true })
}

export async function createSubtasksCopies(
    oldProjectId,
    newProjectId,
    taskId,
    parentTask,
    subtaskIds,
    extraData,
    resetDoneState
) {
    const newParentTask = { ...parentTask, id: taskId }

    let promises = subtaskIds.map(subtaskId => getTaskData(oldProjectId, subtaskId))
    const subtasks = await Promise.all(promises)

    promises = subtasks.map(subtask => {
        if (subtask) {
            delete subtask.id
            subtask.done = resetDoneState ? false : subtask.done
            subtask.created = newParentTask.created
            subtask.subtaskIds = []
            return uploadNewSubTask(
                newProjectId,
                newParentTask,
                extraData ? { ...subtask, ...extraData } : subtask,
                true
            )
        }
    })
    await Promise.all(promises)
}

export async function setTaskProjectFeedsChain(currentProject, newProject, task, oldAssignee, newAssignee) {
    const batchFeed = new BatchWrapper(db)

    await createTaskProjectChangedFeed(
        currentProject.id,
        task,
        task.id,
        'to',
        newProject.name,
        newProject.color,
        batchFeed
    )
    await createTaskProjectChangedFeed(
        newProject.id,
        task,
        task.id,
        'from',
        currentProject.name,
        currentProject.color,
        batchFeed
    )

    if (oldAssignee && newAssignee) {
        await createTaskAssigneeChangedFeed(newProject.id, task, newAssignee, oldAssignee, task.id, batchFeed)
    }

    const followCurrentTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: task.parentId ? task.parentId : task.id,
        followObject: task.parentId ? await getTaskData(currentProject.id, task.parentId) : task,
        feedCreator: store.getState().loggedUser,
    }
    const followNewTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: task.id,
        followObject: task,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(currentProject.id, followCurrentTaskData, batchFeed)
    await tryAddFollower(newProject.id, followNewTaskData, batchFeed)
    await awaitWriteAck(batchFeed.commit(), 'task project feed chain')
}

// The per-object "Updates" tab reads projectsInnerFeeds/{projectId}/{objectType}/{objectId}/feeds, which is
// project-scoped by path. When an object is moved to another project it keeps its id but lives under a new
// project path, so its activity history would otherwise become unreachable from the new project. This copies
// that history across (preserving user-authored fields such as isPublicFor/lastChangeDate) so the moved
// object's Updates tab keeps showing it. Server-owned access projections are deliberately omitted and
// rebuilt for the destination project. Mirrors moveChatOnMoveObjectFromProject for the feed side of a move.
export async function moveInnerFeedsOnMoveObjectFromProject(oldProjectId, newProjectId, objectType, objectId) {
    if (!oldProjectId || !newProjectId || !objectType || !objectId) return 0
    if (oldProjectId === newProjectId) return 0

    const feedsSnapshot = await db
        .collection(`projectsInnerFeeds/${oldProjectId}/${objectType}/${objectId}/feeds`)
        .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
        .get()

    if (feedsSnapshot.empty) return 0

    const batch = new BatchWrapper(db)
    feedsSnapshot.forEach(feedDoc => {
        batch.set(
            db.doc(`projectsInnerFeeds/${newProjectId}/${objectType}/${objectId}/feeds/${feedDoc.id}`),
            withoutServerAccessProjection(feedDoc.data()),
            // A task can be moved back to a project that still has the same historical
            // feed id. Merge preserves that destination document's server-owned access
            // projection until its trigger recalculates it; an overwrite would delete
            // the projection fields and is correctly rejected by strict rules.
            { merge: true }
        )
    })
    await awaitWriteAck(batch.commit(), 'moved object activity history')

    return feedsSnapshot.size
}

export async function setTaskParentGoalMultiple(tasks, goal) {
    const performanceTrace = startPerformanceTrace('bulk_task_update', {
        object_type: 'task',
        source: 'parent_goal',
        task_count: tasks.length,
    })
    const batch = new BatchWrapper(db)
    const goalId = goal ? goal.id : null
    const parentGoalIsPublicFor = goal ? goal.isPublicFor : null
    const lockKey = goal && goal.lockKey ? goal.lockKey : ''
    const promises = []
    for (let task of tasks) {
        promises.push(setTaskParentGoal(task.projectId, task.id, task, goal, batch))
        task.parentGoalId = goalId
        task.parentGoalIsPublicFor = parentGoalIsPublicFor
        task.lockKey = lockKey
    }
    await Promise.all(promises)
    performanceTrace.mark('task_data_prepared')
    store.dispatch(updateAllSelectedTasks(tasks))
    await batch.commit()
    performanceTrace.end('server_acked', { outcome: 'success' })
}

export const setTaskParentGoalFeedsChain = async (projectId, taskId, newParentGoalId, oldParentGoalId, task) => {
    const batch = new BatchWrapper(db)

    await createTaskParentGoalChangedFeed(projectId, task, newParentGoalId, oldParentGoalId, taskId, true, batch)
    const followTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: taskId,
        followObject: task,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followTaskData, batch)
    batch.commit()
}

export const setTaskDueDateFeedsChain = async (
    projectId,
    taskId,
    dueDate,
    task,
    isObservedTask,
    didResetPriority = false
) => {
    const { currentUser } = store.getState()
    const batch = new BatchWrapper(db)
    await createTaskDueDateChangedFeed(
        projectId,
        task,
        dueDate,
        isObservedTask ? task.dueDateByObserversIds[currentUser.uid] : task.dueDate,
        taskId,
        batch,
        null,
        false,
        isObservedTask
            ? task.dueDateByObserversIds[currentUser.uid] === Number.MAX_SAFE_INTEGER
            : task.dueDate === Number.MAX_SAFE_INTEGER,
        isObservedTask
    )
    if (didResetPriority && normalizeTaskPriority(task.priority) !== TASK_PRIORITY_NONE) {
        await createTaskPriorityChangedFeed(projectId, task, taskId, task.priority, TASK_PRIORITY_NONE, batch)
    }
    const followTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: taskId,
        followObject: task,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followTaskData, batch)
    batch.commit()
}

export const setTaskAlertFeedsChain = async (projectId, taskId, alertEnabled, alertTime, task) => {
    const batch = new BatchWrapper(db)
    await createTaskAlertChangedFeed(projectId, task, alertEnabled, alertTime, taskId, batch, null)
    const followTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: taskId,
        followObject: task,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followTaskData, batch)
    batch.commit()
}

export async function setTaskDueDateMultiple(tasks, dueDate) {
    return runWithLoading('bulk_due_date', async () => {
        const performanceTrace = startPerformanceTrace('bulk_task_update', {
            object_type: 'task',
            source: 'due_date',
            task_count: tasks.length,
            subtask_count: tasks.reduce((total, task) => total + (task.subtaskIds?.length || 0), 0),
        })
        const sortedTasks = [...tasks].sort((a, b) => a.sortIndex - b.sortIndex)
        const batch = new BatchWrapper(db)
        const promises = []
        for (let task of sortedTasks) {
            const newDueDate = dueDate ? dueDate : task.newDueDate
            promises.push(setTaskDueDate(task.projectId, task.id, newDueDate, task, task.isObservedTask, batch))
        }
        await Promise.all(promises)
        performanceTrace.mark('task_data_prepared')
        await batch.commit()
        performanceTrace.end('server_acked', { outcome: 'success' })
    })
}

export const setTaskToBacklogFeedsChain = async (projectId, taskId, task, isObservedTask, didResetPriority = false) => {
    const { currentUser } = store.getState()
    const batch = new BatchWrapper(db)
    await createTaskDueDateChangedFeed(
        projectId,
        task,
        isObservedTask ? task.dueDateByObserversIds[currentUser.uid] : task.dueDate,
        isObservedTask ? task.dueDateByObserversIds[currentUser.uid] : task.dueDate,
        taskId,
        batch,
        null,
        true,
        false,
        isObservedTask
    )
    if (didResetPriority && normalizeTaskPriority(task.priority) !== TASK_PRIORITY_NONE) {
        await createTaskPriorityChangedFeed(projectId, task, taskId, task.priority, TASK_PRIORITY_NONE, batch)
    }
    const followTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: taskId,
        followObject: task,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followTaskData, batch)
    batch.commit()
}

export async function setTaskToBacklogMultiple(tasks) {
    return runWithLoading('bulk_backlog', async () => {
        const performanceTrace = startPerformanceTrace('bulk_task_update', {
            object_type: 'task',
            source: 'backlog',
            task_count: tasks.length,
            subtask_count: tasks.reduce((total, task) => total + (task.subtaskIds?.length || 0), 0),
        })
        const batch = new BatchWrapper(db)
        const promises = []
        for (let task of tasks) {
            promises.push(setTaskToBacklog(task.projectId, task.id, task, task.isObservedTask, batch))
        }
        await Promise.all(promises)
        performanceTrace.mark('task_data_prepared')
        await batch.commit()
        performanceTrace.end('server_acked', { outcome: 'success' })
    })
}

/**
 * DEPRECATED at 07/05/2021
 * Remove after 2 Months [07/07/2021]
 * @param projectId
 * @param taskId
 * @param shared
 * @param task
 * @returns {Promise<void>}
 */

export async function removeNoteFromInnerTasks(projectId, noteId) {
    const tasks = await getNoteInnerTasks(projectId, noteId)
    const promises = []
    tasks.forEach(task => {
        promises.push(setTaskContainerNotesIds(projectId, task.id, noteId, 'remove', false))
    })
    await Promise.all(promises)
}

function addNoteToInnerTasks(projectId, noteId, tasksIds) {
    tasksIds.forEach(taskId => {
        setTaskContainerNotesIds(projectId, taskId, noteId, 'add', false)
    })
}

const getNoteDelta = noteData => {
    const ydoc = new Y.Doc()
    const update = new Uint8Array(noteData)

    if (update.length > 0) {
        Y.applyUpdate(ydoc, update)
    }

    const type = ydoc.getText('quill')
    const contentDelta = type.toDelta()
    ydoc.destroy()
    return contentDelta
}

async function updateInnerTasksWhenRestoreNote(projectId, noteId, restoredContent) {
    await removeNoteFromInnerTasks(projectId, noteId)
    const noteDelta = getNoteDelta(restoredContent)
    const tasksIds = []
    noteDelta.forEach(op => {
        const { insert } = op
        const { taskTagFormat } = insert
        if (taskTagFormat) {
            tasksIds.push(taskTagFormat.taskId)
        }
    })
    addNoteToInnerTasks(projectId, noteId, tasksIds)
}

async function getNoteInnerTasks(projectId, noteId) {
    const backlinkField = getBacklinkIdsVisibleToField(getLoggedUserAccessReaderId())
    const backlinkToken = buildBacklinkToken('containerNotesIds', noteId)
    const tasksDocs = (
        await db.collection(`items/${projectId}/tasks`).where(backlinkField, 'array-contains', backlinkToken).get()
    ).docs

    const tasks = []
    tasksDocs.forEach(doc => {
        tasks.push(mapTaskData(doc.id, doc.data()))
    })
    return tasks
}

export function watchNoteInnerTasks(projectId, noteId, watcherKey, callback) {
    const backlinkField = getBacklinkIdsVisibleToField(getLoggedUserAccessReaderId())
    const backlinkToken = buildBacklinkToken('containerNotesIds', noteId)
    globalWatcherUnsub[watcherKey] = db
        .collection(`/items/${projectId}/tasks`)
        .where(backlinkField, 'array-contains', backlinkToken)
        .onSnapshot(
            tasksDocs => {
                const tasks = {}
                tasksDocs.forEach(doc => {
                    const task = mapTaskData(doc.id, doc.data())
                    tasks[task.id] = task
                })
                callback(tasks)
            },
            error => handleOptionalSnapshotError('note inner tasks', error, () => callback({}))
        )
}

export async function setTaskContainerNotesIds(projectId, taskId, noteId, action, checkTaskExitenceWhenRemove) {
    if (action === 'add') {
        await db.doc(`items/${projectId}/tasks/${taskId}`).update({
            containerNotesIds: firebase.firestore.FieldValue.arrayUnion(noteId),
        })
    } else {
        if (checkTaskExitenceWhenRemove) {
            const task = (await db.doc(`items/${projectId}/tasks/${taskId}`).get()).data()
            if (task) {
                await db.doc(`items/${projectId}/tasks/${taskId}`).update({
                    containerNotesIds: firebase.firestore.FieldValue.arrayRemove(noteId),
                })
            }
        } else {
            await db.doc(`items/${projectId}/tasks/${taskId}`).update({
                containerNotesIds: firebase.firestore.FieldValue.arrayRemove(noteId),
            })
        }
    }
}

export async function getTasksByProject(projectId) {
    const tasksInProject = []
    const projectTasks = (await db.collection(`/items/${projectId}/tasks`).orderBy('created', 'asc').get()).docs

    for (let taskDoc of projectTasks) {
        tasksInProject.push(mapTaskData(taskDoc.id, taskDoc.data()))
    }

    return tasksInProject
}

export async function getSubTasksListDirectly(projectId, taskId) {
    const subtasksDocs = await db.collection(`/items/${projectId}/tasks`).where('parentId', '==', taskId).get()
    const subtasks = []
    subtasksDocs.forEach(subtaskDoc => {
        subtasks.push(mapTaskData(subtaskDoc.id, subtaskDoc.data()))
    })
    return subtasks
}

export function watchGoalLinkedTasks(projectId, goalId, callback, watcherKey) {
    const loggedUserId = store.getState().loggedUser.uid
    globalWatcherUnsub[watcherKey] = subscribeWithLoading(
        'goal_linked_tasks',
        (next, error) =>
            db
                .collection(`/items/${projectId}/tasks`)
                .where('parentGoalId', '==', goalId)
                .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
                .orderBy('created', 'desc')
                .onSnapshot(next, error),
        snapshot => {
            const tasks = []
            for (let doc of snapshot.docs) {
                tasks.push(mapTaskData(doc.id, doc.data()))
            }

            callback(tasks)
        }
    )
}

export function watchGoalLinkedOpenTasksAmount(projectId, goalId, callback, watcherKey) {
    const loggedUserId = store.getState().loggedUser.uid
    globalWatcherUnsub[watcherKey] = db
        .collection(`/items/${projectId}/tasks`)
        .where('parentGoalId', '==', goalId)
        .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
        .where('completed', '==', null)
        .where('isSubtask', '==', false)
        .onSnapshot(
            snapshot => {
                callback(snapshot.docs.length)
            },
            error => handleOptionalSnapshotError('goal open task count', error, () => callback(0))
        )
}

export function watchSubtasksList(projectId, taskId, callback) {
    const loggedUserId = store.getState().loggedUser.uid
    watchSubtaskList[taskId] = subscribeWithLoading(
        'subtasks',
        (next, error) =>
            db
                .collection(`/items/${projectId}/tasks`)
                .where('parentId', '==', taskId)
                .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
                .orderBy('sortIndex', 'desc')
                .onSnapshot(next, error),
        snapshot => {
            const subTasksList = []
            for (let doc of snapshot.docs) {
                subTasksList.push(mapTaskData(doc.id, doc.data()))
            }

            callback(subTasksList)
        }
    )
}

export function unwatchSubtasksList(taskId) {
    if (watchSubtaskList[taskId]) {
        watchSubtaskList[taskId]()
        delete watchSubtaskList[taskId]
    }
}

export async function onSingleTaskChange(projectId, taskId, callback) {
    const unsub = db.doc(`/items/${projectId}/tasks/${taskId}`).onSnapshot(snapshot => {
        let task = null
        if (snapshot.data() !== undefined) {
            task = mapTaskData(snapshot.id, snapshot.data())
        }
        callback(task)
    })

    singleTaskUnsub = unsub
}

export async function offOnSingleTaskChange() {
    singleTaskUnsub()
}

export async function getTaskData(projectId, taskId) {
    const task = (await db.doc(`/items/${projectId}/tasks/${taskId}`).get()).data()
    return task ? mapTaskData(taskId, task) : null
}

export function watchUserData(userId, isLoggedUser, callback, watcherKey, onError) {
    globalWatcherUnsub[watcherKey] = db.doc(`users/${userId}`).onSnapshot(
        doc => {
            const user = doc.exists ? mapUserData(userId, doc.data(), isLoggedUser) : null
            if (user || !doc.metadata.fromCache) callback(user)
        },
        error => {
            if (onError) {
                onError(error)
                return
            }
            console.error(`[UserData] Listener failed for /users/${userId}:`, error)
        }
    )
}

export async function getNote(projectId, noteId) {
    const note = (await db.doc(`noteItems/${projectId}/notes/${noteId}`).get()).data()
    return note ? mapNoteData(noteId, note) : null
}

export async function createUploadNewUserFeeds(user, uid, newProjectId, newProject, taskId, firstTask) {
    const feedBatch = new BatchWrapper(db)
    const feedCreator = { ...user, uid }
    const followProjectData = {
        followObjectsType: FOLLOWER_PROJECTS_TYPE,
        followObjectId: newProjectId,
        followObject: newProject,
        feedCreator,
    }
    const followTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: taskId,
        followObject: firstTask,
        feedCreator,
    }
    const followUserData = {
        followObjectsType: FOLLOWER_USERS_TYPE,
        followObjectId: uid,
        followObject: feedCreator,
        feedCreator,
    }
    await createProjectCreatedFeed(newProjectId, newProject, feedBatch, feedCreator, null)
    await addFollower(newProjectId, followProjectData, feedBatch)
    await createUserJoinedFeed(newProjectId, feedBatch, feedCreator)
    await addFollower(newProjectId, followUserData, feedBatch)
    await createTaskCreatedFeed(newProjectId, firstTask, taskId, feedBatch, feedCreator)
    await addFollower(newProjectId, followTaskData, feedBatch)
    await feedBatch.commit()
}

export const addWorkflowStepFeedChain = async (projectId, reviewerUid, userId, description) => {
    await createWorkflowStepFeed(projectId, reviewerUid, userId, description, FEED_USER_WORKFLOW_ADDED)
    const followUserData = {
        followObjectsType: FOLLOWER_USERS_TYPE,
        followObjectId: userId,
        followObject: TasksHelper.getUserInProject(projectId, userId),
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followUserData)
}

export const updateRemovedWorkflowStepTaks = (projectId, tasks, steps, stepId, parentTasksIndices, batch) => {
    for (let taskDoc of tasks) {
        const task = mapTaskData(taskDoc.id, taskDoc.data())

        if (task.userIds.length > 1) {
            const deleteIndex = task.stepHistory.findIndex(sid => sid === stepId)

            if (deleteIndex > -1) {
                task.userIds.splice(deleteIndex, 1)

                if (task.subtaskIds && task.subtaskIds.length > 0) {
                    parentTasksIndices[taskDoc.id] = deleteIndex
                }

                batch.update(db.doc(`items/${projectId}/tasks/${taskDoc.id}`), {
                    stepHistory: firebase.firestore.FieldValue.arrayRemove(stepId),
                    userIds: task.userIds,
                    currentReviewerId: task.userIds[task.userIds.length - 1],
                    // The rules let only its payer change an assistant workflow task's step.
                    ...buildWorkflowPayerStamp(task),
                    [`estimations.${stepId}`]: firebase.firestore.FieldValue.delete(),
                })

                if (task.stepHistory[task.stepHistory.length - 1] === stepId) {
                    let nextStepId = ''
                    let nextReviewerUid = ''
                    for (let i = 0; i < steps.length - 1; ++i) {
                        if (stepId === steps[i].id) {
                            nextStepId = steps[i + 1].id
                            nextReviewerUid = steps[i + 1].reviewerUid
                            break
                        }
                    }
                    if (nextStepId.length > 0) {
                        batch.update(db.doc(`items/${projectId}/tasks/${taskDoc.id}`), {
                            stepHistory: firebase.firestore.FieldValue.arrayUnion(nextStepId),
                            userIds: [...task.userIds, nextReviewerUid],
                            currentReviewerId: nextReviewerUid,
                        })
                    } else {
                        setTaskStatus(projectId, taskDoc.id, true, task.userId, task, '', false, null, null)
                        // This batch commits after setTaskStatus, so it must not hand the done task back.
                        batch.update(db.doc(`items/${projectId}/tasks/${taskDoc.id}`), {
                            currentReviewerId: DONE_STEP,
                        })
                    }
                }
            }
        }
    }

    return batch
}

export const updateRemovedWorkflowStepSubtaks = (projectId, tasks, steps, stepId, parentTasksIndices, batch) => {
    for (let taskDoc of tasks) {
        const task = mapTaskData(taskDoc.id, taskDoc.data())

        if (task.userIds.length > 1) {
            const deleteIndex = parentTasksIndices[task.parentId]
            if (deleteIndex > -1) {
                const isLastStep = deleteIndex === task.userIds.length - 1
                task.userIds.splice(deleteIndex, 1)

                batch.update(db.doc(`items/${projectId}/tasks/${taskDoc.id}`), {
                    userIds: task.userIds,
                    currentReviewerId: task.userIds[task.userIds.length - 1],
                })

                if (isLastStep) {
                    let nextStepId = ''
                    let nextReviewerUid = ''
                    for (let i = 0; i < steps.length - 1; ++i) {
                        if (stepId === steps[i].id) {
                            nextStepId = steps[i + 1].id
                            nextReviewerUid = steps[i + 1].reviewerUid
                            break
                        }
                    }
                    if (nextStepId.length > 0) {
                        batch.update(db.doc(`items/${projectId}/tasks/${taskDoc.id}`), {
                            userIds: [...task.userIds, nextReviewerUid],
                            currentReviewerId: nextReviewerUid,
                        })
                    } else {
                        batch.update(db.doc(`items/${projectId}/tasks/${taskDoc.id}`), {
                            currentReviewerId: DONE_STEP,
                        })
                    }
                }
            }
        }
    }

    return batch
}

export const removeWorkflowStepFeedChain = async (projectId, steps, userId, stepId) => {
    const feed = steps.find(item => item.id === stepId)
    await createWorkflowStepFeed(projectId, feed.reviewerUid, userId, feed.description, FEED_USER_WORKFLOW_REMOVE)
    const followUserData = {
        followObjectsType: FOLLOWER_USERS_TYPE,
        followObjectId: userId,
        followObject: TasksHelper.getUserInProject(projectId, userId),
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followUserData)
}

export async function onUserWorkflowChange(uid, callback) {
    if (userWorkflowUnsub) {
        userWorkflowUnsub()
    }
    const unsub = db.doc(`/users/${uid}`).onSnapshot(snapshot => {
        const workflow = snapshot.data().workflow
        callback(workflow)
    })

    userWorkflowUnsub = unsub
}

export async function offOnUserWorkflowChange() {
    userWorkflowUnsub()
}

export async function offOnUserChange() {
    userChangeUnsub()
}

export async function setFutureEstimationsMultiple(tasks, estimation) {
    const performanceTrace = startPerformanceTrace('bulk_task_update', {
        object_type: 'task',
        source: 'estimation',
        task_count: tasks.length,
    })
    const taskBatch = new BatchWrapper(db)

    for (const task of tasks) {
        const isInOpen = task.userIds.length === 1 && !task.inDone

        if (isInOpen && !task.calendarData)
            taskBatch.update(db.doc(`/items/${task.projectId}/tasks/${task.id}`), {
                [`estimations.${OPEN_STEP}`]: estimation,
            })
    }
    taskBatch.commit()
    performanceTrace.mark('task_writes_queued')

    const batch = new BatchWrapper(db)
    for (const task of tasks) {
        const oldEstimation = task.estimations[OPEN_STEP] || 0
        if (oldEstimation !== estimation) {
            await createTaskAssigneeEstimationChangedFeed(task.projectId, task.id, oldEstimation, estimation, batch)
            const followTaskData = {
                followObjectsType: FOLLOWER_TASKS_TYPE,
                followObjectId: task.id,
                followObject: task,
                feedCreator: store.getState().loggedUser,
            }
            await tryAddFollower(task.projectId, followTaskData, batch)
        }
    }
    batch.commit()
    performanceTrace.end('client_complete', { outcome: 'success' })
}

export function addUniqueInstanceTypeToArray(array, element) {
    if (element && !array.includes(element)) {
        array.push(element)
    }
}

export async function creatTaskFeedChain(projectId, taskId, task) {
    const { loggedUser: feedCreator } = store.getState()
    const assignee =
        feedCreator.uid === task.userId
            ? feedCreator
            : TasksHelper.getUserInProject(projectId, task.userId) ||
              TasksHelper.getContactInProject(projectId, task.userId) ||
              getWorkstreamInProject(projectId, task.userId) ||
              getAssistant(task.userId) ||
              feedCreator

    const batch = new BatchWrapper(db)

    const fullText = task.extendedName + ' ' + task.description
    const mentionedUserIds = getMentionedUsersIdsWhenEditText(fullText, '')
    insertFollowersUserToFeedChain(mentionedUserIds, [], [task.userId], taskId, batch)

    if (feedCreator.uid === task.userId) {
        await createTaskCreatedFeed(projectId, task, taskId, batch, feedCreator)
    } else {
        await createTaskToAnotherUserFeed(projectId, task, taskId, assignee, batch, feedCreator)
    }

    await registerTaskObservedFeeds(projectId, { ...task, id: taskId }, null, batch)

    if (task.isPrivate) {
        await createTaskPrivacyChangedFeed(projectId, taskId, task.isPrivate, task.isPublicFor, batch, feedCreator)
    }

    if (task.description.trim()) {
        await createTaskDescriptionChangedFeed(projectId, task, '', task.description, taskId, batch)
    }

    const todayDate = Date.now()
    if (todayDate < task.dueDate) {
        await createTaskDueDateChangedFeed(
            projectId,
            task,
            task.dueDate,
            todayDate,
            taskId,
            batch,
            feedCreator,
            task.dueDate === Number.MAX_SAFE_INTEGER,
            false,
            false
        )
    }

    if (task.parentGoalId) {
        await createTaskParentGoalChangedFeed(projectId, task, task.parentGoalId, null, taskId, false, batch)
    }

    if (task.hasStar.toLowerCase() !== '#ffffff') {
        await createTaskHighlightedChangedFeed(projectId, task, taskId, task.hasStar, batch, feedCreator)
    }

    if (task.recurrence !== RECURRENCE_NEVER) {
        await createTaskRecurrenceChangedFeed(projectId, task, taskId, RECURRENCE_NEVER, task.recurrence, batch)
    }

    if (task.estimations[OPEN_STEP] !== 0) {
        await createTaskAssigneeEstimationChangedFeed(
            projectId,
            taskId,
            0,
            task.estimations[OPEN_STEP],
            batch,
            feedCreator
        )
    }

    const isUser = !!assignee.lastLogin
    if (isUser && feedCreator.uid !== task.userId && !mentionedUserIds.includes(task.userId)) {
        const followTaskAssigneeData = {
            followObjectsType: FOLLOWER_TASKS_TYPE,
            followObjectId: taskId,
            followObject: task,
            feedCreator: assignee,
        }
        await addFollower(projectId, followTaskAssigneeData, batch)
    }

    await processFollowersWhenEditTexts(projectId, FOLLOWER_TASKS_TYPE, taskId, task, mentionedUserIds, true, batch)
    batch.commit()
}

export async function registerTaskObservedFeeds(projectId, task, oldTask, batch) {
    const { observers, unObservers } = getObserversAndUnobserversLists(task.observersIds, oldTask?.observersIds || [])

    for (let observerId of observers) {
        await createTaskObservedFeed(projectId, task.id, observerId, batch)
    }
    for (let unObserverId of unObservers) {
        await createTaskUnObservedFeed(projectId, task.id, unObserverId, batch)
    }
}

function getObserversAndUnobserversLists(observers, oldObservers) {
    const newObservers = difference(observers, oldObservers)
    const newUnObservers = difference(oldObservers, observers)

    return { observers: newObservers, unObservers: newUnObservers }
}

export function createGenericTaskWhenMentionInTitleEdition(
    projectId,
    objectId,
    extendedName,
    extendedOldName,
    genericType,
    parentType,
    assistantId
) {
    const newMentionedUserIds = TasksHelper.getMentionIdsFromTitle(extendedName)
    const oldMentionedUserIds = TasksHelper.getMentionIdsFromTitle(extendedOldName)
    const mentionedUserIds = newMentionedUserIds.filter(uid => !oldMentionedUserIds.includes(uid))
    createGenericTaskWhenMention(projectId, objectId, mentionedUserIds, genericType, parentType, assistantId)
}

export async function processFollowersWhenEditTexts(
    projectId,
    followObjectsType,
    followObjectId,
    followObject,
    followersUsersIds,
    needFollowCreator,
    externalBatch
) {
    const batch = externalBatch ? externalBatch : new BatchWrapper(db)
    const followData = {
        followObjectsType,
        followObjectId,
        followObject,
        feedCreator: store.getState().loggedUser,
    }
    if (needFollowCreator) {
        await tryAddFollower(projectId, followData, batch)
    }
    const promises = [setFollowersByMentions(projectId, followersUsersIds, followData, batch)]
    await Promise.all(promises)
    if (!externalBatch) {
        batch.commit()
    }
}

export async function uploadNewSubTaskFeedsChain(projectId, task, subTask, inFollowUpProcess) {
    const batch = new BatchWrapper(db)

    const mentionedUserIds = getMentionedUsersIdsWhenEditText(subTask.extendedName, '')
    insertFollowersUserToFeedChain(mentionedUserIds, [], [subTask.userId], subTask.id, batch)

    const { loggedUser: feedCreator } = store.getState()

    const parentName = task.name
    await createTaskCreatedFeed(projectId, { ...subTask, parentName }, subTask.id, batch, feedCreator)
    if (subTask.isPrivate) {
        await createTaskPrivacyChangedFeed(
            projectId,
            subTask.id,
            subTask.isPrivate,
            subTask.isPublicFor,
            batch,
            feedCreator
        )
    }

    if (subTask.hasStar.toLowerCase() !== '#ffffff') {
        await createTaskHighlightedChangedFeed(projectId, subTask, subTask.id, subTask.hasStar, batch, feedCreator)
    }

    if (subTask.estimations[OPEN_STEP] !== 0) {
        await createTaskAssigneeEstimationChangedFeed(
            projectId,
            subTask.id,
            0,
            subTask.estimations[OPEN_STEP],
            batch,
            feedCreator
        )
    }

    const todayDate = Date.now()
    if (todayDate < subTask.dueDate) {
        await createTaskDueDateChangedFeed(
            projectId,
            subTask,
            subTask.dueDate,
            todayDate,
            subTask.id,
            batch,
            feedCreator,
            false,
            false,
            false
        )
    }

    if (subTask.parentGoalId) {
        await createTaskParentGoalChangedFeed(projectId, subTask, subTask.parentGoalId, null, subTask.id, false, batch)
    }

    if (feedCreator.uid !== subTask.userId && !mentionedUserIds.includes(subTask.userId)) {
        const followTaskAssigneeData = {
            followObjectsType: FOLLOWER_TASKS_TYPE,
            followObjectId: subTask.id,
            followObject: subTask,
            feedCreator: TasksHelper.getUserInProject(projectId, task.userId) || feedCreator,
        }
        await addFollower(projectId, followTaskAssigneeData, batch)
    }

    await processFollowersWhenEditTexts(
        projectId,
        FOLLOWER_TASKS_TYPE,
        subTask.id,
        subTask,
        mentionedUserIds,
        true,
        batch
    )

    if (!inFollowUpProcess) {
        const followTaskData = {
            followObjectsType: FOLLOWER_TASKS_TYPE,
            followObjectId: task.id,
            followObject: task,
            feedCreator,
        }
        await tryAddFollower(projectId, followTaskData, batch)
    }

    batch.commit()
}

/**
 * The "project created" activity of a guide joinProjectSecondGen has just created for the logged user
 * (functions/Projects/joinProject.js), in the administrator's name as before.
 */
export async function createGuideCreatedFeedChain(guide, projectUsersIdsForSpecialFeeds) {
    const { administratorUser } = store.getState()

    logEvent('new_project', {
        id: guide.id,
        name: guide.name,
    })

    await createUploadNewProjectFeedChain(guide, null, projectUsersIdsForSpecialFeeds, administratorUser).catch(error =>
        console.warn('[Guides] Could not write the guide created activity:', error)
    )
}

export async function uploadNewProject(project, user, userIdsToNotifyByFeed, setLikeDefaultProject, addingTemplate) {
    const projectId = getId()

    logEvent('new_project', {
        id: projectId,
        name: project.name,
    })

    // New projects will use the default project's assistant (assistantId remains empty)
    // This means they'll automatically inherit the assistant from the user's default project
    // No need to create a copy of the assistant

    const batch = new BatchWrapper(db)
    batch.set(db.doc(`projects/${projectId}`), project)

    const updateData = {
        projectIds: firebase.firestore.FieldValue.arrayUnion(projectId),
    }
    if (project.isTemplate) updateData.templateProjectIds = firebase.firestore.FieldValue.arrayUnion(projectId)
    if (setLikeDefaultProject) updateData.defaultProjectId = projectId
    updateUserData(user.uid, updateData, batch, projectId)

    const defaultStream = getDefaultMainWorkstream(projectId, user.uid)
    uploadNewMainWorkstream(projectId, defaultStream, batch)

    await batch.commit()
    project.id = projectId

    // The XP callable verifies project membership on the server. Calling it before the batch
    // exists races that verification and produced a real 403 during new-user provisioning.
    if (!setLikeDefaultProject) {
        updateXpByCreateProject(user.uid, firebase, db, projectId).catch(error =>
            console.warn('[Project creation] Could not award project-creation XP:', error)
        )
    }

    if (addingTemplate) {
        store.dispatch(setChatNotificationsInProject(projectId, []))
    } else {
        // No assistants array since new projects use the default project's assistant
        const assistants = []
        if (setLikeDefaultProject) {
            store.dispatch(
                setProjectInitialData({ ...project, id: projectId }, [user], [defaultStream], [], assistants)
            )
        } else {
            const { route } = store.getState()
            if (!ROOT_ROUTES.includes(route)) NavigationService.navigate('Root')
            store.dispatch(navigateToNewProject({ ...project, id: projectId }, [user], [defaultStream], [], assistants))
        }
        watchProjectData(projectId, true, true)
    }

    createUploadNewProjectFeedChain({ ...project, id: projectId }, user, userIdsToNotifyByFeed, user).then(() => {
        if (addingTemplate) {
            const { loggedUser } = store.getState()
            window.location = `/projects/${projectId}/user/${loggedUser.uid}/tasks/open`
        }
    })
}

async function createUploadNewProjectFeedChain(project, user, projectUsersIdsForSpecialFeeds, creator) {
    const batch = new BatchWrapper(db)

    const isGuide = !!project.parentTemplateId
    if (isGuide) batch.feedChainFollowersIds = { [project.id]: [] }

    await createProjectCreatedFeed(project.id, project, batch, creator, projectUsersIdsForSpecialFeeds)

    if (user) {
        const followProjectData = {
            followObjectsType: FOLLOWER_PROJECTS_TYPE,
            followObjectId: project.id,
            followObject: project,
            feedCreator: creator,
        }
        const followUserData = {
            followObjectsType: FOLLOWER_USERS_TYPE,
            followObjectId: creator.uid,
            followObject: creator,
            feedCreator: creator,
        }
        await addFollower(project.id, followProjectData, batch)
        await createUserJoinedFeed(project.id, batch, creator)
        await addFollower(project.id, followUserData, batch)
    }

    await batch.commit()
}

export const getAdministratorUser = async () => {
    return resolveAdministratorUser({
        readRoleFromClient: async () => {
            const snapshot = await db.doc('roles/administrator').get()
            return {
                exists: snapshot.exists,
                data: snapshot.data(),
                fromCache: snapshot.metadata?.fromCache,
            }
        },
        readRoleDirectly: () => readDocumentDirectlyFromServer('roles/administrator'),
        readUserResult: userId =>
            fetchUserDataResult(userId, false, {
                // Most users do not share a project with the Administrator. Under strict rules
                // that denial is expected; the resolver safely falls back to roles/administrator.
                permissionDeniedIsExpected: firebase.auth().currentUser?.uid !== userId,
            }),
        recoverRealtimeConnection: restartFirestoreNetwork,
        warn: (...args) => console.warn(...args),
    })
}

const addProjectArchivedStatus = (projectId, userId, batch) => {
    updateUserDataDirectly(
        userId,
        { archivedProjectIds: firebase.firestore.FieldValue.arrayUnion(projectId) },
        batch,
        projectId
    )
}

const removeProjectArchivedStatus = (projectId, userId, batch) => {
    updateUserDataDirectly(
        userId,
        { archivedProjectIds: firebase.firestore.FieldValue.arrayRemove(projectId) },
        batch,
        projectId
    )
}

export async function convertToActiveProject(user, project) {
    const batch = new BatchWrapper(db)
    removeProjectArchivedStatus(project.id, user.uid, batch)
    batch.commit()
    updateProjectStatusFeedChain(project, PROJECT_TYPE_ARCHIVED)
}

export async function convertToArchiveProject(user, project) {
    const { areArchivedActive } = store.getState()

    const isLastActiveProject = ProjectHelper.checkIfProjectIsLastActiveProjectOfUser(project.id, user)
    if (isLastActiveProject) {
        await createDefaultProject(user)
    } else if (user.defaultProjectId === project.id) {
        await selectAndSetNewDefaultProject(user)
    }

    const batch = new BatchWrapper(db)

    addProjectArchivedStatus(project.id, user.uid, batch)
    await batch.commit()
    await updateProjectStatusFeedChain(project, PROJECT_TYPE_ARCHIVED)

    if (!areArchivedActive) {
        const { pathname } = window.location
        ProjectHelper.navigateToInactiveProject(PROJECT_TYPE_ARCHIVED, pathname)
    }
}

const updateProjectStatusFeedChain = async (project, projectStatus) => {
    const batch = new BatchWrapper(db)
    await createChangeProjectStatusFeed(project.id, project, projectStatus, batch)
    const followProjectData = {
        followObjectsType: FOLLOWER_PROJECTS_TYPE,
        followObjectId: project.id,
        followObject: project,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(project.id, followProjectData, batch)
    await batch.commit()
}

export function findTask(taskId, projectsTasks) {
    // Use binary search since Firebase IDs are ordered in chronological order
    for (let projectTasks of projectsTasks) {
        let start = 0,
            end = projectTasks.length - 1

        while (start <= end) {
            let mid = Math.floor(start + (end - start) / 2)
            if (projectTasks[mid].id === taskId) {
                return projectTasks[mid]
            } else if (projectTasks[mid].id < taskId) {
                start = mid + 1
            } else {
                end = mid - 1
            }
        }
    }
    return null
}

export async function deleteTask(task, projectId) {
    const taskBatch = new BatchWrapper(db)
    updateTaskData(projectId, task.id, {}, taskBatch)
    taskBatch.delete(db.doc(`items/${projectId}/tasks/${task.id}`))
    if (task.done)
        updateStatistics(projectId, task.userId, task.estimations[OPEN_STEP], true, false, task.completed, taskBatch)
    taskBatch.commit()

    const batch = new BatchWrapper(db)

    await createTaskDeletedFeed(projectId, task, task.id, batch)
    const followTaskData = {
        followObjectsType: FOLLOWER_TASKS_TYPE,
        followObjectId: task.id,
        followObject: task,
        feedCreator: store.getState().loggedUser,
    }

    await tryAddFollower(projectId, followTaskData, batch)

    batch.commit()
}

export async function deleteTaskMultiple(tasks) {
    const performanceTrace = startPerformanceTrace('bulk_task_update', {
        object_type: 'task',
        source: 'delete',
        task_count: tasks.length,
        subtask_count: tasks.reduce((total, task) => total + (task.subtaskIds?.length || 0), 0),
    })
    const deleteBatch = new BatchWrapper(db)
    const batch = new BatchWrapper(db)

    for (let task of tasks) {
        deleteBatch.delete(db.doc(`items/${task.projectId}/tasks/${task.id}`))
        deleteBatch.delete(db.doc(`chatObjects/${task.projectId}/chats/${task.id}`))
    }
    deleteBatch.commit()

    for (let task of tasks) {
        await createTaskDeletedFeed(task.projectId, task, task.id, batch)
        const followTaskData = {
            followObjectsType: FOLLOWER_TASKS_TYPE,
            followObjectId: task.id,
            followObject: task,
            feedCreator: store.getState().loggedUser,
        }

        await tryAddFollower(task.projectId, followTaskData, batch)

        // When the task to delete is a parent task
        if (task.subtaskIds && task.subtaskIds.length > 0) {
            for (let key in task.subtaskIds) {
                batch.delete(db.doc(`items/${task.projectId}/tasks/${task.subtaskIds[key]}`))
            }
        }
    }
    batch.commit()
    performanceTrace.end('client_complete', { outcome: 'success' })
}

export async function deleteSubTaskFromParent(projectId, subtaskId, subtask, batch) {
    const parentRef = db.doc(`/items/${projectId}/tasks/${subtask.parentId}`)
    const parentTask = (await parentRef.get()).data()
    const { subtaskIds, subtaskNames } = parentTask
    const subtaskIndex = subtaskIds.indexOf(subtaskId)

    if (subtaskIndex > -1) {
        subtaskIds.splice(subtaskIndex, 1)
        subtaskNames.splice(subtaskIndex, 1)
        if (batch) {
            batch.update(parentRef, { subtaskIds, subtaskNames })
        } else {
            parentRef.update({ subtaskIds, subtaskNames })
        }
    }
}

export { getStepWorkflowDirection } from './Tasks/workflowDirection'

export async function unwatchObjectComments(projectId, objectType, objectId) {
    if (notesUnsubs[projectId] && notesUnsubs[projectId][objectType] && notesUnsubs[projectId][objectType][objectId]) {
        notesUnsubs[projectId][objectType][objectId]()
    }
}

let isFirstTimeListen = true
let lastDoc = {}
let listenerSize = 2
const pageSize = 100

export async function offOnFeedChange() {
    isFirstTimeListen = true
    feedsUnsub()
}

let onTaskFeedChangeHandlerUnsub = () => {}

export async function offOnTaskFeedChange(projectId, taskId, callback) {
    onTaskFeedChangeHandlerUnsub()
}

// The login screen signs in anonymously so it can read project data before the user has an
// account. signInAnonymously() replaces whoever is currently signed in, so it must never run
// on top of a real sign-in: with the redirect flow the login screen mounts again on the way
// back from Google, and an unguarded call here mints a fresh anonymous user that clobbers the
// credential the redirect just delivered — leaving the user staring at the login page.
export async function loginWithGoogleWebAnonymously() {
    await redirectResultSettled.catch(() => null)

    const currentUser = firebase.auth().currentUser
    if (currentUser && !currentUser.isAnonymous) {
        return
    }

    await firebase.auth().signInAnonymously()
}

/**
 * `clearLocalData: false` is for a forced sign-out that keeps the app running in this page (the
 * private-resource redirect): terminating Firestore there would break the screen it navigates to.
 * Every user-initiated logout reloads the page afterwards and clears everything (NV-41/NV-42).
 */
export function logoutWeb(onComplete, { clearLocalData = true } = {}) {
    // window.google.accounts.id.disableAutoSelect()
    setAnalyticsUser(null)
    invalidateIosShareCredentialProvisioning()
    invalidateIosWidgetCredentialProvisioning()
    invalidateIosWatchCredentialProvisioning()
    // The share extension, the Home Screen widget and the Apple Watch each hold a scoped token of this account.
    const clearNativeCredential = async (plugin, revokeFunctionName) => {
        if (!plugin) return
        try {
            const credential = await plugin.getCredential()
            if (credential?.installationId && firebase.auth().currentUser && !firebase.auth().currentUser.isAnonymous) {
                await runHttpsCallableFunction(revokeFunctionName, {
                    installationId: credential.installationId,
                })
            }
        } catch (error) {
            console.warn('Could not revoke an iOS device credential during logout', error)
        } finally {
            await plugin.clearCredential().catch(() => null)
        }
    }

    const { releasePushToken, clearAccountLocalData, withTimeout } = require('./logoutCleanup')
    const currentUser = firebase.auth().currentUser
    const releaseToken = () =>
        currentUser && !currentUser.isAnonymous && !shouldUseFirebaseEmulators()
            ? releasePushToken({
                  messaging,
                  isMessagingSupported: !!getIsWebMessagingSupported(),
                  userRef: db.doc(`users/${currentUser.uid}`),
                  arrayRemove: value => firebase.firestore.FieldValue.arrayRemove(value),
              })
            : Promise.resolve()
    const clearLocal = () =>
        clearLocalData
            ? clearAccountLocalData({
                  db,
                  indexedDB: typeof indexedDB !== 'undefined' ? indexedDB : null,
                  clearUserDataCache: () => require('../UserDataCache').default.clearCache(),
              })
            : Promise.resolve()

    // A meeting recording goes on across the whole app (AT-3398). Its audio stays in this browser and
    // reaches its note after the next sign-in.
    const endMeetingRecording = () => withTimeout(() => require('../meetingRecorderService').default.shutdown())

    Promise.all([
        releaseToken().catch(() => null),
        withTimeout(() => releaseIosPush(runHttpsCallableFunction)),
        endMeetingRecording(),
        clearNativeCredential(getIosShareExtensionPlugin(), 'revokeIosShareExtensionToken'),
        clearNativeCredential(getIosWidgetPlugin(), 'revokeIosWidgetToken'),
        // The same kind of token, minted for the watch's own installation ID.
        clearNativeCredential(getIosWatchPlugin(), 'revokeIosWidgetToken'),
    ])
        .finally(() => firebase.auth().signOut())
        .then(() => clearLocal().catch(() => null))
        .then(() => onComplete())
}

export function getNewId() {
    someId++
    return somePrefix + someId.toString()
}

export function watchUserStatistics(projectId, estimationType, userId, timestamp1, timestamp2, watcherKey, callback) {
    const dayDate1 = parseInt(moment(timestamp1).format('YYYYMMDD'))
    const dayDate2 = parseInt(moment(timestamp2).format('YYYYMMDD'))

    globalWatcherUnsub[watcherKey] = db
        .collection(`/statistics/${projectId}/${userId}`)
        .where('day', '>=', dayDate1)
        .where('day', '<=', dayDate2)
        .onSnapshot(statisticsDocs => {
            let doneTasks = 0
            let donePoints = 0
            let doneTime = 0
            let xp = 0
            let gold = 0
            statisticsDocs.forEach(doc => {
                const statistics = doc.data()
                if (statistics.doneTasks) doneTasks += statistics.doneTasks
                if (statistics.donePoints && estimationType === ESTIMATION_TYPE_POINTS)
                    donePoints += statistics.donePoints
                if (statistics.doneTime && estimationType === ESTIMATION_TYPE_TIME) doneTime += statistics.doneTime
                if (statistics.xp) xp += statistics.xp
                if (statistics.gold) gold += statistics.gold
            })
            callback(projectId, { doneTasks, donePoints, doneTime, xp, gold })
        })
}

export async function getRangeUserStatistics(projectId, estimationType, userId, timestamp1, timestamp2) {
    const dayDate1 = parseInt(moment(timestamp1).format('YYYYMMDD'))
    const dayDate2 = parseInt(moment(timestamp2).format('YYYYMMDD'))

    const statisticsDocs = await db
        .collection(`/statistics/${projectId}/${userId}`)
        .where('day', '>=', dayDate1)
        .where('day', '<=', dayDate2)
        .get()
    return statisticsDocs.docs.reduce((curr, doc) => {
        const { doneTime } = doc.data()
        return doneTime && estimationType === ESTIMATION_TYPE_TIME ? curr + doneTime : curr
    }, 0)
}

export async function getUserStatistics(projectId, userId, date, callback, callbackOffline, options) {
    let statistics
    try {
        statistics = await readUserStatistics(db, `/statistics/${projectId}/${userId}/${date}`, options)
    } catch (error) {
        callbackOffline(error)
        return
    }
    // A rendering/consumer error is not evidence that the phone is offline.
    callback(projectId, statistics)
}

export function watchAllUserStatisticsByRange(
    projectId,
    estimationType,
    userId,
    timestamp1,
    timestamp2,
    watcherKey,
    callback
) {
    const dayDate1 = parseInt(moment(timestamp1).format('YYYYMMDD'))
    const dayDate2 = parseInt(moment(timestamp2).format('YYYYMMDD'))

    globalWatcherUnsub[watcherKey] = db
        .collection(`/statistics/${projectId}/${userId}`)
        .where('day', '>=', dayDate1)
        .where('day', '<=', dayDate2)
        .onSnapshot(statisticsDocs => {
            // Cumulative statistics
            let doneTasks = 0
            let donePoints = 0
            let doneTime = 0
            let xp = 0
            let gold = 0

            // All dates statistics
            let allDoneTasks = {}
            let allDonePoints = {}
            let allDoneTime = {}
            let allXp = {}
            let allGold = {}

            statisticsDocs.forEach(doc => {
                // Cumulative statistics
                const data = doc.data()
                if (data.doneTasks) doneTasks += data.doneTasks
                if (data.donePoints && estimationType === ESTIMATION_TYPE_POINTS) donePoints += data.donePoints
                if (data.doneTime && estimationType === ESTIMATION_TYPE_TIME) doneTime += data.doneTime
                if (data.xp) xp += data.xp
                if (data.gold) gold += data.gold

                // All dates statistics
                if (data.doneTasks) allDoneTasks[data.timestamp] = data.doneTasks
                if (data.donePoints)
                    allDonePoints[data.timestamp] = estimationType === ESTIMATION_TYPE_POINTS ? data.donePoints : 0
                if (data.doneTime)
                    allDoneTime[data.timestamp] = estimationType === ESTIMATION_TYPE_TIME ? data.doneTime : 0
                if (data.xp) allXp[data.timestamp] = data.xp
                if (data.gold) allGold[data.timestamp] = data.gold
            })

            const finalStatistics = { doneTasks, donePoints, doneTime, xp, gold }
            const finalAllStatistics = { allDoneTasks, allDonePoints, allDoneTime, allXp, allGold }

            callback(projectId, finalStatistics, finalAllStatistics, userId)
        })
}

const getProjectHappinessCollection = (projectId, userId) =>
    db.collection(`projectHappiness/${projectId}/users/${userId}/days`)

export async function setProjectHappiness(projectId, userId, date, rating, comment = '', project = null, options = {}) {
    const feedCreator = store.getState().loggedUser
    const assertAccount = () => {
        if (feedCreator.uid !== userId || store.getState().loggedUser.uid !== userId)
            throw new Error('Happiness account changed')
    }
    assertAccount()
    const timestamp = getHappinessTimestamp(date)
    const dateKey = getHappinessDateKey(timestamp)
    const day = getHappinessDay(timestamp)
    const docRef = db.doc(`projectHappiness/${projectId}/users/${userId}/days/${dateKey}`)
    const batch = new BatchWrapper(db)
    const cleanedComment = comment ? comment.trim() : ''
    const feedProject = project || ProjectHelper.getProjectById(projectId) || (await getProjectData(projectId))

    if (rating) {
        const currentDoc = await readHappinessForSave(db, docRef, options.recoverable, assertAccount)
        const current = currentDoc.data()
        if (current?.rating === rating && (current.comment || '') === cleanedComment) return
        const data = {
            projectId,
            userId,
            dateKey,
            day,
            timestamp,
            rating,
            comment: cleanedComment,
            updated: moment().valueOf(),
        }
        if (!currentDoc.exists) data.created = data.updated
        batch.set(docRef, data, { merge: true })
        await createProjectHappinessFeed(projectId, feedProject, data, batch, feedCreator)
    } else {
        batch.delete(docRef)
        await createProjectHappinessFeed(projectId, feedProject, { cleared: true }, batch, feedCreator)
    }

    assertAccount()
    await batch.commit()
}

export function watchProjectHappiness(projectId, userId, watcherKey, callback) {
    globalWatcherUnsub[watcherKey] = getProjectHappinessCollection(projectId, userId)
        .orderBy('day', 'desc')
        .onSnapshot(snapshot => {
            const entries = []
            snapshot.forEach(doc => {
                entries.push({ ...doc.data(), id: doc.id })
            })
            callback(projectId, entries)
        })
}

export function watchProjectHappinessByRange(projectId, userId, timestamp1, timestamp2, watcherKey, callback) {
    const dayDate1 = getHappinessDay(timestamp1)
    const dayDate2 = getHappinessDay(timestamp2)

    globalWatcherUnsub[watcherKey] = getProjectHappinessCollection(projectId, userId)
        .where('day', '>=', dayDate1)
        .where('day', '<=', dayDate2)
        .onSnapshot(snapshot => {
            const entries = []
            snapshot.forEach(doc => {
                entries.push({ ...doc.data(), id: doc.id })
            })
            callback(projectId, entries)
        })
}

export async function onKarmaChange(uid, callback) {
    karmaPointsUnsub = db.doc(`karmaPoints/${uid}`).onSnapshot(callback)
}

export async function offKarmaChange() {
    karmaPointsUnsub()
}

export async function offXpChange() {
    xpPointsUnsub()
}

export function generateSortIndex() {
    let newSortKey = moment().valueOf()
    if (sortKey >= newSortKey) {
        newSortKey = sortKey + 1
    }
    sortKey = newSortKey
    return newSortKey
}

export function generateNegativeSortIndex() {
    let newSortKey = moment().valueOf()
    if (sortKey >= newSortKey) {
        newSortKey = sortKey + 1
    }
    sortKey = newSortKey
    return -newSortKey
}

export function generateNegativeSortTaskIndex() {
    let newSortKey = -moment().valueOf()

    if (negativeSortTaskKey === newSortKey) {
        newSortKey--
    }
    negativeSortTaskKey = newSortKey
    return newSortKey
}

export async function createFollowUpBacklinksToNotes(projectId, taskId, oldTaskId) {
    const batch = new BatchWrapper(db)

    const promises = []

    promises.push(
        db.collection(`noteItems/${projectId}/notes`).where('linkedParentTasksIds', 'array-contains', oldTaskId).get()
    )
    promises.push(
        db
            .collection(`noteItems/${projectId}/notes`)
            .where('linkedParentsInContentIds.linkedParentTasksIds', 'array-contains', oldTaskId)
            .get()
    )
    promises.push(
        db
            .collection(`noteItems/${projectId}/notes`)
            .where('linkedParentsInTitleIds.linkedParentTasksIds', 'array-contains', oldTaskId)
            .get()
    )

    const linkedNotes = await Promise.all(promises)

    linkedNotes[0].forEach(noteDoc => {
        batch.update(noteDoc.ref, {
            linkedParentTasksIds: firebase.firestore.FieldValue.arrayUnion(taskId),
        })
    })

    linkedNotes[1].forEach(noteDoc => {
        batch.update(noteDoc.ref, {
            [`linkedParentsInContentIds.linkedParentTasksIds`]: firebase.firestore.FieldValue.arrayUnion(taskId),
        })
    })

    linkedNotes[2].forEach(noteDoc => {
        batch.update(noteDoc.ref, {
            [`linkedParentsInTitleIds.linkedParentTasksIds`]: firebase.firestore.FieldValue.arrayUnion(taskId),
        })
    })

    batch.commit()
}

// No `info/version` record: only the deploy jobs write it (production on master, staging on develop),
// so a local emulator never has one. `missing` lets the sidebar say "local" instead of a made-up 0.1.
const MISSING_ALLDONE_VERSION = { major: 0, minor: 1, patch: 0, missing: true }

export async function getAllDoneVersion() {
    return (await db.collection('info').doc('version').get()).data() ?? { ...MISSING_ALLDONE_VERSION }
}

export async function watchAllDoneVersion(callback) {
    const unsub = db
        .collection('info')
        .doc('version')
        .onSnapshot(function (version) {
            callback(version.data() ?? { ...MISSING_ALLDONE_VERSION })
        })
    versionUnsub = unsub
}

export async function logEvent(name, params) {
    return trackEvent(name, params)
}

export function mapNoteData(noteId, note) {
    const extendedTitle = note.extendedTitle ? note.extendedTitle : note.title ? note.title : ''
    const hasStar = !note || !note?.hasStar ? '#FFFFFF' : note.hasStar === true ? '#C7E3FF' : note.hasStar

    return {
        id: note.id ? note.id : noteId,
        title: TasksHelper.getTaskNameWithoutMeta(extendedTitle),
        extendedTitle,
        preview: note.preview ? note.preview : '',
        created: note.created ? note.created : Date.now(),
        lastEditorId: note.lastEditorId ? note.lastEditorId : '',
        lastEditionDate: note.lastEditionDate ? note.lastEditionDate : Date.now(),
        // Set by NoteService on every content write from the server (MCP, assistants); an open
        // editor follows it (AT-3341).
        serverContentRevision: note.serverContentRevision || '',
        views: note.views ? note.views : 0,
        creatorId: note.creatorId ? note.creatorId : '',
        hasStar: hasStar,
        isPrivate: note.isPrivate ? note.isPrivate : false,
        isPublicFor: note.isPublicFor ? note.isPublicFor : [FEED_PUBLIC_FOR_ALL, note.userId],
        userId: note.userId ? note.userId : '',
        stickyData: note.stickyData ? note.stickyData : { stickyEndDate: 0, days: 0 },
        linkedParentNotesIds: note.linkedParentNotesIds ? note.linkedParentNotesIds : [],
        linkedParentTasksIds: note.linkedParentTasksIds ? note.linkedParentTasksIds : [],
        linkedParentContactsIds: note.linkedParentContactsIds ? note.linkedParentContactsIds : [],
        linkedParentProjectsIds: note.linkedParentProjectsIds ? note.linkedParentProjectsIds : [],
        linkedParentGoalsIds: note.linkedParentGoalsIds ? note.linkedParentGoalsIds : [],
        linkedParentSkillsIds: note.linkedParentSkillsIds ? note.linkedParentSkillsIds : [],
        linkedParentAssistantIds: note.linkedParentAssistantIds ? note.linkedParentAssistantIds : [],
        linkedParentArtifactsIds: note.linkedParentArtifactsIds || [],
        linkedParentsInContentIds: note.linkedParentsInContentIds ? note.linkedParentsInContentIds : {},
        linkedParentsInTitleIds: note.linkedParentsInTitleIds ? note.linkedParentsInTitleIds : {},
        versionId: note.versionId ? note.versionId : CURRENT_DAY_VERSION_ID,
        isVisibleInFollowedFor: note.isVisibleInFollowedFor ? note.isVisibleInFollowedFor : [],
        followersIds: note.followersIds ? note.followersIds : [],
        parentObject: note.parentObject ? note.parentObject : null,
        isPremium: note.isPremium ? note.isPremium : false,
        linkedToTemplate: note.linkedToTemplate ? note.linkedToTemplate : false,
        assistantId: note.assistantId ? note.assistantId : '',
        isAssistantEnabled: note.isAssistantEnabled,
        commentsData: note.commentsData ? note.commentsData : '',
        projectMove: note.projectMove || null,
        movingToOtherProjectId: note.movingToOtherProjectId || null,
        // The note's public link (hasPublicNoteLink in firestore.rules): readable by anybody who
        // has its address. Only a literal true counts, exactly as in the rules.
        publicLinkEnabled: note.publicLinkEnabled === true,
    }
}

export function mapGoalData(goalId, goal) {
    const extendedName = goal.extendedName ? goal.extendedName : goal.name ? goal.name : ''
    return {
        id: goal.id ? goal.id : goalId,
        name: TasksHelper.getTaskNameWithoutMeta(extendedName),
        extendedName,
        created: goal.created ? goal.created : Date.now(),
        creatorId: goal.creatorId ? goal.creatorId : '',
        progress: goal.progress >= 0 ? goal.progress : DYNAMIC_PERCENT,
        assigneesIds: goal.assigneesIds ? goal.assigneesIds : [DEFAULT_WORKSTREAM_ID],
        assigneesCapacity: goal.assigneesCapacity ? goal.assigneesCapacity : { [DEFAULT_WORKSTREAM_ID]: CAPACITY_NONE },
        assigneesReminderDate: goal.assigneesReminderDate
            ? goal.assigneesReminderDate
            : { [DEFAULT_WORKSTREAM_ID]: Date.now() },
        lastEditionDate: goal.lastEditionDate ? goal.lastEditionDate : Date.now(),
        lastEditorId: goal.lastEditorId ? goal.lastEditorId : '',
        hasStar: goal.hasStar ? goal.hasStar : '#FFFFFF',
        description: goal.description ? goal.description : '',
        startingMilestoneDate: goal.startingMilestoneDate ? goal.startingMilestoneDate : BACKLOG_DATE_NUMERIC,
        completionMilestoneDate: goal.completionMilestoneDate ? goal.completionMilestoneDate : BACKLOG_DATE_NUMERIC,
        parentDoneMilestoneIds: goal.parentDoneMilestoneIds ? goal.parentDoneMilestoneIds : [],
        progressByDoneMilestone: goal.progressByDoneMilestone ? goal.progressByDoneMilestone : {},
        isPublicFor: goal.isPublicFor ? goal.isPublicFor : [FEED_PUBLIC_FOR_ALL],
        dateByDoneMilestone: goal.dateByDoneMilestone ? goal.dateByDoneMilestone : {},
        sortIndexByMilestone: goal.sortIndexByMilestone ? goal.sortIndexByMilestone : {},
        noteId: goal.noteId ? goal.noteId : null,
        dynamicProgress: goal.dynamicProgress ? goal.dynamicProgress : 0,
        ownerId: goal.ownerId ? goal.ownerId : ALL_USERS,
        isPremium: goal.isPremium ? goal.isPremium : false,
        lockKey: goal.lockKey ? goal.lockKey : '',
        assistantId: goal.assistantId ? goal.assistantId : '',
        isAssistantEnabled: goal.isAssistantEnabled,
        commentsData: goal.commentsData ? goal.commentsData : '',
        timesPostponed: goal.timesPostponed ?? 0,
        scheduleMode: normalizeGoalScheduleMode(goal.scheduleMode),
        focusAreaId: typeof goal.focusAreaId === 'string' ? goal.focusAreaId : null,
        projectMove: goal.projectMove || null,
        movingToOtherProjectId: goal.movingToOtherProjectId || null,
    }
}

export function mapMilestoneData(milestoneId, milestone) {
    return {
        id: milestone.id ? milestone.id : milestoneId,
        extendedName: milestone.extendedName ? milestone.extendedName : '',
        created: milestone.created ? milestone.created : Date.now(),
        date: milestone.date ? milestone.date : Date.now(),
        done: milestone.done ? milestone.done : false,
        assigneesCapacityDates: milestone.assigneesCapacityDates ? milestone.assigneesCapacityDates : {},
        doneDate: milestone.doneDate ? milestone.doneDate : Date.now(),
        hasStar: milestone.hasStar ? milestone.hasStar : '#FFFFFF',
        ownerId: milestone.ownerId ? milestone.ownerId : ALL_USERS,
        milestoneType: normalizeMilestoneType(milestone.milestoneType),
        periodStartDate: milestone.periodStartDate || null,
        periodEndDate: milestone.periodEndDate || null,
        periodKey: milestone.periodKey || '',
        cadence: milestone.cadence || '',
    }
}

export function mapTaskData(taskId, task) {
    const extendedName = task.extendedName ? task.extendedName : task.name ? task.name : ''
    const hasStar = !task?.hasStar ? '#FFFFFF' : task.hasStar === true ? '#C7E3FF' : task.hasStar

    const created = task.created ? task.created : Date.now()

    // AT-2259 - calendar tasks written before the fix stored the EVENT START in sortIndex, a future
    // timestamp that outranks every normal task's creation-time index and pinned meetings to the
    // top of their group. Normalizing here - the one place every task enters the app - keeps the
    // list, drag & drop, My Day and focus selection consistent without a data migration.
    const sortIndex = task.sortIndex
        ? resolveTaskSortIndex(task.sortIndex, task.calendarData, created)
        : generateNegativeSortIndex()

    const mappedTask = {
        id: task.id ? task.id : taskId,
        done: task.done ? task.done : false,
        inDone: task.inDone ? task.inDone : false,
        name: TasksHelper.getTaskNameWithoutMeta(extendedName),
        extendedName,
        description: task.description ? task.description : '',
        userId: task.userId ? task.userId : '',
        userIds: task.userIds ? task.userIds : [task.userId],
        currentReviewerId: task.currentReviewerId ? task.currentReviewerId : task.userId,
        observersIds: task.observersIds ? task.observersIds : [],
        dueDateByObserversIds: task.dueDateByObserversIds ? task.dueDateByObserversIds : {},
        estimationsByObserverIds: task.estimationsByObserverIds ? task.estimationsByObserverIds : {},
        stepHistory: task.stepHistory ? task.stepHistory : [],
        hasStar: hasStar,
        priority: normalizeTaskPriority(task.priority),
        created,
        creatorId: task.creatorId ? task.creatorId : '',
        dueDate: task.dueDate ? task.dueDate : Date.now(),
        alertEnabled: task.alertEnabled === true || task.alertEnabled === false ? task.alertEnabled : false,
        completed: task.completed ? task.completed : null,
        isPrivate: task.isPrivate ? task.isPrivate : false,
        isPublicFor: task.isPublicFor ? task.isPublicFor : [FEED_PUBLIC_FOR_ALL, task.userId],
        parentId: task.parentId ? task.parentId : null,
        isSubtask: task.isSubtask ? task.isSubtask : false,
        subtaskIds: task.subtaskIds ? task.subtaskIds : [],
        subtaskNames: task.subtaskNames ? task.subtaskNames : [],
        recurrence: task.recurrence ? task.recurrence : RECURRENCE_NEVER,
        lastEditorId: task.lastEditorId ? task.lastEditorId : '',
        lastEditionDate: task.lastEditionDate ? task.lastEditionDate : Date.now(),
        linkBack: task.linkBack ? task.linkBack : '',
        estimations: task.estimations ? task.estimations : { [OPEN_STEP]: ESTIMATION_0_MIN },
        comments: task.comments ? task.comments : [],
        genericData: task.genericData ? task.genericData : null,
        sortIndex,
        linkedParentNotesIds: task.linkedParentNotesIds ? task.linkedParentNotesIds : [],
        linkedParentTasksIds: task.linkedParentTasksIds ? task.linkedParentTasksIds : [],
        linkedParentContactsIds: task.linkedParentContactsIds ? task.linkedParentContactsIds : [],
        linkedParentProjectsIds: task.linkedParentProjectsIds ? task.linkedParentProjectsIds : [],
        linkedParentGoalsIds: task.linkedParentGoalsIds ? task.linkedParentGoalsIds : [],
        linkedParentSkillsIds: task.linkedParentSkillsIds ? task.linkedParentSkillsIds : [],
        linkedParentAssistantIds: task.linkedParentAssistantIds ? task.linkedParentAssistantIds : [],
        linkedParentArtifactsIds: task.linkedParentArtifactsIds || [],
        parentDone: task.parentDone ? task.parentDone : false,
        suggestedBy: task.suggestedBy ? task.suggestedBy : null,
        parentGoalId: task.parentGoalId ? task.parentGoalId : null,
        parentGoalIsPublicFor: task.parentGoalIsPublicFor ? task.parentGoalIsPublicFor : null,
        goalSuggestion: task.goalSuggestion ? task.goalSuggestion : null,
        // AT-2381 — the "Automatic" project router's state machine (see
        // `utils/automaticProjectRouting.js` and `functions/Tasks/taskProjectRouting.js`). It was
        // write-only until now: the create popup stamped it and nothing on the client ever read it
        // back. The task row needs it to show that classification is still running, and — because
        // the router settles this map BEFORE moving the task — to recognise a task that has just
        // arrived in a new project.
        projectRouting: task.projectRouting ? task.projectRouting : null,
        // AT-2533 — background project moves are completed by a worker after the picker closes.
        // The open task DV watches the destination through mapTaskData and must see this metadata
        // to distinguish the intermediate copy from the completed move. Keep the legacy marker too:
        // it lets a DV discover moves initiated outside its own project picker.
        projectMove: task.projectMove ? task.projectMove : null,
        movingToOtherProjectId: task.movingToOtherProjectId || null,
        noteId: task.noteId ? task.noteId : null,
        containerNotesIds: task.containerNotesIds ? task.containerNotesIds : [],
        calendarData: task.calendarData ? task.calendarData : null,
        gmailData: task.gmailData ? task.gmailData : null,
        // Reply tasks only (UNIFIED_INBOX_PLAN.md). Kept off every other task on purpose: the
        // rules refuse any client update that changes messageData, and turning "absent" into
        // null through a full-document write would count as a change.
        ...(task.messageData ? { messageData: task.messageData } : {}),
        // AT-3193: { id, ownerId, status } while this email task is the reminder for a sent email that
        // waits for a reply. The details stay in the owner's users/{uid}/emailFollowUps/{id}. Spread
        // like messageData, so a full-document write never adds or drops it by accident.
        ...(task.emailFollowUp ? { emailFollowUp: task.emailFollowUp } : {}),
        timesPostponed: task.timesPostponed ?? 0,
        // AT-3177: next option of the auto-postpone ladder; absent until the first postpone that sets it.
        ...(Number.isInteger(task.postponeStep) ? { postponeStep: task.postponeStep } : {}),
        timesFollowed: task.timesFollowed ?? 0,
        timesDoneInExpectedDay: task.timesDoneInExpectedDay ?? 0,
        timesDone: task.timesDone ?? 0,
        isPremium: task.isPremium ? task.isPremium : false,
        lockKey: task.lockKey ? task.lockKey : '',
        assigneeType: task.assigneeType ? task.assigneeType : TASK_ASSIGNEE_USER_TYPE,
        assistantId: task.assistantId ? task.assistantId : '',
        isAssistantEnabled: task.isAssistantEnabled,
        workflowTask: task.workflowTask === true,
        workflowPayerUserId: task.workflowPayerUserId || null,
        // 'workflow' | 'direct' (utils/taskExecutionMode.js). It was missing here from the day it was
        // introduced, so a task set to "direct" by an assistant, MCP or the workflow bypass still went
        // through the workflow on the checkbox. Missing stays null so getTaskExecutionMode's
        // per-caller legacy default keeps applying.
        executionMode: task.executionMode || null,
        commentsData: task.commentsData ? task.commentsData : null,
        autoEstimation: task.autoEstimation === false || task.autoEstimation === true ? task.autoEstimation : null,
        completedTime: task.completedTime ? task.completedTime : null,
        // Task-level AI settings
        aiModel: task.aiModel || null,
        aiTemperature: task.aiTemperature || null,
        aiReasoningEffort: task.aiReasoningEffort || null,
        aiSystemMessage: task.aiSystemMessage || null,
        // Webhook task metadata
        taskMetadata: task.taskMetadata || null,
        autoFollowUpManaged: task.autoFollowUpManaged === true,
        autoFollowUpType: task.autoFollowUpType || null,
        autoFollowUpContactId: task.autoFollowUpContactId || null,
        autoFollowUpStatusId: task.autoFollowUpStatusId || null,
        // Populated by a completed coding VM run. Keep the backend-provided URL and
        // normalized status intact so task-list/detail consumers can render the tag.
        vmMergeRequest: getTaskMergeRequest(task),
        // Set by the server when the task's thread first hosts a VM job. The task list watches
        // VM session status only for these tasks (AT-2907).
        hasVmSession: task.hasVmSession === true,
        // The workflow runner's state for the current AI step (functions/Tasks/workflowAiStep.js).
        // TaskExecutionStatusTag reads it on the row, and its "Needs attention" button is how a
        // failed step is retried. It was missing here until 2026-11-18, so that tag never appeared.
        workflowAiStatus: task.workflowAiStatus || null,
    }

    // Only include humanReadableId if it has a value
    if (task.humanReadableId) {
        mappedTask.humanReadableId = task.humanReadableId
    }

    return mappedTask
}

export function mapSkillData(skillId, skill) {
    return {
        id: skill.id || skillId,
        extendedName: skill.extendedName || '',
        hasStar: skill.hasStar || '#FFFFFF',
        created: skill.created || Date.now(),
        userId: skill.userId || loggedUser.uid,
        lastEditionDate: skill.lastEditionDate || Date.now(),
        sortIndex: skill.sortIndex || Backend.generateSortIndex(),
        isPublicFor: skill.isPublicFor || [FEED_PUBLIC_FOR_ALL],
        description: skill.description || '',
        points: skill.points || 0,
        noteId: skill.noteId || null,
        lastEditorId: skill.lastEditorId || '',
        completion: skill.completion || 0,
        assistantId: skill.assistantId || '',
        isAssistantEnabled: skill.isAssistantEnabled,
        commentsData: skill.commentsData || '',
        projectMove: skill.projectMove || null,
        movingToOtherProjectId: skill.movingToOtherProjectId || null,
    }
}

export function mapUserData(userId, user) {
    return {
        uid: userId,
        displayName: user.displayName ? user.displayName : '',
        email: user.email ? user.email : '',
        notificationEmail: user.notificationEmail ? user.notificationEmail : '',
        assistantEmailEnabled: user.assistantEmailEnabled !== false,
        dailyBriefingEnabled: user.dailyBriefingEnabled !== false,
        meetingSummaryEnabled: user.meetingSummaryEnabled !== false,
        defaultVmAgent:
            user.defaultVmAgent === 'claude' || user.defaultVmAgent === 'codex' ? user.defaultVmAgent : null,
        defaultVmAgentReasoningEffort: ['low', 'medium', 'high', 'xhigh'].includes(user.defaultVmAgentReasoningEffort)
            ? user.defaultVmAgentReasoningEffort
            : null,
        mcpEnabled: user.mcpEnabled !== false,
        mcpDisabledTools: Array.isArray(user.mcpDisabledTools) ? user.mcpDisabledTools : [],
        // WebMCP / window.alldone for browser agents (AT-2871), on unless switched off.
        browserAgentToolsEnabled: user.browserAgentToolsEnabled !== false,
        // One-shot AI feature model choices (rambler, email draft reply, …). This mapping is an
        // explicit whitelist — without this line the Settings pickers would never see the field.
        featureModelPreferences:
            user.featureModelPreferences && typeof user.featureModelPreferences === 'object'
                ? user.featureModelPreferences
                : {},
        // Newsletters and ads in Chats > Unread: shown, or archived by the Gmail labeling sync
        // (components/ChatsView/UnreadTriage/unreadEmailSettings.js). Absent means show both.
        unreadEmailSettings:
            user.unreadEmailSettings && typeof user.unreadEmailSettings === 'object' ? user.unreadEmailSettings : {},
        // AT-3193: { delayBusinessDays } for sent emails that wait for a reply. Server-written
        // (emailFollowUpSecondGen); absent means the default of 3 business days.
        emailFollowUpSettings:
            user.emailFollowUpSettings && typeof user.emailFollowUpSettings === 'object'
                ? user.emailFollowUpSettings
                : {},
        lastLogin: user.lastLogin ? user.lastLogin : new Date().getTime(),
        photoURL: user.photoURL ? user.photoURL : '',
        projectIds: user.projectIds || [],
        receiveEmails: user.receiveEmails ? user.receiveEmails : false,
        receiveWhatsApp: user.receiveWhatsApp ? user.receiveWhatsApp : false,
        archivedProjectIds: user.archivedProjectIds || [],
        templateProjectIds: user.templateProjectIds || [],
        guideProjectIds: user.guideProjectIds || [],
        invitedProjectIds: user.invitedProjectIds ? user.invitedProjectIds : [],
        copyProjectIds: user.copyProjectIds ? user.copyProjectIds : [],
        workflow: user.workflow ? user.workflow : null,
        company: user.company ? user.company : '',
        role: user.role ? user.role : '',
        description: user.description ? user.description : '',
        phone: user.phone ? user.phone : '',
        extendedDescription: user.extendedDescription
            ? user.extendedDescription
            : user.description
              ? user.description
              : '',
        hasStar: user.hasStar ? user.hasStar : '#FFFFFF',
        fcmToken: user.fcmToken ? user.fcmToken : [],
        xp: user.xp ? user.xp : 0,
        level: user.level ? user.level : 1,
        karma: user.karma ? user.karma : 0,
        timezone: user.timezone ? user.timezone : 0,
        numberTodayTasks: user.numberTodayTasks != null ? user.numberTodayTasks : 10,

        somedayTaskTriggerPercent: user.somedayTaskTriggerPercent != null ? user.somedayTaskTriggerPercent : 10,
        numberGoalsAllTeams: user.numberGoalsAllTeams != null ? user.numberGoalsAllTeams : 5,
        numberChatsAllTeams: user.numberChatsAllTeams != null ? user.numberChatsAllTeams : 5,
        numberUsersSidebar: user.numberUsersSidebar != null ? user.numberUsersSidebar : 5,
        defaultCameraId: user.defaultCameraId ? user.defaultCameraId : 'default',
        defaultAudioInputId: user.defaultAudioInputId ? user.defaultAudioInputId : 'default',
        lastEditionDate: user.lastEditionDate ? user.lastEditionDate : Date.now(),
        lastEditorId: user.lastEditorId ? user.lastEditorId : userId,
        lastVisitBoard: user.lastVisitBoard ? user.lastVisitBoard : {},
        lastVisitBoardInGoals: user.lastVisitBoardInGoals ? user.lastVisitBoardInGoals : {},
        dateFormat: user.dateFormat ? user.dateFormat : null,
        language: user.language ? user.language : null,
        mondayFirstInCalendar: user.mondayFirstInCalendar ? user.mondayFirstInCalendar : null,
        customerId: user.customerId ? user.customerId : '',
        stripeCustomerId: user.stripeCustomerId ? user.stripeCustomerId : '',
        premium: user.premium ? user.premium : { status: PLAN_STATUS_FREE },
        isPrivate: user.isPrivate ? user.isPrivate : false,
        isPublicFor: user.isPublicFor ? user.isPublicFor : [FEED_PUBLIC_FOR_ALL, userId],
        pushNotificationsStatus: user.pushNotificationsStatus ? user.pushNotificationsStatus : false,
        workstreams: user.workstreams ? user.workstreams : {},
        themeName: user.themeName ? user.themeName : COLORS_THEME_MODERN,
        colorMode: user.colorMode || null,
        autoPostponeAfterDaysOverdue:
            user.autoPostponeAfterDaysOverdue != null
                ? user.autoPostponeAfterDaysOverdue
                : AUTO_POSTPONE_AFTER_DAYS_OVERDUE_DEFAULT,
        autoArchiveProjectsAfterDays:
            user.autoArchiveProjectsAfterDays != null
                ? user.autoArchiveProjectsAfterDays
                : AUTO_ARCHIVE_PROJECTS_AFTER_DAYS_DEFAULT,
        // Kept unset (null) when the user never picked a mode, so it follows
        // DEFAULT_SIDEBAR_NAVIGATION_MODE through the SidebarNavigationModes helpers (AT-3122).
        sidebarNavigationMode: user.sidebarNavigationMode || null,
        // Null until the person sets a mode, so it follows getHomeMode (utils/homeMode.js, AT-3356).
        homeMode: user.homeMode || null,
        sidebarExpanded: user.sidebarExpanded ? user.sidebarExpanded : SIDEBAR_COLLAPSED,
        gold: user.gold ? user.gold : 0,
        dailyGold: user.dailyGold || user.dailyGold === 0 ? user.dailyGold : DAILY_GOLD_LIMIT,
        statisticsData: user.statisticsData ? user.statisticsData : { filter: 'Current month', customDateRange: [] },
        statisticsModalDate: user.statisticsModalDate ? user.statisticsModalDate : Date.now(),
        previousStatisticsModalDate: user.previousStatisticsModalDate ? user.previousStatisticsModalDate : Date.now(),
        defaultCurrency: user.defaultCurrency ? user.defaultCurrency : 'EUR',
        dailyTopicDate: user.dailyTopicDate ? user.dailyTopicDate : Date.now(),
        previousDailyTopicDate: user.previousDailyTopicDate ? user.previousDailyTopicDate : Date.now(),
        lastDayEmptyInbox: user.lastDayEmptyInbox ? user.lastDayEmptyInbox : 0,
        emptyInboxDays: Array.isArray(user.emptyInboxDays) ? user.emptyInboxDays : null,
        quotaWarnings: user.quotaWarnings ? user.quotaWarnings : {},
        monthlyXp: user.monthlyXp ? user.monthlyXp : 0,
        monthlyTraffic: user.monthlyTraffic ? user.monthlyTraffic : 0,
        skillPoints: user.skillPoints ? user.skillPoints : 0,
        automaticSkillPointDistributionEnabled: user.automaticSkillPointDistributionEnabled !== false,
        lastSkillPointLevelUpAt: user.lastSkillPointLevelUpAt ? user.lastSkillPointLevelUpAt : 0,
        showSkillPointsNotification: user.showSkillPointsNotification ? user.showSkillPointsNotification : false,
        newEarnedSkillPoints: user.newEarnedSkillPoints ? user.newEarnedSkillPoints : 0,
        statisticsSelectedUsersIds: user.statisticsSelectedUsersIds ? user.statisticsSelectedUsersIds : {},
        singUpUrl: user.singUpUrl ? user.singUpUrl : '',
        noticeAboutTheBotBehavior: user.noticeAboutTheBotBehavior ? user.noticeAboutTheBotBehavior : false,
        defaultProjectId: user.defaultProjectId ? user.defaultProjectId : '',
        apisConnected: user.apisConnected ? user.apisConnected : {},
        // The account-level connection maps. Without them `listConnections` in
        // utils/IntegrationProviders.js always falls back to synthesizing from
        // `apisConnected`, which hardcodes `authInvalid: false` — so a connection the
        // server had flagged as revoked rendered as perfectly healthy and the
        // "Reconnect account" banner could never appear (AT-2491).
        emailConnections: user.emailConnections ? user.emailConnections : {},
        calendarConnections: user.calendarConnections ? user.calendarConnections : {},
        unlockedKeysByGuides: user.unlockedKeysByGuides ? user.unlockedKeysByGuides : {},
        inFocusTaskId: user.inFocusTaskId ? user.inFocusTaskId : '',
        inFocusTaskProjectId: user.inFocusTaskProjectId ? user.inFocusTaskProjectId : '',
        noteIdsByProject: user.noteIdsByProject ? user.noteIdsByProject : {},
        assistantId: user.assistantId ? user.assistantId : '',
        isAssistantEnabled: user.isAssistantEnabled,
        commentsData: user.commentsData ? user.commentsData : {},
        firstLoginDateInDay: user.firstLoginDateInDay ? user.firstLoginDateInDay : 0,
        activeTaskStartingDate: user.activeTaskStartingDate ? user.activeTaskStartingDate : 0,
        activeTaskInitialEndingDate: user.activeTaskInitialEndingDate ? user.activeTaskInitialEndingDate : 0,
        activeTaskId: user.activeTaskId ? user.activeTaskId : '',
        activeTaskProjectId: user.activeTaskProjectId ? user.activeTaskProjectId : '',
        showAllProjectsByTime: user.showAllProjectsByTime ? user.showAllProjectsByTime : false,
        lastAssistantCommentData: user.lastAssistantCommentData ? user.lastAssistantCommentData : {},
        lastAssistantCommentDataByAssistant: user.lastAssistantCommentDataByAssistant
            ? user.lastAssistantCommentDataByAssistant
            : {},
        okrPrivacyMode: user.okrPrivacyMode ? user.okrPrivacyMode : false,
        okrsHiddenInAllProjectsTodayByProjectAndOkr: user.okrsHiddenInAllProjectsTodayByProjectAndOkr
            ? user.okrsHiddenInAllProjectsTodayByProjectAndOkr
            : {},
        emailLineHiddenTodayByProject: user.emailLineHiddenTodayByProject ? user.emailLineHiddenTodayByProject : {},
        emailLineHiddenTodayByConnection: user.emailLineHiddenTodayByConnection
            ? user.emailLineHiddenTodayByConnection
            : {},
    }
}

export function mapContactData(contactId, contact) {
    const emails = Array.from(
        new Set([...(Array.isArray(contact.emails) ? contact.emails : []), ...(contact.email ? [contact.email] : [])])
    ).filter(Boolean)
    return {
        uid: contactId,
        displayName: contact.displayName ? contact.displayName : '',
        photoURL: contact.photoURL ? contact.photoURL : '',
        photoURL50: contact.photoURL50 ? contact.photoURL50 : '',
        photoURL300: contact.photoURL300 ? contact.photoURL300 : '',
        company: contact.company ? contact.company : '',
        role: contact.role ? contact.role : '',
        description: contact.description ? contact.description : '',
        extendedDescription: contact.extendedDescription
            ? contact.extendedDescription
            : contact.description
              ? contact.description
              : '',
        hasStar: contact.hasStar ? contact.hasStar : '#FFFFFF',
        isPrivate: contact.isPrivate ? contact.isPrivate : false,
        isPublicFor: contact.isPublicFor ? contact.isPublicFor : [FEED_PUBLIC_FOR_ALL, contact.recorderUserId],
        recorderUserId: contact.recorderUserId ? contact.recorderUserId : '',
        email: contact.email ? contact.email : emails[0] || '',
        emails,
        phone: contact.phone ? contact.phone : '',
        lastEditorId: contact.lastEditorId ? contact.lastEditorId : '',
        lastEditionDate: contact.lastEditionDate ? contact.lastEditionDate : Date.now(),
        noteId: contact.noteId ? contact.noteId : null,
        isPremium: contact.isPremium ? contact.isPremium : false,
        lastVisitBoard: contact.lastVisitBoard ? contact.lastVisitBoard : {},
        lastVisitBoardInGoals: contact.lastVisitBoardInGoals ? contact.lastVisitBoardInGoals : {},
        assistantId: contact.assistantId ? contact.assistantId : '',
        isAssistantEnabled: contact.isAssistantEnabled,
        commentsData: contact.commentsData ? contact.commentsData : null,
        openTasksAmount: contact.openTasksAmount ? contact.openTasksAmount : 0,
        contactStatusId: contact.contactStatusId ? contact.contactStatusId : null,
        linkedInUrl: contact.linkedInUrl ? contact.linkedInUrl : '',
        projectMove: contact.projectMove || null,
        movingToOtherProjectId: contact.movingToOtherProjectId || null,
    }
}

export function mapProjectData(projectId, project, customData) {
    return {
        id: projectId,
        color: project.color ? project.color : PROJECT_COLOR_DEFAULT,
        created: project.created ? project.created : null,
        creatorId: project.creatorId ? project.creatorId : '',
        name: project.name ? project.name : '',
        description: project.description ? project.description : '',
        assistantId: project.assistantId ? project.assistantId : '',
        projectStartDate: project.projectStartDate ? project.projectStartDate : null,
        userIds: project.userIds ? project.userIds : [],
        isPrivate: project.isPrivate ? project.isPrivate : false,
        isShared: project.isShared ? project.isShared : PROJECT_PUBLIC,
        estimationType: project.estimationType ? project.estimationType : ESTIMATION_TYPE_TIME,
        lastActionDate: project.lastActionDate ? project.lastActionDate : moment().valueOf(),
        monthlyXp: project.monthlyXp ? project.monthlyXp : 0,
        monthlyTraffic: project.monthlyTraffic ? project.monthlyTraffic : 0,
        isTemplate: project.isTemplate || false,
        templateCreatorId: project.templateCreatorId ? project.templateCreatorId : '',
        guideProjectIds: project.guideProjectIds ? project.guideProjectIds : [],
        parentTemplateId: project.parentTemplateId ? project.parentTemplateId : '',
        activeFullSearch: project.activeFullSearch ? project.activeFullSearch : null,
        hourlyRatesData: project.hourlyRatesData ? project.hourlyRatesData : { currency: 'EUR', hourlyRates: {} },
        dayRateTimeLog: project.dayRateTimeLog
            ? {
                  enabled: project.dayRateTimeLog.enabled === true,
                  targetMinutes: project.dayRateTimeLog.targetMinutes || 480,
                  triggerTasks: project.dayRateTimeLog.triggerTasks || 5,
                  backfilledUntilByUser: project.dayRateTimeLog.backfilledUntilByUser || {},
                  backfillVersionByUser: project.dayRateTimeLog.backfillVersionByUser || {},
              }
            : {
                  enabled: false,
                  targetMinutes: 480,
                  triggerTasks: 5,
                  backfilledUntilByUser: {},
                  backfillVersionByUser: {},
              },
        lastChatActionDate: project.lastChatActionDate
            ? project.lastChatActionDate
            : moment().subtract(30, 'year').valueOf(),
        usersData: project.usersData ? project.usersData : {},
        workstreamIds: project.workstreamIds ? project.workstreamIds : [],
        globalAssistantIds: project.globalAssistantIds ? project.globalAssistantIds : [],
        taskGoalRoutingMode: project.taskGoalRoutingMode ? project.taskGoalRoutingMode : 'automatic',
        lastLoggedUserDate: project.lastLoggedUserDate
            ? project.lastLoggedUserDate
            : moment().subtract(1, 'year').valueOf(),
        active: project.active ? project.active : false,
        lastActionDate: project.lastActionDate ? project.lastActionDate : Date.now(),
        autoEstimation: project.autoEstimation === false ? false : true,
        sortIndexByUser: project.sortIndexByUser ? project.sortIndexByUser : {},
        goalMilestonesConfig: normalizeGoalMilestonesConfig(project.goalMilestonesConfig),
        focusAreas: project.focusAreas || {},
        contactStatuses: project.contactStatuses ? project.contactStatuses : {},
        gitlabRepoUrl: project.gitlabRepoUrl ? project.gitlabRepoUrl : '',
        gitlabBaseBranch: project.gitlabBaseBranch ? project.gitlabBaseBranch : '',
        gitlabHost: project.gitlabHost ? project.gitlabHost : '',
        gitlabConnectedAt: project.gitlabConnectedAt ? project.gitlabConnectedAt : null,
        githubRepoUrl: project.githubRepoUrl ? project.githubRepoUrl : '',
        githubBaseBranch: project.githubBaseBranch ? project.githubBaseBranch : '',
        githubHost: project.githubHost ? project.githubHost : '',
        githubApiBase: project.githubApiBase ? project.githubApiBase : '',
        githubConnectedAt: project.githubConnectedAt ? project.githubConnectedAt : null,
        vmGolden: project.vmGolden ? project.vmGolden : null,
        // The `browser_automation` tool's per-project configuration (allowlist, on/off, limits).
        // Normalized here so every reader gets the same shape and an absent field is an empty
        // allowlist — which, being default-deny, means browsing is off.
        browserAutomation: {
            enabled: project.browserAutomation ? project.browserAutomation.enabled !== false : true,
            // Anything that is not exactly 'all_public' is 'selected'. Same rule as the server's
            // `normalizeAccessMode`, and for the same reason: an unknown value has to land on
            // "only the hosts somebody listed", never on "the whole internet".
            accessMode: project.browserAutomation?.accessMode === 'all_public' ? 'all_public' : 'selected',
            allowedDomains: Array.isArray(project.browserAutomation?.allowedDomains)
                ? project.browserAutomation.allowedDomains
                : [],
            deniedDomains: Array.isArray(project.browserAutomation?.deniedDomains)
                ? project.browserAutomation.deniedDomains
                : [],
            allowSearchSubmit: project.browserAutomation ? project.browserAutomation.allowSearchSubmit !== false : true,
            limits:
                project.browserAutomation?.limits && typeof project.browserAutomation.limits === 'object'
                    ? project.browserAutomation.limits
                    : {},
        },
        ...customData,
    }
}

export function mapWorkstreamData(wstreamId, workstreamData) {
    return {
        uid: wstreamId,
        displayName: workstreamData?.displayName || 'Workstream',
        description: workstreamData?.description || '',
        projectId: workstreamData?.projectId || '',
        lastVisitBoard: workstreamData?.lastVisitBoard || {},
        lastVisitBoardInGoals: workstreamData?.lastVisitBoardInGoals || {},
        userIds: workstreamData?.userIds || [],
        created: workstreamData?.created || Date.now(),
        creatorId: workstreamData?.creatorId || '',
        lastEditionDate: workstreamData?.lastEditionDate || Date.now(),
        lastEditorId: workstreamData?.lastEditorId || workstreamData?.creatorId || '',
        photoURL: DEFAULT_WORKSTREAM_ID,
    }
}

/**
 * Server time in epoch milliseconds.
 *
 * Both of these used to write and then read the GLOBAL `/info/currentTime`
 * singleton — a document every user of the app contends on, read back through
 * an unbounded recursion, on the note-autosave critical path. They now read a
 * background-measured client/server clock offset instead (`utils/serverClock.js`),
 * so they cost no I/O, cannot hang offline, and contend with nothing (AT-2340).
 *
 * `getFirebaseTimestampDirectly` stays `async` so its existing `await` /
 * `.then()` call sites are unchanged.
 */
export function getFirebaseTimestamp() {
    return getServerTimestampNow()
}

export async function getFirebaseTimestampDirectly() {
    return getServerTimestampNow()
}

/**
 * Fancy ID generator that creates 20-character string identifiers with the following properties:
 *
 * 1. They're based on timestamp so that they sort *after* any existing ids.
 * 2. They contain 72-bits of random data after the timestamp so that IDs won't collide with other clients' IDs.
 * 3. They sort *lexicographically* (so the timestamp is converted to characters that will sort properly).
 * 4. They're monotonically increasing.  Even if you generate more than one in the same timestamp, the
 *    latter ones will sort after the former ones.  We do this by using the previous random bits
 *    but "incrementing" them by 1 (only in the case of a timestamp collision).
 */
export function getId() {
    // Modeled after base64 web-safe chars, but ordered by ASCII.
    const PUSH_CHARS = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz'

    // Timestamp of last push, used to prevent local collisions if you push twice in one ms.
    lastPushTime = 0

    // We generate 72-bits of randomness which get turned into 12 characters and appended to the
    // timestamp to prevent collisions with other clients.  We store the last characters we
    // generated because in the event of a collision, we'll use those same characters except
    // "incremented" by one.
    let lastRandChars = []

    let now = new Date().getTime()
    let duplicateTime = now === lastPushTime
    lastPushTime = now

    let timeStampChars = new Array(8)
    for (let i = 7; i >= 0; i--) {
        timeStampChars[i] = PUSH_CHARS.charAt(now % 64)
        // NOTE: Can't use << here because javascript will convert to int and lose the upper bits.
        now = Math.floor(now / 64)
    }
    if (now !== 0) throw new Error('We should have converted the entire timestamp.')

    let id = timeStampChars.join('')

    if (!duplicateTime) {
        for (i = 0; i < 12; i++) {
            lastRandChars[i] = Math.floor(Math.random() * 64)
        }
    } else {
        // If the timestamp hasn't changed since last push, use the same random number, except incremented by 1.
        for (i = 11; i >= 0 && lastRandChars[i] === 63; i--) {
            lastRandChars[i] = 0
        }
        lastRandChars[i]++
    }
    for (i = 0; i < 12; i++) {
        id += PUSH_CHARS.charAt(lastRandChars[i])
    }
    if (id.length != 20) throw new Error('Length should be 20.')

    return id
}

////////////////////FEEDS//////////////////////////

////////////UTILITIES FEEDS//////////////

export function generateCurrentDateObject() {
    const currentDate = moment()
    const currentDateFormated = currentDate.format('DDMMYYYY')
    const currentMilliseconds = currentDate.valueOf()
    return { currentDate, currentDateFormated, currentMilliseconds }
}

export function processLocalFeeds(projectId, feedObject, objectId, feed, feedId, params) {
    let idType
    if (feedObject.type === 'task') {
        idType = 'taskId'
    } else if (feedObject.type === 'contact') {
        idType = 'contactId'
    } else if (feedObject.type === 'project') {
        idType = 'projectId'
    } else if (feedObject.type === 'user') {
        idType = 'userId'
    } else if (feedObject.type === 'note') {
        idType = 'noteId'
    } else if (feedObject.type === 'goal') {
        idType = 'goalId'
    } else if (feedObject.type === 'skills') {
        idType = 'skillId'
    } else if (feedObject.type === 'assistants') {
        idType = 'assistantId'
    }

    const localObject = { ...feedObject, id: objectId }
    const localFeed = { ...feed, id: feedId, [idType]: objectId, showLikeNew: false }
    store.dispatch(setNewLocalFeedData(projectId, localObject, localFeed, params))
}

export async function loadFeedObject(projectId, objectId, objectTypes, dateFormated, lastChangeDate, batch) {
    let feedObject
    if (batch.feedObjects && batch.feedObjects[objectId]) {
        feedObject = batch.feedObjects[objectId]
    } else {
        feedObject = ensureMemberWideFeedObjectAudience(
            objectTypes,
            await getFeedObjectLastState(projectId, objectTypes, objectId)
        )
        if (!feedObject) {
            feedObject = await generateMissingFeedObject(projectId, dateFormated, objectTypes, objectId, lastChangeDate)
        }
        if (!feedObject) return null
        batch.feedObjects = { ...batch.feedObjects, [objectId]: feedObject }
    }
    feedObject.lastChangeDate = lastChangeDate
    return feedObject
}

/**
 * Re-privatises the stored activity of an object after its privacy changed. This is the browser
 * half: it rewrites what the signed-in user can read (own followed store, shared store, the
 * object's history) and clears the unread counters of the members that lost access. The followed
 * stores of OTHER members are unreachable from a browser under firestore.rules, and are reconciled
 * by the object's own update trigger (`functions/Feeds/objectFeedPrivacy.js`). See
 * `utils/backends/Feeds/feedPrivacy.js` for the rule constraints that shape this.
 *
 * Callers do not await this; the `feedObject` mutation is synchronous because they read the new
 * privacy off it right away, and nothing here can reject — a feed that fails to update is
 * reported, not surfaced as an uncaught rejection in the console.
 */
export async function addPrivacyForFeedObject(projectId, isPrivate, feedObject, objectId, objectTypes, isPublicFor) {
    feedObject.isPublicFor = isPublicFor

    const loggedUserId = store.getState().loggedUser?.uid
    const batch = new BatchWrapper(db)
    if (isPrivate) {
        const { usersWithoutAccess } = getFeedPrivacyReaders(isPublicFor, getProjectUsersIds(projectId))
        usersWithoutAccess.forEach(userId => {
            deleteObjectFeedCounter(projectId, userId, objectId, objectTypes, BOTH_TABS, batch)
        })
    }

    try {
        await applyVisibleFeedPrivacy(db, batch, {
            projectId,
            objectId,
            objectTypes,
            isPublicFor,
            loggedUserId,
            readerId: getLoggedUserAccessReaderId(),
        })
        await batch.commit()
    } catch (error) {
        console.warn('[feeds privacy] Could not re-privatise the visible activity of an object', {
            projectId,
            objectTypes,
            objectId,
            code: error?.code,
            message: error?.message,
        })
    }
}

///// LAST STATE FEED OBJECTS MODELS ///////////

export async function getFeedObjectLastState(projectId, objectType, objectId) {
    const objectLastState = await db.doc(`/feedsObjectsLastStates/${projectId}/${objectType}/${objectId}`).get()
    return objectLastState.data()
}

export async function setFeedObjectLastState(projectId, objectType, objectId, objectLastState, batch) {
    const stateRef = db.doc(`/feedsObjectsLastStates/${projectId}/${objectType}/${objectId}`)
    batch.set(stateRef, objectLastState, { merge: true })
}

/////  UTILS FUNCTIONS

export const updateTasksFeedsAmountOfSubtasks = async (
    projectId,
    taskId,
    subtaskId,
    currentDateFormated,
    amountVariation,
    batch
) => {
    const feedObjectRef = db.doc(`/projectsFeeds/${projectId}/${currentDateFormated}/${taskId}`)
    const subtaskIds =
        amountVariation > 0
            ? firebase.firestore.FieldValue.arrayUnion(subtaskId)
            : firebase.firestore.FieldValue.arrayRemove(subtaskId)
    const taskChanges = { subtaskIds }
    batch.set(feedObjectRef, taskChanges, { merge: true })
    setFeedObjectLastState(projectId, 'tasks', taskId, taskChanges, batch)
}

////// OBJECTS FEEDS GENERATORS /////

export function generateFeedModel({ feedType, lastChangeDate, entryText, feedCreator, objectId, isPublicFor }) {
    const { uid } = feedCreator
    const feed = {
        type: feedType,
        lastChangeDate,
        creatorId: uid,
        objectId,
        isPublicFor: isPublicFor ? isPublicFor : [FEED_PUBLIC_FOR_ALL],
    }

    if (entryText) feed.entryText = entryText
    const feedId = getId()
    return { feed, feedId }
}

export function globalInnerFeedsGenerator(
    projectId,
    objectTypes,
    feedObjectId,
    feed,
    feedId,
    creatorId,
    batch,
    disabledLastInteraction
) {
    batch.set(db.doc(`projectsInnerFeeds/${projectId}/${objectTypes}/${feedObjectId}/feeds/${feedId}`), feed)
    // if (feedObjectId !== creatorId) {
    //     batch.set(db.doc(`projectsInnerFeeds/${projectId}/users/${creatorId}/feeds/${feedId}`), feed)
    // }

    setLastActionDate(projectId, feed.lastChangeDate, batch)
}

function setLastActionDate(projectId, lastActionDate, batch) {
    if (!batch.lastActionDate) {
        batch.lastActionDate = lastActionDate
        batch.set(db.doc(`projects/${projectId}`), { lastActionDate }, { merge: true })
    }
}

///////////////ATTACHMENTS PROCESS ////////////////////////

export async function storeAttachment(projectId, attachment, inNotes) {
    const path = !inNotes ? 'feedAttachments' : 'notesAttachments'
    const { name } = attachment
    const currentDateFormated = moment().format('DDMMYYYY')
    const randomHash = getId()
    const loggedUserId = store.getState().loggedUser.uid
    const attachmentUri = await putAttachmentAsUploader(
        firebase.storage().ref(),
        `${path}/${currentDateFormated}/${randomHash}/${name}`,
        attachment,
        loggedUserId
    )
    updateQuotaTraffic(projectId, loggedUserId, attachment.size / 1024 / 1024)
    return attachmentUri
}

export async function storeConvertedVideos(projectId, attachment) {
    const path = 'notesAttachments'
    const { name } = attachment
    const currentDateFormated = moment().format('DDMMYYYY')
    const randomHash = getId()
    const loggedUserId = store.getState().loggedUser.uid
    const attachmentUri = await putAttachmentAsUploader(
        firebase.storage().ref(),
        `${path}/${currentDateFormated}/${randomHash}/${name}`,
        attachment,
        loggedUserId
    )
    updateQuotaTraffic(projectId, loggedUserId, attachment.size / 1024 / 1024)
    return new Promise(function (resolve, reject) {
        // The server derives the output path from the uploaded object and checks project membership.
        connectToConverter({ videoUri: attachmentUri, projectId })
            .then(({ data }) => resolve(data.url))
            .catch(error => {
                console.log(error)
                reject({ JSON })
            })
    })
}

////////////////////// NOTIFICATION EMAIL SYSTEM ////////////////////////
/**
 * Whether `userId` is a current member of the (mapped) project. Exported for the notification
 * fan-out and its tests; the project document is the authority on membership (see firestore.rules).
 */
export function isCurrentProjectMember(project, userId) {
    return !!userId && Array.isArray(project?.userIds) && project.userIds.includes(userId)
}

async function registerFeedEmail(projectId, userId, objectsType, objectId, feed, feedObject, notificationData) {
    const batch = new BatchWrapper(db)
    const followers = (await db.doc(`followers/${projectId}/${objectsType}/${objectId}`).get()).data()
    const project = await getProjectData(projectId)

    // A feed recipient is not necessarily a user: a workflow task's assistant reviewer and a
    // member who has since left both reach here through the followers list. Neither has a
    // users/ document this client may read — the read rule dereferences resource.data, so a
    // missing document is a rules evaluation ERROR (permission-denied) and getUserData reports
    // it as an account anomaly. Only a current member can receive an email, so decide that from
    // the project document already in hand instead of asserting the read (AT-2428).
    if (!isCurrentProjectMember(project, userId)) return

    if (
        objectsType === 'customs' ||
        (followers && followers.usersFollowing && followers.usersFollowing.includes(userId))
    ) {
        // this will allow to get the real data from DB
        // in case the local data is not up to date
        let user = await getUserData(userId, false)

        if (user?.receiveEmails) {
            switch (objectsType) {
                case 'projects':
                    registerEmailDataForProjects(user, objectId, project, feed, feedObject, batch, notificationData) //Push N. Done
                    break
                case 'users':
                    registerEmailDataForUsers(user, objectId, project, feed, feedObject, batch, notificationData) // Push N. Done
                    break
                case 'contacts':
                    registerEmailDataForContacts(user, objectId, project, feed, feedObject, batch, notificationData)
                    break
                case 'tasks':
                    await registerEmailDataForTasks(user, objectId, project, feed, feedObject, batch, notificationData) //Push N. Done
                    break
            }
        }
    }
    batch.commit()
}

async function sendPushNotifications(projectId, userId, objectsType, objectId, feed, feedObject, notificationData) {
    const { creatorName, kickedUserName, oldAssigneeName, newAssigneeName, assigneeName, ratedFeedOwnerName } =
        notificationData

    const followers = (await db.doc(`followers/${projectId}/${objectsType}/${objectId}`).get()).data()
    const project = mapProjectData(projectId, (await db.doc(`projects/${projectId}`).get()).data())

    // Same gate as registerFeedEmail: a follower that is not a current member (an assistant
    // reviewer, a departed member) has no readable users/ document and gets no push either.
    if (!isCurrentProjectMember(project, userId)) return

    if (followers && followers.usersFollowing && followers.usersFollowing.includes(userId)) {
        // this will allow to get the real data from DB
        // in case the local data is not up to date
        let user = await getUserData(userId, false)
        let extraTxt = feed.entryText ? `${creatorName} ${feed.entryText}` : ''
        let reviewerName

        if (user?.pushNotificationsStatus) {
            switch (objectsType) {
                case 'projects':
                    switch (feed.type) {
                        case FEED_PROJECT_COLOR_CHANGED:
                            extraTxt = `${creatorName} changed color • From ${feed.oldColor} to ${feed.newColor}`
                            break
                        case FEED_PROJECT_KICKED_MEMBER:
                            extraTxt = `${creatorName} kicked out a member • ${kickedUserName}`
                            break
                        case FEED_PROJECT_GIVE_KARMA:
                            extraTxt = `${creatorName} gave Karma Point • To ${ratedFeedOwnerName}`
                            break
                        default:
                            break
                    }
                    sendPushNotification({
                        projectId,
                        objectType: objectsType,
                        objectId,
                        type: 'Updates Notification',
                        body: `${feedObject.name}\n  ${extraTxt}`,
                        userIds: [user.uid],
                        link: `${window.location.origin}/project/${projectId}/properties`,
                    })
                    break
                    if (
                        [FEED_USER_WORKFLOW_ADDED, FEED_USER_WORKFLOW_REMOVE, FEED_USER_WORKFLOW_CHANGED].includes(
                            feed.type
                        )
                    ) {
                        reviewerName =
                            TasksHelper.getUserInProject(projectId, feed.reviewerUserId).displayName.split(' ')[0] ||
                            TasksHelper.getContactInProject(projectId, feed.reviewerUserId).displayName.split(' ')[0]
                    }
                case 'users':
                    const { shortName } = getUserPresentationDataInProject(projectId, feedObject.userId)

                    switch (feed.type) {
                        case FEED_USER_FOLLOWING_ALL_MEMBERS:
                            extraTxt = `${creatorName} started following all ${project.name} project members`
                            break
                        case FEED_USER_ALL_MEMBERS_FOLLOWING:
                            extraTxt = `All ${project.name} project members started following the user`
                            break
                        case FEED_USER_WORKFLOW_ADDED:
                            extraTxt = `${creatorName} added ${reviewerName} in ${shortName}'s workflow • Step name: ${feed.description}`
                            break
                        case FEED_USER_WORKFLOW_REMOVE:
                            extraTxt = `${creatorName} removed ${reviewerName} in ${shortName}'s workflow • Step name: ${feed.description}`
                            break
                        case FEED_USER_WORKFLOW_CHANGED:
                            extraTxt = `${creatorName} changed ${reviewerName} in ${shortName}'s workflow • Step name: ${feed.description}`
                            break
                        default:
                            break
                    }
                    sendPushNotification({
                        projectId,
                        objectType: objectsType,
                        objectId,
                        type: 'Updates Notification',
                        body: `${project.name}\n  👤 ${shortName}\n ${extraTxt}`,
                        userIds: [user.uid],
                        link: `${window.location.origin}${getDvMainTabLink(projectId, feedObject.userId, 'users')}`,
                    })
                    break

                case 'tasks':
                    switch (feed.type) {
                        case FEED_TASK_ASSIGNEE_CHANGED:
                            extraTxt = `${creatorName} changed assignee • From ${oldAssigneeName} To ${newAssigneeName}`
                            break
                        case FEED_TASK_MOVED_IN_WORKFLOW:
                            extraTxt = `${creatorName} send ${
                                feed.isForward ? 'forward' : 'backward'
                            } in Workflow • From ${feed.fromStepDescription} to ${feed.toStepDescription}`
                            break
                        case FEED_TASK_GIVE_KARMA:
                            extraTxt = `${creatorName} gave Karma Point • To ${ratedFeedOwnerName} ${feed.comment}`
                            break
                        case FEED_TASK_TO_ANOTHER_USER:
                            extraTxt = `${creatorName} created a task assigned to ${assigneeName}`
                            break
                        case FEED_TASK_PROJECT_CHANGED_TO:
                            extraTxt = `${creatorName} changed project • Moved to ${feed.projectName}`
                            break
                        case FEED_TASK_PROJECT_CHANGED_FROM:
                            extraTxt = `${creatorName} changed project • Moved from ${feed.projectName}`
                            break
                        default:
                            break
                    }
                    sendPushNotification({
                        projectId,
                        objectType: objectsType,
                        objectId,
                        type: 'Updates Notification',
                        body: `${project.name}\n  ✔ ${feedObject.name}\n ${extraTxt}`,
                        userIds: [user.uid],
                        link: `${window.location.origin}/projects/${projectId}/tasks/${feedObject.taskId}/properties`,
                    })
                    break
            }
        }
    }
}

function registerEmailDataForProjects(user, objectId, project, feed, feedObject, batch, notificationData) {
    const {
        creatorName,
        creatorPhotoURL,
        kickedUserName,
        kickedUserAvatarURL,
        ratedFeedOwnerName,
        ratedFeedOwnerAvatar,
    } = notificationData

    const userData = { email: user.notificationEmail ? user.notificationEmail : user.email, timezone: user.timezone }
    const projectId = project.id

    const objectData = {
        feedObjectType: FEED_PROJECT_OBJECT_TYPE,
        feedDate: Date.now(),
        feedProjectName: feedObject.name,
        feedProjectColor: feedObject.color,
        feedLinkTopic: 'project',
        feedLink: `project/${projectId}/properties`,
    }

    const feedData = {
        feedTime: Date.now(),
        feedOwnerName: creatorName,
        feedOwnerPhotoURL: creatorPhotoURL,
    }

    /**
     * Default will fire for:
     * [ FEED_PROJECT_CREATED | FEED_PROJECT_PRIVACY_CHANGED | FEED_PROJECT_TITLE_CHANGED |
     * FEED_PROJECT_DESCRIPTION_CHANGED | FEED_PROJECT_ARCHIVED_UNARCHIVED | FEED_PROJECT_SENT_INVITATION |
     * FEED_PROJECT_DECLINED_INVITATION | FEED_PROJECT_FOLLOWED | FEED_PROJECT_UNFOLLOWED | FEED_PROJECT_ESTIMATION_TYPE_CHANGED ]
     */

    switch (feed.type) {
        case FEED_PROJECT_COLOR_CHANGED:
            feedData.feedAction = 'changed color • From '
            feedData.feedPrevColor = feed.oldColor
            feedData.feedCurrColor = feed.newColor
            break
        case FEED_PROJECT_KICKED_MEMBER:
            feedData.feedAction = 'kicked out a member • '
            feedData.FeedKickedUserName = kickedUserName
            feedData.FeedKickedUserPhoto = kickedUserAvatarURL
            break
        case FEED_PROJECT_GIVE_KARMA:
            feedData.feedAction = 'gave Karma Point • To'
            feedData.feedKarmaUserPhoto = ratedFeedOwnerAvatar
            feedData.feedKarmaUserName = ratedFeedOwnerName
            break
        case FEED_PROJECT_GUIDE_CHANGED:
            feedData.feedAction = 'added new community project'
            break
        default:
            feedData.feedOwnerName = null
            feedData.feedAction = feed.entryText
            break
    }

    batch.set(db.doc(`/notifications/${user.uid}`), userData, { merge: true })
    batch.set(db.doc(`/notifications/${user.uid}/objects/project@${objectId}`), objectData, { merge: true })
    batch.set(db.doc(`/notifications/${user.uid}/objects/project@${objectId}/feeds/${getId()}`), feedData, {
        merge: true,
    })
}

function registerEmailDataForUsers(user, objectId, project, feed, feedObject, batch, notificationData) {
    const { creatorName, creatorPhotoURL, ratedFeedOwnerAvatar, ratedFeedOwnerName } = notificationData

    const userData = { email: user.notificationEmail ? user.notificationEmail : user.email, timezone: user.timezone }
    const projectId = project.id

    const { shortName, photoURL } = getUserPresentationDataInProject(projectId, feedObject.userId)
    const objectData = {
        feedObjectType: FEED_USER_OBJECT_TYPE,
        feedDate: Date.now(),
        feedUserName: shortName,
        feedUserPhotoURL: photoURL,
        feedProjectName: project.name,
        feedProjectColor: project.color,
        feedLinkTopic: 'project member',
        feedLink: getDvMainTabLink(projectId, feedObject.userId, 'users'),
    }

    const feedData = {
        feedTime: Date.now(),
        feedOwnerName: creatorName,
        feedOwnerPhotoURL: creatorPhotoURL,
        feedProjectColor: project.color,
    }

    /**
     * Default will fire for:
     * [ FEED_USER_JOINED | FEED_USER_ROLE_CHANGED | FEED_USER_COMPANY_CHANGED |
     *   FEED_USER_FOLLOWED | FEED_USER_UNFOLLOWED | FEED_USER_FOLLOWING_ALL_MEMBERS
     *   FEED_USER_ALL_MEMBERS_FOLLOWING ]
     */

    switch (feed.type) {
        case FEED_USER_GIVE_KARMA:
            feedData.feedAction = 'gave Karma Point • To'
            feedData.feedKarmaUserPhoto = ratedFeedOwnerAvatar
            feedData.feedKarmaUserName = ratedFeedOwnerName
            break
        case FEED_USER_FOLLOWING_ALL_MEMBERS:
            feedData.feedAction = 'started following all'
            feedData.feedExtraAction = `${project.name} project members`
            break
        case FEED_USER_ALL_MEMBERS_FOLLOWING:
            delete feedData.feedOwnerName
            delete feedData.feedOwnerPhotoURL
            feedData.feedProjectAction = `All ${project.name} project members started following the user`
            break
        case FEED_USER_WORKFLOW_ADDED:
            feedData.feedAction = ''
            feedData.feedExtraAction = ''
            break
        case FEED_USER_WORKFLOW_REMOVE:
            feedData.feedAction = ''
            feedData.feedExtraAction = ''
            break
        case FEED_USER_WORKFLOW_CHANGED:
            feedData.feedAction = ''
            feedData.feedExtraAction = ''
            break
        default:
            feedData.feedOwnerName = null
            feedData.feedAction = feed.entryText
            break
    }

    batch.set(db.doc(`/notifications/${user.uid}`), userData, { merge: true })
    batch.set(db.doc(`/notifications/${user.uid}/objects/user@${objectId}`), objectData, { merge: true })
    batch.set(db.doc(`/notifications/${user.uid}/objects/user@${objectId}/feeds/${getId()}`), feedData, { merge: true })
}

export function registerEmailDataForContacts(user, objectId, project, feed, feedObject, batch, notificationData) {
    const { creatorName, creatorPhotoURL, ratedFeedOwnerName, ratedFeedOwnerAvatar } = notificationData

    const userData = { email: user.notificationEmail ? user.notificationEmail : user.email, timezone: user.timezone }
    const projectId = project.id

    const objectData = {
        feedObjectType: FEED_CONTACT_OBJECT_TYPE,
        feedDate: Date.now(),
        feedContactName: feedObject.name,
        feedContactPhotoURL: feedObject.avatarUrl,
        feedProjectName: project.name,
        feedProjectColor: project.color,
        feedLinkTopic: 'project relevant person',
        feedLink: getDvMainTabLink(projectId, feedObject.contactId, 'contacts'),
    }

    const feedData = {
        feedTime: Date.now(),
        feedOwnerName: creatorName,
        feedOwnerPhotoURL: creatorPhotoURL,
    }

    /**
     * Default will fire for:
     * [ FEED_CONTACT_EMAIL_CHANGED | FEED_CONTACT_PHONE_NUMBER_CHANGED | FEED_CONTACT_PRIVACY_CHANGED |
     *   FEED_CONTACT_ROLE_CHANGED | FEED_CONTACT_NAME_CHANGED | FEED_CONTACT_COMPANY_CHANGED |
     *   FEED_CONTACT_DELETED | FEED_CONTACT_FOLLOWED | FEED_CONTACT_UNFOLLOWED ]
     */

    switch (feed.type) {
        case FEED_CONTACT_ADDED:
            feedData.feedAction = `added relevant person • ${feedObject.name}`
            break
        case FEED_CONTACT_PICTURE_CHANGED:
            feedData.feedAction = 'changed picture • From '
            feedData.feedPrevPhoto = feed.oldContactPhotoURL
            feedData.feedCurrPhoto = feed.newContactPhotoURL
            break
        case FEED_CONTACT_GIVE_KARMA:
            feedData.feedAction = 'gave Karma Point • To'
            feedData.feedKarmaUserPhoto = ratedFeedOwnerAvatar
            feedData.feedKarmaUserName = ratedFeedOwnerName
            break
        default:
            feedData.feedOwnerName = null
            feedData.feedAction = feed.entryText
            break
    }

    batch.set(db.doc(`/notifications/${user.uid}`), userData, { merge: true })
    batch.set(db.doc(`/notifications/${user.uid}/objects/contact@${objectId}`), objectData, { merge: true })
    batch.set(db.doc(`/notifications/${user.uid}/objects/contact@${objectId}/feeds/${getId()}`), feedData, {
        merge: true,
    })
}

export async function registerEmailDataForTasks(user, objectId, project, feed, feedObject, batch, notificationData) {
    const {
        creatorName,
        creatorPhotoURL,
        oldAssigneeName,
        newAssigneeName,
        oldAssigneeAvatarURL,
        newAssigneeAvatarURL,
        assigneeName,
        assigneeAvatarURL,
        fromStepAvatarURL,
        toStepAvatarURL,
        ratedFeedOwnerAvatar,
        ratedFeedOwnerName,
    } = notificationData

    const userData = { email: user.notificationEmail ? user.notificationEmail : user.email, timezone: user.timezone }
    const projectId = project.id

    let assignee = { displayName: 'Unknown user', photoURL: `${window.location.origin}/icons/Generic-User24px.png` }

    if (feedObject.userId != null && feedObject.userId.length > 0) {
        const assigneeData = (await db.doc(`users/${feedObject.userId}`).get()).data()
        if (assigneeData != null && assigneeData.displayName?.length > 0) {
            assignee = assigneeData
        }
    }

    const objectData = {
        feedObjectType: FEED_TASK_OBJECT_TYPE,
        feedDate: Date.now(),
        feedTaskTitle: TasksHelper.transformTitleMetadata(feedObject.name, projectId),
        feedTaskStatus: feedObject.isDeleted ? 'deleted' : feedObject.isDone ? 'done' : 'open',
        feedTaskTags: [],
        feedProjectName: project.name,
        feedProjectColor: project.color,
        feedAssigneeName: assignee.displayName,
        feedAssigneePhoto: assignee.photoURL,
        feedLinkTopic: 'task',
        feedLink: `projects/${projectId}/tasks/${feedObject.taskId}/properties`,
        feedSubtask: feedObject.parentId != null && feedObject.parentId.length > 0 ? 1 : 0,
    }

    const feedData = {
        feedTime: Date.now(),
        feedOwnerName: creatorName,
        feedOwnerPhotoURL: creatorPhotoURL,
    }

    // add task tags
    if (feedObject.commentsAmount && feedObject.commentsAmount > 0) {
        objectData.feedTaskTags.push({ icon: 'message-circle', text: `${feedObject.commentsAmount} Comments` })
    }
    if (feedObject.assigneeEstimation && feedObject.assigneeEstimation > 0) {
        objectData.feedTaskTags.push({
            icon: `count-circle-${getEstimationIconByValue(projectId, feedObject.assigneeEstimation)}`,
            text: getEstimationTagText(projectId, feedObject.assigneeEstimation),
        })
    }
    if (feedObject.recurrence && feedObject.recurrence.toLowerCase() !== RECURRENCE_NEVER) {
        objectData.feedTaskTags.push({ icon: 'rotate-cw', text: getRecurrenceLabel(feedObject.recurrence) })
    }

    /**
     * Default will fire for:
     * [ FEED_TASK_CREATED | FEED_TASK_DELETED | FEED_TASK_TITLE_CHANGED | FEED_TASK_DUE_DATE_CHANGED |
     *   FEED_TASK_ASSIGNEE_ESTIMATION_CHANGED | FEED_TASK_RECURRENCE_CHANGED | FEED_TASK_PROJECT_CHANGED_TO |
     *   FEED_TASK_PROJECT_CHANGED_FROM | FEED_TASK_PRIVACY_CHANGED | FEED_TASK_HIGHLIGHTED_CHANGED | FEED_TASK_FOCUS_CHANGED | FEED_TASK_ASSISTANT_CHANGED |
     *   FEED_TASK_REVIEWER_ESTIMATION_CHANGED | FEED_TASK_CHECKED_DONE | FEED_TASK_UNCHECKED_DONE | FEED_TASK_FOLLOWED
     * | FEED_TASK_UNFOLLOWED | FEED_TASK_OBSERVER_ESTIMATION_CHANGED ]
     */

    switch (feed.type) {
        case FEED_TASK_ASSIGNEE_CHANGED:
            feedData.feedAction = 'changed assignee • From '
            feedData.feedPrevPhoto = oldAssigneeAvatarURL
            feedData.feedCurrPhoto = newAssigneeAvatarURL
            feedData.feedPrevName = oldAssigneeName
            feedData.feedCurrName = newAssigneeName
            break
        case FEED_TASK_MOVED_IN_WORKFLOW:
            feedData.feedAction = `send ${feed.isForward ? 'forward' : 'backward'} in Workflow • From `
            feedData.feedPrevPhoto = fromStepAvatarURL
            feedData.feedCurrPhoto = toStepAvatarURL
            feedData.feedPrevName = feed.fromStepDescription
            feedData.feedCurrName = feed.toStepDescription
            break
        case FEED_TASK_GIVE_KARMA:
            feedData.feedAction = 'gave Karma Point • To'
            feedData.feedKarmaUserPhoto = ratedFeedOwnerAvatar
            feedData.feedKarmaUserName = ratedFeedOwnerName
            break
        case FEED_TASK_TO_ANOTHER_USER:
            feedData.feedOwnerName = creatorName
            feedData.feedAction = 'created a task assigned to'
            feedData.feedAssigneeAvatarURL = assigneeAvatarURL
            feedData.feedAssigneeName = assigneeName
            break
        case FEED_TASK_PROJECT_CHANGED_TO:
            feedData.feedOwnerName = creatorName
            feedData.feedAction = 'changed project • Moved to'
            feedData.feedTargetProjectName = feed.projectName
            feedData.feedTargetProjectColor = feed.projectColor
            break
        case FEED_TASK_PROJECT_CHANGED_FROM:
            feedData.feedOwnerName = creatorName
            feedData.feedAction = 'changed project • Moved from'
            feedData.feedTargetProjectName = feed.projectName
            feedData.feedTargetProjectColor = feed.projectColor
            break
        case FEED_TASK_PARENT_GOAL:
            feedData.feedOwnerName = creatorName
            feedData.feedAction = 'changed linked goal'
            break
        default:
            feedData.feedOwnerName = null
            feedData.feedAction = feed.entryText
            break
    }

    batch.set(db.doc(`/notifications/${user.uid}`), userData, { merge: true })
    batch.set(db.doc(`/notifications/${user.uid}/objects/task@${objectId}`), objectData, { merge: true })
    batch.set(db.doc(`/notifications/${user.uid}/objects/task@${objectId}/feeds/${getId()}`), feedData, { merge: true })
}

let endOfToday = null

export function initTimeProvider() {
    endOfToday = moment().endOf('day').toDate().getTime()
    const intervale = setInterval(() => {
        if (Date.now() > endOfToday) {
            clearInterval(intervale)
            store.dispatch(setShowNewDayNotification(true))
        }
    }, 60000)
}

//NOTES

/**
 * `announcement` is for a note that comes into being without this user at the keyboard, such as one of a
 * recorded meeting (AT-3399): `creator` (the assistant) is the author in the feed, and the note counts as
 * unread for this user too, as with the meeting notes of alldone.team.
 */
export async function createNoteFeedsChain(projectId, noteId, noteData, announcement = null) {
    const feedCreator = store.getState().loggedUser
    const batch = new BatchWrapper(db)
    batch.notifiesLoggedUser = !!announcement

    const mentionedUserIds = getMentionedUsersIdsWhenEditText(noteData.extendedTitle, '')
    insertFollowersUserToFeedChain(mentionedUserIds, [], [noteData.userId], noteId, batch)

    await createNoteCreatedFeed(projectId, noteData, noteId, batch, announcement?.creator)

    if (noteData.isPrivate) {
        await createNotePrivacyChangedFeed(projectId, noteId, true, noteData.isPublicFor, batch)
    }

    const hasStar = noteData.hasStar.toLowerCase() !== '#ffffff'
    if (hasStar) {
        await updateNoteHighlightFeedsChain(projectId, true, noteId)
    }

    if (noteData.stickyData.days > 0) {
        await updateNoteStickyDataFeedsChain(projectId, noteData.stickyData.days, noteId)
    }

    await processFollowersWhenEditTexts(
        projectId,
        FOLLOWER_NOTES_TYPE,
        noteId,
        noteData,
        feedCreator.uid !== noteData.userId ? [...mentionedUserIds, noteData.userId] : mentionedUserIds,
        true,
        batch
    )

    await batch.commit()
}

export async function createNoteUpdatedFeedsChain(projectId, noteId, noteData, oldNoteData) {
    const batch = new BatchWrapper(db)

    await updateNoteTitleFeedsChain(projectId, oldNoteData, noteData.extendedTitle, noteId)

    if (noteData.isPrivate !== oldNoteData.isPrivate) {
        await createNotePrivacyChangedFeed(projectId, noteId, noteData.isPrivate, noteData.isPublicFor, batch)
    }

    const hasStar = noteData.hasStar.toLowerCase() !== '#ffffff'
    const oldHasStar = oldNoteData.hasStar.toLowerCase() !== '#ffffff'
    if (hasStar !== oldHasStar) {
        await updateNoteHighlightFeedsChain(projectId, hasStar, noteId)
    }

    if (noteData.stickyData.days !== oldNoteData.stickyData.days) {
        await updateNoteStickyDataFeedsChain(projectId, noteData.stickyData.days, noteId)
    }

    await batch.commit()
}

export const trackStickyNote = async (projectId, noteId, stickyEndDate) => {
    await db.doc(`stickyNotesData/${noteId}`).set({ projectId, stickyEndDate })
}

export const untrackStickyNote = noteId => {
    return db.doc(`stickyNotesData/${noteId}`).delete()
}

export async function updateNoteStickyDataFeedsChain(projectId, days, noteId) {
    if (days > 0) {
        const batch = new BatchWrapper(db)
        await createNoteStickyFeed(projectId, days, noteId, batch)
        const followNoteData = {
            followObjectsType: FOLLOWER_NOTES_TYPE,
            followObjectId: noteId,
            feedCreator: store.getState().loggedUser,
        }
        await tryAddFollower(projectId, followNoteData, batch)
        await batch.commit()
    }
}

export async function updateNoteTitleFeedsChain(projectId, note, title, noteId) {
    const batch = new BatchWrapper(db)

    const mentionedUserIds = getMentionedUsersIdsWhenEditText(title, note.extendedTitle)
    insertFollowersUserToFeedChain(mentionedUserIds, [], [], noteId, batch)
    await processFollowersWhenEditTexts(projectId, FOLLOWER_NOTES_TYPE, noteId, note, mentionedUserIds, true, batch)

    await createNoteNameChangedFeed(projectId, note.title, title, noteId, batch)
    await batch.commit()
}

export function insertFollowersUserToFeedChain(
    objectMentionedUsersIds,
    commentMentionedUsers,
    objectOwnersIds,
    objectId,
    batch
) {
    const { loggedUser } = store.getState()
    const mentionsIds = objectMentionedUsersIds ? [...objectMentionedUsersIds] : []
    const commentMentionsIds = commentMentionedUsers ? commentMentionedUsers.map(mention => mention.uid) : []
    const feedChainFollowersIds = uniq([...mentionsIds, ...commentMentionsIds])
    addUniqueInstanceTypeToArray(feedChainFollowersIds, loggedUser.uid)

    for (let i = 0; i < objectOwnersIds.length; i++) {
        const ownerId = objectOwnersIds[i]
        addUniqueInstanceTypeToArray(feedChainFollowersIds, ownerId)
    }

    batch.feedChainFollowersIds = { [objectId]: feedChainFollowersIds }
}

export function getMentionedUsersIdsWhenEditText(newText, oldText) {
    const newMentionsIds = TasksHelper.getMentionIdsFromTitle(newText)
    const oldMentionsIds = TasksHelper.getMentionIdsFromTitle(oldText)
    return difference(newMentionsIds, oldMentionsIds)
}

export async function updateNotePrivacyFeedsChain(projectId, isPrivate, isPublicFor, noteId) {
    const batch = new BatchWrapper(db)
    await createNotePrivacyChangedFeed(projectId, noteId, isPrivate, isPublicFor, batch)
    const followNoteData = {
        followObjectsType: FOLLOWER_NOTES_TYPE,
        followObjectId: noteId,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followNoteData, batch)
    batch.commit()
}

export async function updateNoteHighlightFeedsChain(projectId, isHighlighted, noteId) {
    const batch = new BatchWrapper(db)
    await createNoteHighlightedChangedFeed(projectId, noteId, isHighlighted, batch)
    const followNoteData = {
        followObjectsType: FOLLOWER_NOTES_TYPE,
        followObjectId: noteId,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followNoteData, batch)
    batch.commit()
}

export async function getNotesByProject(projectId) {
    const notesDocs = (await db.collection(`noteItems/${projectId}/notes`).orderBy('title').get()).docs
    const notesList = []
    for (let note of notesDocs) {
        notesList.push(mapNoteData(note.id, note.data()))
    }
    return notesList
}

export async function watchFollowedTabNotesExpanded(projectId, callback, options) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotes2(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, false, options)
    notesUnsubs2[projectId] = noteSnapshots.subscribe(
        db
            .collection(`noteItems/${projectId}/notes`)
            .where('followedReaderIds', 'array-contains', loggedUserId)
            .where('stickyData.days', '==', 0)
    )
}

export async function watchFollowedTabNotes(projectId, maxNotesToRender, callback, options) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotes2(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, false, options)
    notesUnsubs2[projectId] = noteSnapshots.subscribe(
        db
            .collection(`noteItems/${projectId}/notes`)
            .orderBy('lastEditionDate', 'desc')
            .where('followedReaderIds', 'array-contains', loggedUserId)
            .where('stickyData.days', '==', 0)
            .limit(maxNotesToRender)
    )
}

export async function watchFollowedTabNotesExpandedInAllProjects(projectId, callback, options) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotes2(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, false, options)
    notesUnsubs2[projectId] = noteSnapshots.subscribe(
        db.collection(`noteItems/${projectId}/notes`).where('followedReaderIds', 'array-contains', loggedUserId)
    )
}

export async function watchFollowedTabNotesInAllProjects(projectId, maxNotesToRender, callback, options) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotes2(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, false, options)
    notesUnsubs2[projectId] = noteSnapshots.subscribe(
        db
            .collection(`noteItems/${projectId}/notes`)
            .orderBy('lastEditionDate', 'desc')
            .where('followedReaderIds', 'array-contains', loggedUserId)
            .limit(maxNotesToRender)
    )
}

export async function watchFollowedTabStickyNotes(projectId, callback) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchStickyNotes(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, true)
    stickyNotesUnsubs = noteSnapshots.subscribe(
        db
            .collection(`noteItems/${projectId}/notes`)
            .where('followedReaderIds', 'array-contains', loggedUserId)
            .where('stickyData.days', '>', 0)
    )
}

export async function watchAllTabNotesExpanded(projectId, callback, options) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotes2(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, false, options)
    notesUnsubs2[projectId] = noteSnapshots.subscribe(
        db
            .collection(`noteItems/${projectId}/notes`)
            .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
            .where('stickyData.days', '==', 0)
    )
}

export async function watchAllTabNotes(projectId, maxNotesToRender, callback, options) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotes2(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, false, options)
    notesUnsubs2[projectId] = noteSnapshots.subscribe(
        db
            .collection(`noteItems/${projectId}/notes`)
            .orderBy('lastEditionDate', 'desc')
            .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
            .where('stickyData.days', '==', 0)
            .limit(maxNotesToRender)
    )
}

export async function watchAllTabNotesExpandedInAllProjects(projectId, callback, options) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotes2(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, false, options)
    notesUnsubs2[projectId] = noteSnapshots.subscribe(
        db
            .collection(`noteItems/${projectId}/notes`)
            .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
    )
}

export async function watchAllTabNotesInAllProjects(projectId, maxNotesToRender, callback, options) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotes2(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, false, options)
    notesUnsubs2[projectId] = noteSnapshots.subscribe(
        db
            .collection(`noteItems/${projectId}/notes`)
            .orderBy('lastEditionDate', 'desc')
            .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
            .limit(maxNotesToRender)
    )
}

/**
 * One-shot probe for "when was a note in this project last edited", used to order the
 * All Projects > Notes board before any project block has loaded (AT-2964). It is the same
 * query shape as the board's own watcher (watchAllTabNotesInAllProjects /
 * watchFollowedTabNotesInAllProjects) with limit(1), so it is served by the same composite
 * index and the same access rule: the answer can only come from a note the viewer may read.
 * Resolves to the newest lastEditionDate, 0 when the viewer has no such note, and null when
 * the read failed (unknown, not "no notes").
 */
export async function getLastNoteEditionDateInAllProjects(projectId, followedOnly) {
    try {
        const readerFilter = followedOnly
            ? ['followedReaderIds', 'array-contains', store.getState().loggedUser.uid]
            : ['readerIds', 'array-contains', getLoggedUserAccessReaderId()]
        const snapshot = await db
            .collection(`noteItems/${projectId}/notes`)
            .orderBy('lastEditionDate', 'desc')
            .where(...readerFilter)
            .limit(1)
            .get()
        const lastEditionDate = snapshot.docs[0]?.data()?.lastEditionDate
        return typeof lastEditionDate === 'number' && Number.isFinite(lastEditionDate) ? lastEditionDate : 0
    } catch (error) {
        console.warn('[notes] could not read the last note edition date', projectId, error?.code || error)
        return null
    }
}

export async function watchAllTabStickyNotes(projectId, callback) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchStickyNotes(projectId)
    const noteSnapshots = createNotesSnapshotHandler(callback, true)
    stickyNotesUnsubs = noteSnapshots.subscribe(
        db
            .collection(`noteItems/${projectId}/notes`)
            .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
            .where('stickyData.days', '>', 0)
    )
}

const createNotesSnapshotHandler = (callback, isStickyWatcher, { trackConnectionHealth = true, onError } = {}) => {
    let cacheChanges = []
    const gate = createCachedSnapshotGate(() => handleSnapshot, {
        trackConnectionHealth: trackConnectionHealth && !isStickyWatcher,
        connectionSource: 'notes_snapshot',
        onError,
    })
    const snapshotPerformance = createFirstSnapshotPerformance(
        {
            object_type: isStickyWatcher ? 'sticky_notes' : 'notes',
            scope: 'project',
            source: 'notes_board',
        },
        { sampleRate: 0.02 }
    )
    function handleSnapshot(querySnapshot) {
        const changes = querySnapshot.docChanges()
        const buffered = gate.shouldBuffer(querySnapshot)
        snapshotPerformance.observe(querySnapshot, buffered)
        if (buffered) {
            cacheChanges = [...cacheChanges, ...changes]
            return
        }
        const mergedChanges = [...cacheChanges, ...changes]
        callback(mergedChanges)
        cacheChanges = []
    }
    return { subscribe: gate.subscribe }
}

export async function watchFollowedTabNotesNeedShowMore(projectId, notesToLoad, callback) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotesNeedShowMore(projectId)
    notesNeedsShowMoreUnsubs[projectId] = db
        .collection(`noteItems/${projectId}/notes`)
        .where('followedReaderIds', 'array-contains', loggedUserId)
        .where('stickyData.days', '==', 0)
        .limit(notesToLoad)
        .onSnapshot(querySnapshot => {
            callback(querySnapshot.docs.length)
        })
}

export async function watchFollowedTabNotesNeedShowMoreInAllProjects(projectId, notesToLoad, callback) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotesNeedShowMore(projectId)
    notesNeedsShowMoreUnsubs[projectId] = db
        .collection(`noteItems/${projectId}/notes`)
        .orderBy('lastEditionDate', 'desc')
        .where('followedReaderIds', 'array-contains', loggedUserId)
        .limit(notesToLoad)
        .onSnapshot(querySnapshot => {
            callback(querySnapshot.docs.length)
        })
}

export async function watchAllTabNotesNeedShowMore(projectId, notesToLoad, callback) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotesNeedShowMore(projectId)
    notesNeedsShowMoreUnsubs[projectId] = db
        .collection(`noteItems/${projectId}/notes`)
        .orderBy('lastEditionDate', 'desc')
        .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
        .where('stickyData.days', '==', 0)
        .limit(notesToLoad)
        .onSnapshot(querySnapshot => {
            callback(querySnapshot.docs.length)
        })
}

export async function watchAllTabNotesNeedShowMoreInAllProjects(projectId, notesToLoad, callback) {
    const loggedUserId = store.getState().loggedUser.uid
    unwatchNotesNeedShowMore(projectId)
    notesNeedsShowMoreUnsubs[projectId] = db
        .collection(`noteItems/${projectId}/notes`)
        .orderBy('lastEditionDate', 'desc')
        .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
        .limit(notesToLoad)
        .onSnapshot(querySnapshot => {
            callback(querySnapshot.docs.length)
        })
}

export function unwatchNotesNeedShowMore(projectId) {
    if (notesNeedsShowMoreUnsubs[projectId]) {
        notesNeedsShowMoreUnsubs[projectId]()
    }
}

export function unwatchNotes2(projectId) {
    if (notesUnsubs2[projectId]) {
        notesUnsubs2[projectId]()
    }
}

export function unwatchStickyNotes(projectId) {
    if (stickyNotesUnsubs) {
        stickyNotesUnsubs()
    }
}

export async function watchNotes(projectId, uid, callback) {
    const unsub = db.collection(`noteItems/${projectId}/notes`).onSnapshot(querySnapshot => {
        callback(querySnapshot.docChanges())
    })

    notesUnsubs[projectId] = { [uid]: unsub }
}

export async function unwatchNotes(projectId, uid) {
    if (notesUnsubs[projectId] && notesUnsubs[projectId][uid]) {
        notesUnsubs[projectId][uid]()
    }
}

export async function watchNote(objectId, noteId, callback) {
    const unsub = subscribeWithLoading(
        'note_detail',
        (next, error) => db.doc(`noteItems/${objectId}/notes/${noteId}`).onSnapshot(next, error),
        doc => {
            let note = null
            if (doc.data() !== undefined) {
                note = mapNoteData(doc.id, doc.data())
            }
            callback(note)
        },
        {
            onError: error => {
                console.error('[note detail] Firestore listener failed', {
                    projectId: objectId,
                    noteId,
                    code: error?.code,
                    message: error?.message,
                })
                callback(null, error)
            },
        }
    )

    if (noteUnsub[objectId]) {
        noteUnsub[objectId][noteId] = unsub
    } else {
        noteUnsub[objectId] = { [noteId]: unsub }
    }
}

export async function unwatchNote(projectId, noteId) {
    if (noteUnsub && noteUnsub[projectId] != null && noteUnsub[projectId][noteId] != null) {
        const unsubscribe = noteUnsub[projectId][noteId]
        // Forget the entry, or every note ever opened keeps its dead listener (and the callback
        // that reaches the unmounted view) for the life of the tab.
        delete noteUnsub[projectId][noteId]
        if (Object.keys(noteUnsub[projectId]).length === 0) delete noteUnsub[projectId]
        unsubscribe()
    }
}

export async function watchObjectLTag(objectType, path, watchId, callback, onError) {
    if (!hasProperty(linkTagsUnsubs, [objectType, path, watchId])) {
        const unsub = db.doc(path).onSnapshot(
            doc => {
                const data = doc.data()
                if (shouldProcessObjectLinkSnapshot(data, doc.metadata)) {
                    const objectData = data != null ? { ...data, id: doc.id, uid: doc.id } : null
                    callback(objectData, path, watchId)
                }
            },
            error => {
                // A stale/deleted/private internal link must degrade like a missing document,
                // not become an uncaught Firestore listener error for the whole page.
                if (onError) onError(error, path, watchId)
                else callback(null, path, watchId, error)
            }
        )

        setProperty(linkTagsUnsubs, [objectType, path, watchId], unsub)
    }
}

export async function unwatchObjectLTag(objectType, path, watchId) {
    if (hasProperty(linkTagsUnsubs, [objectType, path, watchId])) {
        linkTagsUnsubs[objectType][path][watchId]()
        delete linkTagsUnsubs[objectType][path][watchId]
    }
}

export function watchFeedObjectLastState(watchId, projectId, objectType, objectId, callback) {
    // A last state is exactly as readable as the object it names (firestore.rules), so a viewer
    // who may not read the object is answered like a missing one instead of an uncaught error.
    feedObjectsLastStates[watchId] = db
        .doc(`/feedsObjectsLastStates/${projectId}/${objectType}/${objectId}`)
        .onSnapshot(
            feedObject => {
                callback(feedObject.data())
            },
            () => callback(undefined)
        )
}

export function unwatchFeedObjectLastState(watchId) {
    const unsubscribe = feedObjectsLastStates[watchId]
    // watchId is new for every mounted mention tag: keeping the entry leaked one per tag ever shown.
    delete feedObjectsLastStates[watchId]
    if (unsubscribe) unsubscribe()
}

export function watchLinkedNotes(projectId, uid, linkedParentObject, callback) {
    const unsub = subscribeWithLoading(
        'backlink_notes',
        (next, error) =>
            db
                .collection(`noteItems/${projectId}/notes`)
                .where(linkedParentObject.idsField, 'array-contains', linkedParentObject.id)
                .onSnapshot(next, error),
        querySnapshot => {
            callback(querySnapshot.docs)
        }
    )

    linkedNotesUnsubs[projectId] = { [uid]: unsub }
}

export function unwatchLinkedNotes(projectId, uid) {
    if (linkedNotesUnsubs[projectId] && linkedNotesUnsubs[projectId][uid]) {
        linkedNotesUnsubs[projectId][uid]()
    }
}

export async function getNoteData(objectId, noteId) {
    const storageRef = notesStorage.ref()
    return storageRef
        .child(`notesData/${objectId}/${noteId}`)
        .getDownloadURL()
        .then(url => {
            return new Promise(function (resolve, reject) {
                const xhr = new XMLHttpRequest()
                xhr.open('GET', url)
                xhr.responseType = 'arraybuffer'
                xhr.onload = function () {
                    if (this.status >= 200 && this.status < 300) {
                        resolve(xhr.response)
                    } else {
                        reject({
                            status: this.status,
                            statusText: xhr.statusText,
                        })
                    }
                }
                xhr.onerror = function () {
                    reject({
                        status: this.status,
                        statusText: xhr.statusText,
                    })
                }
                xhr.send()
            })

            // return fetch(url)
            //     .then(response => response.blob())
            //     .then(data => data.arrayBuffer())
        })
        .catch(error => {
            console.log('Note data not exists: ' + error)
            return null
        })
}

export async function startEditNoteFeedsChain(projectId, noteId) {
    const batch = new BatchWrapper(db)
    await createNoteEditingFeed(projectId, noteId, batch)
    batch.commit()
}

export async function getNoteMeta(objectId, noteId) {
    const noteData = (await db.doc(`noteItems/${objectId}/notes/${noteId}`).get()).data()
    return noteData ? mapNoteData(noteId, noteData) : null
}

export function setLinkedParentObjects(projectId, linkedParents, linkedObject, initialLinks, options = {}) {
    const extractIdsInto = (destArr, sourceArr, idIndex) => {
        for (let url of sourceArr) {
            destArr.push(url.split('/')[idIndex])
        }
    }

    const {
        linkedParentNotesUrl,
        linkedParentTasksUrl,
        linkedParentContactsUrl,
        linkedParentProjectsUrl,
        linkedParentGoalsUrl,
        linkedParentSkillsUrl,
        linkedParentAssistantsUrl,
        // Artifacts have no backlink feed; they only need the ids, so every caller that does not
        // collect them yet simply records none.
        linkedParentArtifactsUrl = [],
    } = linkedParents

    if (
        linkedObject.isUpdatingNotes &&
        Object.keys(linkedObject.secondaryParentsIds).length > 0 &&
        (linkedObject.secondaryParentsIds.linkedParentContactsIds.length > 0 || linkedParentContactsUrl.length > 0)
    ) {
        const array = linkedObject.secondaryParentsIds.linkedParentContactsIds
        for (item of linkedParentContactsUrl) {
            const userId = item.split('/')[6]
            array.push(userId)
        }
    }

    if (!isEmpty(initialLinks)) {
        const {
            initialLinkedNotesUrl,
            initialLinkedTasksUrl,
            initialLinkedContactsUrl,
            initialLinkedProjectsUrl,
            initialLinkedGoalsUrl,
            initialLinkedSkillsUrl,
            initialLinkedAssistantsUrl,
        } = initialLinks

        const { loggedUser } = store.getState()

        for (let link of HelperFunctions.getDifference(linkedParentTasksUrl, initialLinkedTasksUrl)) {
            const taskId = link.split('/')[6]
            createBacklinkTaskFeed(projectId, linkedObject.id, linkedObject.type, taskId)
            updateTaskEditionData(projectId, taskId, loggedUser.uid)
        }

        for (let link of HelperFunctions.getDifference(linkedParentContactsUrl, initialLinkedContactsUrl)) {
            const userId = link.split('/')[6]
            if (TasksHelper.getUserInProject(projectId, userId)) {
                createBacklinkUserFeed(projectId, linkedObject.id, linkedObject.type, userId)
                updateUserEditionData(projectId, userId, loggedUser.uid)
            } else {
                createBacklinkContactFeed(projectId, linkedObject.id, linkedObject.type, userId)
                updateContactEditionData(projectId, userId, loggedUser.uid)
            }
        }

        for (let link of HelperFunctions.getDifference(linkedParentProjectsUrl, initialLinkedProjectsUrl)) {
            createBacklinkProjectFeed(projectId, linkedObject.id, linkedObject.type, link)
        }

        for (let link of HelperFunctions.getDifference(linkedParentGoalsUrl, initialLinkedGoalsUrl)) {
            const goalId = link.split('/')[6]
            createBacklinkGoalFeed(projectId, linkedObject.id, linkedObject.type, goalId)
            updateGoalEditionData(projectId, goalId, loggedUser.uid)
        }

        for (let link of HelperFunctions.getDifference(linkedParentSkillsUrl, initialLinkedSkillsUrl)) {
            const skillId = link.split('/')[6]
            createBacklinkSkillFeed(projectId, linkedObject.id, linkedObject.type, skillId, FEED_SKILL_BACKLINK)
            updateSkillEditionData(projectId, skillId, loggedUser.uid)
        }

        for (let link of HelperFunctions.getDifference(linkedParentAssistantsUrl, initialLinkedAssistantsUrl)) {
            const assistantId = link.split('/')[6]
            if (!isGlobalAssistant(assistantId))
                createBacklinkAssistantFeed(
                    projectId,
                    linkedObject.id,
                    linkedObject.type,
                    assistantId,
                    FEED_ASSISTANT_BACKLINK
                )
            updateAssistantEditionData(projectId, assistantId, loggedUser.uid)
        }

        for (let link of HelperFunctions.getDifference(linkedParentNotesUrl, initialLinkedNotesUrl)) {
            const noteId = link.split('/')[6]
            createBacklinkNoteFeed(projectId, linkedObject.id, linkedObject.type, noteId)
            updateNoteEditionData(projectId, noteId, loggedUser.uid)
        }
    }

    const linkedParentNotesIds = []
    const linkedParentTasksIds = []
    const linkedParentContactsIds = []
    const linkedParentProjectsIds = []
    const linkedParentGoalsIds = []
    const linkedParentSkillsIds = []
    const linkedParentAssistantIds = []
    const linkedParentArtifactsIds = []

    const updateObject = {
        linkedParentNotesIds,
        linkedParentTasksIds,
        linkedParentContactsIds,
        linkedParentProjectsIds,
        linkedParentGoalsIds,
        linkedParentSkillsIds,
        linkedParentAssistantIds,
        linkedParentArtifactsIds,
    }

    extractIdsInto(linkedParentNotesIds, linkedParentNotesUrl, 6)
    extractIdsInto(linkedParentTasksIds, linkedParentTasksUrl, 6)
    extractIdsInto(linkedParentContactsIds, linkedParentContactsUrl, 6)
    extractIdsInto(linkedParentProjectsIds, linkedParentProjectsUrl, 4)
    extractIdsInto(linkedParentGoalsIds, linkedParentGoalsUrl, 6)
    extractIdsInto(linkedParentSkillsIds, linkedParentSkillsUrl, 6)
    extractIdsInto(linkedParentAssistantIds, linkedParentAssistantsUrl, 6)
    extractIdsInto(linkedParentArtifactsIds, linkedParentArtifactsUrl, 6)

    if (linkedObject.type === 'note') {
        const { notePartEdited } = linkedObject
        const secondaryParentsIds = linkedObject.secondaryParentsIds
            ? {
                  linkedParentNotesIds: [],
                  linkedParentTasksIds: [],
                  linkedParentContactsIds: [],
                  linkedParentProjectsIds: [],
                  linkedParentGoalsIds: [],
                  linkedParentSkillsIds: [],
                  linkedParentAssistantIds: [],
                  linkedParentArtifactsIds: [],
                  ...linkedObject.secondaryParentsIds,
              }
            : {
                  linkedParentNotesIds: [],
                  linkedParentTasksIds: [],
                  linkedParentContactsIds: [],
                  linkedParentProjectsIds: [],
                  linkedParentGoalsIds: [],
                  linkedParentSkillsIds: [],
                  linkedParentAssistantIds: [],
                  linkedParentArtifactsIds: [],
              }

        if (notePartEdited === 'title') {
            updateObject.linkedParentsInTitleIds = { ...updateObject }
        } else {
            updateObject.linkedParentsInContentIds = { ...updateObject }
        }

        const unduplicatedParentNotesIds = secondaryParentsIds.linkedParentNotesIds.filter(
            id => !linkedParentNotesIds.includes(id)
        )
        const unduplicatedParentTasksIds = secondaryParentsIds.linkedParentTasksIds.filter(
            id => !linkedParentTasksIds.includes(id)
        )
        const unduplicatedParentContactsIds = secondaryParentsIds.linkedParentContactsIds.filter(
            id => !linkedParentContactsIds.includes(id)
        )
        const unduplicatedParentProjectsIds = secondaryParentsIds.linkedParentProjectsIds.filter(
            id => !linkedParentProjectsIds.includes(id)
        )
        const unduplicatedParentGoalsIds = secondaryParentsIds.linkedParentGoalsIds.filter(
            id => !linkedParentGoalsIds.includes(id)
        )
        const unduplicatedParentSkillsIds = secondaryParentsIds.linkedParentSkillsIds.filter(
            id => !linkedParentSkillsIds.includes(id)
        )
        const unduplicatedParentAssistantIds = secondaryParentsIds.linkedParentAssistantIds.filter(
            id => !linkedParentAssistantIds.includes(id)
        )
        const unduplicatedParentArtifactsIds = (secondaryParentsIds.linkedParentArtifactsIds || []).filter(
            id => !linkedParentArtifactsIds.includes(id)
        )
        updateObject.linkedParentNotesIds = [...updateObject.linkedParentNotesIds, ...unduplicatedParentNotesIds]
        updateObject.linkedParentTasksIds = [...updateObject.linkedParentTasksIds, ...unduplicatedParentTasksIds]
        updateObject.linkedParentContactsIds = [
            ...updateObject.linkedParentContactsIds,
            ...unduplicatedParentContactsIds,
        ]
        updateObject.linkedParentProjectsIds = [
            ...updateObject.linkedParentProjectsIds,
            ...unduplicatedParentProjectsIds,
        ]
        updateObject.linkedParentGoalsIds = [...updateObject.linkedParentGoalsIds, ...unduplicatedParentGoalsIds]
        updateObject.linkedParentSkillsIds = [...updateObject.linkedParentSkillsIds, ...unduplicatedParentSkillsIds]
        updateObject.linkedParentAssistantIds = [
            ...updateObject.linkedParentAssistantIds,
            ...unduplicatedParentAssistantIds,
        ]
        updateObject.linkedParentArtifactsIds = [
            ...updateObject.linkedParentArtifactsIds,
            ...unduplicatedParentArtifactsIds,
        ]
    }

    const refs = {
        task: () => db.doc(`items/${projectId}/tasks/${linkedObject.id}`),
        note: () => db.doc(`noteItems/${projectId}/notes/${linkedObject.id}`),
    }

    const ref = refs[linkedObject.type] ? refs[linkedObject.type]() : null
    if (ref) writeLinkedParentsIfChanged(ref, updateObject, { force: !!options.forceWrite })

    // Commenting this by Customer request
    // logEvent('new_backlinks', {
    //     parentTypes: {
    //         note: linkedParentNotesIds.length > 0,
    //         task: linkedParentTasksIds.length > 0,
    //         contact: linkedParentContactsIds.length > 0,
    //         project: linkedParentProjectsIds.length > 0,    //
    //         goals: linkedParentGoalsIds.length > 0,
    //         skills: linkedParentSkillsIds.length > 0,
    //         skills: linkedParentAssistantIds.length > 0,
    //     },
    //     childType: linkedObject.type,
    //     childId: linkedObject.id,
    // })
}

export function watchNotesCollab(projectId, noteId, callback) {
    return db.doc(`notesCollab/${projectId}/notes/${noteId}`).onSnapshot(
        doc => {
            callback(doc.data())
        },
        error => handleOptionalSnapshotError('note collaboration presence', error, () => callback(null))
    )
}

export function addNoteEditor(projectId, noteId, editor) {
    return db.doc(`notesCollab/${projectId}/notes/${noteId}`).set(
        {
            editors: firebase.firestore.FieldValue.arrayUnion(editor),
        },
        { merge: true }
    )
}

export function removeNoteEditor(projectId, noteId, editor) {
    return db.doc(`notesCollab/${projectId}/notes/${noteId}`).set(
        {
            editors: firebase.firestore.FieldValue.arrayRemove(editor),
        },
        { merge: true }
    )
}

export function createGenericTasksForMentionsInNoteContent(projectId, noteId, mentionedUserIds, assistantId) {
    createGenericTaskWhenMention(projectId, noteId, mentionedUserIds, GENERIC_NOTE_TYPE, 'notes', assistantId)
}

export async function setNoteProjectFeedsChain(oldOwner, newOwner, newProject, currentProject, note, noteId) {
    const batch = new BatchWrapper(db)
    await createNoteProjectChangedFeed(newProject.id, noteId, 'from', currentProject.name, currentProject.color, batch)
    await createNoteProjectChangedFeed(currentProject.id, noteId, 'to', newProject.name, newProject.color, batch)

    if (oldOwner && newOwner) {
        await createNoteOwnerChangedFeed(newProject.id, newOwner, oldOwner, note, batch)
    } else {
        const followNoteData = {
            followObjectsType: FOLLOWER_NOTES_TYPE,
            followObjectId: noteId,
            followObject: note,
            feedCreator: store.getState().loggedUser,
        }

        await tryAddFollower(newProject.id, followNoteData, batch)
    }

    batch.commit()
}

export async function setNoteOwnerFeedsChain(projectId, note, newOwner, oldOwner, noteId) {
    const batch = new BatchWrapper(db)
    await createNoteOwnerChangedFeed(projectId, newOwner, oldOwner, note, batch)
    const followNoteData = {
        followObjectsType: FOLLOWER_NOTES_TYPE,
        followObjectId: noteId,
        followObject: note,
        feedCreator: store.getState().loggedUser,
    }
    await tryAddFollower(projectId, followNoteData, batch)
    batch.commit()
}

// These four historically returned the RAW callable envelope, and their callers
// read `result.data`. Routing them through the offline-aware funnel (which
// unwraps) would silently change that contract, so the envelope is rebuilt:
// callers are untouched and only gain the fast offline failure (AT-2340).
const asCallableEnvelope = async (functionName, payload) => ({
    data: await runHttpsCallableFunction(functionName, payload),
})

export async function generateNTSToken() {
    return asCallableEnvelope('generateNTSTokenSecondGen', undefined)
}

export async function mintMenubarAppToken() {
    return asCallableEnvelope('mintMenubarAppToken', undefined)
}

export async function listMenubarAppTokens() {
    return asCallableEnvelope('listMenubarAppTokens', undefined)
}

export async function revokeMenubarAppToken(tokenId) {
    return asCallableEnvelope('revokeMenubarAppToken', { tokenId })
}

export async function mintIosShareExtensionToken(installationId) {
    return runHttpsCallableFunction('mintIosShareExtensionToken', { installationId })
}

export async function mintIosWidgetToken(installationId) {
    return runHttpsCallableFunction('mintIosWidgetToken', { installationId })
}

// Deliberately NOT routed through `runHttpsCallableFunction` (AT-2340): both use
// the two-argument streaming-style callable signature, both return the raw
// envelope that their callers destructure, and both are long-running background
// jobs whose callers assume no throw propagates.
export function connectToConverter(data, callback) {
    const convertVideos = functions.httpsCallable('convertVideosSecondGen')
    return convertVideos(data, callback)
}

export function connectToGmail(data, callback) {
    const createApiEmailTasks = functions.httpsCallable('createApiEmailTasksSecondGen')
    return createApiEmailTasks(data, callback)
}

async function getAndDeleteLinkedGuideNote(projectId, noteId) {
    const note = await getNote(projectId, noteId)
    if (note) await deleteNote(projectId, note, null)
}

export async function deleteLinkedGuidesNotesIfProjectIsTemplate(projectId, note) {
    const project = ProjectHelper.getProjectById(projectId)
    if (project) {
        const { guideProjectIds, templateCreatorId, isTemplate } = project
        const { parentObject, isVisibleInFollowedFor } = note

        const isTemplateCreatorObjectNote = parentObject && parentObject.id === templateCreatorId
        const isTemplateParentNote =
            isTemplate &&
            (!parentObject || isTemplateCreatorObjectNote) &&
            isVisibleInFollowedFor.includes(templateCreatorId)

        if (isTemplateParentNote) {
            const promises = []
            guideProjectIds.forEach(guideId => {
                const guideNoteId = isTemplateCreatorObjectNote ? guideId + templateCreatorId : guideId + note.id
                promises.push(getAndDeleteLinkedGuideNote(guideId, guideNoteId))
            })
            await Promise.all(promises)
        }
    }
}

export async function deleteNoteFeedsChain(projectId, note, noteId) {
    const batch = new BatchWrapper(db)
    await createNoteDeletedFeed(projectId, noteId, batch)
    const followNoteData = {
        followObjectsType: FOLLOWER_NOTES_TYPE,
        followObjectId: noteId,
        followObject: note,
        feedCreator: store.getState().loggedUser,
        actionType: 'delete',
    }
    await tryAddFollower(projectId, followNoteData, batch)
    batch.commit()
}

/////////////////FOLLOWER SYSTEM ///////////////////////////

export async function tryAddFollower(projectId, followData, externalBatch) {
    const { followObjectsType, followObjectId, feedCreator } = followData
    const userFollowingId = feedCreator.uid
    const followedObjects = (await db.doc(`followers/${projectId}/${followObjectsType}/${followObjectId}`).get()).data()
    if (
        !followedObjects ||
        !followedObjects.usersFollowing ||
        !followedObjects.usersFollowing.includes(userFollowingId)
    ) {
        await addFollower(projectId, followData, externalBatch)
    }
}

const updateEditonForFollowUnfollowAnObject = async (projectId, objectId, type, editorId) => {
    if (type === FOLLOWER_TOPICS_TYPE) {
        await updateChatEditionData(projectId, objectId, editorId)
    } else if (type === FOLLOWER_ASSISTANTS_TYPE) {
        await updateAssistantEditionData(projectId, objectId, editorId)
    } else if (type === FOLLOWER_CONTACTS_TYPE) {
        await updateContactEditionData(projectId, objectId, editorId)
    } else if (type === FOLLOWER_USERS_TYPE) {
        await updateUserEditionData(projectId, objectId, editorId)
    } else if (type === FOLLOWER_SKILLS_TYPE) {
        await updateSkillEditionData(projectId, objectId, editorId)
    } else if (type === FOLLOWER_TASKS_TYPE) {
        await updateTaskEditionData(projectId, objectId, editorId)
    } else if (type === FOLLOWER_GOALS_TYPE) {
        await updateGoalEditionData(projectId, objectId, editorId)
    } else if (type === FOLLOWER_NOTES_TYPE) {
        await updateNoteEditionData(projectId, objectId, editorId)
    }
}

const updateEditonForFollowUnfollowAnObjectSafely = (projectId, objectId, type, editorId) => {
    updateEditonForFollowUnfollowAnObject(projectId, objectId, type, editorId).catch(error => {
        console.warn('Unable to update edition data for followed object', {
            projectId,
            objectId,
            type,
            code: error?.code,
            message: error?.message,
        })
    })
}

export async function addFollowerWithoutFeeds(
    projectId,
    userFollowingId,
    followObjectsType,
    followObjectId,
    actionType,
    externalBatch
) {
    const batch = externalBatch ? externalBatch : new BatchWrapper(db)
    const entry = { [followObjectsType]: {} }
    entry[followObjectsType][followObjectId] = true
    const userFollowingRef = db.doc(`usersFollowing/${projectId}/entries/${userFollowingId}`)
    batch.set(userFollowingRef, entry, { merge: true })

    const followersRef = db.doc(`followers/${projectId}/${followObjectsType}/${followObjectId}`)
    batch.set(
        followersRef,
        { usersFollowing: firebase.firestore.FieldValue.arrayUnion(userFollowingId) },
        { merge: true }
    )
    // Fire-and-forget writes: label failures instead of leaving them as uncaught
    // promise rejections (the "too many index entries" failures on the
    // usersFollowing reverse-index doc surfaced exactly here, anonymously).
    !externalBatch &&
        batch.commit().catch(error => {
            console.error('[followers] Failed to persist follow state', {
                projectId,
                followObjectsType,
                followObjectId,
                userFollowingId,
                code: error?.code,
                message: error?.message,
            })
        })

    const followedListPath = getFollowedListObjectPath(projectId, followObjectsType, followObjectId)
    if (followedListPath && actionType !== 'delete') {
        const object = (await db.doc(followedListPath).get()).data()
        if (object) {
            const isPublicFor = Array.isArray(object.isPublicFor) ? object.isPublicFor : []
            const updateData = { followersIds: firebase.firestore.FieldValue.arrayUnion(userFollowingId) }
            if (isPublicFor.includes(FEED_PUBLIC_FOR_ALL) || isPublicFor.includes(userFollowingId)) {
                updateData.isVisibleInFollowedFor = firebase.firestore.FieldValue.arrayUnion(userFollowingId)
            }
            db.doc(followedListPath)
                .set(updateData, { merge: true })
                .catch(error => {
                    console.error('[followers] Failed to update follower state', {
                        projectId,
                        followObjectsType,
                        followObjectId,
                        userFollowingId,
                        code: error?.code,
                        message: error?.message,
                    })
                })
        }
    }
}

// Notes and artifacts carry their followers on the object itself, because their "Followed" list is
// a query on that document rather than on the followers collection.
function getFollowedListObjectPath(projectId, followObjectsType, followObjectId) {
    if (followObjectsType === 'notes') return `noteItems/${projectId}/notes/${followObjectId}`
    if (followObjectsType === FOLLOWER_ARTIFACTS_TYPE) return `artifactItems/${projectId}/artifacts/${followObjectId}`
    return null
}

async function getObject(projectId, objectId, objectType) {
    if (objectType === 'tasks') {
        return await getTaskData(projectId, objectId)
    } else if (objectType === 'projects') {
        return await getProjectData(projectId)
    } else if (objectType === 'contacts') {
        return await getContactData(projectId, objectId)
    } else if (objectType === 'users') {
        return await getUserData(objectId, false)
    } else if (objectType === 'customs') {
        return await getFeedObjectLastState(projectId, 'customs', objectId)
    } else if (objectType === 'notes') {
        return await getNote(projectId, objectId)
    } else if (objectType === 'goals') {
        return await getGoalData(projectId, objectId)
    } else if (objectType === 'skills') {
        return await getSkillData(projectId, objectId)
    } else if (objectType === 'assistants') {
        return await getAssistantData(projectId, objectId)
    } else if (objectType === FOLLOWER_ARTIFACTS_TYPE) {
        const artifact = (await db.doc(`artifactItems/${projectId}/artifacts/${objectId}`).get()).data()
        return artifact ? { ...artifact, id: objectId } : null
    }
}

export async function addFollower(projectId, followData, externalBatch) {
    let { followObjectsType, followObjectId, followObject, feedCreator, project, actionType } = followData
    const userFollowingId = feedCreator.uid

    const batch = externalBatch ? externalBatch : new BatchWrapper(db)

    updateEditonForFollowUnfollowAnObjectSafely(projectId, followObjectId, followObjectsType, userFollowingId)
    addFollowerWithoutFeeds(projectId, userFollowingId, followObjectsType, followObjectId, actionType, batch)
    await addFollowerToChat(projectId, followObjectId, userFollowingId)

    if (!followObject) followObject = await getObject(projectId, followObjectId, followObjectsType)
    if (
        followObject &&
        (followObject.noteId || (followObject.noteIdsByProject && followObject.noteIdsByProject[projectId]))
    ) {
        addFollowerWithoutFeeds(
            projectId,
            userFollowingId,
            'notes',
            followObject.noteId || followObject.noteIdsByProject[projectId],
            null,
            batch
        )
    }

    if (followObjectsType === 'tasks') {
        await createTaskFollowedFeed(projectId, followObjectId, userFollowingId, batch, feedCreator)

        const subtaskIds = followObject
            ? followObject.subtaskIds
            : await getFeedObjectLastState(projectId, followObjectsType, followObjectId).subtaskIds
        if (subtaskIds) {
            subtaskIds.forEach(subtaskId => {
                updateEditonForFollowUnfollowAnObjectSafely(projectId, subtaskId, followObjectsType, userFollowingId)
                addFollowerWithoutFeeds(projectId, userFollowingId, followObjectsType, subtaskId, null, batch)
                addFollowerToChat(projectId, subtaskId, userFollowingId)
            })
        }
    } else if (followObjectsType === 'projects') {
        await createProjectFollowedFeed(projectId, followObject, userFollowingId, batch, feedCreator)
    } else if (followObjectsType === 'contacts') {
        await createContactFollowedFeed(projectId, followObject, followObjectId, userFollowingId, batch, feedCreator)
    } else if (followObjectsType === 'users') {
        await createUserFollowedFeed(
            projectId,
            followObject,
            followObjectId,
            userFollowingId,
            batch,
            feedCreator,
            project
        )
    } else if (followObjectsType === 'notes') {
        await createNoteFollowedFeed(projectId, followObjectId, userFollowingId, batch, feedCreator)
    } else if (followObjectsType === 'goals') {
        await createGoalFollowedFeed(projectId, followObjectId, userFollowingId, batch, feedCreator)
    } else if (followObjectsType === 'skills') {
        await createSkillFollowedFeed(projectId, followObjectId, userFollowingId, batch, feedCreator)
    } else if (followObjectsType === 'assistants') {
        if (!isGlobalAssistant(followObjectId))
            await createAssistantFollowedFeed(projectId, followObjectId, userFollowingId, batch, feedCreator)
    }

    if (!externalBatch) {
        await batch.commit()
    }
}

async function removeFollowerWithoutFeeds(projectId, userFollowingId, followObjectsType, followObjectId, batch) {
    updateEditonForFollowUnfollowAnObjectSafely(projectId, followObjectId, followObjectsType, userFollowingId)

    const userFollowingRef = db.doc(`usersFollowing/${projectId}/entries/${userFollowingId}`)
    batch.update(userFollowingRef, {
        [`${followObjectsType}.${followObjectId}`]: firebase.firestore.FieldValue.delete(),
    })

    batch.set(
        db.doc(`followers/${projectId}/${followObjectsType}/${followObjectId}`),
        { usersFollowing: firebase.firestore.FieldValue.arrayRemove(userFollowingId) },
        { merge: true }
    )

    const followedListPath = getFollowedListObjectPath(projectId, followObjectsType, followObjectId)
    if (followedListPath) {
        const object = (await db.doc(followedListPath).get()).data()
        if (object) {
            const updateData = {
                followersIds: firebase.firestore.FieldValue.arrayRemove(userFollowingId),
                isVisibleInFollowedFor: firebase.firestore.FieldValue.arrayRemove(userFollowingId),
            }
            db.doc(followedListPath).set(updateData, { merge: true })
        }
    }
}

export async function removeFollower(projectId, followData, externalBatch) {
    const { followObjectsType, followObjectId, followObject, feedCreator } = followData
    const userId = feedCreator.uid

    const batch = externalBatch ? externalBatch : new BatchWrapper(db)

    removeFollowerWithoutFeeds(projectId, userId, followObjectsType, followObjectId, batch)
    removeFollowerFromChat(projectId, followObjectId, userId)

    if (followObject.noteId || (followObject.noteIdsByProject && followObject.noteIdsByProject[projectId]))
        removeFollowerWithoutFeeds(
            projectId,
            userId,
            'notes',
            followObject.noteId || followObject.noteIdsByProject[projectId],
            batch
        )

    if (followObjectsType === 'users') {
        await createUserUnfollowedFeed(projectId, followObject, followObjectId, batch, feedCreator)
    } else if (followObjectsType === 'contacts') {
        await createContactUnfollowedFeed(projectId, followObject, followObjectId, batch, feedCreator)
    } else if (followObjectsType === 'projects') {
        await createProjectUnfollowedFeed(projectId, followObject, batch, feedCreator)
    } else if (followObjectsType === 'tasks') {
        await createTaskUnfollowedFeed(projectId, followObjectId, batch, feedCreator)

        const subtaskIds = followObject
            ? followObject.subtaskIds
            : await getFeedObjectLastState(projectId, followObjectsType, followObjectId).subtaskIds

        if (subtaskIds) {
            subtaskIds.forEach(subtaskId => {
                removeFollowerWithoutFeeds(projectId, userId, followObjectsType, subtaskId, batch)
                removeFollowerFromChat(projectId, subtaskId, userId)
                deleteObjectFeedCounter(projectId, userId, subtaskId, followObjectsType, BOTH_TABS, batch)
                deleteObjectFeedStore(projectId, userId, subtaskId)
            })
        }
    } else if (followObjectsType === 'notes') {
        if (followObject) await deleteLinkedGuidesNotesIfProjectIsTemplate(projectId, followObject)
        await createNoteUnfollowedFeed(projectId, followObjectId, batch, feedCreator)
    } else if (followObjectsType === 'goals') {
        await createGoalUnfollowedFeed(projectId, followObjectId, batch, feedCreator)
    } else if (followObjectsType === 'skills') {
        await createSkillUnfollowedFeed(projectId, followObjectId, batch, feedCreator)
    } else if (followObjectsType === 'assistants') {
        if (!isGlobalAssistant(followObjectId))
            await createAssistantUnfollowedFeed(projectId, followObjectId, batch, feedCreator)
    }

    if (!externalBatch) {
        await batch.commit()
    }
}

export async function watchFollowers(projectId, followObjectsType, followObjectId, callback, watchId = false) {
    const unsub = db.doc(`followers/${projectId}/${followObjectsType}/${followObjectId}`).onSnapshot(
        doc => {
            const parsedDoc = doc.data()
            callback(parsedDoc ? parsedDoc.usersFollowing : [])
        },
        error => handleOptionalSnapshotError('followers', error, () => callback([]))
    )

    if (watchId && !hasProperty(followersUnsubsList, [projectId, followObjectsType, followObjectId, watchId])) {
        setProperty(followersUnsubsList, [projectId, followObjectsType, followObjectId, watchId], unsub)
    } else {
        followersUnsubs = unsub
    }
}

export async function unsubsWatchFollowers(projectId, followObjectsType, followObjectId, watchId = false) {
    if (watchId && hasProperty(followersUnsubsList, [projectId, followObjectsType, followObjectId, watchId])) {
        followersUnsubsList[projectId][followObjectsType][followObjectId][watchId]()
        delete followersUnsubsList[projectId][followObjectsType][followObjectId][watchId]
    } else {
        followersUnsubs()
    }
}

/////////////////////////////NEW VERSION OF FEEDS V4//////////////////////////

export async function unsubNewFeedsTab(projectId, tab) {
    feedsCountUnsub[tab][projectId]()
}

export async function watchAllNewFeedsAllTabs(projects, userId, followedCallback, allCallback) {
    for (let i = 0; i < projects.length; i++) {
        const projectId = projects[i].id
        watchNewFeedsAllTabs(projectId, userId, followedCallback, allCallback)
    }
}

export function watchNewFeedsAllTabs(projectId, userId, followedCallback, allCallback) {
    watchNewFeedsTab(projectId, userId, 'followed', followedCallback)
    watchNewFeedsTab(projectId, userId, 'all', allCallback)
}

function watchNewFeedsTab(projectId, userId, tab, callback) {
    const MAX_NEW_FEEDS_TO_SHOW = 99
    // Served from the user's one activity summary listener when it is live for this project; the
    // direct per-project listener below is the fallback (see Feeds/activityUnreadSummary.js).
    feedsCountUnsub[tab][projectId] = subscribeActivitySummary({
        userId,
        projectId,
        kind: 'feeds',
        tab,
        onData: data => callback(projectId, selectNewFeeds(data || undefined, MAX_NEW_FEEDS_TO_SHOW, userId)),
        legacySubscribe: deliver =>
            db
                .doc(`/feedsCount/${projectId}/${userId}/${tab}`)
                .onSnapshot(notificationsData => deliver(notificationsData.data() ?? null)),
    })
}

export function resetAllNewFeeds(projectId, feedActiveTab) {
    const loggedUserId = store.getState().loggedUser.uid
    const notificationPath = feedActiveTab === FOLLOWED_TAB ? 'followed' : 'all'
    const batch = db.batch()
    batch.delete(db.doc(`feedsCount/${projectId}/${loggedUserId}/${notificationPath}`))
    queueSummaryFeedTabClear(batch, loggedUserId, projectId, notificationPath)
    batch.commit()
}

export async function unsubStoreFeedsTab(projectId) {
    feedsReduxStoreUnsub.followed[projectId] ? feedsReduxStoreUnsub.followed[projectId]() : null
    feedsReduxStoreUnsub.all[projectId] ? feedsReduxStoreUnsub.all[projectId]() : null
    delete feedsReduxStoreUnsub.followed[projectId]
    delete feedsReduxStoreUnsub.all[projectId]
}

/**
 * @param visibleAmount how many feeds this project's list can currently display. Forwarded so the
 *                      query is capped at what is rendered instead of always pulling 200 documents
 *                      per project per tab (AT-2192).
 * @param options.tab   optional `'followed' | 'all'` to subscribe only to the active Updates tab
 *                      instead of opening both tab queries at once.
 */
export function watchNewFeedsAllTabsRedux(projectId, userId, visibleAmount, options = {}) {
    const requestedTabs = options.tab === 'followed' || options.tab === 'all' ? [options.tab] : ['followed', 'all']
    const deliveredTabs = new Set()
    const markInitialSnapshot = tab => {
        deliveredTabs.add(tab)
        if (deliveredTabs.size === requestedTabs.length) options.onInitialSnapshot?.(projectId)
    }

    if (requestedTabs.includes('followed')) {
        const followedPath = `/feedsStore/${projectId}/${userId}/feeds/followed`
        watchNewFeedsTabRedux(projectId, 'followed', followedPath, storeFollowedFeeds, visibleAmount, {
            ...options,
            onInitialSnapshot: () => markInitialSnapshot('followed'),
        })
    }

    if (requestedTabs.includes('all')) {
        const allPath = `/feedsStore/${projectId}/all`
        watchNewFeedsTabRedux(projectId, 'all', allPath, storeAllFeeds, visibleAmount, {
            ...options,
            onInitialSnapshot: () => markInitialSnapshot('all'),
        })
    }
}

function storeFollowedFeeds(projectId, feeds) {
    store.dispatch(setFollowedFeeds(projectId, feeds))
}

function storeAllFeeds(projectId, feeds) {
    store.dispatch(setAllFeeds(projectId, feeds))
}

function watchNewFeedsTabRedux(
    projectId,
    tab,
    path,
    callback,
    visibleAmount,
    { manageLoading = true, trackConnectionHealth = true, onInitialSnapshot } = {}
) {
    let initialSnapshotDelivered = false

    const finishInitialSnapshot = () => {
        if (initialSnapshotDelivered) return
        initialSnapshotDelivered = true
        onInitialSnapshot?.(projectId)
    }
    const { loggedUser, currentUser } = store.getState()
    const loggedUserId = loggedUser.uid
    const currentUserId = currentUser.uid
    // The `where` below already guarantees every document is public-for-all or public for the
    // logged user, so the `currentUserId` check inside the snapshot handler can only ever drop a
    // document while another user's feed is being viewed. In every other case the snapshot reaches
    // the list untouched and the query can be capped at exactly what the list can display.
    const needsClientSideFilter = currentUserId !== loggedUserId
    const snapshotPerformance = createFirstSnapshotPerformance(
        { object_type: 'feeds', scope: 'project', source: `updates_${tab}` },
        { sampleRate: 0.02 }
    )
    const gate = createCachedSnapshotGate(() => handleSnapshot, {
        trackConnectionHealth,
        connectionSource: 'updates_snapshot',
        loadingSource: manageLoading ? `updates_${tab}` : undefined,
        onError: error => {
            snapshotPerformance.fail()
            console.error('watchNewFeedsTabRedux: onSnapshot error', { projectId, tab, error })
            callback(projectId, [])
            finishInitialSnapshot()
        },
    })
    const query = db
        .collection(path)
        .limit(getFeedsQueryLimit(visibleAmount, needsClientSideFilter))
        .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
        .orderBy('lastChangeDate', 'desc')

    function handleSnapshot(feedsData) {
        const buffered = gate.shouldBuffer(feedsData)
        snapshotPerformance.observe(feedsData, buffered)
        if (buffered) return

        try {
            const feeds = []
            feedsData.forEach(doc => {
                const feed = doc.data()
                if (feed.isPublicFor.includes(FEED_PUBLIC_FOR_ALL) || feed.isPublicFor.includes(currentUserId)) {
                    feed.id = doc.id
                    feeds.push(feed)
                }
            })
            feeds.splice(MAX_NUMBER_OF_FEEDS_TO_SHOW)
            callback(projectId, feeds)
            finishInitialSnapshot()
        } catch (error) {
            snapshotPerformance.fail()
            console.error('watchNewFeedsTabRedux: snapshot handler error', { projectId, tab, error })
            finishInitialSnapshot()
        }
    }

    const unsubscribe = gate.subscribe(query)
    feedsReduxStoreUnsub[tab][projectId] = unsubscribe
}

export async function getFeedObject(projectId, dateFormated, objectId, feedType, lastChangeDate) {
    // The object may be filed under the UTC day rather than the local one - see feedObjectDate.js.
    const { object, date } = await readFeedObjectFromCandidates(
        getFeedObjectDateCandidates(dateFormated, lastChangeDate),
        async candidateDate => (await db.doc(`projectsFeeds/${projectId}/${candidateDate}/${objectId}`).get()).data()
    )
    if (object) {
        object.id = objectId
        return object
    } else {
        const objectType = getFeedObjectTypes(feedType)
        const feedObject = await generateMissingFeedObject(
            projectId,
            date || dateFormated,
            objectType,
            objectId,
            lastChangeDate
        )
        // null: the object behind the feed is gone, so there is nothing to show for it.
        if (!feedObject) return null
        feedObject.id = objectId
        return feedObject
    }
}

async function generateMissingFeedObject(projectId, dateFormated, objectType, objectId, lastChangeDate) {
    let feedObject = null
    if (objectType === 'tasks') {
        const task = (await getTaskData(projectId, objectId)) || TasksHelper.getNewDefaultTask()
        feedObject = generateTaskObjectModel(lastChangeDate, task, objectId)
    } else if (objectType === 'projects') {
        const project = ProjectHelper.getProjectById(projectId)
        feedObject = generateProjectObjectModel(lastChangeDate, project)
    } else if (objectType === 'contacts') {
        const contact = await getContactData(projectId, objectId)
        if (!contact) return null
        feedObject = generateContactObjectModel(lastChangeDate, contact, objectId)
    } else if (objectType === 'users') {
        const { loggedUser } = store.getState()
        feedObject = generateUserObjectModel(lastChangeDate, objectId, loggedUser.assistantId)
    } else if (objectType === 'notes') {
        const note = await getNote(projectId, objectId)
        if (!note) return null
        feedObject = generateNoteObjectModel(lastChangeDate, note, objectId)
    } else if (objectType === 'goals') {
        const goal = await getGoalData(projectId, objectId)
        if (!goal) return null
        feedObject = generateGoalObjectModel(lastChangeDate, goal, objectId)
    } else if (objectType === 'skills') {
        const skill = await getSkillData(projectId, objectId)
        feedObject = generateSkillObjectModel(lastChangeDate, skill, objectId)
    } else if (objectType === 'assistants') {
        const assistant = await getAssistantData(projectId, objectId)
        feedObject = generateAssistantObjectModel(lastChangeDate, assistant, objectId)
    } else if (objectType === WIKI_FEED_OBJECTS_TYPE) {
        feedObject = generateWikiFeedObjectModel(lastChangeDate)
    } else if (objectType === ASSISTANT_PROFILE_FEED_OBJECT_TYPE) {
        // Only the owner ever receives its entries, so only the owner's own object is rebuilt.
        const { loggedUser } = store.getState()
        if (!loggedUser?.uid || objectId !== getAssistantProfileFeedObjectId(loggedUser.uid)) return null
        feedObject = generateAssistantProfileFeedObjectModel(lastChangeDate, loggedUser.uid)
    } else if (objectType === ARTIFACT_FEED_OBJECTS_TYPE) {
        // Required on use: the artifacts backend imports this file.
        const { getArtifactData } = require('./Artifacts/artifactsFirestore')
        const artifact = await getArtifactData(projectId, objectId)
        if (!artifact) return null
        feedObject = generateArtifactObjectModel(lastChangeDate, artifact, objectId)
    }
    if (!feedObject) return null
    const batch = new BatchWrapper(db)
    batch.set(db.doc(`projectsFeeds/${projectId}/${dateFormated}/${objectId}`), feedObject)
    // Every member may read feedsObjectsLastStates, so an artifact's title is never copied there
    // (functions/Artifacts/artifactFeeds.js).
    if (objectType !== ARTIFACT_FEED_OBJECTS_TYPE) {
        setFeedObjectLastState(projectId, objectType, objectId, feedObject, batch)
    }
    // Best effort: the rebuilt object is displayed either way, and a refused write must not surface
    // as an unhandled rejection from the Updates list.
    batch.commit().catch(error => {
        console.warn('Could not store rebuilt feed object', { projectId, objectType, objectId, error })
    })
    return feedObject
}

export async function getLastObjectFeed(projectId, objectTypes, feedObjectId, nLast = 1, callback) {
    const feeds = []
    const feedsData = await db
        .collection(`projectsInnerFeeds/${projectId}/${objectTypes}/${feedObjectId}/feeds/`)
        .limit(nLast)
        .orderBy('lastChangeDate', 'desc')
        .get()

    feedsData.forEach(doc => {
        const feed = doc.data()
        feed.id = doc.id
        feed.projectId = projectId
        feeds.push(feed)
    })
    callback(feeds)
}

export function watchDetailedViewFeeds(projectId, objectTypes, feedObjectId, callback, relatedFeedSources = []) {
    const { loggedUser } = store.getState()
    const loggedUserId = loggedUser.uid
    const feedSources = [{ objectTypes, feedObjectId }, ...relatedFeedSources].filter(
        feedSource => feedSource && feedSource.objectTypes && feedSource.feedObjectId
    )
    const feedsBySource = {}
    const unsubs = feedSources.map(feedSource => {
        const sourceKey = `${feedSource.objectTypes}/${feedSource.feedObjectId}`
        return db
            .collection(`projectsInnerFeeds/${projectId}/${feedSource.objectTypes}/${feedSource.feedObjectId}/feeds/`)
            .limit(MAX_NUMBER_OF_FEEDS_TO_SHOW)
            .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
            .orderBy('lastChangeDate', 'desc')
            .onSnapshot(
                feedsData => {
                    const feeds = []
                    feedsData.forEach(doc => {
                        const feed = doc.data()
                        feed.id = doc.id
                        feeds.push(feed)
                    })
                    feedsBySource[sourceKey] = feeds
                    callback(
                        Object.values(feedsBySource)
                            .flat()
                            .sort((a, b) => b.lastChangeDate - a.lastChangeDate)
                            .slice(0, MAX_NUMBER_OF_FEEDS_TO_SHOW)
                    )
                },
                error =>
                    handleOptionalSnapshotError(`detailed feeds ${sourceKey}`, error, () => {
                        feedsBySource[sourceKey] = []
                        callback(
                            Object.values(feedsBySource)
                                .flat()
                                .sort((a, b) => b.lastChangeDate - a.lastChangeDate)
                                .slice(0, MAX_NUMBER_OF_FEEDS_TO_SHOW)
                        )
                    })
            )
    })
    feedsDetailedViewUnsub = () => unsubs.forEach(unsub => unsub())
}

export function unsubDetailedViewFeeds() {
    feedsDetailedViewUnsub ? feedsDetailedViewUnsub() : null
}

function deleteObjectFeedCounter(projectId, userId, objectId, objectTypes, tabsToRemove, externalBatch) {
    const batch = externalBatch ? externalBatch : new BatchWrapper(db)
    const entryObjectsCounter = {
        [objectTypes]: { [objectId]: firebase.firestore.FieldValue.delete() },
    }

    if (tabsToRemove === FOLLOWED_TAB || tabsToRemove === BOTH_TABS) {
        batch.set(db.doc(`/feedsCount/${projectId}/${userId}/followed`), entryObjectsCounter, { merge: true })
    }
    if (tabsToRemove === ALL_TAB || tabsToRemove === BOTH_TABS) {
        batch.set(db.doc(`/feedsCount/${projectId}/${userId}/all`), entryObjectsCounter, { merge: true })
    }

    if (!externalBatch) {
        batch.commit()
    }
}

// Only the signed-in user's own followed store is readable from a browser, and only through the
// reader projection; a request for another member's store is a no-op here and the server's job.
async function deleteObjectFeedStore(projectId, userId, objectId) {
    const batch = new BatchWrapper(db)
    try {
        const deleted = await deleteVisibleFollowedFeeds(db, batch, {
            projectId,
            userId,
            loggedUserId: store.getState().loggedUser?.uid,
            objectId,
            readerId: getLoggedUserAccessReaderId(),
        })
        if (deleted > 0) await batch.commit()
    } catch (error) {
        console.warn('[feeds privacy] Could not remove an object from the followed activity store', {
            projectId,
            objectId,
            code: error?.code,
            message: error?.message,
        })
    }
}

////////// FEEDS COUNT //////////////////

export function getProjectUsersIds(projectId) {
    const { projectUsers } = store.getState()
    return projectUsers[projectId]?.map(user => user.uid) || []
}

export async function increaseFeedCount(
    currentDateFormated,
    projectUsersIdsForSpecialFeeds,
    projectId,
    objectsType,
    objectId,
    batch,
    feedId,
    feed,
    feedObject,
    notificationData
) {
    const loggedUserId = store.getState().loggedUser.uid
    // See createNoteFeedsChain. Following the new note belongs to it and must not mark it as read again.
    const notifiesLoggedUser = batch.notifiesLoggedUser === true

    if (!notifiesLoggedUser && isUserAuthoredFeed(feed, loggedUserId)) {
        queueObjectActivityFeedUnreadClear(db, batch, {
            projectId,
            userId: loggedUserId,
            objectType: objectsType,
            objectId,
        })
    }

    const followersIds = await getObjectFollowers(projectId, objectsType, objectId, batch)

    const usersWithAccessIds =
        feed.isPublicFor && !feed.isPublicFor.includes(FEED_PUBLIC_FOR_ALL)
            ? feed.isPublicFor
            : projectUsersIdsForSpecialFeeds.length > 0
              ? projectUsersIdsForSpecialFeeds
              : batch.projectUsersIdsForSpecialFeeds &&
                  batch.projectUsersIdsForSpecialFeeds[objectId] &&
                  batch.projectUsersIdsForSpecialFeeds[objectId].length > 0
                ? batch.projectUsersIdsForSpecialFeeds[objectId]
                : getProjectUsersIds(projectId)

    // Added rather than kept: right after the app started the members of the project may not be loaded yet.
    const usersToNotifyIds = notifiesLoggedUser
        ? uniq([...usersWithAccessIds, loggedUserId])
        : usersWithAccessIds.filter(userId => userId !== loggedUserId)
    const entryObjectsCounter = generateFeedCounterEntry(currentDateFormated, objectsType, objectId, feedId, feed)

    storeAllTabFeeds(projectId, feedId, feed, batch)

    followersIds.forEach(userId => {
        storeFollowedTabFeeds(projectId, userId, feedId, feed, batch)
    })

    usersToNotifyIds.forEach(userId => {
        const newFeedNotificationPath = followersIds.includes(userId) ? 'followed' : 'all'
        increaseNewFeedCount(
            projectId,
            userId,
            objectsType,
            objectId,
            batch,
            feed,
            feedObject,
            newFeedNotificationPath,
            entryObjectsCounter,
            notificationData
        )
    })
}

async function getObjectFollowers(projectId, objectsType, objectId, batch) {
    if (!batch.followersIds || !batch.followersIds[objectId]) {
        const followersIds = await getObjectFollowersIds(projectId, objectsType, objectId)

        const feedChainFollowersIds =
            batch.feedChainFollowersIds && batch.feedChainFollowersIds[objectId]
                ? batch.feedChainFollowersIds[objectId]
                : []

        const newFollowersIds = feedChainFollowersIds.filter(uid => !followersIds.includes(uid))
        const totalFollowersIds = [...followersIds, ...newFollowersIds]
        batch.followersIds = { ...batch.followersIds, [objectId]: totalFollowersIds }
    }
    return batch.followersIds[objectId]
}

export async function getObjectFollowersIds(projectId, objectsType, objectId) {
    const followersIds = (await db.doc(`followers/${projectId}/${objectsType}/${objectId}`).get()).data()
    return followersIds && followersIds.usersFollowing ? followersIds.usersFollowing : []
}

function generateFeedCounterEntry(currentDateFormated, objectsType, objectId, feedId, feed) {
    const entryData = {
        dateFormated: currentDateFormated,
        feed,
    }

    return {
        [objectsType]: { [objectId]: { [feedId]: entryData } },
    }
}

function storeFollowedTabFeeds(projectId, userId, feedId, feed, batch) {
    batch.set(db.doc(`/feedsStore/${projectId}/${userId}/feeds/followed/${feedId}`), feed, {
        merge: true,
    })
}

function storeAllTabFeeds(projectId, feedId, feed, batch) {
    batch.set(db.doc(`/feedsStore/${projectId}/all/${feedId}`), feed, {
        merge: true,
    })
}

async function increaseNewFeedCount(
    projectId,
    userId,
    objectsType,
    objectId,
    batch,
    feed,
    feedObject,
    notificationPath,
    entryObjectsCounter,
    notificationData
) {
    batch.set(db.doc(`/feedsCount/${projectId}/${userId}/${notificationPath}`), entryObjectsCounter, {
        merge: true,
    })

    if (
        objectsType !== 'notes' &&
        objectsType !== 'goals' &&
        objectsType !== 'skills' &&
        objectsType !== 'assistants'
    ) {
        registerFeedEmail(projectId, userId, objectsType, objectId, feed, feedObject, notificationData)
        sendPushNotifications(projectId, userId, objectsType, objectId, feed, feedObject, notificationData)
    }
}

//// ROBOT FOR CLEAN FEEDS

// Retention runs in the feed-create Cloud Functions. Maintenance must never
// enqueue hundreds of deletions in the same persisted queue as user edits.
export const cleanStoreFeeds = () => Promise.resolve()
export const cleanInnerFeeds = () => Promise.resolve()

export function cleanNewFeeds(projectId) {
    const loggedUserId = store.getState().loggedUser?.uid
    if (!loggedUserId) return Promise.resolve()

    // feedsCount is also user-scoped. The old loop attempted to read and write
    // every teammate's counter from this browser, which strict rules reject.
    return Promise.all([
        cleanNewFeedsTab(projectId, loggedUserId, 'followed'),
        cleanNewFeedsTab(projectId, loggedUserId, 'all'),
    ]).catch(error => reportFeedCleanupError(`counts:${projectId}:${loggedUserId}`, error))
}

async function cleanNewFeedsTab(projectId, userId, tab) {
    const newFeeds = (await db.doc(`/feedsCount/${projectId}/${userId}/${tab}`).get()).data()
    const linealFeeds = parseNewFeeds(newFeeds)

    const toLeftNewFeeds = linealFeeds.splice(0, DEFAULT_MAX_STORED_FEEDS)
    const newFeedsObject = parseInvertedNewFeeds(toLeftNewFeeds)

    await db.doc(`/feedsCount/${projectId}/${userId}/${tab}`).set(newFeedsObject)
}

function parseNewFeeds(newFeeds) {
    const linealFeeds = []
    if (newFeeds) {
        const objectTypes = Object.keys(newFeeds)
        if (objectTypes.length > 0) {
            for (let t = 0; t < objectTypes.length; t++) {
                const type = objectTypes[t]
                const objectsIds = Object.keys(newFeeds[type])
                if (objectsIds.length > 0) {
                    for (let i = 0; i < objectsIds.length; i++) {
                        const objectId = objectsIds[i]
                        const feeds = newFeeds[type][objectId]
                        const feedsIds = Object.keys(feeds)

                        for (let n = 0; n < feedsIds.length; n++) {
                            const feedId = feedsIds[n]
                            const feed = feeds[feedId].feed
                            const dateFormated = feeds[feedId].dateFormated
                            feed.id = feedId
                            feed.objectId = objectId
                            feed.objectTypes = type
                            feed.dateFormated = dateFormated
                            linealFeeds.push(feed)
                        }
                    }
                }
            }
        }
    }
    orderFeedsByDate(linealFeeds)
    return linealFeeds
}

function orderFeedsByDate(feedsData) {
    feedsData.sort(function (a, b) {
        if (a.lastChangeDate > b.lastChangeDate) {
            return -1
        }
        if (a.lastChangeDate < b.lastChangeDate) {
            return 1
        }
        return 0
    })
}

function parseInvertedNewFeeds(newFeeds) {
    let newFeedsObject = {}
    newFeeds.forEach(newFeed => {
        const { id, objectId, dateFormated, objectTypes } = newFeed
        delete newFeed.id
        delete newFeed.dateFormated
        delete newFeed.objectTypes

        const cleanFeed = { dateFormated, feed: newFeed }
        const cleanObject = { [id]: cleanFeed }
        if (newFeedsObject[objectTypes]) {
            if (newFeedsObject[objectTypes][objectId]) {
                newFeedsObject[objectTypes][objectId] = {
                    ...newFeedsObject[objectTypes][objectId],
                    [id]: cleanFeed,
                }
            } else {
                newFeedsObject[objectTypes] = { ...newFeedsObject[objectTypes], [objectId]: cleanObject }
            }
        } else {
            newFeedsObject = { ...newFeedsObject, [objectTypes]: { [objectId]: cleanObject } }
        }
    })
    return newFeedsObject
}

export function storeOldFeeds(projectId, formatedDate, feedObjectId, feedObject, feedId, feed) {
    db.doc(`oldFeeds/${projectId}/${formatedDate}/${feedObjectId}`).set(feedObject, { merge: true })
    db.doc(`oldFeeds/${projectId}/${formatedDate}/${feedObjectId}/feeds/${feedId}`).set(feed)
    logEvent('update_feeds', {
        objectId: feedObjectId,
        objectType: feedObject.type,
        feedId: feedId,
        feedType: feed.type,
    })
}

export async function getPaymentOnce(userId) {
    const paymant = (await db.doc(`/payments/${userId}`).get()).data()
    if (paymant) {
        return paymant
    }
    return null
}

export function getObjectFromUrl(objectType, url, callback) {
    const urlParts = url.split('/')
    // A failed read is not a missing object (AT-2484: a rules-evaluation ERROR reaches the client
    // as `permission-denied`). These branches report it as `error`, so the caller can keep the
    // chip typed instead of turning it into a plain link, and so the callback always runs: a
    // rejected read used to leave the embed rendering nothing at all (AT-2950). The artifact
    // branch keeps its own rule below.
    const reportFailedRead = error => callback({ object: null, objectName: null, error })

    if (objectType === 'task') {
        // It's a note object

        db.doc(`items/${urlParts[4]}/tasks/${urlParts[6]}`)
            .get()
            .then(doc => {
                if (doc.exists) {
                    callback({ object: doc.data(), objectName: doc.data().name })
                } else {
                    callback({ object: null, objectName: `Doesn't exist` })
                }
            }, reportFailedRead)
    } else if (objectType === 'note') {
        // It's a tasks object
        db.doc(`${`noteItems`}/${urlParts[4]}/notes/${urlParts[6]}`)
            .get()
            .then(doc => {
                if (doc.exists) {
                    callback({ object: doc.data(), objectName: doc.data().title })
                } else {
                    callback({ object: null, objectName: `Doesn't exist` })
                }
            }, reportFailedRead)
    } else if (objectType === 'contact') {
        // It's a contacts object

        const promises = [getUserData(urlParts[6], false), getContactData(urlParts[4], urlParts[6])]
        Promise.all(promises).then(res => {
            if (res[0]) {
                callback({ object: res[0], objectName: res[0].displayName })
            } else if (res[1]) {
                callback({ object: res[1], objectName: res[1].displayName }, true)
            } else {
                callback({ object: null, objectName: `Contact doesn't exist` })
            }
        }, reportFailedRead)
    } else if (objectType === 'goal') {
        // It's a goals object
        getGoalData(urlParts[4], urlParts[6]).then(goal => {
            if (goal) {
                callback({ object: goal, objectName: goal.extendedName })
            } else {
                callback({ object: null, objectName: `Doesn't exist` })
            }
        }, reportFailedRead)
    } else if (objectType === 'skill') {
        // It's a skills object
        getSkillData(urlParts[4], urlParts[6]).then(skill => {
            if (skill) {
                callback({ object: skill, objectName: skill.extendedName })
            } else {
                callback({ object: null, objectName: `Doesn't exist` })
            }
        }, reportFailedRead)
    } else if (objectType === 'topic') {
        // It's a topic object
        db.doc(`feedsObjectsLastStates/${urlParts[4]}/customs/${urlParts[6]}`)
            .get()
            .then(doc => {
                if (doc.exists) {
                    callback({ object: doc.data(), objectName: doc.data().name })
                } else {
                    callback({ object: null, objectName: `Doesn't exist` })
                }
            }, reportFailedRead)
    } else if (objectType === 'assistant') {
        // It's an assistant object
        getAssistantData(urlParts[4], urlParts[6]).then(assistant => {
            if (assistant) {
                callback({ object: assistant, objectName: assistant.displayName })
            } else {
                callback({ object: null, objectName: `Doesn't exist` })
            }
        }, reportFailedRead)
    } else if (objectType === 'artifact') {
        // An artifact the viewer cannot read is, for the tag, an artifact that is not there.
        db.doc(`artifactItems/${urlParts[4]}/artifacts/${urlParts[6]}`)
            .get()
            .then(doc => {
                if (doc.exists) {
                    callback({ object: doc.data(), objectName: doc.data().title })
                } else {
                    callback({ object: null, objectName: `Doesn't exist` })
                }
            })
            .catch(() => callback({ object: null, objectName: `Doesn't exist` }))
    }
}

// `data` names the object the feed update is about ({ projectId, objectType, objectId }); the server
// checks the caller can read it, keeps only recipients who follow it, and rebuilds the project/object
// names, link and type from stored data (security audit 2026-11).
export async function sendPushNotification(data) {
    // Deliberately fire-and-forget: it is a side effect of feed writes, which DO
    // work offline through the Firestore write queue. The rejection is swallowed
    // so an offline feed write does not turn into an unhandled rejection; the
    // server sends the notification when the queued feed write lands (AT-2340).
    runHttpsCallableFunction('sendPushNotificationSecondGen', data).catch(() => {})
}

// Hosts a full assistant research run in the contact's chat, so it can take minutes; the timeout
// matches the other prompt-run callables. The result is informational — the visible outcome is
// the assistant's comments in the contact chat.
export async function callEnrichContactProfile(data) {
    return runHttpsCallableFunction('enrichContactProfileSecondGen', data, { timeout: 540000 })
}

// --- GitLab repo connection (per-project repo + per-user token, used by the VM coding flow) ---

export async function connectGitlabRepo(data) {
    return runHttpsCallableFunction('connectGitlabRepo', data)
}

export async function disconnectGitlabRepo(data) {
    return runHttpsCallableFunction('disconnectGitlabRepo', data)
}

// Read whether the given user has linked their GitLab token for this project. Reads the
// user's own private doc (allowed by security rules); never exposes the raw token to UI.
export async function getGitlabUserConnection(projectId, userId) {
    try {
        const snap = await firebase.firestore().doc(`users/${userId}/private/gitlabAuth_${projectId}`).get()
        if (!snap.exists) return null
        const d = snap.data() || {}
        if (!d.token) return null
        return {
            connected: true,
            username: d.username || '',
            tokenLast4: d.tokenLast4 || '',
            canPush: d.canPush !== false,
            host: d.host || '',
            repoPath: d.repoPath || '',
        }
    } catch (_) {
        return null
    }
}

// --- GitHub repo connection (per-project repo + per-user token, used by the VM coding flow) ---

export async function connectGithubRepo(data) {
    return runHttpsCallableFunction('connectGithubRepo', data)
}

export async function disconnectGithubRepo(data) {
    return runHttpsCallableFunction('disconnectGithubRepo', data)
}

// Refreshes the normalized status cached on a task. GitLab/GitHub credentials are
// resolved and used only by the Cloud Function.
export async function refreshTaskMergeStatus(data) {
    return runHttpsCallableFunction('refreshTaskMergeStatus', data)
}

// Trigger an on-demand rebuild of the project's golden VM snapshot (repo + node_modules
// pre-baked, so VM tasks skip the dependency install). Returns { success, buildId, alreadyBuilding }.
export async function rebuildProjectVmGolden(data) {
    return runHttpsCallableFunction('rebuildProjectVmGolden', data)
}

// Read whether the given user has linked their GitHub token for this project. Reads the
// user's own private doc (allowed by security rules); never exposes the raw token to UI.
export async function getGithubUserConnection(projectId, userId) {
    try {
        const snap = await firebase.firestore().doc(`users/${userId}/private/githubAuth_${projectId}`).get()
        if (!snap.exists) return null
        const d = snap.data() || {}
        if (!d.token) return null
        return {
            connected: true,
            username: d.username || '',
            tokenLast4: d.tokenLast4 || '',
            canPush: d.canPush !== false,
            host: d.host || '',
            repoSlug: d.repoSlug || '',
        }
    } catch (_) {
        return null
    }
}

// --- Google Cloud project connection (per-user, read-only). Lets the VM read the connecting
// user's own Firestore / Cloud Logging via a short-lived read-only token. Mirrors GitHub/GitLab. ---

export async function connectGcpProject(data) {
    return runHttpsCallableFunction('connectGcpProject', data)
}

export async function disconnectGcpProject(data) {
    return runHttpsCallableFunction('disconnectGcpProject', data)
}

// Read whether the given user has linked a Google Cloud service-account key for this project.
// Reads the user's own private doc (allowed by security rules); never exposes the key to UI.
export async function getGcpConnection(projectId, userId) {
    try {
        const snap = await firebase.firestore().doc(`users/${userId}/private/gcpAuth_${projectId}`).get()
        if (!snap.exists) return null
        const d = snap.data() || {}
        if (!d.serviceAccountKey) return null
        return {
            connected: true,
            gcpProjectId: d.gcpProjectId || '',
            clientEmail: d.clientEmail || '',
            capabilities: Array.isArray(d.capabilities) ? d.capabilities : [],
        }
    } catch (_) {
        return null
    }
}

// --- Personal Claude/Codex subscriptions for execute_task_in_vm ---

export async function getVmAgentSettings() {
    return runHttpsCallableFunction('getVmAgentSettings', {})
}

export async function setDefaultVmAgent(agent) {
    return runHttpsCallableFunction('setDefaultVmAgent', { agent })
}

export async function setDefaultVmAgentReasoningEffort(effort) {
    return runHttpsCallableFunction('setDefaultVmAgentReasoningEffort', { effort })
}

export async function setDefaultVmApprovalPolicy(policy) {
    return runHttpsCallableFunction('setDefaultVmApprovalPolicy', { policy })
}

// NV-20: the assistant's memory about a user is private and server-only; these are the only reads
// and writes a browser can make. Another member gets it only when the owner shared it, read-only.
export async function getAssistantMemory(projectId, userId) {
    return runHttpsCallableFunction('getAssistantMemorySecondGen', { projectId, userId })
}

export async function updateAssistantMemory(projectId, changes) {
    return runHttpsCallableFunction('updateAssistantMemorySecondGen', { projectId, ...changes })
}

export async function setDefaultVmAgentModel(agent, family) {
    return runHttpsCallableFunction('setDefaultVmAgentModel', { agent, family })
}

export async function getVmAgentModelOptions(forceRefresh = false) {
    return runHttpsCallableFunction('getVmAgentModelOptions', { forceRefresh })
}

export async function getVmSubscriptionStatus() {
    return runHttpsCallableFunction('getVmSubscriptionStatus', {})
}

export async function connectVmSubscription(data) {
    return runHttpsCallableFunction('connectVmSubscription', data)
}

export async function disconnectVmSubscription(data) {
    return runHttpsCallableFunction('disconnectVmSubscription', data)
}

export async function saveVmApiKey(data) {
    return runHttpsCallableFunction('saveVmApiKey', data)
}

export async function testVmApiKey(data) {
    return runHttpsCallableFunction('testVmApiKey', data)
}

export async function removeVmApiKey(data) {
    return runHttpsCallableFunction('removeVmApiKey', data)
}

export async function setVmCredentialMode(data) {
    return runHttpsCallableFunction('setVmCredentialMode', data)
}

// --- Per-assistant MCP server connections ---
// The non-secret server config (label, url, transport, authType, enabled, tokenLast4)
// lives on the assistant doc and is edited via updateAssistant. Only the secret
// (token / OAuth tokens) is connected/validated/stored server-side via these callables.

export async function connectAssistantMcpServer(data) {
    return runHttpsCallableFunction('connectAssistantMcpServer', data)
}

export async function disconnectAssistantMcpServer(data) {
    return runHttpsCallableFunction('disconnectAssistantMcpServer', data)
}

export async function beginMcpOAuth(data) {
    return runHttpsCallableFunction('beginMcpOAuth', data)
}

export async function completeMcpOAuth(data) {
    return runHttpsCallableFunction('completeMcpOAuth', data)
}

//MENTION ALL

export function watchSubtasks(projectId, taskId, watcherKey, callback) {
    globalWatcherUnsub[watcherKey] = db
        .collection(`items/${projectId}/tasks`)
        .where('readerIds', 'array-contains', getLoggedUserAccessReaderId())
        .where('parentId', '==', taskId)
        .onSnapshot(
            subtasksData => {
                const subtasks = []
                subtasksData.forEach(doc => {
                    const subtask = doc.data()
                    subtask.id = doc.id
                    subtasks.push(subtask)
                })
                callback(subtasks)
            },
            error => handleOptionalSnapshotError('embedded task subtasks', error, () => callback([]))
        )
}

export function unwatch(watcherKey) {
    if (globalWatcherUnsub[watcherKey]) {
        globalWatcherUnsub[watcherKey]()
        delete globalWatcherUnsub[watcherKey]
    }
}

//GOALS ////

async function processFollowersAssignessInGoals(projectId, assigneesIds, goal, mentionedUserIds, batch) {
    const { loggedUser: feedCreator } = store.getState()
    for (let i = 0; i < assigneesIds.length; i++) {
        const assigneeId = assigneesIds[i]
        if (feedCreator.uid !== assigneeId && !mentionedUserIds.includes(assigneeId)) {
            const assignee = TasksHelper.getUserInProject(projectId, assigneeId)
            if (assignee) {
                const followGoalAssigneeData = {
                    followObjectsType: FOLLOWER_GOALS_TYPE,
                    followObjectId: goal.id,
                    followObject: goal,
                    feedCreator: assignee,
                }
                await addFollower(projectId, followGoalAssigneeData, batch)
            }
        }
    }
}

export async function createGoalUpdatesChain(projectId, goal) {
    const batch = new BatchWrapper(db)

    const fullText = goal.extendedName + ' ' + goal.description
    const mentionedUserIds = getMentionedUsersIdsWhenEditText(fullText, '')
    insertFollowersUserToFeedChain(mentionedUserIds, [], goal.assigneesIds, goal.id, batch)

    await createGoalCreatedFeed(projectId, goal, null, goal.id, batch)

    if (goal.assigneesIds.length > 0) {
        await createGoalAssigeesChangedFeed(projectId, [], goal.assigneesIds, goal.id, batch)
    }

    if (goal.hasStar !== '#FFFFFF') {
        await createGoalHighlightedChangedFeed(projectId, goal.id, goal.hasStar, batch)
    }

    if (goal.description.trim() !== '') {
        await createGoalDescriptionChangedFeed(projectId, '', goal.description, goal.id, batch)
    }

    if (!isEqual(goal.isPublicFor, [FEED_PUBLIC_FOR_ALL])) {
        await updateGoalPrivacyFeedsChain(projectId, goal.isPublicFor, goal.id, goal, batch)
    }

    for (let i = 0; i < goal.assigneesIds.length; i++) {
        const assigneeId = goal.assigneesIds[i]
        const newCapacity = goal.assigneesCapacity[assigneeId]
        if (newCapacity && newCapacity !== CAPACITY_NONE) {
            await createGoalCapacityChangedFeed(projectId, goal.id, assigneeId, CAPACITY_NONE, newCapacity, batch)
        }
    }

    await processFollowersAssignessInGoals(projectId, goal.assigneesIds, goal, mentionedUserIds, batch)

    await processFollowersWhenEditTexts(projectId, FOLLOWER_GOALS_TYPE, goal.id, goal, mentionedUserIds, true, batch)

    batch.commit()
}

export async function deleteGoalFeedsChain(projectId, goal) {
    const batch = new BatchWrapper(db)
    await createGoalDeletedFeed(projectId, goal.id, batch)

    const followGoalData = {
        followObjectsType: FOLLOWER_GOALS_TYPE,
        followObjectId: goal.id,
        followObject: goal,
        feedCreator: store.getState().loggedUser,
    }

    await tryAddFollower(projectId, followGoalData, batch)

    batch.commit()
}

export async function updateGoalUpdatesChain(projectId, oldGoal, updatedGoal, avoidFollow) {
    const { loggedUser } = store.getState()
    const batch = new BatchWrapper(db)

    const mentionedUserIds = getMentionedUsersIdsWhenEditText(updatedGoal.extendedName, oldGoal.extendedName)

    const newAssigneesIds = updatedGoal.assigneesIds.filter(id => !oldGoal.assigneesIds.includes(id))
    insertFollowersUserToFeedChain(mentionedUserIds, [], newAssigneesIds, updatedGoal.id, batch)

    if (avoidFollow) {
        batch.feedChainFollowersIds[updatedGoal.id] = batch.feedChainFollowersIds[updatedGoal.id].filter(
            uid => uid !== loggedUser.uid
        )
    }

    if (oldGoal.extendedName !== updatedGoal.extendedName) {
        await createGoalNameChangedFeed(
            projectId,
            oldGoal.extendedName,
            updatedGoal.extendedName,
            updatedGoal.id,
            batch
        )
    }
    if (oldGoal.description !== updatedGoal.description) {
        await updateGoalDescriptionFeedsChain(
            projectId,
            updatedGoal.id,
            updatedGoal.description,
            updatedGoal,
            oldGoal.description,
            batch
        )
    }

    if (!isEqual(oldGoal.assigneesIds, updatedGoal.assigneesIds)) {
        await createGoalAssigeesChangedFeed(
            projectId,
            oldGoal.assigneesIds,
            updatedGoal.assigneesIds,
            updatedGoal.id,
            batch
        )
    }

    if (!isEqual(oldGoal.isPublicFor, updatedGoal.isPublicFor)) {
        await updateGoalPrivacyFeedsChain(projectId, updatedGoal.isPublicFor, updatedGoal.id, updatedGoal, batch)
    }

    for (let i = 0; i < updatedGoal.assigneesIds.length; i++) {
        const assigneeId = updatedGoal.assigneesIds[i]
        const oldCapacity = oldGoal.assigneesCapacity[assigneeId]
        const newCapacity = updatedGoal.assigneesCapacity[assigneeId]
        if (newCapacity !== oldCapacity && !(!oldCapacity && newCapacity === CAPACITY_NONE)) {
            await createGoalCapacityChangedFeed(projectId, updatedGoal.id, assigneeId, oldCapacity, newCapacity, batch)
        }
    }

    if (oldGoal.progress !== updatedGoal.progress) {
        await createGoalProgressChangedFeed(projectId, updatedGoal.progress, updatedGoal.id, batch)
    }

    if (oldGoal.hasStar !== updatedGoal.hasStar) {
        await createGoalHighlightedChangedFeed(projectId, updatedGoal.id, updatedGoal.hasStar !== '#FFFFFF', batch)
    }

    const newAssigneesIdsToFollow = avoidFollow
        ? newAssigneesIds.filter(uid => uid !== loggedUser.uid)
        : newAssigneesIds
    const mentionedUserIdsToFollow = avoidFollow
        ? mentionedUserIds.filter(uid => uid !== loggedUser.uid)
        : mentionedUserIds

    await processFollowersAssignessInGoals(
        projectId,
        newAssigneesIdsToFollow,
        updatedGoal,
        mentionedUserIdsToFollow,
        batch
    )

    await processFollowersWhenEditTexts(
        projectId,
        FOLLOWER_GOALS_TYPE,
        updatedGoal.id,
        updatedGoal,
        mentionedUserIdsToFollow,
        avoidFollow ? false : true,
        batch
    )

    batch.commit()
}

export async function updateGoalHighlightFeedsChain(projectId, hasStar, goal) {
    const batch = new BatchWrapper(db)
    await createGoalHighlightedChangedFeed(projectId, goal.id, hasStar !== '#FFFFFF', batch)

    const followGoalData = {
        followObjectsType: FOLLOWER_GOALS_TYPE,
        followObjectId: goal.id,
        followObject: goal,
        feedCreator: store.getState().loggedUser,
    }

    await tryAddFollower(projectId, followGoalData, batch)
    batch.commit()
}

export async function updateGoalProgressFeedsChain(projectId, progress, goal) {
    const batch = new BatchWrapper(db)
    await createGoalProgressChangedFeed(projectId, progress, goal.id, batch)

    const followGoalData = {
        followObjectsType: FOLLOWER_GOALS_TYPE,
        followObjectId: goal.id,
        followObject: goal,
        feedCreator: store.getState().loggedUser,
    }

    await tryAddFollower(projectId, followGoalData, batch)
    batch.commit()
}

export async function updateGoalAssigneesFeedsChain(
    projectId,
    oldAssigneesIds,
    newAssigneesIds,
    goal,
    oldAssigneesCapacity,
    newAssigneesCapacity
) {
    const batch = new BatchWrapper(db)

    if (!isEqual(oldAssigneesIds, newAssigneesIds)) {
        await createGoalAssigeesChangedFeed(projectId, oldAssigneesIds, newAssigneesIds, goal.id, batch)
    }

    for (let i = 0; i < newAssigneesIds.length; i++) {
        const assigneeId = newAssigneesIds[i]
        const oldCapacity = oldAssigneesCapacity[assigneeId]
        const newCapacity = newAssigneesCapacity[assigneeId]

        if (newCapacity !== oldCapacity && !(!oldCapacity && newCapacity === CAPACITY_NONE)) {
            await createGoalCapacityChangedFeed(projectId, goal.id, assigneeId, oldCapacity, newCapacity, batch)
        }
    }

    const newIds = newAssigneesIds.filter(id => !oldAssigneesIds.includes(id))
    await processFollowersAssignessInGoals(projectId, newIds, goal, [], batch)

    const followGoalData = {
        followObjectsType: FOLLOWER_GOALS_TYPE,
        followObjectId: goal.id,
        followObject: goal,
        feedCreator: store.getState().loggedUser,
    }

    await tryAddFollower(projectId, followGoalData, batch)
    batch.commit()
}

export async function updateGoalAssigneesCapacitiesFeedsChain(projectId, goal, oldCapacity, newCapacity, assigneeId) {
    const batch = new BatchWrapper(db)
    if (newCapacity !== oldCapacity && !(!oldCapacity && newCapacity === CAPACITY_NONE)) {
        await createGoalCapacityChangedFeed(projectId, goal.id, assigneeId, oldCapacity, newCapacity, batch)
    }
    const followGoalData = {
        followObjectsType: FOLLOWER_GOALS_TYPE,
        followObjectId: goal.id,
        followObject: goal,
        feedCreator: store.getState().loggedUser,
    }

    await tryAddFollower(projectId, followGoalData, batch)
    batch.commit()
}

export async function updateGoalDescriptionFeedsChain(
    projectId,
    goalId,
    description,
    goal,
    oldDescription,
    externalBatch
) {
    const batch = externalBatch ? externalBatch : new BatchWrapper(db)

    const mentionedUserIds = getMentionedUsersIdsWhenEditText(description, oldDescription)
    insertFollowersUserToFeedChain(mentionedUserIds, [], [], goalId, batch)

    await createGoalDescriptionChangedFeed(projectId, oldDescription, description, goalId, batch)
    await processFollowersWhenEditTexts(projectId, FOLLOWER_GOALS_TYPE, goalId, goal, mentionedUserIds, true, batch)

    if (!externalBatch) {
        batch.commit()
    }
}

export async function updateGoalPrivacyFeedsChain(projectId, isPublicFor, goalId, goal, externalBatch) {
    const batch = externalBatch ? externalBatch : new BatchWrapper(db)
    await createGoalPrivacyChangedFeed(projectId, goalId, goal, isPublicFor, batch)
    const followGoalData = {
        followObjectsType: FOLLOWER_GOALS_TYPE,
        followObjectId: goalId,
        feedCreator: store.getState().loggedUser,
        followObject: goal,
    }
    await tryAddFollower(projectId, followGoalData, batch)
    if (!externalBatch) {
        batch.commit()
    }
}

export async function updateGoalNameFeedsChain(projectId, goalId, oldName, newName, goal) {
    const batch = new BatchWrapper(db)
    const mentionedUserIds = getMentionedUsersIdsWhenEditText(newName, oldName)
    insertFollowersUserToFeedChain(mentionedUserIds, [], [], goalId, batch)
    await createGoalNameChangedFeed(projectId, oldName, newName, goalId, batch)
    await processFollowersWhenEditTexts(projectId, FOLLOWER_GOALS_TYPE, goalId, goal, mentionedUserIds, true, batch)
    batch.commit()
}

export async function updateGoalProjectFeedsChain(oldProject, newProject, goal, assigneesIds) {
    const batch = new BatchWrapper(db)

    const followGoalData = {
        followObjectsType: FOLLOWER_GOALS_TYPE,
        followObjectId: goal.id,
        followObject: goal,
        feedCreator: store.getState().loggedUser,
    }

    await createGoalProjectChangedFeed(newProject.id, goal.id, 'from', oldProject.name, oldProject.color, batch)
    await tryAddFollower(newProject.id, followGoalData, batch)
    await processFollowersAssignessInGoals(newProject.id, assigneesIds, goal, [], batch)

    await createGoalProjectChangedFeed(oldProject.id, goal.id, 'to', newProject.name, newProject.color, batch)
    await tryAddFollower(oldProject.id, followGoalData, batch)

    batch.commit()
}

/// GOALS ENDDD

export async function updateHastagsColors(projectId, text, colorKey, updateColors) {
    const parsedText = text.toLowerCase()
    const hashtagsData = await db
        .collection(`tagsColors/${projectId}/hashtags`)
        .where('text', '==', parsedText)
        .limit(1)
        .get()

    let hashtagId = ''
    hashtagsData.forEach(hashtagDoc => {
        hashtagId = hashtagDoc.id
    })

    if (hashtagId) {
        if (updateColors) {
            dispatchHashtagsColors(projectId, parsedText, colorKey)
            db.doc(`tagsColors/${projectId}/hashtags/${hashtagId}`).set({ colorKey, text: parsedText })
        }
    } else {
        hashtagId = getId()
        dispatchHashtagsColors(projectId, parsedText, colorKey)
        db.doc(`tagsColors/${projectId}/hashtags/${hashtagId}`).set({ colorKey, text: parsedText })
    }
}

export function watchHastagsColors(projectId, hashtagId, text, callback) {
    const parsedText = text.toLowerCase()
    unsubHastagsColors[hashtagId] = subscribeWithLoading(
        'hashtag_color',
        (next, error) =>
            db
                .collection(`tagsColors/${projectId}/hashtags`)
                .where('text', '==', parsedText)
                .limit(1)
                .onSnapshot(next, error),
        hashtagsDocs => {
            let colorKey
            hashtagsDocs.forEach(doc => {
                const hashtagData = doc.data()
                colorKey = hashtagData.colorKey
            })
            if (!colorKey) {
                colorKey = COLOR_KEY_4
                hashtagId = getId()
                db.doc(`tagsColors/${projectId}/hashtags/${hashtagId}`).set({ colorKey, text: parsedText })
            }
            dispatchHashtagsColors(projectId, parsedText, colorKey)
            callback?.()
        },
        { enabled: !store.getState().hashtagsColors?.[projectId]?.[parsedText] }
    )
}

function dispatchHashtagsColors(projectId, parsedText, colorKey) {
    const storeState = store.getState()
    if (
        !storeState[projectId] ||
        !storeState[projectId][parsedText] ||
        storeState[projectId][parsedText] !== colorKey
    ) {
        store.dispatch(setHashtagsColors(projectId, parsedText, colorKey))
    }
}

export function unwatchHastagsColors(hashtagId) {
    if (unsubHastagsColors[hashtagId]) {
        unsubHastagsColors[hashtagId]()
        delete unsubHastagsColors[hashtagId]
    }
}

// NOTES_COLLABORATION_SERVER is injected at build time from the GitLab CI variable of the same name
// (ci/replace-envs.sh), not from a file in the repo. Since 2026-09-02 it points at the Cloud Run
// service `alldone-notes-collab-server` (europe-west1, one instance, session affinity) — the same
// stock y-websocket server that ran on App Engine Flexible from 2021 at three times the cost.
export function getNotesCollaborationServerData() {
    return { NOTES_COLLABORATION_SERVER }
}

export const getAppUrlHost = () => {
    const { host } = getUrlParts(HOSTING_URL)
    return host
}

export const getHostingUrl = () => {
    return HOSTING_URL
}

export const inProductionEnvironment = () => {
    return CURRENT_ENVIORNMENT === 'Production'
}

export const inStagingEnvironment = () => {
    return CURRENT_ENVIORNMENT === 'Staging'
}

export function getTypesenseScopedSearchCredentials() {
    return runHttpsCallableFunction('getTypesenseScopedSearchCredentialsSecondGen', {})
}

export function getCurrentUserId() {
    return firebase.auth().currentUser?.uid || null
}

// The region every callable/onRequest function in this project is deployed to. It is a
// literal in the several `firebase.app().functions(...)` call sites above; exported here so
// code that has to address an HTTP function by URL cannot drift from it.
export const FUNCTIONS_REGION = 'europe-west1'

export function getFunctionsRegion() {
    return FUNCTIONS_REGION
}

export function getFirebaseProjectId() {
    return GOOGLE_FIREBASE_WEB_PROJECT_ID
}

export function getSentryVariables() {
    return { SENTRY_DSN }
}

///NOTES REVISION HISTORY

export const updateNotesEditedDailyList = async (projectId, noteId) => {
    await db.doc(`notesEditedDaily/${noteId}`).set({ projectId })
}

export const watchNoteRevisionHistoryCopies = (projectId, noteId, callback) => {
    noteRevisionHistoryCopiesUnsub = db
        .collection(`${'noteItemsVersions'}/${projectId}/${noteId}`)
        .onSnapshot(notesCopiesData => {
            const notesCopies = []
            notesCopiesData.forEach(doc => {
                const noteCopy = doc.data()
                noteCopy.versionId = doc.id
                notesCopies.push(noteCopy)
            })
            callback(notesCopies)
        })
}

export const unwatchNoteRevisionHistoryCopies = () => {
    noteRevisionHistoryCopiesUnsub()
}

export const restoreDailyNoteCopy = async (projectId, noteId, paths) => {
    let promises = []
    promises.push(getNoteVersionData(projectId, noteId, `${paths.noteDailyVersionsData}/${projectId}/${noteId}`))
    promises.push(db.doc(`${paths.noteItemsDailyVersions}/${projectId}/notes/${noteId}`).get())
    promises.push(getNoteData(projectId, noteId))

    const promisesData = await Promise.all(promises)
    const noteContent = promisesData[0]
    const dailyNote = promisesData[1].data()
    const originalNoteContent = promisesData[2]

    const note = {
        title: dailyNote.title,
        extendedTitle: dailyNote.extendedTitle,
        preview: dailyNote.preview,
        linkedParentNotesIds: dailyNote.linkedParentNotesIds,
        linkedParentTasksIds: dailyNote.linkedParentTasksIds,
        linkedParentContactsIds: dailyNote.linkedParentContactsIds,
        linkedParentProjectsIds: dailyNote.linkedParentProjectsIds,
        linkedParentGoalsIds: dailyNote.linkedParentGoalsIds,
        linkedParentSkillsIds: dailyNote.linkedParentSkillsIds || [],
        linkedParentAssistantIds: dailyNote.linkedParentAssistantIds || [],
        linkedParentsInContentIds: dailyNote.linkedParentsInContentIds ? dailyNote.linkedParentsInContentIds : {},
        linkedParentsInTitleIds: dailyNote.linkedParentsInTitleIds ? dailyNote.linkedParentsInTitleIds : {},
        versionId: dailyNote.versionId,
    }

    updateInnerTasksWhenRestoreNote(projectId, noteId, noteContent)

    const defaultStorageRef = firebase.storage().ref()
    promises = []
    promises.push(db.doc(`${paths.noteItems}/${projectId}/notes/${noteId}`).update(note))
    promises.push(restoreDailyNoteContentCopy(projectId, noteId, noteContent, originalNoteContent, paths))
    promises.push(db.doc(`${paths.noteItemsDailyVersions}/${projectId}/notes/${noteId}`).delete())
    promises.push(defaultStorageRef.child(`${paths.noteDailyVersionsData}/${projectId}/${noteId}`).delete())
    promises.push(updateNotesEditedDailyList(projectId, noteId))
    await Promise.all(promises)
}

const restoreDailyNoteContentCopy = async (projectId, noteId, noteContent, originalNoteContent, paths) => {
    const storageRef = notesStorage.ref()
    promises = []
    promises.push(processRestoredNote(projectId, noteId, originalNoteContent, noteContent))
    promises.push(storageRef.child(`${paths.notesData}/${projectId}/${noteId}`).put(new Uint8Array(noteContent)))
    await Promise.all(promises)
}

export const restoreNoteCopy = async (projectId, noteId, restoredNoteVersion, paths) => {
    const note = {
        title: restoredNoteVersion.title,
        extendedTitle: restoredNoteVersion.extendedTitle,
        preview: restoredNoteVersion.preview,
        linkedParentNotesIds: restoredNoteVersion.linkedParentNotesIds,
        linkedParentTasksIds: restoredNoteVersion.linkedParentTasksIds,
        linkedParentContactsIds: restoredNoteVersion.linkedParentContactsIds,
        linkedParentProjectsIds: restoredNoteVersion.linkedParentProjectsIds,
        linkedParentGoalsIds: restoredNoteVersion.linkedParentGoalsIds,
        linkedParentSkillsIds: restoredNoteVersion.linkedParentSkillsIds || [],
        linkedParentAssistantIds: restoredNoteVersion.linkedParentAssistantIds || [],
        linkedParentsInContentIds: restoredNoteVersion.linkedParentsInContentIds
            ? restoredNoteVersion.linkedParentsInContentIds
            : {},
        linkedParentsInTitleIds: restoredNoteVersion.linkedParentsInTitleIds
            ? restoredNoteVersion.linkedParentsInTitleIds
            : {},
        versionId: restoredNoteVersion.versionId,
    }
    const promises = []
    promises.push(db.doc(`${paths.noteItems}/${projectId}/notes/${noteId}`).update(note))
    promises.push(restoreNoteContentCopy(projectId, noteId, restoredNoteVersion.versionId, paths))
    promises.push(updateNotesEditedDailyList(projectId, noteId))
    await Promise.all(promises)
}

const restoreNoteContentCopy = async (projectId, noteId, versionId, paths) => {
    let promises = []
    promises.push(
        getNoteVersionData(projectId, noteId, `${paths.noteVersionsData}/${projectId}/${noteId}/${versionId}`)
    )
    promises.push(getNoteData(projectId, noteId))
    const contents = await Promise.all(promises)
    const noteContent = contents[0]
    const originalNoteContent = contents[1]

    updateInnerTasksWhenRestoreNote(projectId, noteId, noteContent)

    const storageRef = notesStorage.ref()
    promises = []
    promises.push(processRestoredNote(projectId, noteId, originalNoteContent, noteContent))
    promises.push(storageRef.child(`${paths.notesData}/${projectId}/${noteId}`).put(new Uint8Array(noteContent)))
    await Promise.all(promises)
}

const getNoteVersionData = async (projectId, noteId, path) => {
    const storageRef = firebase.storage().ref()
    return storageRef
        .child(path)
        .getDownloadURL()
        .then(url => {
            return new Promise(function (resolve, reject) {
                const xhr = new XMLHttpRequest()
                xhr.open('GET', url)
                xhr.responseType = 'arraybuffer'
                xhr.onload = function () {
                    if (this.status >= 200 && this.status < 300) {
                        resolve(xhr.response)
                    } else {
                        reject({
                            status: this.status,
                            statusText: xhr.statusText,
                        })
                    }
                }
                xhr.onerror = function () {
                    reject({
                        status: this.status,
                        statusText: xhr.statusText,
                    })
                }
                xhr.send()
            })
        })
        .catch(error => {
            console.log('Note data not exists: ' + error)
            return null
        })
}

export const createDailyNoteCopy = async (projectId, noteId, note, paths) => {
    const noteCopy = { ...note }
    delete noteCopy.id
    const promises = []
    promises.push(db.doc(`${paths.noteItemsDailyVersions}/${projectId}/notes/${noteId}`).set(noteCopy))
    promises.push(createDailyNoteContentCopy(projectId, noteId, paths))
    await Promise.all(promises)
}

const createDailyNoteContentCopy = async (projectId, noteId, paths) => {
    const noteContent = await getNoteData(projectId, noteId)
    const storageRef = firebase.storage().ref()
    await storageRef.child(`${paths.noteDailyVersionsData}/${projectId}/${noteId}`).put(new Uint8Array(noteContent))
}

export const saveNoteCopy = async (projectId, note, versionName, paths) => {
    const MAX_AMOUNT_OF_VERSIONS = 10
    const storageRef = firebase.storage().ref()
    const versionId = v4()
    const noteId = note.id

    let promises = []
    promises.push(getFirebaseTimestampDirectly())
    promises.push(getNoteData(projectId, noteId))
    promises.push(db.collection(`${paths.noteItemsVersions}/${projectId}/${noteId}`).get())
    const promisesResults = await Promise.all(promises)

    const versionDate = promisesResults[0]
    const noteContent = promisesResults[1]
    const notesVersionsItemsDocs = promisesResults[2].docs

    const noteCopy = { ...note }
    delete noteCopy.id
    noteCopy.versionName = versionName
    noteCopy.versionDate = versionDate
    noteCopy.versionId = CURRENT_DAY_VERSION_ID

    promises = []
    if (notesVersionsItemsDocs.length >= MAX_AMOUNT_OF_VERSIONS) {
        let oldestCopyDate
        let oldestCopyId
        notesVersionsItemsDocs.forEach(doc => {
            const noteVersion = doc.data()
            if (!oldestCopyDate || oldestCopyDate > noteVersion.versionDate) {
                oldestCopyDate = noteVersion.versionDate
                oldestCopyId = doc.id
            }
        })
        promises.push(storageRef.child(`${paths.noteVersionsData}/${projectId}/${noteId}/${oldestCopyId}`).delete())
        promises.push(db.doc(`${paths.noteItemsVersions}/${projectId}/${noteId}/${oldestCopyId}`).delete())
    }
    promises.push(db.doc(`${paths.noteItemsVersions}/${projectId}/${noteId}/${versionId}`).set(noteCopy))
    promises.push(
        storageRef
            .child(`${paths.noteVersionsData}/${projectId}/${noteId}/${versionId}`)
            .put(new Uint8Array(noteContent))
    )
    await Promise.all(promises)
}

export const registerError = error => {
    const id = getId()
    const {
        loggedUser,
        route,
        selectedNavItem,
        selectedProjectIndex: index,
        loggedUserProjects: projects,
    } = store.getState()

    const object = {
        userId: loggedUser?.uid || '',
        routeView: route || '',
        routeTab: selectedNavItem || '',
        projectId: (checkIfSelectedAllProjects(index) ? 'all_projects' : projects?.[index]?.id) || '',
        datetime: Date.now(),
        errorMessage: error?.message || '',
        errorStackTrace: JSON.stringify(error?.stack || ''),
    }

    db.collection('runtimeErrors').doc(id).set(object)
}

export function getFirestoreTime() {
    return firebase.firestore.FieldValue.serverTimestamp()
}

export async function createNoteInObject(
    projectId,
    objectId,
    creatorId,
    objectName,
    objectType,
    objectPrivacy,
    setSelectedNote
) {
    const { loggedUser } = store.getState()
    const noteId = getId()
    const task = objectType === 'tasks' ? await getTaskData(projectId, objectId) : null
    const noteTitle = task ? TasksHelper.getNoteTitleForTask(task) : objectName
    const followersIds = await getObjectFollowersIds(projectId, objectType, objectId)
    const followers = objectPrivacy.includes(FEED_PUBLIC_FOR_ALL)
        ? [...followersIds, loggedUser.uid]
        : [...objectPrivacy.filter(userId => followersIds.includes(userId)), loggedUser.uid]

    const noteData = {
        ...TasksHelper.getNewDefaultNote(),
        id: noteId,
        title: noteTitle,
        extendedTitle: noteTitle,
        parentObject: { id: objectId, type: objectType },
        isPrivate: !objectPrivacy.includes(FEED_PUBLIC_FOR_ALL),
        isPublicFor: objectPrivacy,
        isVisibleInFollowedFor: uniq(followers),
        userId: creatorId,
        creatorId,
    }
    const note = await uploadNewNote(projectId, noteData)

    if (objectType === 'tasks') {
        await setTaskNote(projectId, objectId, noteId)
    } else if (objectType === 'goals') {
        await updateGoalNote(projectId, objectId, noteId)
    } else if (objectType === 'users') {
        await setUserNote(projectId, objectId, noteId)
    } else if (objectType === 'contacts') {
        await updateContactNote(projectId, objectId, noteId)
    } else if (objectType === 'topics') {
        await updateChatNote(projectId, objectId, noteId)
    } else if (objectType === 'skills') {
        await updateSkillNote(projectId, objectId, noteId)
    } else if (objectType === 'assistants') {
        await updateAssistantNote(projectId, objectId, noteId)
    }

    setSelectedNote?.(note)
    followers.forEach(userId => {
        addFollowerWithoutFeeds(projectId, userId, 'notes', note.id, null)
    })

    return note
}

// Calendar Functions

// Track recently synced projects to prevent redundant calls
const calendarSyncCache = new Map()
const gmailSyncCache = new Map()
// Mutex for Gmail sync to prevent race conditions with the singleton GoogleApi
let gmailSyncLock = Promise.resolve()
const SYNC_COOLDOWN_MS = 1 * 60 * 1000 // 1 minute

export async function checkIfCalendarConnected(projectId) {
    // Kept behind __DEV__ like the Gmail sync tracing below: this runs on every project on
    // every load, and the apisConnected dump carries the user's connected mail addresses.
    if (__DEV__) {
        console.log('[Calendar Sync] 🚀 SYNC REQUESTED, projectId:', projectId)
    }

    // Check if this project was recently synced
    const lastSyncTime = calendarSyncCache.get(projectId)
    const timeSinceLastSync = lastSyncTime ? Date.now() - lastSyncTime : null
    const cooldownRemaining = lastSyncTime ? Math.max(0, SYNC_COOLDOWN_MS - timeSinceLastSync) : 0

    if (lastSyncTime && Date.now() - lastSyncTime < SYNC_COOLDOWN_MS) {
        if (__DEV__) {
            console.log(
                '[Calendar Sync] ⏸️  SKIPPED - in cooldown,',
                `${Math.round(cooldownRemaining / 1000)}s remaining`
            )
        }
        return
    }

    const { apisConnected, uid } = store.getState().loggedUser
    if (__DEV__) {
        console.log('[Calendar Sync] User ID:', uid)
        console.log('[Calendar Sync] APIs connected:', JSON.stringify(apisConnected, null, 2))
    }

    if (!apisConnected) {
        if (__DEV__) console.log('[Calendar Sync] ❌ FAILED: No apisConnected')
        return
    }

    if (!apisConnected[projectId]) {
        if (__DEV__) {
            console.log('[Calendar Sync] ❌ FAILED: No config for projectId', projectId)
            console.log('[Calendar Sync] Available projects:', Object.keys(apisConnected))
        }
        return
    }

    if (!apisConnected[projectId]?.calendar) {
        if (__DEV__) {
            console.log('[Calendar Sync] ❌ FAILED: Calendar not connected for project', projectId)
            console.log('[Calendar Sync] Project config:', apisConnected[projectId])
        }
        return
    }

    // Mark this project as synced before starting the sync
    calendarSyncCache.set(projectId, Date.now())
    // AT-3136: the meeting-time line must not present a pending or failed pull as verified.
    setCalendarSyncStatus(projectId, CALENDAR_SYNC_SYNCING)

    try {
        if (__DEV__) {
            console.log('[Calendar Sync] 📡 Calling syncCalendarEventsSecondGen:', { projectId, daysAhead: 30 })
        }

        const startTime = Date.now()

        // Call the new server-side sync function
        const result = await runWithLoading('calendar_sync', () =>
            runHttpsCallableFunction('syncCalendarEventsSecondGen', {
                projectId,
                daysAhead: 30,
            })
        )

        if (__DEV__) {
            console.log(
                '[Calendar Sync] ✅ Server-side sync completed in',
                Date.now() - startTime,
                'ms:',
                JSON.stringify(result, null, 2)
            )
        }
        setCalendarSyncStatus(projectId, CALENDAR_SYNC_SYNCED)
    } catch (error) {
        setCalendarSyncStatus(projectId, CALENDAR_SYNC_FAILED)
        console.error('[Calendar Sync] Error syncing calendar events:', error?.message || error)
    }
}

export async function checkIfGmailIsConnected(projectId) {
    if (__DEV__) console.log('[Gmail Sync] Called with projectId:', projectId)

    // Check if this project was recently synced
    const lastSyncTime = gmailSyncCache.get(projectId)
    if (lastSyncTime && Date.now() - lastSyncTime < SYNC_COOLDOWN_MS) {
        if (__DEV__) console.log('[Gmail Sync] SKIPPED - Still in cooldown period')
        return
    }

    const { uid, apisConnected, email: userEmail, timezone: storedTimezone } = store.getState().loggedUser
    // Use stored timezone if set, otherwise detect from browser (same as ActionButton.js)
    const timezone = storedTimezone || parseInt(moment().format('Z'))
    if (__DEV__) {
        console.log('[Gmail Sync] apisConnected:', apisConnected)
        console.log('[Gmail Sync] userEmail:', userEmail)
    }

    if (!apisConnected) {
        if (__DEV__) console.log('[Gmail Sync] FAILED: No apisConnected')
        return
    }

    if (!apisConnected[projectId]) {
        if (__DEV__) {
            console.log('[Gmail Sync] FAILED: No config for projectId', projectId)
            console.log('[Gmail Sync] Available projects:', Object.keys(apisConnected))
        }
        return
    }

    const emailProvider = apisConnected[projectId]?.emailProvider || (apisConnected[projectId]?.gmail ? 'google' : '')
    const isEmailConnected = apisConnected[projectId]?.email || apisConnected[projectId]?.gmail

    if (!isEmailConnected) {
        if (__DEV__) {
            console.log('[Gmail Sync] FAILED: Email not connected for project', projectId)
            console.log('[Gmail Sync] Project config:', apisConnected[projectId])
        }
        return
    }

    if (emailProvider === 'microsoft') {
        if (__DEV__) console.log('[Email Sync] Syncing Microsoft unread email count')
        gmailSyncCache.set(projectId, Date.now())
        await runHttpsCallableFunction('syncMicrosoftUnreadEmailSecondGen', {
            projectId,
            date: Date.now(),
            timezone,
        })
        return
    }

    // Check for server-side auth instead of client-side
    try {
        const authStatus = await hasServerSideAuth(projectId, 'gmail')
        if (!authStatus.hasCredentials) {
            if (__DEV__) console.log('[Gmail Sync] FAILED: No server-side Google OAuth credentials')
            return
        }
        if (__DEV__) console.log('[Gmail Sync] Server-side auth verified:', authStatus)
    } catch (error) {
        if (__DEV__) console.error('[Gmail Sync] FAILED: Error checking server-side auth:', error)
        return
    }

    const emailToUse = apisConnected?.[projectId]?.gmailEmail || userEmail
    if (__DEV__) console.log('[Gmail Sync] Using email:', emailToUse)

    if (__DEV__) console.log('[Gmail Sync] All checks passed, fetching Gmail...')

    // Mark this project as synced before starting the sync
    gmailSyncCache.set(projectId, Date.now())

    // Acquire lock
    const currentLock = gmailSyncLock
    let releaseLock
    gmailSyncLock = new Promise(resolve => (releaseLock = resolve))
    await currentLock

    try {
        // Set server-side token in GoogleApi for immediate use
        await setServerTokenInGoogleApi(GoogleApi, projectId, 'gmail')

        // Now list Gmail using the GoogleApi with server-side token
        const result = await GoogleApi.listGmail()
        const email = GoogleApi.getBasicUserProfile()?.getEmail() || emailToUse

        if (result) {
            connectToGmail({
                projectId,
                date: Date.now(),
                uid,
                unreadMails: result.threadsTotal,
                email: email,
                timezone,
            })
            if (__DEV__) console.log('[Gmail Sync] Successfully synced Gmail:', result.threadsTotal, 'unread threads')
        } else {
            if (__DEV__) console.log('[Gmail Sync] No Gmail data returned from Google API')
        }
    } catch (error) {
        console.error('[Gmail Sync] Error fetching Gmail:', error)
    } finally {
        releaseLock()
    }
}

// Copy Project functions

export const duplicateProject = async (projectId, options) => {
    const user = store.getState().loggedUser
    await runHttpsCallableFunction('onCopyProjectSecondGen', { projectId, user, options })
}

export const addToMarketingList = async (email, initialUrl) => {
    if (inProductionEnvironment()) {
        try {
            const languageIndex = getUserLanguageIndexForSendinBlue()

            console.log('Adding contact to Brevo marketing list via cloud function:', {
                email,
                initialUrl,
                languageIndex,
                note: 'userId (EXT_ID) will be added automatically from auth context',
            })

            // The server subscribes the signed-in account's own verified address; no email is sent.
            const result = await runHttpsCallableFunction('addContactToBrevoMarketingList', {
                initialUrl,
                languageIndex,
            })

            console.log('Successfully added contact to Brevo:', result)
        } catch (error) {
            console.error('Failed to add contact to Brevo marketing list:', {
                error: error.message,
                stack: error.stack,
                email,
            })
        }
    }
}

export function UpdateHourlyRatesAndCurrency(projectId, currency, hourlyPerUser) {
    const newHourlyRates = { ...hourlyPerUser }
    Object.entries(newHourlyRates).forEach(entry => {
        if (!entry[1]) newHourlyRates[entry[0]] = 0
    })
    db.doc(`projects/${projectId}`).update({
        hourlyRatesData: { currency, hourlyRates: newHourlyRates },
    })
}

export function watchInvoiceData(projectId, watcherKey, callback) {
    const { loggedUser } = store.getState()
    globalWatcherUnsub[watcherKey] = db.doc(`invoiceData/${projectId}/${loggedUser.uid}/data`).onSnapshot(snapshot => {
        const data = snapshot.data()
        callback(data ? data : {})
    })
}

export async function updateInvoiceFromData(projectId, fromData, setFromData) {
    const { loggedUser } = store.getState()
    const data = { ...fromData }

    if (data.logoUpdated) {
        if (data.logo) {
            const picture = await HelperFunctions.convertURItoBlob(data.logo)
            const attachRef = firebase.storage().ref(`invoiceLogos/${projectId}/${loggedUser.uid}/logo`)
            await attachRef.put(picture, { contentType: 'image/png' })
            data.logo = await attachRef.getDownloadURL()
            setFromData(fromData => {
                return { ...fromData, logo: data.logo }
            })
        } else {
            var desertRef = firebase.storage().ref().child(`invoiceLogos/${projectId}/${loggedUser.uid}/logo`)
            desertRef.delete()
        }
    }

    delete data.logoUpdated
    db.doc(`invoiceData/${projectId}/${loggedUser.uid}/data`).set({ fromData: data }, { merge: true })
}

export function updateInvoiceToData(projectId, toData) {
    const { loggedUser } = store.getState()
    db.doc(`invoiceData/${projectId}/${loggedUser.uid}/data`).set({ toData }, { merge: true })
}

export const generateCustomInvoiceNumber = async userId => {
    await db
        .doc(`invoiceNumbers/customInvoiceNumber/users/${userId}`)
        .set({ number: firebase.firestore.FieldValue.increment(1) }, { merge: true })
    const { number } = (await db.doc(`invoiceNumbers/customInvoiceNumber/users/${userId}`).get()).data()

    const numberLength = number.toString().length
    const maxZeros = 4
    const amountZeros = numberLength >= maxZeros ? 0 : maxZeros - numberLength
    const invoiceNumber = `${moment().year()} - ${'0'.repeat(amountZeros)}${number}`

    return invoiceNumber
}

export const POST_LOGIN_FIRESTORE_CONCURRENCY = 3

const mapWithBoundedConcurrency = async (items, worker, concurrency = POST_LOGIN_FIRESTORE_CONCURRENCY) => {
    const values = Array.isArray(items) ? items : []
    const results = new Array(values.length)
    const errors = []
    let nextIndex = 0

    const runWorker = async () => {
        while (nextIndex < values.length) {
            const index = nextIndex++
            try {
                results[index] = await worker(values[index], index)
            } catch (error) {
                errors.push(error)
            }
        }
    }

    const workerCount = Math.min(Math.max(1, concurrency), values.length)
    await Promise.all(Array.from({ length: workerCount }, runWorker))
    if (errors.length > 0) throw errors[0]
    return results
}

export const resetTimesDoneInExpectedDayPropertyInTasksIfNeeded = async () => {
    const { loggedUser } = store.getState()
    const { uid: userId, projectIds } = loggedUser

    const endOfToday = moment().endOf('day').valueOf()

    const results = await mapWithBoundedConcurrency(projectIds, projectId =>
        db
            .collection(`items/${projectId}/tasks`)
            .where('readerIds', 'array-contains', userId)
            .where('userId', '==', userId)
            .where('completed', '==', null)
            .where('recurrence', 'in', [
                RECURRENCE_DAILY,
                RECURRENCE_EVERY_WORKDAY,
                RECURRENCE_WEEKLY,
                RECURRENCE_EVERY_2_WEEKS,
                RECURRENCE_EVERY_3_WEEKS,
                RECURRENCE_MONTHLY,
                RECURRENCE_EVERY_3_MONTHS,
                RECURRENCE_EVERY_6_MONTHS,
                RECURRENCE_ANNUALLY,
            ])
            .where('timesDoneInExpectedDay', '>', 0)
            .get()
    )

    const promises = []
    results.forEach((tasksDocs, index) => {
        const projectId = projectIds[index]
        tasksDocs.forEach(doc => {
            const task = doc.data()
            const { dueDate } = task

            if (dueDate) {
                const endExpectedDay = moment(task.dueDate).endOf('day').valueOf()
                if (endOfToday > endExpectedDay) {
                    promises.push(db.doc(`items/${projectId}/tasks/${doc.id}`).update({ timesDoneInExpectedDay: 0 }))
                }
            }
        })
    })
    await Promise.all(promises)
}

/*
 * Keep the old per-project semantics (one inaccessible historical project must not roll back
 * every other project's activity marker), but cap the number of writes placed on Firestore's
 * startup queue at once. Heavy accounts can retain more than a hundred archived/template ids.
 */
export function updateLastLoggedUserDate() {
    const { projectIds, realArchivedProjectIds, realTemplateProjectIds } = store.getState().loggedUser
    const uniqProjects = new Set([...projectIds, ...realArchivedProjectIds, ...realTemplateProjectIds])

    const lastLoggedUserDate = Date.now()

    return mapWithBoundedConcurrency([...uniqProjects], projectId =>
        db.doc(`projects/${projectId}`).update({ lastLoggedUserDate, active: true })
    )
}

const functionsByRegion = new Map()

function getFunctionsInstanceForRegion(region = FUNCTIONS_REGION) {
    const resolvedRegion = region || FUNCTIONS_REGION
    if (resolvedRegion === FUNCTIONS_REGION && functions) return functions
    if (functionsByRegion.has(resolvedRegion)) return functionsByRegion.get(resolvedRegion)

    require('firebase/compat/functions')
    const instance = firebase
        .app()
        .functions(getFirebaseFunctionsEndpoint(firebase.app().options.projectId, resolvedRegion))
    functionsByRegion.set(resolvedRegion, instance)
    if (resolvedRegion === FUNCTIONS_REGION) functions = instance
    return instance
}

export async function runHttpsCallableFunction(functionName, data, options = {}) {
    // Callables are server-side orchestration and can never work offline — fail
    // fast with an identifiable error instead of letting the SDK hang into its
    // 70s default timeout (OFFLINE_SUPPORT_PLAN.md Stage 7). Callers already
    // handle callable failures; this only changes how quickly and clearly.
    if (isBrowserOffline()) {
        const offlineError = new Error(`"${functionName}" needs an internet connection`)
        offlineError.code = 'offline'
        throw offlineError
    }

    // An optimistic boot (utils/optimisticSession.js) shows the app before Firebase Auth has
    // answered; a callable sent then would carry no ID token. Wait for the answer (at once when
    // no optimistic boot is pending).
    await whenOptimisticSessionSettled()

    const route = resolveCallableRoute(functionName, data, options)

    // Create callable function with custom timeout if specified
    const callableOptions = {}
    if (options.timeout) {
        callableOptions.timeout = options.timeout
        if (__DEV__) console.log(`⏱️  Setting custom timeout for ${route.functionName}: ${options.timeout}ms`)
    }

    let result
    try {
        const targetFunctions = getFunctionsInstanceForRegion(route.region)
        const func = targetFunctions.httpsCallable(route.functionName, callableOptions)
        result = await func(route.data)
    } catch (error) {
        // Safe rollback if a client points at an environment that has not yet deployed the US twin.
        if (route.fallbackFunctionName && isCallableNotFoundError(error)) {
            const fallbackFunctions = getFunctionsInstanceForRegion(FUNCTIONS_REGION)
            const fallbackFunc = fallbackFunctions.httpsCallable(route.fallbackFunctionName, callableOptions)
            result = await fallbackFunc(route.fallbackData)
        } else {
            throw error
        }
    }

    // Debug logging for Firebase function calls. Every callable in the app goes through here,
    // so this is three lines of console noise per call in production without the guard.
    if (__DEV__) console.log(`🔧 Firebase function ${functionName} raw result:`, result)

    // In Firebase v8, callable functions return the data directly
    // But let's check if it's wrapped in a .data property just in case
    if (result && typeof result.data !== 'undefined') {
        if (__DEV__) console.log(`🔧 Firebase function ${functionName} has .data property, using result.data`)
        return result.data
    }

    if (__DEV__) console.log(`🔧 Firebase function ${functionName} returning result directly`)
    return result
}

registerAssistantWarmupRunner(async () => {
    if (isBrowserOffline()) return
    const currentUser = firebase?.auth?.()?.currentUser
    if (!currentUser?.uid || currentUser.isAnonymous) return
    const credentials = await runHttpsCallableFunction(
        'getTypesenseScopedSearchCredentialsSecondGen',
        { warmupAssistant: true },
        { timeout: 15000 }
    )
    primeTypesenseSearchCredentialsFromWarmup(credentials)
    return credentials
})

registerRamblerWarmupRunner(async projectId => {
    if (isBrowserOffline()) return
    const currentUser = firebase?.auth?.()?.currentUser
    if (!currentUser?.uid || currentUser.isAnonymous) return
    return runHttpsCallableFunction(
        'processRambleSecondGen',
        { warmup: true, ...(projectId ? { projectId } : {}) },
        { timeout: 15000 }
    )
})

export async function setDefaultGmailConnection(projectId, isDefault) {
    return runHttpsCallableFunction('setDefaultGmailConnectionSecondGen', {
        projectId,
        isDefault,
    })
}

export async function setDefaultCalendarConnection(projectId, isDefault) {
    return runHttpsCallableFunction('setDefaultCalendarConnectionSecondGen', {
        projectId,
        isDefault,
    })
}

export function watchUserProjects(userId, watcherKey, callback) {
    globalWatcherUnsub[watcherKey] = db
        .collection(`projects`)
        .where('userIds', 'array-contains', userId)
        .onSnapshot(docs => {
            const projects = []
            docs.forEach(doc => {
                const project = mapProjectData(doc.id, doc.data())
                projects.push(project)
            })
            callback(projects)
        })
}

export function watchActiveAndArchivedProjects(userId, watcherKey, callback) {
    globalWatcherUnsub[watcherKey] = db
        .collection(`projects`)
        .where('parentTemplateId', '==', '')
        .where('isTemplate', '==', false)
        .where('userIds', 'array-contains', userId)
        .onSnapshot(docs => {
            const projects = []
            docs.forEach(doc => {
                const project = mapProjectData(doc.id, doc.data())
                projects.push(project)
            })
            callback(projects)
        })
}

export function watchGuides(userId, watcherKey, callback) {
    globalWatcherUnsub[watcherKey] = db
        .collection(`projects`)
        .where('parentTemplateId', '!=', '')
        .where('userIds', 'array-contains', userId)
        .onSnapshot(docs => {
            const guides = []
            docs.forEach(doc => {
                const guide = mapProjectData(doc.id, doc.data())
                guides.push(guide)
            })
            callback(guides)
        })
}

export function watchTemplates(userId, watcherKey, callback) {
    globalWatcherUnsub[watcherKey] = db
        .collection(`projects`)
        .where('isTemplate', '==', true)
        .where('userIds', 'array-contains', userId)
        .onSnapshot(docs => {
            const templates = []
            docs.forEach(doc => {
                const template = mapProjectData(doc.id, doc.data())
                templates.push(template)
            })
            callback(templates)
        })
}
