import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { QuillBinding } from 'y-quill'
import Quill from 'quill'
import v4 from 'uuid/v4'
import store from '../../../../redux/store'
import { setPrevScreen, setSelectedNavItem, setSelectedNote, setVirtualQuillLoaded } from '../../../../redux/actions'
import Backend from '../../../../utils/BackendBridge'
import TasksHelper, { DONE_STEP, OPEN_STEP } from '../../../TaskListView/Utils/TasksHelper'
import { DV_TAB_NOTE_EDITOR } from '../../../../utils/TabNavigationConstants'
import NavigationService from '../../../../utils/NavigationService'
import { uploadTaskByQuill } from '../../../../utils/backends/Tasks/tasksFirestore'
import { getDvMainTabLink } from '../../../../utils/LinkingHelper'
import { getNotesCollaborationServerData } from '../../../../utils/backends/firestore'
import { unmountEmbedReactRoots } from '../../../Feeds/CommentsTextInput/autoformat/formats/embedReactRoot'
import { createNoteCollaborationProvider } from './noteCollaborationProvider'
import { ensureEditorFormats } from '../../../Feeds/CommentsTextInput/editorFormatsRegistry'

// `note` ({ projectId, noteId }) joins that note's live room, authenticated like the editor
// (noteCollaborationProvider.js). Without it the editor is a throwaway one that only needs the
// provider's awareness for QuillBinding, so it never opens a connection to a random room.
const getQuillCollaborationData = (note, noteData) => {
    const ydoc = new Y.Doc()
    const update = new Uint8Array(noteData)

    if (update.length > 0) {
        Y.applyUpdate(ydoc, update)
    }

    const serverUrl = getNotesCollaborationServerData().NOTES_COLLABORATION_SERVER
    const provider = note
        ? createNoteCollaborationProvider({ serverUrl, noteId: note.noteId, projectId: note.projectId, doc: ydoc })
        : new WebsocketProvider(serverUrl, v4(), ydoc, { connect: false })

    const tempContainer = document.createElement('div')
    ensureEditorFormats()
    const quill = new Quill(tempContainer)
    const type = ydoc.getText('quill')

    return { ydoc, provider, quill, type }
}

const disconnectQuillCollaboration = (provider, ydoc, binding, quill) => {
    provider.destroy()
    ydoc.destroy()
    binding.destroy()
    // These editors are virtual — built to read or rewrite a note's ops and thrown away — but
    // building the document still mounts one React root per embed, and quill 2 has no destroy()
    // to tell them so. Without the sweep every note processed here leaks a root per tag.
    unmountEmbedReactRoots(quill?.root)
}

export const processRestoredNote = async (projectId, noteId, originalData, restoredData) => {
    const { ydoc, provider, quill, type } = getQuillCollaborationData({ projectId, noteId }, originalData)

    store.dispatch(setVirtualQuillLoaded(true))
    const binding = new QuillBinding(type, quill, provider.awareness)

    quill.getSelection(true)
    const restoredNoteOps = getNoteDataOps(restoredData)
    quill.setContents(restoredNoteOps)

    store.dispatch(setVirtualQuillLoaded(false))

    setTimeout(() => {
        disconnectQuillCollaboration(provider, ydoc, binding, quill)
    }, 2000)
}

const getNoteDataOps = noteData => {
    const { ydoc, provider, quill, type } = getQuillCollaborationData(null, noteData)
    const binding = new QuillBinding(type, quill, provider.awareness)

    const ops = quill.getContents().ops

    disconnectQuillCollaboration(provider, ydoc, binding, quill)

    return ops
}

