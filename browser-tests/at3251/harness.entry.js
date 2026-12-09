/**
 * AT-3251 browser harness — the live recording animation on an iPhone-sized screen.
 *
 * REAL components: RambleButton (gesture, phases, recording pill, hold overlay), RecordingWaveform,
 * MeetingMicrophoneStatus and NoteRecordingButtons, the real translations and colour tokens. The
 * recorder is simulated (see setup.js / fakeRambleRecorder.js): no microphone, no network.
 *
 * `?view=chat`  a chat screen whose empty composer offers the blue send-slot mic (AT-3025) and an
 *               add-task title field with the quiet inline mic
 * `?view=note`  a note with the meeting recording banner, `?notePhase=starting|recording|stopping`
 * `?level=speech|silence|unavailable`, `?theme=dark`, `?lang=de|en`, `?elapsed=<s>`
 */
import 'setimmediate'
import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { createRoot } from 'react-dom/client'

import { setLanguage, translate } from '../../i18n/TranslationService'
import { setColorModePreference } from '../../Themes/colorMode'
import globalStyles, { colors } from '../../components/styles/global'
import RambleButton from '../../components/UIControls/RambleButton'
import MeetingMicrophoneStatus from '../../components/NotesView/NotesDV/EditorView/MeetingMicrophoneStatus'
import { formatNoteRecordingElapsed } from '../../components/NotesView/NotesDV/EditorView/NoteRecordingButtons'
import Icon from '../../components/Icon'
import { syntheticLevel } from './level'

const params = new URLSearchParams(window.location.search)
const VIEW = params.get('view') || 'chat'
const LANGUAGE = params.get('lang') || 'de'
if (params.get('theme') === 'dark') setColorModePreference('dark')
else setColorModePreference('light')
setLanguage(LANGUAGE)

const noop = () => {}

function Bubble({ mine, children }) {
    return (
        <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
            <Text style={[globalStyles.body2, { color: mine ? '#ffffff' : colors.Text01 }]}>{children}</Text>
        </View>
    )
}

function ChatView() {
    return (
        <View style={styles.screen}>
            <View style={styles.topBar}>
                <Icon name="chevron-left" size={22} color={colors.Text02} />
                <Text style={[globalStyles.title6, styles.topTitle]}>Alldone CTO</Text>
            </View>
            <View style={styles.thread}>
                <Bubble>Woran arbeitest du heute?</Bubble>
                <Bubble mine>Ich diktiere kurz meine Gedanken zum Release …</Bubble>
            </View>

            <View style={styles.taskField} testID="task-field">
                <Text style={[globalStyles.caption1, styles.fieldLabel]}>{translate('Add task')}</Text>
                <View style={styles.taskInputRow}>
                    <Text style={[globalStyles.body1, styles.placeholder]} numberOfLines={1}>
                        Release-Notes schreiben
                    </Text>
                    <View testID="inline-mic-slot" style={styles.inlineMicSlot}>
                        <RambleButton
                            projectId="p1"
                            targetKind="task"
                            onTextReady={noop}
                            onSubmit={noop}
                            testID="inline-mic"
                        />
                    </View>
                </View>
            </View>

            <View style={styles.composer} testID="composer">
                <View style={styles.composerField}>
                    <Text style={[globalStyles.body1, styles.composerPlaceholder]} numberOfLines={1}>
                        Nachricht schreiben …
                    </Text>
                </View>
                <View testID="send-slot" style={styles.sendSlot}>
                    <RambleButton
                        projectId="p1"
                        targetKind="comment"
                        onTextReady={noop}
                        onSubmit={noop}
                        variant="send"
                        testID="send-mic"
                        style={{ minWidth: 36, height: 36, borderRadius: 18 }}
                    />
                </View>
            </View>
        </View>
    )
}

function NoteView() {
    const phase = params.get('notePhase') || 'recording'
    const [elapsed, setElapsed] = useState(Number(params.get('elapsed') || 0))
    useEffect(() => {
        if (phase !== 'recording') return undefined
        const timer = setInterval(() => setElapsed(value => value + 1), 1000)
        return () => clearInterval(timer)
    }, [phase])
    const recorder = {
        phase,
        elapsed,
        pending: 0,
        error: '',
        captureError: '',
        device: 'iPhone-Mikrofon',
        signal: phase === 'recording' && window.__level !== 'silence',
        stop: noop,
        retry: noop,
        getInputLevel: () => (phase === 'recording' ? syntheticLevel() : null),
    }
    return (
        <View style={styles.screen}>
            <View style={styles.topBar}>
                <Icon name="chevron-left" size={22} color={colors.Text02} />
                <Text style={[globalStyles.title6, styles.topTitle]}>Weekly Sync</Text>
            </View>
            <View style={styles.noteToolbar} testID="note-toolbar">
                <MeetingMicrophoneStatus recorder={recorder} elapsedLabel={formatNoteRecordingElapsed(elapsed)} />
            </View>
            <View style={styles.noteBody}>
                <Text style={[globalStyles.title4, { color: colors.Text01 }]}>Weekly Sync</Text>
                <Text style={[globalStyles.body1, { color: colors.Text02, marginTop: 8 }]}>
                    Agenda: Release-Plan, Feedback aus der Beta, nächste Schritte.
                </Text>
            </View>
        </View>
    )
}

function App() {
    useEffect(() => {
        window.__ready = true
    }, [])
    return VIEW === 'note' ? <NoteView /> : <ChatView />
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        flexDirection: 'column',
        backgroundColor: colors.Surface,
        minHeight: '100%',
    },
    topBar: {
        height: 52,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        borderBottomWidth: 1,
        borderBottomColor: colors.Grey300,
    },
    topTitle: { color: colors.Text01, marginLeft: 8 },
    thread: { flexGrow: 1, padding: 16 },
    bubble: { maxWidth: '80%', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, marginBottom: 10 },
    bubbleTheirs: { alignSelf: 'flex-start', backgroundColor: colors.Grey200 },
    bubbleMine: { alignSelf: 'flex-end', backgroundColor: colors.Primary300 },
    taskField: { marginHorizontal: 16, marginBottom: 16 },
    fieldLabel: { color: colors.Text03, marginBottom: 4 },
    taskInputRow: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 44,
        paddingLeft: 12,
        paddingRight: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.Grey400,
        backgroundColor: colors.Surface,
    },
    placeholder: { color: colors.Text03, width: 0, flexGrow: 1 },
    composerPlaceholder: { color: colors.Text03 },
    inlineMicSlot: { marginLeft: 8, flexShrink: 0 },
    composer: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        paddingTop: 10,
        paddingBottom: 30,
        borderTopWidth: 1,
        borderTopColor: colors.Grey300,
        backgroundColor: colors.Surface,
    },
    composerField: {
        width: 0,
        flexGrow: 1,
        height: 40,
        borderRadius: 20,
        justifyContent: 'center',
        paddingHorizontal: 14,
        backgroundColor: colors.Grey200,
    },
    sendSlot: { marginLeft: 8, flexShrink: 0, minWidth: 36, alignItems: 'flex-end' },
    noteToolbar: { padding: 12 },
    noteBody: { paddingHorizontal: 16 },
})

createRoot(document.getElementById('root')).render(<App />)
