// AT-3218: the REAL note editor screen (NoteEditorContainer -> NotesEditorView -> EditorToolbar,
// MeetingMicrophoneStatus, NoteRecordingButtons, NoteQuill, useMeetingRecorder, AudioWorklet
// capture, IndexedDB queue, Yjs/y-quill) in Chromium with GENERATED sound.
// Faked (setup.js): the Firestore/Backend layer with a simulated transcription callable and an
// in-memory note upload, and the websocket collaboration provider. Synthetic data only.
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { View } from 'react-native'
import * as Y from 'yjs'
import store from '../../redux/store'
import {
    toggleMiddleScreen,
    toggleMiddleScreenNoteDV,
    toggleSmallScreen,
    toggleSmallScreenNavigation,
    toggleSmallScreenNavSidebarCollapsed,
} from '../../redux/actions'
import { getResponsiveLayoutState } from '../../utils/responsiveLayout'
import { setLanguage } from '../../i18n/TranslationService'
import MeetingRecordingBar from '../../components/MeetingRecording/MeetingRecordingBar'
import { setColorModePreference } from '../../Themes/colorMode'
import { clearPendingNoteUpload } from '../../utils/Notes/pendingNoteUploads'
import NoteEditorContainer from '../../components/NotesView/NotesDV/EditorView/NoteEditorContainer'

setLanguage('de')

// Canonical Storage copy of an existing note (a daily heading and one line), served by the fake
// getNoteData unless a test clears it (`?empty`).
if (!location.search.includes('empty')) {
    const seed = new Y.Doc()
    const body = seed.getText('quill')
    body.insert(0, '04.12.2026')
    body.insert(10, '\n', { header: 1 })
    body.insert(11, 'Agenda\n', { header: null })
    // A long note: the editor below the toolbar then competes for the column's height.
    if (location.search.includes('long')) body.insert(18, 'Frühere Notizen und Besprechungspunkte\n'.repeat(80))
    window.__initialNote = Y.encodeStateAsUpdate(seed)
}

// Generated 440Hz tone instead of a hardware microphone.
const sound = new AudioContext()
const oscillator = sound.createOscillator()
oscillator.frequency.value = 440
const toneOut = sound.createMediaStreamDestination()
oscillator.connect(toneOut)
oscillator.start()
navigator.mediaDevices.getUserMedia = async () => {
    await sound.resume()
    const microphone = toneOut.stream.clone()
    window.__microphones = [...(window.__microphones || []), microphone]
    return microphone
}
navigator.mediaDevices.enumerateDevices = async () => []
// AT-3398: a shared tab with sound and a picture. window.__shared is its stream.
navigator.mediaDevices.getDisplayMedia = async () => {
    if (window.__cancelShare) throw new DOMException('cancelled', 'NotAllowedError')
    await sound.resume()
    const canvas = document.createElement('canvas')
    canvas.getContext('2d').fillRect(0, 0, 10, 10)
    window.__shared = new MediaStream([...toneOut.stream.clone().getTracks(), ...canvas.captureStream(1).getTracks()])
    return window.__shared
}
window.__setDark = dark => setColorModePreference(dark ? 'dark' : 'light')
window.__clearPendingNoteUpload = clearPendingNoteUpload
// Text of the stored note, for the time no editor shows it.
window.__storedText = () => {
    const stored = localStorage.getItem('at3218-canonical-note')
    const document = new Y.Doc()
    if (stored) Y.applyUpdate(document, Uint8Array.from(JSON.parse(stored)))
    return document.getText('quill').toString()
}

const PROJECT_ID = 'test-project'
const NOTE_ID = 'test-note'
const USER = {
    uid: 'test-user',
    displayName: 'Test User',
    projectIds: [PROJECT_ID],
    sidebarExpanded: true,
    isAnonymous: false,
    language: 'de',
}
const PROJECT = { id: PROJECT_ID, name: 'Testprojekt', userIds: [USER.uid], color: '#702EE6', index: 0 }
const NOTE = {
    id: NOTE_ID,
    title: 'meeting',
    extendedTitle: 'Meeting',
    creatorId: USER.uid,
    userId: USER.uid,
    preview: '',
    isPublicFor: [0],
    followersIds: [USER.uid],
    linkedParentNotesIds: [],
    linkedParentTasksIds: [],
    linkedParentContactsIds: [],
    linkedParentProjectsIds: [],
    linkedParentGoalsIds: [],
    linkedParentSkillsIds: [],
    linkedParentAssistantsIds: [],
    linkedParentsInTitleIds: {},
    versionId: -1,
}

// Seed the store before the first render (no Firebase login in this harness).
Object.assign(store.getState(), {
    loggedUser: { ...store.getState().loggedUser, ...USER },
    loggedUserProjects: [PROJECT],
    loggedUserProjectsMap: { [PROJECT_ID]: PROJECT },
    projectUsers: { [PROJECT_ID]: [USER] },
    route: 'NotesDetailedView',
})

// `underStrip`: Alldone beside the assistant ("Beides"), where the flags follow Alldone's pane
// and the compact phone navigation never applies.
window.__applyLayout = ({ width, underStrip = false }) => {
    const next = getResponsiveLayoutState({
        width,
        sidebarExpanded: true,
        route: 'NotesDetailedView',
        underStrip,
    })
    store.dispatch(toggleSmallScreenNavSidebarCollapsed(next.smallScreenNavSidebarCollapsed))
    store.dispatch(toggleMiddleScreen(next.isMiddleScreen))
    store.dispatch(toggleMiddleScreenNoteDV(next.isMiddleScreenNoteDV))
    store.dispatch(toggleSmallScreen(next.smallScreen))
    store.dispatch(toggleSmallScreenNavigation(next.smallScreenNavigation))
}

function Screen() {
    const [paneWidth, setPaneWidth] = useState(window.innerWidth)
    const [fullscreen, setFullscreen] = useState(false)
    window.__setPaneWidth = (width, underStrip = true) => {
        setPaneWidth(width)
        window.__applyLayout({ width, underStrip })
    }
    window.__setFullscreen = setFullscreen
    // AT-3398: the user is somewhere else in the app.
    const [showNote, setShowNote] = useState(!location.search.includes('elsewhere'))
    window.__showNote = setShowNote
    window.__isFullscreen = fullscreen
    return (
        <View style={{ flexDirection: 'row', height: '100vh', backgroundColor: '#e8ecf3' }}>
            <View
                testID="alldone-pane"
                style={{
                    width: paneWidth,
                    height: '100%',
                    backgroundColor: 'white',
                    paddingTop: fullscreen ? 0 : 24,
                }}
            >
                {showNote ? (
                    <NoteEditorContainer
                        project={PROJECT}
                        note={NOTE}
                        isFullscreen={fullscreen}
                        setFullscreen={setFullscreen}
                        followState={false}
                        objectType="notes"
                        objectId={NOTE_ID}
                        object={NOTE}
                    />
                ) : (
                    <div data-testid="elsewhere">Andere Ansicht</div>
                )}
            </View>
            <MeetingRecordingBar />
            {paneWidth < window.innerWidth && (
                <View style={{ flex: 1, padding: 24 }}>
                    <div style={{ font: '14px Roboto-Regular, sans-serif', color: '#4e5d78' }}>
                        Assistant-Chat (Platzhalter für das „Beides“-Layout)
                    </div>
                </View>
            )}
        </View>
    )
}

window.__applyLayout({ width: window.innerWidth })
createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <Screen />
    </Provider>
)
