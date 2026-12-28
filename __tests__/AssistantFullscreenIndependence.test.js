const fs = require('fs')
const path = require('path')

const REPO_ROOT = path.resolve(__dirname, '..')

const DETAIL_VIEW_FILES = [
    'components/ChatsView/ChatDetailedView.js',
    'components/TaskDetailedView/TaskDetailedView.js',
    'components/GoalDetailedView/GoalDetailedView.js',
    'components/ContactDetailedView/ContactDetailedView.js',
    'components/UserDetailedView/UserDetailedView.js',
    'components/AssistantDetailedView/AssistantDetailedView.js',
    'components/NotesView/NotesDV/Sections.js',
    'components/SkillDetailedView/DvContainer.js',
]

const readSource = relativePath => fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8')

describe('assistant fullscreen independence', () => {
    test.each(DETAIL_VIEW_FILES)('%s does not derive fullscreen state from assistantEnabled', relativePath => {
        const source = readSource(relativePath)

        expect(source).not.toMatch(/state\.assistantEnabled/)
        expect(source).not.toMatch(/setFullscreen\(assistantEnabled\)/)
        expect(source).not.toMatch(/setDvIsFullScreen\(assistantEnabled\)/)
    })

    test('note editor keeps its explicit fullscreen controls; the layout follows editing focus', () => {
        const source = readSource('components/NotesView/NotesDV/EditorView/NotesEditorView.js')
        // AT-3323: the canvas expands on editing focus, not on scroll; the setter calls live in the
        // layout policy the editor drives (noteEditingFocus.js).
        const policySource = readSource('components/NotesView/NotesDV/EditorView/noteEditingFocus.js')

        expect(source).toContain('createNoteLayoutPolicy')
        expect(source).toContain('switchScreenModes(!isFullscreen)')
        expect(source).not.toContain('getScrollTolerance')
        expect(policySource).toContain('setFullscreen(true)')
        expect(policySource).toContain('setFullscreen(false)')
    })

    test('skill note keeps its independent fullscreen controls', () => {
        const containerSource = readSource('components/SkillDetailedView/DvContainer.js')
        const sectionsSource = readSource('components/SkillDetailedView/Sections.js')

        // AT-3307: the header's own setter only served the fullscreen assistant bar's close button,
        // which is gone; the reader leaves fullscreen by scrolling (Sections) or leaving the DV.
        expect(containerSource).toContain('dispatch(setDvIsFullScreen(false))')
        expect(sectionsSource).toContain('dispatch(setDvIsFullScreen(isFullScreen))')
    })
})
