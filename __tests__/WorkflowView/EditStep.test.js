/**
 * @jest-environment jsdom
 */

import React from 'react'
import EditStep from '../../components/WorkflowView/EditStep'
import renderer, { act } from 'react-test-renderer'
import store from '../../redux/store'
import { hideConfirmPopup } from '../../redux/actions'
import { modifyUserWorkflowStep } from '../../utils/backends/Users/usersFirestore'
import { createWorkflowStepFeedChangeTitle } from '../../utils/backends/Users/userUpdates'
jest.mock('../../utils/BackendBridge')
// The description field embeds the Quill editor, which needs a real editing area.
jest.mock('../../components/Feeds/CommentsTextInput/CustomTextInput3', () => 'CustomTextInput3')

jest.mock('../../utils/backends/Users/usersFirestore', () => ({
    ...jest.requireActual('../../utils/backends/Users/usersFirestore'),
    modifyUserWorkflowStep: jest.fn(),
}))
jest.mock('../../utils/backends/Users/userUpdates', () => ({
    ...jest.requireActual('../../utils/backends/Users/userUpdates'),
    createWorkflowStepFeedChangeTitle: jest.fn(),
}))

jest.mock('react-redux', () => ({
    ...jest.requireActual('react-redux'),
    useSelector: jest.fn().mockImplementation(fnc => {
        return fnc({
            workflowStep: { reviewerName: 'name', reviewerPhotoURL: 'url' },
            // The editor shows the user's gold balance now.
            loggedUser: { gold: 0, uid: 'user-1' },
        })
    }),
    useDispatch: jest.fn().mockImplementation(() => () => {}),
    useStore: jest.fn().mockImplementation(() => ({
        getState: () => ({ loggedUser: {} }),
    })),
}))

describe('EditStep component', () => {
    const onCancelAction = jest.fn()
    const sampleStep = { id: '1', description: 'a', reviewerName: 'Matt Davis' }

    describe('EditStep snapshot test', () => {
        it('should render correctly', () => {
            const tree = renderer.create(
                <EditStep
                    formType={'new'}
                    step={sampleStep}
                    defaultReviewer={{ photoURL: 'aasd', reviewerName: 'a' }}
                    onCancelAction={onCancelAction}
                />
            )
            expect(tree.toJSON()).toMatchSnapshot()
        })
    })

    describe('EditStep methods', () => {
        xit('onInputKeyPress should the workflow and dismiss clean the modal', () => {
            const tree = renderer.create(
                <EditStep
                    formType={'new'}
                    step={sampleStep}
                    defaultReviewer={{ reviewerName: 'a' }}
                    onCancelAction={onCancelAction}
                />
            )
            const instance = tree.getInstance()
            instance.onInputKeyPress({ nativeEvent: { key: 'Enter' } })
            expect(onCancelAction.mock.calls.length).toEqual(1)
        })

        xit('onChangeInputText should update text in the store', () => {
            const tree = renderer.create(
                <EditStep
                    formType={'new'}
                    step={sampleStep}
                    defaultReviewer={{ reviewerName: 'a' }}
                    onCancelAction={onCancelAction}
                />
            )
            const instance = tree.getInstance()
            instance.onChangeInputText('qwe')
            expect(instance.state.description).toEqual('qwe')
        })
    })

    describe('saving an existing step', () => {
        const step = { id: '1', description: 'old', reviewerUid: 'user-2' }
        const save = async () => {
            const onDoneUpdatingStep = jest.fn()
            const instance = new EditStep({
                formType: 'edit',
                step,
                user: { uid: 'user-1' },
                projectIndex: 0,
                onCancelAction,
                onDoneUpdatingStep,
            })
            instance.state = {
                ...instance.state,
                description: 'new',
                loggedUser: { uid: 'user-1' },
                loggedUserProjects: [{ id: 'project-1' }],
                workflowStep: step,
            }
            await act(async () => instance.modifyWorkflowStep())
            instance.state.unsubscribe()
            return onDoneUpdatingStep
        }

        beforeEach(() => jest.clearAllMocks())
        afterEach(() => store.dispatch(hideConfirmPopup()))

        it('reports a failed save, stops the spinner and records no update', async () => {
            const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
            modifyUserWorkflowStep.mockRejectedValue(new Error('permission-denied'))

            const onDoneUpdatingStep = await save()

            expect(onDoneUpdatingStep).toHaveBeenCalledTimes(1)
            expect(createWorkflowStepFeedChangeTitle).not.toHaveBeenCalled()
            const { visible, object } = store.getState().showConfirmPopupData
            expect(visible).toBe(true)
            expect(object.headerText).toBe('The workflow step could not be saved')
            consoleError.mockRestore()
        })

        it('records the update once the save went through', async () => {
            modifyUserWorkflowStep.mockResolvedValue()

            const onDoneUpdatingStep = await save()

            expect(onDoneUpdatingStep).toHaveBeenCalledTimes(1)
            expect(createWorkflowStepFeedChangeTitle).toHaveBeenCalledTimes(1)
            expect(store.getState().showConfirmPopupData.visible).toBe(false)
        })
    })
})
