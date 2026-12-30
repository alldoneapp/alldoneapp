/**
 * AT-3427 browser harness: the live text of a dictation inside the real rich input.
 *
 * `?host=task|single|anna|assistant` picks the CSS context (the 34px task lines, a single-line field,
 * and the two assistant composers with their own 24px rules), `?theme=dark` the colours.
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import Quill from 'quill'
import '../../components/NotesView/NotesDV/EditorView/toolbar-styles.css'
import '../../components/Anna/anna.css'
import { setColorModePreference } from '../../Themes/colorMode'
import CustomTextInput3 from '../../components/Feeds/CommentsTextInput/CustomTextInput3'
// After the input's own styles.css, as in AssistantOptions.js: equal specificity, order decides.
import '../../components/MyDayView/AssistantLine/assistantInput.css'
import { TASK_THEME } from '../../components/Feeds/CommentsTextInput/textInputHelper'
import store from './store'

Quill.register('modules/autoformat', class extends Quill.import('core/module') {}, true)

const params = new URLSearchParams(window.location.search)
const host = params.get('host') || 'task'
setColorModePreference(params.get('theme') === 'dark' ? 'dark' : 'light')

const wrappers = {
    task: {},
    single: {},
    anna: { className: 'anna-rich-composer' },
    assistant: { 'data-testid': 'assistant-composer-row' },
}

const App = () => (
    <Provider store={store}>
        <div id="frame" {...wrappers[host]} style={{ width: 340, position: 'relative', marginTop: 260 }}>
            <CustomTextInput3
                projectId="conversation-project"
                styleTheme={TASK_THEME}
                placeholder="Type to add new task"
                keepBreakLines={host !== 'single'}
                singleLine={host === 'single'}
                autoExpand={host !== 'single'}
                disabledMentions
                alwaysShowDictation
                onChangeText={text => {
                    window.__draft = text
                }}
                setEditor={editor => {
                    window.__editor = editor
                }}
            />
        </div>
    </Provider>
)
createRoot(document.getElementById('root')).render(<App />)
