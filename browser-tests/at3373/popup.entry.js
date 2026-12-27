/**
 * AT-3373: the REAL ArtifactPopup with its real preview, comments (RichCommentModal), sheet and store
 * over a stand-in chat. `?mode=dark|light&artifact=<id>`. Synthetic data only.
 */
import 'setimmediate'
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import ArtifactPopup from '../../components/ArtifactsView/ArtifactPopup'
import { setLanguage } from '../../i18n/TranslationService'
import AllDoneFont from '../../assets/fonts/alldone.ttf'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import { PROJECT_ID } from './artifacts'

const params = new URLSearchParams(window.location.search)
setColorModePreference(params.get('mode') === 'dark' ? 'dark' : 'light')
setLanguage('de')

const style = document.createElement('style')
style.textContent = [
    `@font-face{font-family:Roboto-Regular;src:url('${regular}')}`,
    `@font-face{font-family:Roboto-Medium;src:url('${medium}')}`,
    'html,body,#root{font-family:Roboto-Regular,Arial,sans-serif}',
    '#firebase-emulator-warning,.firebase-emulator-warning{display:none!important}',
].join('\n')
document.head.append(style)

const user = {
    uid: 'demo',
    displayName: 'Demo User',
    email: 'demo@example.com',
    photoURL: '',
    photoURL300: '',
    defaultProjectId: PROJECT_ID,
    activeProjects: [PROJECT_ID],
    inactiveProjects: [],
    projectIds: [PROJECT_ID],
    isAnonymous: false,
    premium: { status: 'premium' },
    gold: 100,
}
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: {
        id: PROJECT_ID,
        name: 'Demo Product',
        color: '#0c66ff',
        isShared: false,
        parentTemplateId: null,
        userIds: ['demo'],
        globalAssistantIds: [],
        assistantId: 'a1',
    },
    users: [user],
    workstreams: [],
    contacts: [],
    assistants: [{ uid: 'a1', displayName: 'Demo CTO', photoURL50: '', isAssistant: true }],
})

function Fixture() {
    const [open, setOpen] = useState(false)
    return (
        <div style={{ padding: 16, height: '100%', boxSizing: 'border-box', background: 'var(--ad-Surface, #fff)' }}>
            <button id="open" onClick={() => setOpen(true)}>
                created artifact
            </button>
            {open && (
                <ArtifactPopup
                    projectId={PROJECT_ID}
                    artifactId={params.get('artifact') || 'art1'}
                    onClose={() => setOpen(false)}
                    onOpenChat={path => {
                        window.__openChat = path
                        setOpen(false)
                    }}
                />
            )}
        </div>
    )
}

new FontFace('alldone', `url(${AllDoneFont})`)
    .load()
    .then(font => document.fonts.add(font))
    .catch(() => {})
    .finally(() => {
        initFirebase(() => {})
        createRoot(document.getElementById('root')).render(
            <Provider store={store}>
                <Fixture />
            </Provider>
        )
        window.harnessReady = true
    })
