/**
 * AT-3440: tapping a task no longer changes the focus task, so the explicit controls are the only way to
 * choose one by hand. (The inline editor's button: SecondaryButtonsArea.test.js.)
 */
import React from 'react'
import renderer, { act } from 'react-test-renderer'

import InFocus from './InFocus'
import InFocusModalItem from '../../UIComponents/FloatModals/MorePopupsOfEditModals/Tasks/InFocusModalItem'
import { updateFocusedTask } from '../../../utils/backends/Tasks/tasksFirestore'

let mockState
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))
jest.mock(
    'react-hot-keys',
    () =>
        ({ children }) =>
            children
)
jest.mock('../../Icon', () => 'Icon')
jest.mock('../../UIControls/GhostButton', () => {
    const React = require('react')
    return React.forwardRef((props, _ref) => React.createElement('FocusControl', props))
})
jest.mock('../../UIComponents/FloatModals/MorePopupsOfEditModals/Common/ModalItem', () => 'FocusControl')
jest.mock('../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../../../utils/HelperFunctions', () => ({ execShortcutFn: jest.fn() }))
jest.mock('../../../utils/taskFocusInteraction', () => ({ prepareTaskFocusChange: jest.fn() }))
jest.mock('../../../utils/backends/Tasks/tasksFirestore', () => ({ updateFocusedTask: jest.fn() }))

const task = { id: 't1', name: 'Call Ben' }

describe.each([
    ['the task page', InFocus],
    ['the task menu', InFocusModalItem],
])('the focus control of %s', (_name, Control) => {
    it.each([
        ['makes the task the focus task', 'other', task],
        ['takes the focus away from the focus task', 't1', null],
    ])('%s', (_case, inFocusTaskId, expected) => {
        jest.clearAllMocks()
        mockState = { blockShortcuts: false, loggedUser: { uid: 'u1', inFocusTaskId } }
        let tree
        act(() => {
            tree = renderer.create(<Control projectId="p1" taskId="t1" task={task} closeModal={() => {}} />)
        })
        act(() => tree.root.findByType('FocusControl').props.onPress())
        expect(updateFocusedTask.mock.calls).toEqual([['u1', 'p1', expected, null, null]])
        act(() => tree.unmount())
    })
})