export const processMovedNoteTasks = async (
    oldProjectId,
    newProjectId,
    noteId,
    noteData,
    linkedParentTasksIds,
    externalBatch
) => {
    if (noteData) {
        const { ydoc, provider, quill, type } = getQuillCollaborationData(null, noteData)

        store.dispatch(setVirtualQuillLoaded(true))
        const binding = new QuillBinding(type, quill, provider.awareness)

        const ops = quill.getContents().ops

        let promises = []
        const newTasksIds = []
        const oldTasksIds = []
        for (let i = 0; i < ops.length; i++) {
            const { insert } = ops[i]
            if (insert) {
                const { taskTagFormat, task } = insert
                if (taskTagFormat || task) {
                    const oldTaskId = taskTagFormat ? taskTagFormat.taskId : task.id
                    promises.push(Backend.getTaskData(oldProjectId, oldTaskId))
                    const newTaskId = Backend.getId()
                    newTasksIds.push(newTaskId)
                    oldTasksIds.push(oldTaskId)
                    const url = `${window.location.origin}${getDvMainTabLink(newProjectId, newTaskId, 'tasks')}`
                    ops[i].insert.taskTagFormat = { id: v4(), taskId: newTaskId, editorId: noteId, objectUrl: url }
                }
            }
        }

        quill.setContents(ops)
        const stateUpdate = Y.encodeStateAsUpdate(ydoc)
        store.dispatch(setVirtualQuillLoaded(false))

        disconnectQuillCollaboration(provider, ydoc, binding, quill)

        const tasks = await Promise.all(promises)

        promises = []
        for (let i = 0; i < newTasksIds.length; i++) {
            const newTaskId = newTasksIds[i]
            const oldTaskId = oldTasksIds[i]
            const task = tasks[i]
            if (task) {
                updateMovedNoteTaskCopied(newProjectId, newTaskId, task, task.done, noteId)
                linkedParentTasksIds.push(newTaskId)
                if (!task.done) {
                    delete task.completed
                }

                if (task.subtaskIds.length > 0) {
                    task.subtaskIds = []
                    const subtasks = await Backend.getSubTasksListDirectly(oldProjectId, oldTaskId)

                    for (let n = 0; n < subtasks.length; n++) {
                        const newSubtaskId = Backend.getId()
                        task.subtaskIds.push(newSubtaskId)
                        const subtask = subtasks[n]

                        if (!task.done) {
                            delete subtask.completed
                            subtask.parentDone = false
                        }

                        updateMovedNoteTaskCopied(newProjectId, newSubtaskId, subtask, task.done, noteId)
                        subtask.parentId = task.id
                        promises.push(uploadTaskByQuill(newProjectId, subtask, externalBatch))
                    }
                }

                promises.push(uploadTaskByQuill(newProjectId, task, externalBatch))
            }
        }
        await Promise.all(promises)

        return stateUpdate
    }
}

const updateMovedNoteTaskCopied = (newProjectId, newTaskId, task, inDone, noteId) => {
    if (!TasksHelper.getUserInProject(newProjectId, task.userId)) {
        task.userId = store.getState().loggedUser.uid
    }

    task.id = newTaskId
    task.userIds = [task.userId]
    task.currentReviewerId = inDone ? DONE_STEP : task.userId
    task.stepHistory = [OPEN_STEP]
    task.comments = []
    task.linkedParentNotesIds = []
    task.linkedParentTasksIds = []
    task.linkedParentContactsIds = []
    task.linkedParentProjectsIds = []
    task.linkedParentGoalsIds = []
    task.linkedParentSkillsIds = []
    task.linkedParentAssistantIds = []
    task.estimations = {
        [OPEN_STEP]: task.estimations && task.estimations[OPEN_STEP] ? task.estimations[OPEN_STEP] : 0,
    }
    task.containerNotesIds = [noteId]
}

export const openNoteDV = (project, note) => {
    store.dispatch([setSelectedNavItem(DV_TAB_NOTE_EDITOR), setPrevScreen('NotesView'), setSelectedNote(note)])
    NavigationService.navigate('NotesDetailedView', {
        noteId: note.id,
        projectId: project.id,
    })
}
