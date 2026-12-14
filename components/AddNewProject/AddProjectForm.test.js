/**
 * @jest-environment jsdom
 */

import React from 'react'
import { Provider } from 'react-redux'
import renderer, { act } from 'react-test-renderer'

jest.mock('../../utils/backends/firestore', () => ({
    ...jest.requireActual('../../utils/backends/firestore'),
    uploadNewProject: jest.fn(() => Promise.resolve()),
}))

import AddProjectForm from './AddProjectForm'
import store from '../../redux/store'
import { uploadNewProject } from '../../utils/backends/firestore'

// Opening "Add new project" mounts this form. It once read an `inProgress`
// variable that a refactor had removed, so every mount threw a ReferenceError
// and took the sidebar down with it.
describe('AddProjectForm', () => {
    const render = () => {
        let tree
        act(() => {
            tree = renderer.create(
                <Provider store={store}>
                    <AddProjectForm closeForm={jest.fn()} scrollToBottom={jest.fn()} />
                </Provider>,
                { createNodeMock: () => ({ focus: jest.fn() }) }
            )
        })
        return tree
    }

    it('mounts without throwing', () => {
        expect(render).not.toThrow()
    })

    it('creates the project once when Return is pressed twice', async () => {
        const tree = render()
        const input = tree.root.findByProps({ placeholder: 'Add new project' })
        act(() => input.props.onChangeText('Juno'))

        await act(async () => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
        })

        expect(uploadNewProject).toHaveBeenCalledTimes(1)
        expect(uploadNewProject.mock.calls[0][0].name).toBe('Juno')
    })
})
