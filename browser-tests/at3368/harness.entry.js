import React, { useContext, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import AnnaShell from '../../components/Anna/AnnaShell'
import { AnnaPhoneLayoutContext } from '../../components/Anna/AnnaTopStripContext'
import TopBarMobile from '../../components/TopBar/TopBarMobile/TopBarMobile'
import GlobalModalsContainerApp from '../../components/UIComponents/GlobalModalsContainerApp'
import CheatSheet from '../../components/UIComponents/ShortcutCheatSheet/CheatSheet'
import { installEscapeStack } from '../../utils/escapeStack'
import { withSheetHistoryLayers } from '../../utils/sheetHistoryLayers'
import { restoreAnnaLayout } from '../../utils/annaMode'
import { subscribeWorkspaceTasks } from './services'
import alldoneFont from '../../assets/fonts/alldone.ttf'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'

restoreAnnaLayout()
// As AppNavigator and AppContent do.
installEscapeStack()
window.onpopstate = withSheetHistoryLayers(() => {})
// Every view the shell was ever in, also for a single frame.
window.__views = []
const recordView = () => {
    const shell = document.querySelector('.anna-shell')
    if (!shell) return
    const { classList } = shell
    const view = classList.contains('anna-fullscreen') ? 'app' : 'assistant'
    if (window.__views.at(-1) !== view) window.__views.push(view)
}
new MutationObserver(recordView).observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class'],
})

function Page() {
    const phone = useContext(AnnaPhoneLayoutContext)
    const [, refresh] = useState(0)
    useEffect(() => subscribeWorkspaceTasks(() => refresh(value => value + 1)), [])
    const [, , projectId, type, id] = window.location.pathname.split('/')
    return (
        <div
            style={{ flex: 1, minWidth: 0, background: 'var(--ad-Surface, #fff)', color: 'var(--ad-Text01, #04142f)' }}
        >
            {phone && <TopBarMobile />}
            <div data-testid="page" style={{ padding: 32, font: '16px Roboto-Regular' }}>
                <h1 style={{ font: '24px Roboto-Medium' }}>{id ? 'Search result' : 'Open tasks'}</h1>
                <p data-testid="page-object">{id ? `${projectId} / ${type} / ${id}` : 'All projects'}</p>
                {['Confirm the launch date', 'Review the app store texts', 'Plan the team call'].map(name => (
                    <p key={name} style={{ borderBottom: '1px solid #8894ab55', padding: '14px 0' }}>
                        ○ &nbsp;{name}
                    </p>
                ))}
            </div>
        </div>
    )
}

createRoot(document.getElementById('root')).render(
    <>
        <style>{`@font-face { font-family: alldone; src: url("${alldoneFont}"); }
            @font-face { font-family: Roboto-Regular; src: url("${regular}"); }
            @font-face { font-family: Roboto-Medium; src: url("${medium}"); }`}</style>
        <GlobalModalsContainerApp />
        <CheatSheet />
        <AnnaShell routeId="page">
            <Page />
        </AnnaShell>
    </>
)
