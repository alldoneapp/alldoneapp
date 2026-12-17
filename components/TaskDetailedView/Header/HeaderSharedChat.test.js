import React from 'react'
import renderer from 'react-test-renderer'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import Header from './Header'
import SharedHelper from '../../../utils/SharedHelper'
import { DV_TAB_TASK_CHAT } from '../../../utils/TabNavigationConstants'

jest.mock('react-redux', () => ({ useSelector: jest.fn() }))
jest.mock('../../../utils/SharedHelper', () => ({ accessGranted: jest.fn() }))
jest.mock('../../Workstreams/WorkstreamHelper', () => ({ WORKSTREAM_ID_PREFIX: 'workstream-' }))
jest.mock('./TaskTitle', () => ({ __esModule: true, default: () => null, TITLE_TASK: 'task' }))
jest.mock('./Indicator', () => () => null)
jest.mock('./TagList', () => () => null)
jest.mock('./BackButton', () => () => null)
jest.mock('../../UIControls/DVHamburgButton', () => () => null)
jest.mock('../../../assets/svg/SVGGenericUser', () => () => null)
jest.mock('../../Icon', () => () => null)

const task = { id: 'task-1', name: 'Shared task' }

const renderHeader = (isFullscreen, accessGranted) => {
    useSelector.mockImplementation(selector =>
        selector({
            loggedUser: { isAnonymous: !accessGranted },
            assignee: {},
            isMiddleScreen: false,
            smallScreenNavigation: false,
            taskTitleInEditMode: false,
            selectedNavItem: DV_TAB_TASK_CHAT,
        })
    )
    SharedHelper.accessGranted.mockReturnValue(accessGranted)

    return renderer.create(
        <Header projectId="project-1" task={task} isFullscreen={isFullscreen} setFullscreen={jest.fn()} />
    )
}

// AT-3307: the fullscreen chat header no longer shows the assistant bar (close, assistant, gold)
// for anyone, so it reserves no height for it either; the assistant stays named on each message.
describe('fullscreen task chat header without the assistant bar (AT-3307)', () => {
    it.each([
        ['a project member', true],
        ['a shared viewer', false],
    ])('is just the title row for %s', (description, accessGranted) => {
        const tree = renderHeader(true, accessGranted)
        const [header, titleRow, ...rest] = tree.root.findAllByType(View)

        expect(StyleSheet.flatten(header.props.style).minHeight).toBe(0)
        expect(StyleSheet.flatten(header.props.style).paddingBottom).toBe(8)
        expect(StyleSheet.flatten(titleRow.props.style).paddingBottom).toBe(8)
        // No wrapper after the title row: nothing that could leave an empty strip.
        expect(rest.every(view => titleRow.findAllByType(View).includes(view))).toBe(true)
    })

    it('keeps the normal header layout before a shared viewer scrolls', () => {
        const tree = renderHeader(false, false)
        const headerStyle = StyleSheet.flatten(tree.root.findByType(View).props.style)

        expect(headerStyle.minHeight).toBe(0)
    })
})

describe('compact task header (AT-3081)', () => {
    it.each([
        ['a project member', true],
        ['a shared viewer', false],
    ])('sizes the regular header to its two rows for %s', (description, accessGranted) => {
        const tree = renderHeader(false, accessGranted)
        const [header, titleRow] = tree.root.findAllByType(View)
        const headerStyle = StyleSheet.flatten(header.props.style)

        // The old header reserved 140px and padded 32px under the title and 24px under the
        // metadata row.
        expect(headerStyle.minHeight).toBe(0)
        expect(headerStyle.paddingBottom).toBe(12)
        expect(StyleSheet.flatten(titleRow.props.style).paddingBottom).toBe(8)
    })
})
