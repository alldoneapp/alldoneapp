import React from 'react'
import renderer, { act } from 'react-test-renderer'

jest.mock('react-redux', () => ({
    useSelector: callback => callback({ smallScreenNavigation: false }),
}))
jest.mock('../../UIControls/Button', () => 'Button')
jest.mock('../../UIComponents/ModalShell/AppPopover', () => 'AppPopover')
jest.mock('../../UIComponents/FloatModals/SelectProjectModal/SelectProjectModal', () => 'SelectProjectModal')

import ProjectPicker from './ProjectPicker'

describe('task project-field move progress', () => {
    it('shows the destination at once, without a spinner, while the background move runs (AT-3188)', () => {
        const project = { name: 'Inbox', color: '#123456' }
        const tree = renderer.create(
            <ProjectPicker
                project={project}
                disabled
                taskProjectMovePending
                taskProjectMoveHandoff={{ status: 'pending', targetProject: { name: 'Product', color: '#654321' } }}
            />
        )
        const button = tree.root.findByType('Button')

        expect(button.props.title).toBe('Product')
        expect(button.props.color).toBe('#654321')
        expect(button.props.processing).toBe(false)
        // A second move stays blocked until the first one settles.
        expect(button.props.disabled).toBe(true)
        expect(button.props.accessibilityLabel).toContain('Product')
    })

    it('keeps the destination after the slow-move notice and returns to the current project when the move ends', () => {
        const project = { name: 'Inbox', color: '#123456' }
        const tree = renderer.create(
            <ProjectPicker
                project={project}
                disabled
                taskProjectMoveHandoff={{ status: 'timed_out', targetProject: { name: 'Product' } }}
            />
        )
        expect(tree.root.findByType('Button').props.title).toBe('Product')

        // A failed (or rolled back) move clears the handoff: the row names the current project again.
        act(() => tree.update(<ProjectPicker project={project} taskProjectMoveHandoff={null} />))
        const button = tree.root.findByType('Button')
        expect(button.props.title).toBe('Inbox')
        expect(button.props.color).toBe('#123456')
        expect(button.props.processing).toBe(false)
    })

    it('falls back to the current project when the destination name is not known yet', () => {
        const tree = renderer.create(
            <ProjectPicker
                project={{ name: 'Inbox' }}
                disabled
                taskProjectMoveHandoff={{ status: 'pending', targetProject: { id: 'project-b' } }}
            />
        )
        expect(tree.root.findByType('Button').props.title).toBe('Inbox')
    })

    it('keeps the note project name visible with a spinner until the move finishes', () => {
        const project = { id: 'project-a', name: 'Inbox', color: '#123456' }
        const destination = { id: 'project-b', name: 'Product' }
        const tree = renderer.create(
            <ProjectPicker project={project} item={{ type: 'note', data: { id: 'note-1' } }} />
        )

        act(() => tree.root.findByType('Button').props.onPress())
        const picker = tree.root.findByType('AppPopover').props.content
        act(() => picker.props.onNoteProjectMoveStarted(destination))

        let button = tree.root.findByType('Button')
        expect(button.props.processing).toBe(true)
        expect(button.props.processingTitle).toBe('Inbox')
        expect(button.props.disabled).toBe(true)
        expect(button.props.accessibilityLabel).toContain('Product')

        act(() => picker.props.onNoteProjectMoveFinished())
        button = tree.root.findByType('Button')
        expect(button.props.processing).toBe(false)
        expect(button.props.disabled).toBeFalsy()
    })
})
