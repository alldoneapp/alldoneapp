/**
 * AT-3336 browser harness: the blocking "Alldone.app needs to reload" popup (and its sibling, the
 * timeout reload card) on the iPhone Duo with Alldone in Assistant mode.
 *
 * Mounts the REAL pieces the app uses for it: `WorkspaceOverlayLayer visibleWhenWorkspaceHidden`
 * → `ConfirmPopup` → `NotificationModalMandatory` / `NotificationTimeout`, exactly as
 * `GlobalModalsContainerApp` composes them, plus the REAL `useWorkspaceViewportOwner` (the hook
 * AnnaShell publishes the Alldone pane with) and the REAL `ShellInsetPainter` (which paints the
 * side insets from the page and turned the overflowing card's band navy in IMG_0346).
 *
 * The chat, the Alldone pane's content and the status-column capsules are stand-ins; the capsules
 * sit where `getInsetColumnRight` centres them. All data is synthetic; no network.
 *
 * Query: `top`, `right`, `bottom`, `left` (safe-area insets, also applied by run.js as the CSS
 * stand-in for env()), `mode` = chat (Assistant mode, pane hidden behind the chat) | split (Both on
 * a wide display, pane visible beside the chat) | app (plain Alldone, no workspace viewport),
 * `popup` = mandatory | timeout, `dark=1`.
 */
import 'setimmediate'
import React, { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider, useSelector } from 'react-redux'

import store from '../../redux/store'
import WorkspaceOverlayLayer from '../../components/UIComponents/WorkspaceOverlayLayer'
import ConfirmPopup, {
    CONFIRM_POPUP_MANDATORY_NOTIFICATION,
    CONFIRM_POPUP_TIMEOUT,
} from '../../components/UIComponents/ConfirmPopup'
import ShellInsetPainter from '../../components/CapacitorShell/ShellInsetPainter'
import { useWorkspaceViewportOwner } from '../../hooks/useWorkspaceViewport'
import { getInsetColumnRight } from '../../components/UIComponents/floatingActionLayout'
import { showConfirmPopup } from '../../redux/actions'
import { appReloader } from '../../utils/Observers'
import { setColorModePreference } from '../../Themes/colorMode'
import AllDoneFont from '../../assets/fonts/alldone.ttf'

const params = new URLSearchParams(window.location.search)
const INSETS = {
    top: Number(params.get('top') || 0),
    right: Number(params.get('right') || 0),
    bottom: Number(params.get('bottom') || 0),
    left: Number(params.get('left') || 0),
}
const MODE = params.get('mode') || 'chat'
const POPUP = params.get('popup') || 'mandatory'
if (params.get('dark') === '1') setColorModePreference('dark')

// The Refresh press runs the real deleteCacheAndRefresh up to the reload itself; the reload is
// recorded instead of performed, so the test can see the press arrived. No user is signed in, so
// the pre-reload housekeeping does not touch Firestore.
window.__reloads = 0
appReloader.reload = async () => {
    window.__reloads += 1
}

new FontFace('alldone', 'url(' + AllDoneFont + ')').load().then(font => document.fonts.add(font))

const CHAT_ROWS = [
    ['Alldone Product · Alldone CTO', 'Anna-Chat: doppelte Aktivitätskarte zur ei…'],
    ['Alldone Product · Alldone CTO', 'Mikrofon-Diktat: Deepgram-Sprachhint er…'],
    ['Alldone Product · Alldone CTO', 'iPhone Duo: Layout des Reload-Popups korrigieren'],
    ['Private', 'Reach out to Winch to do interviews'],
]

const Chat = () => (
    <div className="sim-chat">
        <div className="sim-chat-header">Reach out to Winch to do intervi…</div>
        {CHAT_ROWS.map(([project, title]) => (
            <div key={title} className="sim-card">
                <div className="sim-project">{project}</div>
                <div className="sim-title">{title}</div>
                <div className="sim-body">Synthetic message text for the layout check.</div>
            </div>
        ))}
        <div className="sim-composer">Sprich oder schreibe mit Anna Alldone…</div>
    </div>
)

// The Alldone pane. AnnaShell publishes its rect with useWorkspaceViewportOwner; in Assistant
// mode it stays laid out behind the chat and is published as hidden.
const Pane = ({ visible }) => {
    const ref = useRef(null)
    useWorkspaceViewportOwner(ref, true, visible)
    return (
        <div ref={ref} className={`sim-pane${visible ? '' : ' sim-pane-hidden'}`} data-testid="sim-pane">
            <div className="sim-pane-title">Alldone</div>
            {['Aufgabe eins', 'Aufgabe zwei', 'Aufgabe drei'].map(task => (
                <div key={task} className="sim-card">
                    <div className="sim-title">{task}</div>
                </div>
            ))}
        </div>
    )
}

// The status column's capsules (stand-ins) on whichever side holds the column.
const Rail = () => {
    const side = INSETS.right >= 72 ? 'right' : INSETS.left >= 72 ? 'left' : null
    if (!side) return null
    const inset = INSETS[side]
    const offset = getInsetColumnRight(inset, 44)
    const capsule = (top, height, key) => (
        <div
            key={key}
            data-rail="capsule"
            className="sim-capsule"
            style={{ position: 'fixed', top, height, width: 44, [side]: offset, zIndex: 2 }}
        />
    )
    return (
        <>
            {/* Portrait starts below the clock and ring (168); landscape has none there (46). */}
            {window.innerHeight >= 600 ? capsule(168, 104, 'nav') : capsule(46, 96, 'nav')}
            {window.innerHeight >= 600 ? capsule(282, 170, 'notifications') : capsule(152, 150, 'notifications')}
            {window.innerHeight >= 600 ? capsule(462, 56, 'gold') : capsule(312, 44, 'gold')}
            <div
                data-rail="plus"
                className="sim-plus"
                style={{
                    position: 'fixed',
                    bottom: Math.max(18, INSETS.bottom),
                    [side]: getInsetColumnRight(inset, 56),
                    zIndex: 2,
                }}
            />
        </>
    )
}

const App = () => {
    useEffect(() => {
        store.dispatch(
            showConfirmPopup({
                trigger: POPUP === 'timeout' ? CONFIRM_POPUP_TIMEOUT : CONFIRM_POPUP_MANDATORY_NOTIFICATION,
                object: {},
            })
        )
        setTimeout(() => (window.__ready = true), 400)
    }, [])

    return (
        <Provider store={store}>
            <div className={`sim-shell sim-${MODE}`}>
                {MODE !== 'app' && <Chat />}
                {MODE === 'app' ? (
                    <div className="sim-pane" data-testid="sim-pane">
                        <div className="sim-pane-title">Alldone</div>
                    </div>
                ) : (
                    <Pane visible={MODE === 'split'} />
                )}
            </div>
            <Rail />
            <ShellInsetPainter routeName="Root" />
            {/* As GlobalModalsContainerApp: reload prompts stay reachable when the pane is hidden. */}
            <WorkspaceOverlayLayer visibleWhenWorkspaceHidden>
                <ConfirmPopupWhenVisible />
            </WorkspaceOverlayLayer>
        </Provider>
    )
}

const ConfirmPopupWhenVisible = () => {
    const visible = useSelector(state => state.showConfirmPopupData.visible)
    return visible ? <ConfirmPopup /> : null
}

createRoot(document.getElementById('root')).render(<App />)
