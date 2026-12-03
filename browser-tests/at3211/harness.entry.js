import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import AnnaConversation from '../../components/Anna/AnnaConversation'
import AnnaWorkspaceNavigationContext from '../../components/Anna/AnnaWorkspaceNavigationContext'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import '../../components/Anna/anna.css'
import { setColorModePreference } from '../../Themes/colorMode'
import { setLanguage } from '../../i18n/TranslationService'
import font from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import icons from '../../assets/fonts/alldone.ttf'

// ?mode=dark|light  ?lang=de|en|es  ?gold=0|100
const params = new URLSearchParams(location.search)
setColorModePreference(params.get('mode') || 'light')
setLanguage(params.get('lang') || 'de')
window.__calls = []

const style = document.createElement('style')
style.textContent = `@font-face{font-family:Roboto-Regular;src:url('${font}')} @font-face{font-family:Roboto-Medium;src:url('${medium}')} @font-face{font-family:alldone;src:url('${icons}')}
html,body,#root{margin:0;height:100%;font-family:Roboto-Regular,Arial;background:var(--ad-AppBackground,#fff)}
.anna-shell{height:100dvh;display:flex;flex-direction:column;background:var(--ad-Surface,#fff);color:var(--anna-ink)}
.anna-conversation{flex:1;display:flex;flex-direction:column;justify-content:flex-end;min-height:0}`
document.head.append(style)

// Records what the Premium button dispatches.
const store = createStore((state = { loggedUserProjectsMap: {} }, action) => {
    if (action.type && !action.type.startsWith('@@')) window.__calls.push(`dispatch:${JSON.stringify(action)}`)
    return state
})

function App() {
    const [gold, setGold] = React.useState(Number(params.get('gold') ?? 0))
    window.__setGold = setGold
    return (
        <Provider store={store}>
            <AnnaWorkspaceNavigationContext.Provider value={() => window.__calls.push('showAlldone')}>
                <main className="anna-shell" style={ANNA_THEME_VARIABLES}>
                    <section className="anna-conversation">
                        <AnnaConversation
                            user={{ uid: 'u1', gold }}
                            conversation={{ id: 'today', projectId: 'p1', assistantId: 'a1' }}
                            assistant={{ uid: 'a1', displayName: 'Anna' }}
                            call={{ status: 'idle' }}
                            threads={[{ id: 'today', projectId: 'p1', assistantId: 'a1' }]}
                            resolveConversation={async () => ({ id: 'today', projectId: 'p1', assistantId: 'a1' })}
                        />
                    </section>
                </main>
            </AnnaWorkspaceNavigationContext.Provider>
        </Provider>
    )
}

createRoot(document.getElementById('root')).render(<App />)
window.harnessReady = true
