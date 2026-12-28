import fs from 'fs'
import path from 'path'

// AT-3218: with the recording banner the toolbar container's height is its content, and in the
// editor's flex column a plain div shrinks by default. The app resets every flex-basis to auto
// (web-bundler/index.html), so a long note squeezed the container to its min-height and the
// buttons under the banner were cut off. Layout itself is verified in browser-tests/at3218.
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8')

test('the note toolbar container never shrinks and sizes to its content', () => {
    const source = read('EditorToolbar.js')
    const container = source.slice(source.indexOf('id="toolbar-container"'), source.indexOf('<MeetingMicrophoneStatus'))
    expect(container).toMatch(/flexShrink: 0/)
    expect(container).toMatch(/height: 'auto'/)
})

test('the note toolbar may wrap as a last resort and the avatars never force a row of their own', () => {
    const css = read('toolbar-styles.css')
    const toolbar = css.slice(css.indexOf('[data-note-editor] #toolbar.ql-toolbar.ql-snow'))
    expect(toolbar).toMatch(/flex-wrap: wrap/)
    expect(toolbar).toMatch(/min-height: 56px/)
    const slot = css.slice(css.indexOf('.ql-toolbar-editors-slot'))
    expect(slot).toMatch(/width: 0/)
    expect(slot).toMatch(/flex-grow: 1/)
    expect(read('EditorToolbar.js')).toMatch(/className="ql-toolbar-editors-slot"/)
})
