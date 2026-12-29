import React, { useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'
import firebase from 'firebase/compat/app'
import moment from 'moment'
import v4 from 'uuid/v4'
import Hotkeys from 'react-hot-keys'
import ReactQuill from 'react-quill-new'
import NoteQuill from './NoteQuill'
import { isRemoteEditorChange } from './noteChangeOrigin'
export { isRemoteEditorChange } from './noteChangeOrigin'
import { createNoteSaveScheduler } from './noteSaveScheduler'
import { convertNoteImages } from './noteImageConversion'
import { insertedMentions, noteDeltaWork } from './noteDeltaWork'
import { QuillBinding } from 'y-quill'
import * as Y from 'yjs'

import { createMeetingInsertionTarget, insertMeetingTranscript } from './meetingNotePersistence'
import meetingRecorderService from '../../../../utils/meetingRecorderService'
import EditorToolbar, {
    BoldIcon,
    CleanFormat,
    closeColorPopup,
    closeHeadingPopup,
    CrossoutIcon,
    DecreaseIndent,
    File,
    formats,
    HighlightColor,
    IncreaseIndent,
    ItalicsIcon,
    Link,
    ListBulleted,
    ListNumbered,
    modules,
    openColorPopup,
    openHeadingPopup,
    TextColor,
    UnderlineIcon,
} from './EditorToolbar'
import './toolbar-styles.css'
import TasksHelper from '../../../TaskListView/Utils/TasksHelper'
import Backend from '../../../../utils/BackendBridge'
import { beginLoadingOperation } from '../../../../utils/redux/loadingOperation'
import URLsNotes, { URL_NOTE_DETAILS_EDITOR } from '../../../../URLSystem/Notes/URLsNotes'
import styles, { colors, getRandomCollabColor } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'
import CustomScrollView from '../../../UIControls/CustomScrollView'
import {
    setQuillEditorProjectId,
    showConfirmPopup,
    setIsLoadingNoteData,
    setNoteEditorScrollDimensions,
    setShowNoteMaxLengthModal,
    setQuillTextInputProjectIdsByEditorId,
} from '../../../../redux/actions'
import {
    getDvMainTabLink,
    isValidAssistantLink,
    isValidArtifactLink,
    isValidContactLink,
    isValidGoalLink,
    isValidNoteLink,
    isValidProjectLink,
    isValidSkillLink,
    isValidTaskLink,
} from '../../../../utils/LinkingHelper'
import SharedHelper from '../../../../utils/SharedHelper'
import {
    cleanTagsInteractionsPopus,
    createPlaceholder,
    LOADING_MODE,
    NEW_ATTACHMENT,
    NOT_USER_MENTIONED,
    onCopy,
    processPastedTextWithBreakLines,
    QUILL_EDITOR_NOTE_TYPE,
} from '../../../Feeds/CommentsTextInput/textInputHelper'
import { MANAGE_TASK_MODAL_ID, removeModal, storeModal } from '../../../ModalsManager/modalsManager'
import { DV_TAB_NOTE_EDITOR } from '../../../../utils/TabNavigationConstants'
import {
    captureSelectionFromEditor,
    getSelection,
    handleTextChangeForMentions,
    loadMentionsData,
    onChangeSelection,
    onKeyDownInMentionsModal,
    resetMentionsData,
} from './mentionsHelper'
import { getNotePreviewText } from '../../NotesHelper'
import { createNoteEditingFocusController, createNoteLayoutPolicy } from './noteEditingFocus'
import { markdownToDelta, containsMarkdown } from './markdownToDelta'
import { hasMarkdownTableClipboardHtml } from './markdownTableClipboard'
import { updateNewAttachmentsDataInNotes } from '../../../Feeds/Utils/HelperFunctions'
import { getDateFormat } from '../../../UIComponents/FloatModals/DateFormatPickerModal'
import { BACKGROUND_COLORS, TEXT_COLORS } from '../../../../utils/ColorConstants'
import { CONFIRM_POPUP_TIMEOUT } from '../../../UIComponents/ConfirmPopup'
import { quillTextInputProjectIds } from '../../../Feeds/CommentsTextInput/CustomTextInput3'
import { checkIsLimitedByTraffic } from '../../../Premium/PremiumHelper'
import { updateXpByEditingNote } from '../../../../utils/Levels'
import { getDb, getNotesCollaborationServerData } from '../../../../utils/backends/firestore'
import { setNoteData } from '../../../../utils/backends/Notes/notesFirestore'
import { loadNoteContentWithRetry } from './noteContentLoader'
import { createLocalFirstNoteSession } from './noteLocalFirst'
import { createNoteCollaborationProvider } from './noteCollaborationProvider'
import { createNoteServerRefresh } from './noteServerRefresh'
import { storageIsMissingLocalState } from './noteCollaborationRecovery'
import { createNoteLocalPersistence } from './noteLocalPersistence'
import { isBrowserOffline } from '../../../../utils/connectionState'
import { subscribePageHidden } from '../../../../utils/appResume'
import {
    registerPendingNoteUpload,
    getPendingNoteUploadRevision,
    clearPendingNoteUpload,
    hasPendingNoteUpload,
} from '../../../../utils/Notes/pendingNoteUploads'
import {
    applyPastedClipboard,
    applyPastedDeltaToEditor,
    noteEditorOwnsPaste,
    normalizePastedLineEndings,
} from './notePaste'
import store from '../../../../redux/store'
import { enableDeferredNoteEmbeds } from '../../../Feeds/CommentsTextInput/autoformat/formats/noteEmbedVisibility'
import { unmountEmbedReactRoots } from '../../../Feeds/CommentsTextInput/autoformat/formats/embedReactRoot'

import { themed } from '../../../../Themes/colorMode'

const Delta = ReactQuill.Quill.import('delta')

const icons = ReactQuill.Quill.import('ui/icons')
icons['bold'] = BoldIcon
icons['underline'] = UnderlineIcon
icons['italic'] = ItalicsIcon
icons['strike'] = CrossoutIcon
icons['color'] = TextColor
icons['background'] = HighlightColor
icons['clean'] = CleanFormat
icons['link'] = Link
icons['list'] = { bullet: ListBulleted, ordered: ListNumbered }
icons['image'] = File
icons['indent'] = { '+1': IncreaseIndent, '-1': DecreaseIndent }

export let exportRef = null
export let exportLoadingRef = null
export let loadedNote = null
const SAVE_INTERVAL = 3000
const MAX_SAVE_INTERVAL = 15000
// Content this client only RECEIVED (a collaborator typing) is persisted far
// less eagerly than content the local user authored: the author's own client is
// already saving it, so our upload is a safety net, not the primary write path.
// See `isRemoteEditorChange` below (AT-2340).
const REMOTE_SAVE_INTERVAL = 60000
const NOTE_CONTENT_RETRY_DELAY = 5000

/**
 * Did this Quill change come from a collaborator rather than from this user?
 *
 * y-quill applies remote Yjs updates with `quill.updateContents(delta, this)` —
 * the QuillBinding instance itself is the change source — while every local
 * change carries a string source ('user' for typing, 'api' for the editor's own
 * programmatic edits such as the image-format rewrite, which ARE local and must
 * still be saved normally). Matching on the binding instance is therefore both
 * precise and conservative: anything we cannot positively attribute to the
 * binding is treated as local.
 */
const NotesEditorView = ({
    project,
    note,
    isFullscreen,
    setFullscreen,
    followState,
    readOnly,
    connectionState,
    objectType,
    objectId,
    object,
    autoStartTranscription,
    onOpenSideChat,
}) => {
    const projectId = project ? project.id : undefined
    let quillRef = useRef(null)
    let reactQuillRef = useRef(null).current
    const blockShortcuts = useSelector(state => state.blockShortcuts)
    const showNewDayNotification = useSelector(state => state.showNewDayNotification)
    const showNewVersionMandtoryNotifcation = useSelector(state => state.showNewVersionMandtoryNotifcation)
    const loggedUser = useSelector(state => state.loggedUser)
    const isLoadingNoteData = useSelector(state => state.isLoadingNoteData)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const mobileCollapsed = useSelector(state => state.smallScreenNavSidebarCollapsed)
    const userName = loggedUser.displayName
    const selectedTab = useSelector(state => state.selectedNavItem)
    const isLoadingData = useSelector(state => state.isLoadingData)
    const [synced, setSynced] = useState(false)
    const [editors, setEditors] = useState([])
    const [dataLoaded, setDataLoaded] = useState(false)
    // The note's content could not be loaded AND the browser is offline — shown
    // as an explanatory message instead of an endless spinner (notes follow-ups).
    const [contentUnavailableOffline, setContentUnavailableOffline] = useState(false)
    // const [scrollEnabled, setScrollEnabled] = useState(false)
    const firstEditionRef = useRef(true)
    // "This note holds local state we could not compare against the canonical
    // Storage copy" — resolved on reconnect, never guessed (AT-2340).
    const catchUpUnverifiedRef = useRef(false)
    let loadingRef = useRef(true)
    let provider = useRef(null)
    let ydoc = useRef(null)
    let binding = useRef(null)
    let localPersistence = useRef(null)
    let dirtyEditor = useRef(false)
    // Content received from a collaborator and not yet persisted by us. Kept
    // apart from `dirtyEditor` so it can never stamp this user as the editor.
    const remoteDirtyEditor = useRef(false)
    const saveSchedulerRef = useRef(null)
    const captureSaveRef = useRef(null)
    const closingRef = useRef(false)
    const storageRefreshPendingRef = useRef(false)
    const localFirstSessionRef = useRef(null)
    const verifyStorageRef = useRef(null)
    const verifyingStorageRef = useRef(false)
    const [storageRefreshing, setStorageRefreshing] = useState(false)
    const [storageUnverified, setStorageUnverified] = useState(false)
    const linksDirtyRef = useRef(false)
    const textSizeDirtyRef = useRef(false)
    const noteContentRetryTimeoutRef = useRef(null)
    const initialUserMentionsIdsRef = useRef({})
    const color = useRef(getRandomCollabColor())
    const dispatch = useDispatch()
    // Use the screen's shared floating loader while the cached note is being
    // compared with Storage. Releasing this owner never hides other loads.
    useEffect(() => {
        if (storageRefreshing && !contentUnavailableOffline)
            return beginLoadingOperation('note_content_sync', { dispatch })
    }, [storageRefreshing, contentUnavailableOffline, dispatch])
    const isInitialRefs = useRef(true)
    const noteUnmountedRef = useRef(false)
    exportLoadingRef = loadingRef.current
    const scrollbarGone = useRef(null)
    const scrollRef = useRef()
    const scrollYPos = useRef(0)
    const accessGranted = SharedHelper.accessGranted(loggedUser, projectId)
    // `cleanup` is returned from a mount-only effect, so it closes over the first
    // render's values. It used to hardcode `true` for userCanEditNote where
    // autosave passes `accessGranted` — meaning a user without write access
    // still wrote the note's preview and edition data on the way out (AT-2340).
    const accessGrantedRef = useRef(accessGranted)
    accessGrantedRef.current = accessGranted
    const imageConversionTimeoutRef = useRef(null)
    const needReplaceImageFormat = useRef(false)
    const readOnlyRef = useRef(readOnly)
    const timeoutRef = useRef(null)
    const timeoutModalIsOpen = useRef(false)
    const maxLengthWarningDisplayed = useRef(false)
    const innerTasksIdsRef = useRef([])
    const lastSeenEditionDateRef = useRef(null)
    // From the first render, i.e. before the content is downloaded: a revision that arrives while
    // the note is still opening counts as new.
    const seenServerRevisionRef = useRef(note?.serverContentRevision)
    const serverRefreshRef = useRef(null)
    const noteCollabUnsubRef = useRef(null)
    const noteEditorPresenceRegisteredRef = useRef(false)

    // AT-3323: the expanded canvas follows editing focus, not scroll position — see
    // noteEditingFocus.js. Scrolling only records the offset the toolbar handlers restore.
    const editorScopeRef = useRef(null)
    const setFullscreenRef = useRef(setFullscreen)
    setFullscreenRef.current = setFullscreen
    const layoutPolicyRef = useRef(null)
    if (!layoutPolicyRef.current) {
        layoutPolicyRef.current = createNoteLayoutPolicy({ setFullscreen: value => setFullscreenRef.current(value) })
    }
    const focusControllerRef = useRef(null)
    // The editor focuses itself when a note opens; that is not the user starting to edit, so a
    // note still opens with the full header.
    const focusProgrammatically = fn =>
        focusControllerRef.current ? focusControllerRef.current.runProgrammaticFocus(fn) : fn()

    useEffect(() => {
        const policy = layoutPolicyRef.current
        const controller = createNoteEditingFocusController({
            getEditorRoot: () => quillRef.current?.root || null,
            getScopeRoot: () => editorScopeRef.current,
            onEngage: kind => policy.onEngage(kind),
            onLeave: () => policy.onLeave(),
        })
        focusControllerRef.current = controller
        // `isFullscreen` lives in Sections and is shared with the Chat tab, whose fullscreen still
        // follows its own scroll. Nobody is editing a note that just mounted: full header.
        if (isFullscreen) setFullscreenRef.current(false)
        return () => {
            // Leaving the note while editing: the next note opens with its full header.
            if (controller.isEditing()) policy.onLeave()
            controller.dispose()
            focusControllerRef.current = null
        }
    }, [])

    const switchScreenModes = value => {
        if (blockShortcuts) {
            return
        }
        layoutPolicyRef.current.toggle(value, { editing: !!focusControllerRef.current?.isEditing() })
    }

    const AddUserAsFollower = () => {
        if (!followState) {
            const followData = {
                followObjectsType: objectType,
                followObjectId: objectId,
                followObject: object,
                feedCreator: loggedUser,
            }
            Backend.tryAddFollower(projectId, followData)
        }
    }

    const scanLinkedObjects = ({ forceWrite = false, ops = quillRef.current.getContents().ops } = {}) => {
        const linkedParentNotesUrl = []
        const linkedParentTasksUrl = []
        const linkedParentContactsUrl = []
        const linkedParentProjectsUrl = []
        const linkedParentGoalsUrl = []
        const linkedParentSkillsUrl = []
        const linkedParentAssistantsUrl = []
        const linkedParentArtifactsUrl = []
        for (let op of ops) {
            if (op.insert) {
                const { url, mention, taskTagFormat, artifactEmbed } = op.insert
                if (artifactEmbed) {
                    // A preview card links to its artifact exactly as a link chip does.
                    if (
                        isValidArtifactLink(artifactEmbed.url, projectId) &&
                        linkedParentArtifactsUrl.indexOf(artifactEmbed.url) < 0
                    ) {
                        linkedParentArtifactsUrl.push(artifactEmbed.url)
                    }
                } else if (mention) {
                    if (mention.userId !== NOT_USER_MENTIONED) {
                        const objectType = TasksHelper.getPeopleTypeUsingId(mention.userId, projectId)
                        const contactUrl = `${window.origin}${getDvMainTabLink(projectId, mention.userId, objectType)}`
                        if (linkedParentContactsUrl.indexOf(contactUrl) < 0) {
                            linkedParentContactsUrl.push(contactUrl)
                        }
                    }
                } else if (taskTagFormat) {
                    const taskUrl = `${window.origin}${getDvMainTabLink(projectId, taskTagFormat.taskId, 'tasks')}`
                    if (linkedParentTasksUrl.indexOf(taskUrl) < 0) {
                        linkedParentTasksUrl.push(taskUrl)
                    }
                } else if (url) {
                    if (isValidNoteLink(op.insert.url.url, projectId)) {
                        linkedParentNotesUrl.push(op.insert.url.url)
                    } else if (isValidTaskLink(op.insert.url.url, projectId)) {
                        linkedParentTasksUrl.push(op.insert.url.url)
                    } else if (isValidContactLink(op.insert.url.url, projectId)) {
                        linkedParentContactsUrl.push(op.insert.url.url)
                    } else if (isValidProjectLink(op.insert.url.url, projectId)) {
                        linkedParentProjectsUrl.push(op.insert.url.url)
                    } else if (isValidGoalLink(op.insert.url.url, projectId)) {
                        linkedParentGoalsUrl.push(op.insert.url.url)
                    } else if (isValidSkillLink(op.insert.url.url, projectId)) {
                        linkedParentSkillsUrl.push(op.insert.url.url)
                    } else if (isValidAssistantLink(op.insert.url.url, projectId)) {
                        linkedParentAssistantsUrl.push(op.insert.url.url)
                    } else if (isValidArtifactLink(op.insert.url.url, projectId)) {
                        linkedParentArtifactsUrl.push(op.insert.url.url)
                    }
                }
            }
        }
        Backend.setLinkedParentObjects(
            projectId,
            {
                linkedParentNotesUrl,
                linkedParentTasksUrl,
                linkedParentContactsUrl,
                linkedParentProjectsUrl,
                linkedParentGoalsUrl,
                linkedParentSkillsUrl,
                linkedParentAssistantsUrl,
                linkedParentArtifactsUrl,
            },
            {
                type: 'note',
                id: note.id,
                secondaryParentsIds: note.linkedParentsInTitleIds,
                notePartEdited: 'content',
                isUpdatingNotes: true,
            },
            {},
            // On teardown the backlink write must be issued at once: the
            // no-op comparison reads the local cache asynchronously, and a page
            // being unloaded may never run that continuation (AT-2340).
            { forceWrite }
        )
    }

    const checkMaxLength = (ops = quillRef.current.getContents().ops) => {
        const text = ops
            .filter(op => typeof op.insert === 'string')
            .map(op => op.insert)
            .join('')
        const MAX_LENGTH_IN_KB = 100
        const byteSize = str => new Blob([str]).size
        const size = byteSize(text) / 1024
        if (size > MAX_LENGTH_IN_KB && !maxLengthWarningDisplayed.current) {
            maxLengthWarningDisplayed.current = true
            dispatch(setShowNoteMaxLengthModal(true))
        } else if (size < MAX_LENGTH_IN_KB && maxLengthWarningDisplayed.current) {
            maxLengthWarningDisplayed.current = false
        }
    }

    // The document is a CRDT, so this only ever adds what we do not have yet: unsaved local typing
    // stays, and y-quill turns the difference into a remote change that keeps the caret.
    const applyStoredContent = update => {
        if (noteUnmountedRef.current || !ydoc.current || update.length === 0) return
        const editorRoot = quillRef.current.root
        const focused = document.activeElement
        focusProgrammatically(() => {
            Y.applyUpdate(ydoc.current, update, 'remote-storage-refresh')
            // Quill restores its selection after a change, which also focuses the editor. Nobody asked
            // for that: hand the focus back to whoever had it (the chat next to the note, or nobody).
            if (editorRoot.contains(focused) || document.activeElement !== editorRoot) return
            if (focused && focused !== document.body) focused.focus({ preventScroll: true })
            else editorRoot.blur()
        })
    }

    const captureSave = (local, closing = false) => {
        if (!ydoc.current || loadingRef.current || readOnlyRef.current) return null
        // Cached content is editable while Storage downloads. Do not upload a
        // stale snapshot before the first merge unless closing (local durability
        // and the pending-upload marker preserve it if the tab disappears).
        if (storageRefreshPendingRef.current && !closing) return null
        const stateUpdate = Y.encodeStateAsUpdate(ydoc.current)
        const preview = local ? getNotePreviewText(projectId, quillRef.current) : null
        if (local && (linksDirtyRef.current || textSizeDirtyRef.current)) {
            const ops = quillRef.current.getContents().ops
            if (linksDirtyRef.current) scanLinkedObjects({ ops, forceWrite: closing })
            if (textSizeDirtyRef.current) checkMaxLength(ops)
        }
        linksDirtyRef.current = textSizeDirtyRef.current = false
        dirtyEditor.current = remoteDirtyEditor.current = false
        const pendingRevision = getPendingNoteUploadRevision(note.id)
        const canEdit = accessGrantedRef.current
        const deferContentUpload = catchUpUnverifiedRef.current || storageRefreshPendingRef.current
        // Issue the save at capture time. notesFirestore serializes the bytes;
        // metadata must enter Firestore's durable queue before a page disappears,
        // even while an older Storage upload is still running.
        const upload = setNoteData(projectId, note.id, stateUpdate, preview, local ? firstEditionRef : null, canEdit, {
            contentOnly: !local,
            pendingRevision,
            deferContentUpload,
            onStoredContent: applyStoredContent,
        })
            .catch(error => {
                console.warn('Note save could not be started; local persistence retains the changes', error)
                return false
            })
            .then(uploaded => {
                if (!uploaded && !noteUnmountedRef.current && !isBrowserOffline()) {
                    clearTimeout(noteContentRetryTimeoutRef.current)
                    noteContentRetryTimeoutRef.current = setTimeout(
                        () => verifyStorageRef.current?.(),
                        NOTE_CONTENT_RETRY_DELAY
                    )
                }
                return uploaded
            })
        if (local) AddUserAsFollower()
        return () => upload
    }

    captureSaveRef.current = captureSave

    const autosave = () => saveSchedulerRef.current?.flush()

    const getMeetingInsertionTarget = () =>
        createMeetingInsertionTarget({ document: ydoc.current, editor: quillRef.current })

    // A tab/screen recording starts with a date heading at the caret; its text goes below it.
    const startScreenRecordingSection = () => {
        const editor = quillRef.current
        if (noteUnmountedRef.current || readOnlyRef.current || !ydoc.current || !editor) return null
        let index = editor.getSelection(true)?.index ?? editor.getLength() - 1
        // On a line of its own, or the line with the caret becomes part of the heading.
        if (editor.getLine(index)[1] > 0) editor.insertText(index++, '\n', 'user')
        const heading = `${moment().format(getDateFormat(false))} ${translate('transcription_header')}`
        editor.insertText(index, heading, 'user')
        editor.insertText(index + heading.length, '\n', { header: 1 }, 'user')
        const below = index + heading.length + 1
        editor.setSelection(below, 0, 'user')
        return createMeetingInsertionTarget({ document: ydoc.current, editor, index: below })
    }

    const persistMeetingChunk = async chunk => {
        if (chunk.owner !== `${loggedUser.uid}:${note.id}`) return false
        if (
            noteUnmountedRef.current ||
            loadingRef.current ||
            readOnlyRef.current ||
            !accessGrantedRef.current ||
            !ydoc.current ||
            !quillRef.current
        )
            return false
        // Merge the canonical note before testing its dedup map. A stale local snapshot
        // may otherwise insert a chunk whose earlier upload succeeded before a crash.
        if (storageRefreshPendingRef.current || catchUpUnverifiedRef.current) return false
        insertMeetingTranscript({ document: ydoc.current, chunk, editor: quillRef.current })
        // A queued WAV survives failed/offline saves. Only a confirmed canonical Storage
        // upload acknowledges it; the marker makes every subsequent attempt harmless.
        const upload = captureSave(true)
        return upload ? (await upload()) === true : false
    }

    const checkIfNeedReplaceFormats = changesOps => {
        for (let i = 0; i < changesOps.length; i++) {
            const { insert } = changesOps[i]
            if (insert) {
                const { image } = insert
                if (image) {
                    needReplaceImageFormat.current = true
                }
            }
        }
    }

    const checkForInnerTasksChanges = (changesOps, source, removedTasks = true) => {
        let checkForDeletedTasks = false
        for (let i = 0; i < changesOps.length; i++) {
            const { insert, delete: remove } = changesOps[i]
            if (insert) {
                const { taskTagFormat } = insert
                if (taskTagFormat) {
                    const { taskId } = taskTagFormat
                    if (!innerTasksIdsRef.current.includes(taskId)) innerTasksIdsRef.current.push(taskId)
                    if (source === 'user') {
                        Backend.setTaskContainerNotesIds(projectId, taskId, note.id, 'add', false)
                    }
                }
            }
            if (remove) checkForDeletedTasks = true
        }
        if (checkForDeletedTasks && removedTasks && innerTasksIdsRef.current.length > 0) {
            const deltaContent = quillRef.current.getContents()
            const currentTasksIds = []
            for (let i = 0; i < deltaContent.ops.length; i++) {
                const { insert } = deltaContent.ops[i]
                if (insert) {
                    const { taskTagFormat } = insert
                    if (taskTagFormat) {
                        const { taskId } = taskTagFormat
                        if (!currentTasksIds.includes(taskId)) currentTasksIds.push(taskId)
                    }
                }
            }

            if (source === 'user') {
                const deletedTasksIds = innerTasksIdsRef.current.filter(taskId => !currentTasksIds.includes(taskId))
                deletedTasksIds.forEach(taskId => {
                    Backend.setTaskContainerNotesIds(projectId, taskId, note.id, 'remove', true)
                })
            }

            innerTasksIdsRef.current = currentTasksIds
        }
    }

    const handleChange = (_value, delta, source, _editor, previous) => {
        const work = noteDeltaWork(delta, previous)
        linksDirtyRef.current ||= work.links
        textSizeDirtyRef.current ||= work.text
        handleTextChangeForMentions(delta)
        if (dataLoaded) {
            // A collaborator's edits must not dirty THIS editor: they are not our
            // edits, and marking them dirty ran the whole local save fan-out —
            // lastEditionDate/lastEditorId stamped with our id, the edited-today
            // list, the started-editing feed, the backlink write and
            // tryAddFollower — for text we merely received (AT-2340). The merged
            // document is still persisted, content-only and far more lazily, so
            // nothing is lost if the collaborator's own upload never lands.
            if (isRemoteEditorChange(source, binding.current)) {
                storeInitialUserMentions(delta.ops)
                if (!readOnlyRef.current) {
                    if (!remoteDirtyEditor.current && !dirtyEditor.current)
                        registerPendingNoteUpload(projectId, note.id)
                    remoteDirtyEditor.current = true
                    saveSchedulerRef.current?.markRemote()
                }
            } else if (!readOnlyRef.current) {
                if (!dirtyEditor.current) registerPendingNoteUpload(projectId, note.id)
                dirtyEditor.current = true
                saveSchedulerRef.current?.markLocal()
            }
        }
        checkForInnerTasksChanges(delta.ops, source, work.removedTasks)
        checkIfNeedReplaceFormats(delta.ops)
        if (needReplaceImageFormat.current && imageConversionTimeoutRef.current === null) {
            imageConversionTimeoutRef.current = setTimeout(() => {
                imageConversionTimeoutRef.current = null
                if (!noteUnmountedRef.current && needReplaceImageFormat.current)
                    replaceQuillImagesByCustomImagesFormat()
            }, 0)
        }

        resetTimeoutCounter()
    }

    const resetTimeoutCounter = () => {
        if (noteUnmountedRef.current) return
        const ONE_HOUR = 10800000

        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current)
        }
        if (!showNewDayNotification && !showNewVersionMandtoryNotifcation) {
            timeoutRef.current = setTimeout(() => {
                // A recording that is paused or hears nobody changes no text either (AT-3398).
                if (meetingRecorderService.isRecordingNote(loggedUser.uid, note.id)) return resetTimeoutCounter()
                quillRef.current.blur()
                timeoutModalIsOpen.current = true
                disconnectFromServer()
                dispatch(showConfirmPopup({ trigger: CONFIRM_POPUP_TIMEOUT, object: {} }))
            }, ONE_HOUR)
        }
    }

    useEffect(() => {
        updateXpByEditingNote(loggedUser.uid, firebase, getDb(), projectId)
    }, [])

    useEffect(() => {
        resetTimeoutCounter()
        return () => {
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current)
            }
        }
    }, [])

    useEffect(() => {
        return () => {
            noteUnmountedRef.current = true
        }
    }, [])

    // Saves made offline reach only the local IndexedDB copy (the Firebase
    // Storage put fails); when connectivity returns while the editor is still
    // open, upload the current state so the canonical copy catches up
    // (OFFLINE_SUPPORT_PLAN.md Stage 6).
    //
    // This used to force `dirtyEditor` and autosave UNCONDITIONALLY on every
    // `online` event, so a Wi-Fi switch or a laptop wake re-uploaded the whole
    // note and re-stamped lastEditionDate/lastEditorId, the edited-today list,
    // the linked-parent write and the follower — for a note nobody had touched,
    // which in turn made every other open client re-download it. Now the
    // decision is measured against the canonical copy first, and a note the
    // server already has costs one read and no writes (AT-2340).
    useEffect(() => {
        const uploadOnReconnect = async () => {
            if (noteUnmountedRef.current || loadingRef.current || !ydoc.current) return
            // Only one verification download at a time. Dirty local edits
            // are kept editable and join the verified union before uploading.
            if (storageRefreshPendingRef.current || verifyingStorageRef.current) return
            if (!catchUpUnverifiedRef.current && !hasPendingNoteUpload(note.id)) return

            verifyingStorageRef.current = true
            try {
                const pendingRevision = getPendingNoteUploadRevision(note.id)
                const data = await loadNoteContentWithRetry(() => Backend.getNoteData(projectId, note.id), {
                    attemptTimeoutMs: 10000,
                })
                if (noteUnmountedRef.current || !ydoc.current) return
                const storageUpdate = data ? new Uint8Array(data) : new Uint8Array(0)
                catchUpUnverifiedRef.current = false
                setStorageUnverified(false)
                const needsUpload = storageIsMissingLocalState(ydoc.current, storageUpdate)
                if (storageUpdate.length > 0) Y.applyUpdate(ydoc.current, storageUpdate, 'remote-storage-refresh')
                if (!needsUpload) {
                    clearPendingNoteUpload(note.id, pendingRevision)
                    return
                }
                // Merge the canonical copy in first so the upload is the CRDT
                // union — an edit made elsewhere while we were offline must not
                // be clobbered by our catch-up.
                if (readOnlyRef.current) return
                if (!dirtyEditor.current) registerPendingNoteUpload(projectId, note.id)
                dirtyEditor.current = true
                saveSchedulerRef.current?.markLocal()
                autosave()
            } catch (error) {
                // Could not read the canonical copy: keep both flags so the next
                // reconnect (or the next open) retries the comparison.
                console.warn('Could not verify whether the note needs an offline catch-up upload', error)
                if (!isBrowserOffline())
                    noteContentRetryTimeoutRef.current = setTimeout(uploadOnReconnect, NOTE_CONTENT_RETRY_DELAY)
            } finally {
                verifyingStorageRef.current = false
            }
        }
        verifyStorageRef.current = uploadOnReconnect
        window.addEventListener('online', uploadOnReconnect)
        return () => window.removeEventListener('online', uploadOnReconnect)
    }, [readOnly])

    useEffect(() => {
        dispatch(setQuillTextInputProjectIdsByEditorId(note.id, projectId))
        quillTextInputProjectIds[note.id] = projectId
        return () => {
            dispatch(setQuillTextInputProjectIdsByEditorId(note.id, ''))
            delete quillTextInputProjectIds[note.id]
        }
    }, [note.id])

    useEffect(() => {
        return () => {
            if (quillRef.current && typeof quillRef.current.getContents === 'function') {
                const deltaContent = quillRef.current.getContents()
                for (let i = 0; i < deltaContent.ops.length; i++) {
                    const { hashtag } = deltaContent.ops[i].insert
                    if (hashtag) {
                        Backend.unwatchHastagsColors(hashtag.id)
                    }
                }
            }
        }
    }, [])

    const replaceQuillImagesByCustomImagesFormat = () => {
        needReplaceImageFormat.current = false
        const editor = quillRef.current
        const converted = convertNoteImages(
            editor,
            image => {
                if (checkIsLimitedByTraffic(projectId)) return null
                return {
                    text: 'image.jpg',
                    uri: image,
                    resizedUri: image,
                    isNew: NEW_ATTACHMENT,
                    isLoading: LOADING_MODE,
                    externalId: v4(),
                    editorId: note.id,
                }
            },
            getSelection()
        )
        for (const image of converted) {
            updateNewAttachmentsDataInNotes(editor, image.externalId, image.text, image.uri)
        }
    }

    const writeBrowserURL = () => {
        if (selectedTab === DV_TAB_NOTE_EDITOR) {
            const data = { note: note.id }
            data.projectId = projectId
            URLsNotes.push(URL_NOTE_DETAILS_EDITOR, data, projectId, note.id, note.title)
        }
    }

    const cleanup = () => {
        // A cell draft is not in Yjs until committed. Flush before encoding the
        // document on navigation/unload, just as a blur would do.
        quillRef.current.getModule('markdownTableEditing')?.finish(true)
        if (needReplaceImageFormat.current) replaceQuillImagesByCustomImagesFormat()
        const ops = quillRef.current.getContents().ops
        generateMentionTasks(ops)
        resetMentionsData()
        document.removeEventListener('keydown', onKeyDownInMentionsModal)
        cleanTagsInteractionsPopus()
        Backend.logEvent('exiting_note', {
            uid: loggedUser.uid,
            id: note.id,
        })
        noteCollabUnsubRef.current?.()
        noteCollabUnsubRef.current = null
        if (noteEditorPresenceRegisteredRef.current) {
            noteEditorPresenceRegisteredRef.current = false
            Backend.removeNoteEditor(projectId, note.id, { id: loggedUser.uid, color: color.current }).catch(error => {
                console.warn('Failed to remove note collaboration presence', error)
            })
        }
        dispatch([setIsLoadingNoteData(false)])
        clearTimeout(imageConversionTimeoutRef.current)
        clearTimeout(noteContentRetryTimeoutRef.current)
        noteContentRetryTimeoutRef.current = null
        closingRef.current = true
        saveSchedulerRef.current?.close()
        dirtyEditor.current = remoteDirtyEditor.current = false

        binding.current?.destroy()
        localFirstSessionRef.current?.dispose()
        localFirstSessionRef.current = null
        provider.current = localPersistence.current = ydoc.current = binding.current = null

        removeModal(MANAGE_TASK_MODAL_ID)
    }

    useEffect(() => {
        if ((showNewDayNotification || showNewVersionMandtoryNotifcation) && timeoutRef.current) {
            clearTimeout(timeoutRef.current)
        }
    }, [showNewDayNotification, showNewVersionMandtoryNotifcation])

    useEffect(() => {
        return () => {
            dispatch(setNoteEditorScrollDimensions(0, 0))
        }
    }, [])
    useEffect(() => {
        readOnlyRef.current = readOnly
    }, [readOnly])

    useEffect(() => {
        attachQuillRefs()

        const containerElement = document.getElementsByClassName(`ql-container-${note.id}`)[0]
        containerElement.classList.add('ql-note-editor-mobile')

        const editorElement = document.getElementsByClassName(`ql-editor-${note.id}`)[0]
        editorElement.addEventListener('copy', event => {
            onCopy(event, exportRef.getEditor(), projectId, false)
        })

        editorElement.addEventListener('cut', event => {
            onCopy(event, exportRef.getEditor(), projectId, !readOnlyRef.current)
        })

        // The three conversion routes a note paste can take, in priority order. Extracted from the
        // listener so the listener itself is only about OWNING the event (see AT-2519 below).
        const convertPastedClipboard = (editor, textData, htmlData) => {
            // Check if plain text contains markdown - if so, prioritize markdown conversion
            // Our table HTML preserves surrounding lists/headings/inline formats.
            // Its plain Markdown fallback is for destinations without rich HTML.
            if (textData && containsMarkdown(textData) && !hasMarkdownTableClipboardHtml(htmlData)) {
                const parsedDelta = markdownToDelta(textData, Delta)
                if (parsedDelta) return parsedDelta
            }

            // Fall back to HTML processing if available
            if (htmlData) {
                const pastedDelta = editor.clipboard.convert({ html: htmlData })
                const finalDelta = { ops: [] }

                for (let i = 0; i < pastedDelta.ops.length; i++) {
                    const op = pastedDelta.ops[i]
                    const { retain, insert, attributes } = op
                    if (retain || op.delete) {
                        finalDelta.ops.push(op)
                    } else if (insert) {
                        if (typeof insert === 'string' && insert !== '') {
                            const delta = processPastedTextWithBreakLines(
                                insert,
                                Delta,
                                projectId,
                                note.id,
                                null,
                                false,
                                '',
                                editor,
                                true,
                                attributes,
                                true
                            )
                            finalDelta.ops = [...finalDelta.ops, ...delta.ops]
                        } else {
                            finalDelta.ops.push(op)
                        }
                    }
                }

                return finalDelta
            }

            // Plain text paste without HTML (markdown already handled above)
            return processPastedTextWithBreakLines(
                textData,
                Delta,
                projectId,
                note.id,
                null,
                false,
                '',
                editor,
                true,
                null,
                true
            )
        }

        editorElement.addEventListener('paste', event => {
            const editor = exportRef.getEditor()

            // AT-2519: a Windows clipboard carries CRLF, and both text branches split on '\n'
            // alone — so every line kept a stray '\r', which `processPastedTextWithBreakLines`
            // then turns into a trailing space (it splits words on /\s/). The paste therefore
            // ended on a line that looks empty but is not, with the caret parked on it: the
            // same symptom a trailing empty block produces. The HTML branch needs no
            // equivalent — the HTML parser normalizes line endings before quill sees them.
            const textData = normalizePastedLineEndings((event.clipboardData || window.clipboardData).getData('text'))
            const htmlData = (event.clipboardData || window.clipboardData).getData('text/html')

            if (!noteEditorOwnsPaste({ readOnly: readOnlyRef.current, editor, textData, htmlData })) return

            // AT-2519: claim the event BEFORE doing the work, not after — see applyPastedClipboard.
            event.preventDefault()
            applyPastedClipboard(editor, { textData, htmlData }, convertPastedClipboard, Delta)
        })
    }, [])

    useEffect(() => {
        closingRef.current = false
        saveSchedulerRef.current = createNoteSaveScheduler({
            capture: local => captureSaveRef.current(local, closingRef.current),
            debounceMs: SAVE_INTERVAL,
            maxWaitMs: MAX_SAVE_INTERVAL,
            remoteWaitMs: REMOTE_SAVE_INTERVAL,
        })
        dispatch([setIsLoadingNoteData(true)])
        quillRef.current.blur()

        loadedNote = note
        dispatch(setQuillEditorProjectId(projectId))
        writeBrowserURL()

        document.addEventListener('keydown', onKeyDownInMentionsModal)
        const flushOnHide = () => {
            if (loadingRef.current) return
            quillRef.current.getModule('markdownTableEditing')?.finish(true)
            closingRef.current = true
            saveSchedulerRef.current?.flushForPageHide()
            closingRef.current = false
        }
        // The shared owner covers visibilitychange, pagehide and freeze. Capture
        // immediately on absence, before browser timers/uploads can be suspended.
        const unsubscribePageHidden = subscribePageHidden(flushOnHide)
        window.addEventListener('beforeunload', flushOnHide)

        // Collaboration presence is member-owned mutable state. A shared/read-only note can still
        // load its content, but must not start this write/listener pair.
        if (!readOnlyRef.current) {
            noteEditorPresenceRegisteredRef.current = true
            Backend.addNoteEditor(projectId, note.id, { id: loggedUser.uid, color: color.current }).catch(error => {
                noteEditorPresenceRegisteredRef.current = false
                console.warn('Failed to add note collaboration presence', error)
            })
            noteCollabUnsubRef.current = Backend.watchNotesCollab(projectId, note.id, editors => {
                if (editors) {
                    setEditors(editors.editors)
                }
            })
        }

        const disableDeferredEmbeds = enableDeferredNoteEmbeds(note.id, quillRef.current.root, {
            subscribe: store.subscribe,
            getTasks: () => store.getState().notesInnerTasks[note.id],
        })
        const loadNoteContent = async () => {
            try {
                storageRefreshPendingRef.current = !isBrowserOffline()
                setStorageRefreshing(!isBrowserOffline())
                const session = createLocalFirstNoteSession({
                    createLocalPersistence: document => createNoteLocalPersistence(note.id, document),
                    // Authenticated (security audit 2026-11): every (re)connection carries the
                    // user's Firebase ID token and the note's project, see noteCollaborationProvider.
                    createProvider: document =>
                        createNoteCollaborationProvider({
                            serverUrl: getNotesCollaborationServerData().NOTES_COLLABORATION_SERVER,
                            noteId: note.id,
                            projectId,
                            doc: document,
                        }),
                    loadStorage: () =>
                        isBrowserOffline()
                            ? null
                            : loadNoteContentWithRetry(() => Backend.getNoteData(projectId, note.id), {
                                  attemptTimeoutMs: 10000,
                              }),
                    allowEmptyOpen: !(note.preview && note.preview.trim()),
                    onRefresh: refresh => {
                        if (noteUnmountedRef.current) return
                        storageRefreshPendingRef.current = false
                        setStorageRefreshing(false)
                        catchUpUnverifiedRef.current = !refresh.verified
                        setStorageUnverified(!refresh.verified)
                        if (!refresh.verified && !isBrowserOffline()) {
                            noteContentRetryTimeoutRef.current = setTimeout(
                                () => verifyStorageRef.current?.(),
                                NOTE_CONTENT_RETRY_DELAY
                            )
                        }
                        if (refresh.needsUpload && !readOnlyRef.current) {
                            dirtyEditor.current = true
                            registerPendingNoteUpload(projectId, note.id)
                            saveSchedulerRef.current?.markLocal()
                            // ready may not have bound Quill yet; that path
                            // triggers the pending save after it unlocks.
                            if (!loadingRef.current) autosave()
                        }
                    },
                })
                localFirstSessionRef.current = session
                const collaboration = await session.ready
                if (noteUnmountedRef.current) {
                    session.dispose()
                    return
                }

                ydoc.current = collaboration.document
                provider.current = collaboration.provider
                localPersistence.current = collaboration.localPersistence
                const type = ydoc.current.getText('quill')
                provider.current.on('synced', synced => {
                    setSynced(synced)
                })
                setSynced(provider.current.synced)
                provider.current.awareness.setLocalStateField('user', {
                    name: userName,
                    color: color.current,
                })
                binding.current = new QuillBinding(type, quillRef.current, provider.current.awareness)

                focusProgrammatically(() => {
                    quillRef.current.focus()
                    quillRef.current.setSelection(0, 0)
                })

                const ops = quillRef.current.getContents().ops

                storeInitialUserMentions(ops)
                setDataLoaded(true)

                loadMentionsData(note.id, quillRef, projectId)

                const editorElement = document.getElementsByClassName(`ql-editor-${note.id}`)[0]
                editorElement?.classList?.add('ql-editorLoading')

                if (readOnly) {
                    const commentElements = document.getElementsByClassName(`ql-comment`)
                    for (let i = 0; i < commentElements.length; i++) {
                        const comment = commentElements[i]
                        comment.setAttribute('contenteditable', 'false')
                    }
                }
                checkMaxLength()
                setContentUnavailableOffline(false)
                loadingRef.current = false
                exportLoadingRef = false
                dispatch([setIsLoadingNoteData(false)])
                if (dirtyEditor.current) autosave()
            } catch (error) {
                if (noteUnmountedRef.current) return
                localFirstSessionRef.current?.dispose()
                localFirstSessionRef.current = null
                binding.current?.destroy()
                provider.current?.destroy()
                localPersistence.current?.destroy()
                ydoc.current?.destroy()
                binding.current = null
                provider.current = null
                localPersistence.current = null
                ydoc.current = null
                // Offline with no local copy: tell the user why the note cannot
                // open instead of spinning forever; the retry below picks the
                // content up as soon as connectivity returns. Clear loading
                // feedback while the explanation is up — the editor stays
                // locked through contentUnavailableOffline
                // in the pointerEvents/readOnly/disabled gates below.
                const unavailableOffline = isBrowserOffline()
                setContentUnavailableOffline(unavailableOffline)
                if (unavailableOffline) dispatch(setIsLoadingNoteData(false))
                console.error('Failed to load note content; keeping the editor locked and retrying', error)
                noteContentRetryTimeoutRef.current = setTimeout(loadNoteContent, NOTE_CONTENT_RETRY_DELAY)
            }
        }

        loadNoteContent()
        return () => {
            // `cleanup` also runs from `window.onbeforeunload`, where the editor is NOT going
            // away — the sweep belongs to the unmount only. Quill 2 never tells a blot that its
            // editor is gone, so without this every embed in the note (task tags, mentions,
            // hashtags, images) leaks its React root and redux subscription on the way out, and
            // reopening the note simply adds another set.
            const editorRoot = quillRef.current?.root
            unsubscribePageHidden()
            window.removeEventListener('beforeunload', flushOnHide)
            cleanup()
            disableDeferredEmbeds()
            quillRef.current?.getModule('markdownTableEditing')?.destroy()
            unmountEmbedReactRoots(editorRoot)
        }
    }, [])

    useEffect(() => {
        const commentElements = document.getElementsByClassName(`ql-comment`)
        for (let i = 0; i < commentElements.length; i++) {
            const comment = commentElements[i]
            comment.setAttribute('contenteditable', readOnly ? 'false' : 'true')
        }
    }, [readOnly])

    useEffect(() => {
        const refresh = createNoteServerRefresh({
            load: () =>
                loadNoteContentWithRetry(() => Backend.getNoteData(projectId, note.id), { attemptTimeoutMs: 10000 }),
            apply: applyStoredContent,
            isOffline: isBrowserOffline,
        })
        serverRefreshRef.current = refresh
        window.addEventListener('online', refresh.resume)
        return () => {
            window.removeEventListener('online', refresh.resume)
            refresh.dispose()
        }
    }, [])

    useEffect(() => {
        if (!dataLoaded) return

        // Written by the server, whoever it says the editor is: an MCP client writes as the very
        // user who has the note open, so `lastEditorId` cannot tell it from our own save (AT-3341).
        const serverRevision = note?.serverContentRevision
        const writtenByServer = !!serverRevision && serverRevision !== seenServerRevisionRef.current
        seenServerRevisionRef.current = serverRevision

        const editionDate = note?.lastEditionDate ?? 0
        const previousEditionDate = lastSeenEditionDateRef.current
        const newEdition = previousEditionDate !== null && editionDate > previousEditionDate
        if (previousEditionDate === null || newEdition) lastSeenEditionDateRef.current = editionDate
        // Our own edits already live in the Yjs doc. A collaborator's usually arrive through the
        // collaboration server first; the stored copy covers the case where they did not.
        const writtenByOther = newEdition && note?.lastEditorId !== loggedUser.uid

        if (writtenByServer || writtenByOther) serverRefreshRef.current?.request()
    }, [dataLoaded, note?.serverContentRevision, note?.lastEditionDate, note?.lastEditorId])

    useEffect(() => {
        const editorElement = document.getElementsByClassName(`ql-editor-${note.id}`)[0]
        if (!mobile && mobileCollapsed) {
            editorElement?.classList?.add('ql-editor-collapsed')
        } else {
            editorElement?.classList?.remove('ql-editor-collapsed')
        }
    }, [mobile, mobileCollapsed])

    const disconnectFromServer = () => {
        saveSchedulerRef.current?.flush()
        binding.current?.destroy()
        localFirstSessionRef.current?.dispose()
    }

    const attachQuillRefs = () => {
        if (typeof reactQuillRef.getEditor !== 'function') return
        quillRef.current = reactQuillRef.getEditor()

        if (isInitialRefs.current && isLoadingData === 0) {
            focusProgrammatically(() => quillRef.current.focus())
            isInitialRefs.current = false
        }
    }

    const storeInitialUserMentions = ops => {
        for (const mention of insertedMentions(ops)) {
            if (mention.userId !== NOT_USER_MENTIONED) {
                initialUserMentionsIdsRef.current[mention.id] = true
            }
        }
    }

    const generateMentionTasks = ops => {
        const newUserMentionsIdsInThisSesion = []
        for (const mention of insertedMentions(ops)) {
            if (
                mention.userId !== NOT_USER_MENTIONED &&
                !initialUserMentionsIdsRef.current[mention.id] &&
                TasksHelper.getUserInProject(projectId, mention.userId)
            ) {
                newUserMentionsIdsInThisSesion.push(mention.userId)
            }
        }

        if (newUserMentionsIdsInThisSesion.length > 0) {
            Backend.createGenericTasksForMentionsInNoteContent(
                projectId,
                note.id,
                newUserMentionsIdsInThisSesion,
                note.assistantId
            )
            Backend.processFollowersWhenEditTexts(
                projectId,
                objectType,
                objectId,
                object,
                newUserMentionsIdsInThisSesion,
                false
            )
        }
    }

    // react-quill throws when the editor has not been instantiated yet, so every
    // caller that only needs a best-effort read goes through this.
    const getNoteEditor = () => {
        try {
            return reactQuillRef ? reactQuillRef.getEditor() : null
        } catch (error) {
            return null
        }
    }

    const renderTask = () => {
        if (blockShortcuts) {
            return
        }
        // Snapshot what is selected right now, before the modal mounts and takes
        // focus. The create-task popup pre-fills itself from this selection and
        // the created task tag replaces it in the note, so it has to be read at
        // press time rather than trusted to still be cached later.
        captureSelectionFromEditor(getNoteEditor())
        storeModal(MANAGE_TASK_MODAL_ID)
    }

    const renderTimestamp = () => {
        if (blockShortcuts) {
            return
        }
        const editor = reactQuillRef.getEditor()
        const range = editor.getSelection(true)
        editor.insertText(range.index, moment().format(`${getDateFormat(false)} `), 'user')
        editor.insertText(range.index + 11, '\n', { header: 1 }, 'user')
        setTimeout(() => {
            editor.setSelection(range.index + 11, 0, 'user')
        })
    }

    const [clicked, setClicked] = useState(false)

    const renderShortcuts = () => {
        useEffect(() => {
            document.addEventListener('keydown', onKeyDown)
            return () => document.removeEventListener('keydown', onKeyDown)
        }, [])
        const preventDefault = event => {
            event.preventDefault()
            event.stopPropagation()
        }
        const onKeyDown = e => {
            if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                closeColorPopup()
                closeHeadingPopup()
            }
        }

        const execShortcutsFromPopups = (sht, event) => {
            const selectHeader = document.querySelector(`.ql-header.ql-picker.ql-expanded`)
            const selectTextColor = document.querySelector(`.ql-color.ql-picker.ql-color-picker.ql-expanded`)
            const selectBackColor = document.querySelector(`.ql-background.ql-picker.ql-color-picker.ql-expanded`)

            if (selectHeader) {
                switch (sht) {
                    case '1': {
                        preventDefault(event)
                        modules.toolbar.handlers.textFont(false, scrollRef, scrollYPos)
                        break
                    }
                    case '2': {
                        preventDefault(event)
                        modules.toolbar.handlers.textFont('3', scrollRef, scrollYPos)
                        break
                    }
                    case '3': {
                        preventDefault(event)
                        modules.toolbar.handlers.textFont('2', scrollRef, scrollYPos)
                        break
                    }
                    case '4': {
                        preventDefault(event)
                        modules.toolbar.handlers.textFont('1', scrollRef, scrollYPos)
                        break
                    }
                }
                closeHeadingPopup()
            }

            const applyColor = (color, type = 'color') => {
                preventDefault(event)
                modules.toolbar.handlers.textColor(color, scrollRef, scrollYPos, type)
            }

            if (selectTextColor) {
                switch (sht) {
                    case '0': {
                        applyColor(TEXT_COLORS[0].color)
                        break
                    }
                    case '1': {
                        applyColor(TEXT_COLORS[1].color)
                        break
                    }
                    case '2': {
                        applyColor(TEXT_COLORS[2].color)
                        break
                    }
                    case '3': {
                        applyColor(TEXT_COLORS[3].color)
                        break
                    }
                    case '4': {
                        applyColor(TEXT_COLORS[4].color)
                        break
                    }
                    case '5': {
                        applyColor(TEXT_COLORS[5].color)
                        break
                    }
                    case '6': {
                        applyColor(TEXT_COLORS[6].color)
                        break
                    }
                }
                closeColorPopup()
            }

            if (selectBackColor) {
                switch (sht) {
                    case '0': {
                        applyColor(BACKGROUND_COLORS[0].color, 'background')
                        break
                    }
                    case '1': {
                        applyColor(BACKGROUND_COLORS[1].color, 'background')
                        break
                    }
                    case '2': {
                        applyColor(BACKGROUND_COLORS[2].color, 'background')
                        break
                    }
                    case '3': {
                        applyColor(BACKGROUND_COLORS[3].color, 'background')
                        break
                    }
                    case '4': {
                        applyColor(BACKGROUND_COLORS[4].color, 'background')
                        break
                    }
                    case '5': {
                        applyColor(BACKGROUND_COLORS[5].color, 'background')
                        break
                    }
                    case '6': {
                        applyColor(BACKGROUND_COLORS[6].color, 'background')
                        break
                    }
                }
                closeColorPopup()
            }
        }
        return (
            <View>
                {accessGranted && (
                    <Hotkeys
                        keyName={'alt+T'}
                        onKeyDown={(sht, event) => {
                            preventDefault(event)
                            renderTask()
                        }}
                        filter={e => true}
                    />
                )}
                <Hotkeys
                    keyName={'alt+C'}
                    onKeyDown={(sht, event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        modules.toolbar.handlers.comment()
                    }}
                    filter={e => true}
                />
                <Hotkeys
                    keyName={'f11'}
                    onKeyDown={(sht, event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        switchScreenModes(!isFullscreen)
                    }}
                    filter={e => true}
                />
                {accessGranted && (
                    <Hotkeys
                        keyName={'alt+Z'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            modules.toolbar.handlers.strike()
                        }}
                        filter={e => true}
                    />
                )}
                {accessGranted && (
                    <Hotkeys keyName={'0,1,2,3,4,5,6'} onKeyDown={execShortcutsFromPopups} filter={e => true} />
                )}
                {accessGranted && (
                    <Hotkeys
                        keyName={'ctrl+space'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            modules.toolbar.handlers.clean()
                        }}
                        filter={e => true}
                    />
                )}
                {accessGranted && (
                    <Hotkeys
                        keyName={'alt+U'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            modules.toolbar.handlers.image()
                        }}
                        filter={e => true}
                    />
                )}
                {accessGranted && (
                    <Hotkeys
                        keyName={'alt+1'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            openHeadingPopup()
                        }}
                        filter={e => true}
                    />
                )}
                {accessGranted && (
                    <Hotkeys
                        keyName={'alt+2'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            openColorPopup('ql-color')
                        }}
                        filter={e => true}
                    />
                )}
                {accessGranted && (
                    <Hotkeys
                        keyName={'alt+3'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            openColorPopup('ql-background')
                        }}
                        filter={e => true}
                    />
                )}
                {accessGranted && (
                    <Hotkeys
                        keyName={'alt+4'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            renderTimestamp()
                        }}
                        filter={e => true}
                    />
                )}
                {accessGranted && (
                    <Hotkeys
                        keyName={'ctrl+k'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            modules.toolbar.handlers.link()
                        }}
                        filter={e => true}
                    />
                )}
                {accessGranted && (
                    <Hotkeys
                        keyName={'alt+5'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            modules.toolbar.handlers.list('ordered')
                        }}
                        filter={e => true}
                    />
                )}
                {accessGranted && (
                    <Hotkeys
                        keyName={'alt+6'}
                        onKeyDown={(sht, event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            modules.toolbar.handlers.list('bullet')
                        }}
                        filter={e => true}
                    />
                )}
            </View>
        )
    }

    const scrollOnLayout = event => {
        const { height, width } = event.nativeEvent.layout
        dispatch(setNoteEditorScrollDimensions(width, height))
    }

    return (
        <View
            ref={editorScopeRef}
            style={{ flexDirection: 'column', flex: 1 }}
            pointerEvents={isLoadingNoteData || contentUnavailableOffline ? 'none' : 'auto'}
        >
            {renderShortcuts()}

            <EditorToolbar
                noteId={note.id}
                persistMeetingChunk={persistMeetingChunk}
                getMeetingInsertionTarget={getMeetingInsertionTarget}
                startScreenRecordingSection={startScreenRecordingSection}
                applyStoredContent={applyStoredContent}
                noteTitle={note.extendedTitle || note.title}
                getEditor={() => quillRef.current}
                renderTask={renderTask}
                renderTimestamp={renderTimestamp}
                editors={editors}
                project={project}
                peersSynced={synced}
                clicked={clicked}
                setClicked={setClicked}
                accessGranted={accessGranted}
                isFullscreen={isFullscreen}
                setFullscreen={switchScreenModes}
                projectId={projectId}
                readOnly={readOnly}
                disabled={timeoutModalIsOpen.current || isLoadingNoteData || contentUnavailableOffline}
                connectionState={connectionState}
                scrollYPos={scrollYPos}
                scrollRef={scrollRef}
                autoStartTranscription={autoStartTranscription}
                onOpenSideChat={onOpenSideChat}
            />

            {contentUnavailableOffline ? (
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
                    <Text style={[styles.title6, { color: colors.Text02, textAlign: 'center' }]}>
                        {translate('This note is not available offline yet')}
                    </Text>
                    <Text style={[styles.body1, { color: colors.Text03, textAlign: 'center', marginTop: 8 }]}>
                        {translate('It will load automatically when you are back online')}
                    </Text>
                </View>
            ) : null}
            {dataLoaded && storageUnverified && (
                <Text
                    accessibilityRole="status"
                    style={[styles.body2, { color: colors.Text03, paddingHorizontal: 16 }]}
                >
                    {translate('Note content is available locally; sync is pending')}
                </Text>
            )}
            <CustomScrollView
                ref={scrollRef}
                onScroll={e => {
                    scrollYPos.current = e.nativeEvent.contentOffset.y
                }}
                style={{ backgroundColor: themed.Surface }}
                indicatorStyle={mobile && { right: -10 }}
                onScrollbarGone={() => {
                    scrollbarGone.current = true
                }}
                onScrollbarPresent={() => {
                    scrollbarGone.current = false
                }}
                nativeID={`${note.id}ParentScroll`}
                keyboardShouldPersistTaps="always"
                scrollOnLayout={scrollOnLayout}
            >
                <NoteQuill
                    ref={el => {
                        reactQuillRef = el
                        exportRef = el
                    }}
                    theme="snow"
                    onChange={handleChange}
                    placeholder={createPlaceholder('Type your note...', QUILL_EDITOR_NOTE_TYPE, note.id)}
                    modules={modules}
                    formats={formats}
                    readOnly={
                        timeoutModalIsOpen.current ||
                        isLoadingNoteData ||
                        contentUnavailableOffline ||
                        !accessGranted ||
                        readOnly
                    }
                    style={{ marginTop: clicked ? -34 : 0 }}
                    onChangeSelection={onChangeSelection}
                />
            </CustomScrollView>
        </View>
    )
}

export default NotesEditorView
