import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import NewDayPopupHost from '../../components/UIComponents/FloatModals/NewDayPopupHost'
import { setAnnaLayout } from '../../utils/annaMode'
import { setWorkspaceViewport } from '../../utils/workspaceViewport'
import { store } from './dependencies'
import regularFont from '../../assets/fonts/Roboto-Regular.ttf'
import iconFont from '../../assets/fonts/alldone.ttf'

const style = document.createElement('style')
style.textContent = `
    @font-face { font-family: Roboto-Regular; src: url('${regularFont}'); }
    @font-face { font-family: alldone; src: url('${iconFont}'); }
    html, body, #root { height: 100%; margin: 0; }
    body { font-family: Roboto-Regular; }
`
document.head.appendChild(style)

// App (alldone), Assistant (chat) and Both (split), as in at2770.
const layout = new URLSearchParams(window.location.search).get('layout') || 'alldone'
setAnnaLayout(layout)
setWorkspaceViewport(
    layout === 'alldone'
        ? null
        : { top: 60, left: Math.floor(innerWidth * 0.4), width: Math.ceil(innerWidth * 0.6), height: innerHeight - 60 },
    layout !== 'chat'
)

const LABELS = { alldone: 'App mode', chat: 'Assistant mode', split: 'Both mode' }

function Harness() {
    return (
        <Provider store={store}>
            <div style={{ position: 'fixed', inset: 0, background: '#edf2fa' }}>
                {layout !== 'alldone' && (
                    <aside
                        style={{
                            position: 'absolute',
                            top: 60,
                            bottom: 0,
                            width: '40%',
                            background: '#d5e1f5',
                            padding: 16,
                            boxSizing: 'border-box',
                        }}
                    >
                        Assistant chat
                    </aside>
                )}
                <div
                    style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        height: 60,
                        padding: 18,
                        boxSizing: 'border-box',
                        background: '#1c2a46',
                        color: '#fff',
                    }}
                >
                    {LABELS[layout]} · AT-3326 harness (synthetic account, no network)
                </div>
                {layout !== 'chat' && (
                    <div
                        style={{
                            position: 'absolute',
                            top: 60,
                            right: 0,
                            bottom: 0,
                            left: layout === 'split' ? '40%' : 0,
                            padding: 24,
                            boxSizing: 'border-box',
                        }}
                    >
                        Alldone task list
                    </div>
                )}
            </div>
            <NewDayPopupHost />
        </Provider>
    )
}

createRoot(document.getElementById('root')).render(<Harness />)
