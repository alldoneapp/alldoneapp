import React from 'react'
import renderer from 'react-test-renderer'
import { useSelector } from 'react-redux'

import AllProjectsLine from './AllProjectsLine'
import useEmailLabelGroups from '../../EmailLine/useEmailLabelGroups'
jest.mock('react-redux', () => ({ useSelector: jest.fn() }))
jest.mock('./AllProjectData', () => 'AllProjectData')
jest.mock('../../../Avatar', () => 'Avatar')
jest.mock('../../../UIComponents/FloatModals/MorePopupsOfMainViews/Tasks/TaskHeaderMoreButton', () => 'More')
jest.mock(
    '../../../UIComponents/FloatModals/MorePopupsOfMainViews/Tasks/ProjectGroupingMoreButton',
    () => 'GroupingMore'
)
jest.mock('../../EmailLine/EmailLabelChip', () => 'EmailLabelChip')
jest.mock('../../EmailLine/useEmailLabelGroups', () => jest.fn())
jest.mock('./AllProjectsMeetingTime', () => ({ __esModule: true, default: 'AllProjectsMeetingTime' }))

describe('AllProjectsLine task actions', () => {
    beforeEach(() => {
        const state = {
            loggedUser: {
                uid: 'user-1',
                photoURL: '',
                defaultProjectId: 'project-default',
                sidebarNavigationMode: 'sharedLinkSimple',
            },
            taskViewToggleSection: 'Open',
        }
        useSelector.mockImplementation(selector => selector(state))
    })

    it('leaves add-task creation to the board-level floating action', () => {
        const tree = renderer.create(<AllProjectsLine />)

        expect(tree.root.findAllByType('AddTaskTag')).toHaveLength(0)
        expect(tree.root.findAllByType('More')).toHaveLength(1)
        expect(tree.root.findByType('More').props.projectIdOverride).toBeNull()
    })

    it.each(['Workflow', 'Done'])('has a menu with the grouping only on the %s tab (AT-3439)', section => {
        const state = {
            loggedUser: {
                uid: 'user-1',
                photoURL: '',
                defaultProjectId: 'project-default',
                sidebarNavigationMode: 'sharedLinkSimple',
            },
            taskViewToggleSection: section,
        }
        useSelector.mockImplementation(selector => selector(state))

        const { root } = renderer.create(<AllProjectsLine />)
        expect(root.findAllByType('More')).toHaveLength(0)
        expect(root.findAllByType('GroupingMore')).toHaveLength(1)
    })

    it.each(['Open', 'Done'])('has no menu in Notes, Chats, Goals and Contacts (last task tab %s)', section => {
        const state = {
            loggedUser: { uid: 'user-1', photoURL: '', sidebarNavigationMode: 'sharedLinkSimple' },
            taskViewToggleSection: section,
        }
        useSelector.mockImplementation(selector => selector(state))

        const { root } = renderer.create(<AllProjectsLine showActions={false} />)
        expect(root.findAllByType('More')).toHaveLength(0)
        expect(root.findAllByType('GroupingMore')).toHaveLength(0)
    })

    it('does not show the email pill next to the more menu (AT-3110)', () => {
        const tree = renderer.create(<AllProjectsLine bottomSpacing={8} />)

        expect(tree.root.findAllByType('EmailLabelChip')).toHaveLength(0)
        expect(useEmailLabelGroups).not.toHaveBeenCalled()
        expect(tree.root.findAllByType('Avatar')).toHaveLength(1)
        expect(tree.root.findAllByType('AllProjectData')).toHaveLength(1)
        expect(tree.root.findAllByType('More')).toHaveLength(1)
    })

    it('on mobile keeps the meeting time in the same row, right aligned, with a left aligned title (AT-3136)', () => {
        const state = {
            smallScreenNavigation: true,
            loggedUser: { uid: 'user-1', photoURL: '', sidebarNavigationMode: 'sharedLinkSimple' },
            taskViewToggleSection: 'Open',
        }
        useSelector.mockImplementation(selector => selector(state))
        const tree = renderer.create(<AllProjectsLine showMeetingTime />)

        const actions = tree.root.findByProps({ testID: 'all-projects-line-actions' })
        const meetingTime = actions.findByType('AllProjectsMeetingTime')
        expect(meetingTime.props).toEqual(expect.objectContaining({ mobile: true, lineWidth: 0 }))
        expect(tree.root.findAllByProps({ testID: 'meeting-time-row' })).toHaveLength(0)
        const title = tree.root.findAllByProps({ testID: 'all-projects-line-title' })[0]
        const titleStyle = Object.assign({}, ...[].concat(title.props.style).flat(Infinity).filter(Boolean))
        expect(titleStyle.justifyContent).not.toBe('center')

        // The measured width of the line decides how much of the display fits.
        const line = tree.root.findAll(
            node => typeof node.props.onLayout === 'function' && node.findAll(n => n === actions).length
        )[0]
        renderer.act(() => line.props.onLayout({ nativeEvent: { layout: { width: 358.4 } } }))
        expect(actions.findByType('AllProjectsMeetingTime').props.lineWidth).toBe(358)
    })

    it('on desktop keeps the meeting time in the actions on the right (AT-3136)', () => {
        const tree = renderer.create(<AllProjectsLine showMeetingTime />)
        const actions = tree.root.findByProps({ testID: 'all-projects-line-actions' })
        expect(actions.findAllByType('AllProjectsMeetingTime')).toHaveLength(1)
        expect(tree.root.findAllByProps({ testID: 'meeting-time-row' })).toHaveLength(0)
    })

    it('shows the meeting time only where a view asks for it (AT-3136)', () => {
        expect(renderer.create(<AllProjectsLine />).root.findAllByType('AllProjectsMeetingTime')).toHaveLength(0)
        expect(
            renderer.create(<AllProjectsLine showMeetingTime />).root.findAllByType('AllProjectsMeetingTime')
        ).toHaveLength(1)
    })
})

// 2026-12-11 (iPhone Duo P2): Alldone beside the chat in Both keeps desktop navigation at a phone's
// width; the time to work was drawn over the title there.
describe('AllProjectsLine in a narrow desktop pane', () => {
    const { act } = renderer
    beforeEach(() => {
        const state = {
            smallScreenNavigation: false,
            loggedUser: { uid: 'user-1', photoURL: '', sidebarNavigationMode: 'sharedLinkSimple' },
            taskViewToggleSection: 'Open',
        }
        useSelector.mockImplementation(selector => selector(state))
    })
    const layoutLine = (tree, width) =>
        act(() =>
            tree.root
                .findAll(node => typeof node.props.onLayout === 'function')[0]
                .props.onLayout({ nativeEvent: { layout: { width } } })
        )

    it('takes the mobile row below the width the desktop row needs', () => {
        let tree
        act(() => {
            tree = renderer.create(<AllProjectsLine showMeetingTime />)
        })
        expect(tree.root.findByType('AllProjectsMeetingTime').props.mobile).toBe(false)
        layoutLine(tree, 380)
        expect(tree.root.findByType('AllProjectsMeetingTime').props).toMatchObject({ mobile: true, lineWidth: 380 })
        layoutLine(tree, 900)
        expect(tree.root.findByType('AllProjectsMeetingTime').props.mobile).toBe(false)
    })
})
