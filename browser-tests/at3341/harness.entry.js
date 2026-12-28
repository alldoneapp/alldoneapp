/**
 * AT-3341 browser harness: the REAL note view body (Sections → NoteEditorContainer →
 * NotesEditorView → Quill 2 + y-quill) fed by the REAL `Backend.watchNote` listener, exactly as
 * NotesDetailedView wires it, with the REAL Firebase client, y-indexeddb and y-websocket. Nothing is
 * faked; run.js points everything at local emulators.
 */
import 'setimmediate'
import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import firebase from 'firebase/compat/app'

import store from '../../redux/store'
import Backend from '../../utils/BackendBridge'
import { initFirebase } from '../../utils/backends/firestore'
import Sections from '../../components/NotesView/NotesDV/Sections'
import ConnectionStateToast from '../../components/UIComponents/FloatModals/ConnectionStateToast'
import { scheduleNotesOfflineCatchUp } from '../../utils/NotesOfflineCatchUp'
import { DV_TAB_NOTE_EDITOR } from '../../utils/TabNavigationConstants'

const params = new URLSearchParams(window.location.search)
const PROJECT_ID = 'proj-1'
const NOTE_ID = params.get('note')
const UID = params.get('uid')

const startApp = () => {
    const createUser = uid => ({
        uid,
        displayName: uid === 'user-1' ? 'Test User' : 'Second User',
        email: `${uid}@example.test`,
        photoURL: '',
        photoURL300: '',
        defaultProjectId: PROJECT_ID,
        activeProjects: [PROJECT_ID],
        inactiveProjects: [],
        projectIds: [PROJECT_ID],
        archivedProjectIds: [],
        templateProjectIds: [],
        guideProjectIds: [],
        isAnonymous: false,
        sidebarExpanded: true,
    })
    const users = ['user-1', 'user-2'].map(createUser)
    const user = users.find(({ uid }) => uid === UID)
    const project = {
        id: PROJECT_ID,
        name: 'Proj',
        color: '#0c66ff',
        isShared: 2,
        parentTemplateId: null,
        userIds: ['user-1', 'user-2'],
    }
    store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
    store.dispatch({
        type: 'Set project initial data',
        project,
        users,
        workstreams: [],
        contacts: [],
        assistants: [],
    })
    store.dispatch({ type: 'Set selected nav item', navItem: DV_TAB_NOTE_EDITOR })

    function Harness() {
        const [note, setNote] = useState(null)
        const [open, setOpen] = useState(true)
        window.__closeNote = () => setOpen(false)
        useEffect(() => {
            if (!open) return
            Backend.watchNote(PROJECT_ID, NOTE_ID, next => {
                window.__noteDoc = next
                window.__snapshots = (window.__snapshots || 0) + 1
                setNote(next)
            })
            return () => Backend.unwatchNote(PROJECT_ID, NOTE_ID)
        }, [open])
        return (
            <View nativeID="note-dv" style={{ width: 0, flexGrow: 1 }}>
                {open && note && <Sections projectId={PROJECT_ID} note={note} project={project} navigation={null} />}
                <ConnectionStateToast />
            </View>
        )
    }
    createRoot(document.getElementById('root')).render(
        <Provider store={store}>
            <Harness />
        </Provider>
    )
    scheduleNotesOfflineCatchUp() // as AppContent does after login
    window.__ready = true
}

let started = false
initFirebase(user => {
    if (user && !started) {
        started = true
        // The Storage client is loaded in the deferred boot step.
        setTimeout(startApp, 500)
    }
})
    .catch(error => console.error('initFirebase failed', error))
    .then(() => firebase.auth().signInWithEmailAndPassword(`${UID}@example.test`, 'password'))
    .catch(error => console.error('sign-in failed', error))

window.__text = () => document.querySelector('.ql-editor')?.innerText || ''
window.__editable = () => document.querySelector('.ql-editor')?.getAttribute('contenteditable') === 'true'
