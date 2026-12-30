/**
 * @jest-environment jsdom
 */
import fs from 'fs'
import path from 'path'
import React from 'react'
import renderer, { act } from 'react-test-renderer'

import useMarkObjectUpdatesRead, { getUnreadObjectUpdates } from './useMarkObjectUpdatesRead'
import { AnnaAppShownContext } from '../components/Anna/AnnaTopStripContext'
import { markObjectUpdatesAsRead } from '../utils/backends/Feeds/objectUpdatesRead'

let mockState
let mockPageVisible
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))
jest.mock('../utils/backends/Feeds/objectUpdatesRead', () => ({ markObjectUpdatesAsRead: jest.fn() }))
jest.mock('../utils/appResume', () => ({
    subscribePageVisible: callback => {
        mockPageVisible.add(callback)
        return () => mockPageVisible.delete(callback)
    },
}))

const feed = (objectId, id, objectTypes = 'tasks') => ({ objectId, id, objectTypes })
const setPage = visibility =>
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibility })

function View({ objectId = 'task-1', inPopup }) {
    useMarkObjectUpdatesRead('p1', objectId, inPopup === undefined ? undefined : { inPopup })
    return null
}
const element = ({ appShown = true, ...props } = {}) => (
    <AnnaAppShownContext.Provider value={appShown}>
        <View {...props} />
    </AnnaAppShownContext.Provider>
)

describe('useMarkObjectUpdatesRead', () => {
    let tree
    const render = props =>
        act(() => {
            if (tree) tree.update(element(props))
            else tree = renderer.create(element(props))
        })

    beforeEach(() => {
        tree = null
        mockPageVisible = new Set()
        mockState = { followedFeedsData: { p1: [feed('task-1', 'f1'), feed('task-2', 'f2')] }, allFeedsData: {} }
        markObjectUpdatesAsRead.mockReset().mockResolvedValue(undefined)
        setPage('visible')
    })
    afterEach(() => act(() => tree?.unmount()))

    it('reads the updates of the opened object and of no other', () => {
        render()
        expect(markObjectUpdatesAsRead.mock.calls).toEqual([['p1', 'task-1', ['tasks']]])
    })

    it('writes nothing when the object has no unread update', () => {
        render({ objectId: 'task-3' })
        expect(markObjectUpdatesAsRead).not.toHaveBeenCalled()
    })

    it('takes the type from the entry, and counts entries of the All tab', () => {
        mockState = { followedFeedsData: {}, allFeedsData: { p1: [feed('member-1', 'f1', 'users')] } }
        render({ objectId: 'member-1' })
        expect(markObjectUpdatesAsRead.mock.calls).toEqual([['p1', 'member-1', ['users']]])
    })

    it('reads entries that load or arrive while the object stays open', () => {
        mockState = { followedFeedsData: {}, allFeedsData: {} }
        render()
        expect(markObjectUpdatesAsRead).not.toHaveBeenCalled()
        mockState = { followedFeedsData: { p1: [feed('task-1', 'f9')] }, allFeedsData: {} }
        render()
        expect(markObjectUpdatesAsRead).toHaveBeenCalledTimes(1)
    })

    it('does not retry a refused write for the same entries', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => {})
        markObjectUpdatesAsRead.mockRejectedValue(Object.assign(new Error('no'), { code: 'permission-denied' }))
        const unread = mockState
        await act(async () => {
            tree = renderer.create(element())
        })
        mockState = { followedFeedsData: {}, allFeedsData: {} }
        render()
        mockState = unread
        render()
        expect(markObjectUpdatesAsRead).toHaveBeenCalledTimes(1)
        expect(error).toHaveBeenCalledTimes(1)
        error.mockRestore()
    })

    it('waits until the page is visible', () => {
        setPage('hidden')
        render()
        expect(markObjectUpdatesAsRead).not.toHaveBeenCalled()
        setPage('visible')
        act(() => mockPageVisible.forEach(callback => callback()))
        act(() => mockPageVisible.forEach(callback => callback()))
        expect(markObjectUpdatesAsRead).toHaveBeenCalledTimes(1)
    })

    it('leaves updates unread while Alldone is hidden behind the assistant chat', () => {
        render({ appShown: false })
        expect(markObjectUpdatesAsRead).not.toHaveBeenCalled()
        render({ appShown: true })
        expect(markObjectUpdatesAsRead).toHaveBeenCalledTimes(1)
    })

    it('reads them for a popup over the assistant chat', () => {
        render({ appShown: false, inPopup: true })
        expect(markObjectUpdatesAsRead).toHaveBeenCalledTimes(1)
    })

    it('selects a stable string', () => {
        expect(getUnreadObjectUpdates(mockState, 'p1', 'task-1')).toBe('tasks/f1')
        expect(getUnreadObjectUpdates({}, 'p1', 'task-1')).toBe('')
        expect(getUnreadObjectUpdates(mockState, 'p1', undefined)).toBe('')
    })
})

describe('every view that opens an object reads its updates', () => {
    it.each([
        ['TaskDetailedView/TaskDetailedView.js', 'useMarkObjectUpdatesRead(projectId, task?.id)'],
        ['GoalDetailedView/GoalDetailedView.js', 'useMarkObjectUpdatesRead(projectId, goalId)'],
        ['NotesView/NotesDV/NotesDetailedView.js', 'useMarkObjectUpdatesRead(projectId, noteId)'],
        ['NoteIntegration/NoteIntegration.js', 'useMarkObjectUpdatesRead(project.id, noteId)'],
        ['ContactDetailedView/ContactDetailedView.js', 'useMarkObjectUpdatesRead(projectId, contactParam.uid)'],
        ['UserDetailedView/UserDetailedView.js', 'useMarkObjectUpdatesRead(projectId, userParam.uid)'],
        ['SkillDetailedView/SkillDetailedView.js', 'useMarkObjectUpdatesRead(projectId, skillId)'],
        ['AssistantDetailedView/AssistantDetailedView.js', 'useMarkObjectUpdatesRead(projectId, assistantId)'],
        ['ProjectDetailedView/ProjectDetailedView.js', 'useMarkObjectUpdatesRead(project.id, project.id)'],
        ['ChatsView/ChatDetailedView.js', 'useMarkObjectUpdatesRead(projectId, chat?.id)'],
        ['ArtifactsView/ArtifactDetail.js', 'useMarkObjectUpdatesRead(projectId, artifactId)'],
        [
            'UIComponents/FloatModals/RichCommentModal/RichCommentModal.js',
            'useMarkObjectUpdatesRead(projectId, objectId, { inPopup: true })',
        ],
    ])('%s', (file, call) => {
        expect(fs.readFileSync(path.join(__dirname, '../components', file), 'utf8')).toContain(call)
    })
})
