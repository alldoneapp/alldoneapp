/**
 * @jest-environment jsdom
 */

import React from 'react'
import { Provider } from 'react-redux'
import renderer, { act } from 'react-test-renderer'
import { View } from 'react-native'

import ConfirmPopup, {
    CONFIRM_POPUP_TRIGGER_DELETE_TASK,
    CONFIRM_POPUP_TRIGGER_DELETE_WORKFLOW_STEP,
    CONFIRM_POPUP_TRIGGER_INFO,
} from '../../components/UIComponents/ConfirmPopup'
import store from '../../redux/store'
import Button from '../../components/UIControls/Button'
import { removeUserWorkflowStep } from '../../utils/backends/Users/usersFirestore'
import { hideConfirmPopup, showConfirmPopup, toggleSmallScreenNavigation } from '../../redux/actions'

jest.mock('../../utils/backends/Users/usersFirestore', () => ({
    ...jest.requireActual('../../utils/backends/Users/usersFirestore'),
    removeUserWorkflowStep: jest.fn(),
}))

const dummyProjectId = '-LcRVRo6mhbC0oXCcZ2F'
const dummyTaskId = '-LcRVT6MEWlqGQRkE2xw'

// The popup is a function component now, so hidePopup, executeTrigger and
// onKeyDown are internal. What a caller can observe is the store: showing the
// popup renders it, and dismissing it clears the visible flag.
const mounted = []
const render = () => {
    const tree = renderer.create(
        <Provider store={store}>
            <ConfirmPopup />
        </Provider>
    )
    mounted.push(tree)
    return tree
}

const showDeleteTaskPopup = () =>
    store.dispatch(
        showConfirmPopup({
            trigger: CONFIRM_POPUP_TRIGGER_DELETE_TASK,
            object: { taskId: dummyTaskId, projectId: dummyProjectId },
        })
    )

describe('ConfirmPopup component', () => {
    afterEach(() => {
        // A popup left mounted keeps listening for Enter and would answer the next test's.
        act(() => mounted.splice(0).forEach(tree => tree.unmount()))
        store.dispatch(hideConfirmPopup())
    })

    it('renders nothing while there is nothing to confirm', () => {
        expect(render().toJSON()).toMatchSnapshot()
    })

    it('renders once a confirmation is requested', () => {
        showDeleteTaskPopup()

        expect(render().toJSON()).toMatchSnapshot()
    })

    it('keeps the requested trigger and subject on the store', () => {
        showDeleteTaskPopup()

        const { showConfirmPopupData } = store.getState()
        expect(showConfirmPopupData.visible).toBe(true)
        expect(showConfirmPopupData.trigger).toBe(CONFIRM_POPUP_TRIGGER_DELETE_TASK)
        expect(showConfirmPopupData.object.taskId).toBe(dummyTaskId)
    })

    // AT-2210: the dialog is centered by the full-screen overlay, so nothing inside may add a
    // horizontal offset. The old `smallScreenNavigation && { marginLeft: 300 }` did exactly that,
    // and it fired on the narrow layout — where the 300px sidebar is not even on screen — so the
    // dialog was pushed off-center on mobile only.
    // react-native-web turns registered styles into class names in toJSON(), so the assertion has
    // to read the resolved style props off the View elements instead.
    const collectMarginLefts = tree =>
        tree.root
            .findAllByType(View)
            .flatMap(view => (Array.isArray(view.props.style) ? view.props.style.flat(Infinity) : [view.props.style]))
            .filter(style => style && typeof style === 'object' && style.marginLeft !== undefined)
            .map(style => style.marginLeft)

    it('stays centered on small screens', () => {
        store.dispatch(toggleSmallScreenNavigation(true))
        showDeleteTaskPopup()

        expect(collectMarginLefts(render())).not.toContain(300)

        store.dispatch(hideConfirmPopup())
        store.dispatch(showConfirmPopup({ trigger: CONFIRM_POPUP_TRIGGER_INFO, object: { headerText: 'Be careful' } }))

        expect(collectMarginLefts(render())).not.toContain(300)

        store.dispatch(toggleSmallScreenNavigation(false))
    })

    it('clears the popup when it is dismissed', () => {
        showDeleteTaskPopup()

        store.dispatch(hideConfirmPopup())

        expect(store.getState().showConfirmPopupData.visible).toBe(false)
    })

    describe('deleting a workflow step', () => {
        const ERROR = 'The workflow step could not be deleted. Please try again.'
        const proceed = tree =>
            tree.root.findAllByType(Button).find(button => button.props.type === 'danger').props.onPress
        const open = () => {
            store.dispatch(
                showConfirmPopup({
                    trigger: CONFIRM_POPUP_TRIGGER_DELETE_WORKFLOW_STEP,
                    object: { projectIndex: 0, userUid: 'user-1', stepId: 'step-1', steps: [], reviewerUid: 'user-2' },
                })
            )
            let tree
            act(() => {
                tree = render()
            })
            return tree
        }

        beforeEach(() => {
            removeUserWorkflowStep.mockReset()
            jest.spyOn(console, 'error').mockImplementation(() => {})
        })
        afterEach(() => console.error.mockRestore())

        it('says so when the deletion fails, stays open and can be retried', async () => {
            removeUserWorkflowStep.mockRejectedValueOnce(new Error('permission-denied')).mockResolvedValueOnce()
            const tree = open()
            expect(JSON.stringify(tree.toJSON())).not.toContain(ERROR)

            await act(async () => proceed(tree)())
            expect(JSON.stringify(tree.toJSON())).toContain(ERROR)
            expect(store.getState().showConfirmPopupData.visible).toBe(true)

            await act(async () => proceed(tree)())
            expect(removeUserWorkflowStep).toHaveBeenCalledTimes(2)
            expect(store.getState().showConfirmPopupData.visible).toBe(false)
        })

        it('deletes once while the first attempt is still running', async () => {
            let finish
            removeUserWorkflowStep.mockReturnValue(new Promise(resolve => (finish = resolve)))
            const tree = open()

            await act(async () => {
                proceed(tree)()
            })
            await act(async () => {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
            })
            expect(removeUserWorkflowStep).toHaveBeenCalledTimes(1)

            await act(async () => finish())
            expect(store.getState().showConfirmPopupData.visible).toBe(false)
        })
    })
})
