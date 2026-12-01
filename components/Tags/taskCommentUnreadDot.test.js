/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { createStore } from 'redux'
import { Provider } from 'react-redux'
import { TouchableOpacity } from 'react-native'

import { initialState, theReducer } from '../../redux/store'
import { setChatNotificationsInProject } from '../../redux/actions'
import TaskCommentsTag, { getUnreadDotOffsets } from './TaskCommentsTag'
import {
    getCommentUnreadDotState,
    UNREAD_DOT_FOLLOWED,
    UNREAD_DOT_UNFOLLOWED,
    useTaskCommentUnreadDot,
} from './taskCommentUnreadDot'
import { colors } from '../styles/global'

jest.mock('../Icon', () => 'Icon')
jest.mock('../../utils/HelperFunctions', () => ({
    dismissAllPopups: jest.fn(),
    getCustomStyle: () => null,
}))
jest.mock('../Feeds/Utils/HelperFunctions', () => ({
    getCommentTagColors: () => ({ backgroundColor: '#E0E0E0', fontColor: '#333333' }),
    getCommentTagParsed: (comment, amount) => `${comment}${amount > 1 ? ` +${amount - 1}` : ''}`,
}))

const PROJECT_ID = 'project-1'
const OTHER_PROJECT_ID = 'project-2'
const COMMENTS_DATA = { lastComment: 'Looks good to me', lastCommentType: 'STAYWARD', amount: 3 }
// The task list passes this to its tags in the by-time view (TaskTagsContainerByTime).
const BY_TIME_TAGS_STYLE = { marginLeft: 0, marginRight: 8, marginBottom: 5 }

// One task row's comment tag, wired the way TagsArea/Tags.js wires it.
const TaskRowCommentTag = ({ projectId, taskId, tagStyle }) => {
    const unreadDot = useTaskCommentUnreadDot(projectId, taskId)
    return (
        <TaskCommentsTag
            commentsData={COMMENTS_DATA}
            isOpen={false}
            onOpen={jest.fn()}
            onClose={jest.fn()}
            accessibilityLabel={`tag-${taskId}`}
            style={tagStyle}
            compact={true}
            unreadDot={unreadDot}
        />
    )
}

const notification = (chatId, commentId, followed) => ({
    chatId,
    commentId,
    followed,
    date: 1796114554263,
    chatType: 'tasks',
    creatorId: 'someone-else',
    creatorType: 'user',
})

const makeStore = () =>
    createStore(theReducer, {
        ...initialState,
        loggedUser: { uid: 'viewer', projectIds: [PROJECT_ID, OTHER_PROJECT_ID] },
        projectChatNotifications: {},
    })

const renderRows = (store, taskIds, projectId = PROJECT_ID, tagStyle) => {
    let tree
    act(() => {
        tree = renderer.create(
            <Provider store={store}>
                {taskIds.map(taskId => (
                    <TaskRowCommentTag key={taskId} projectId={projectId} taskId={taskId} tagStyle={tagStyle} />
                ))}
            </Provider>
        )
    })
    return tree
}

const dotsOf = tree => tree.root.findAll(node => node.props.testID === 'task-comments-unread-dot' && node.props.style)

const dotOfTask = (tree, taskId) => {
    const pill = tree.root.findAll(
        node => node.type === TouchableOpacity && node.props.accessibilityLabel === `tag-${taskId}`
    )[0]
    const anchor = pill.parent
    return anchor
        .findAll(node => node.props.testID === 'task-comments-unread-dot' && node.props.style)
        .map(node => node.props)[0]
}

const flatStyle = style => require('react-native').StyleSheet.flatten(style)

describe('getCommentUnreadDotState', () => {
    it('has no dot without unread entries', () => {
        expect(getCommentUnreadDotState(undefined)).toBeNull()
        expect(getCommentUnreadDotState({ totalFollowed: 0, totalUnfollowed: 0 })).toBeNull()
    })

    it('prefers followed over unfollowed, like the chat list badge', () => {
        expect(getCommentUnreadDotState({ totalFollowed: 1, totalUnfollowed: 4 })).toBe(UNREAD_DOT_FOLLOWED)
        expect(getCommentUnreadDotState({ totalFollowed: 0, totalUnfollowed: 2 })).toBe(UNREAD_DOT_UNFOLLOWED)
    })
})

describe('task comment tag unread dot', () => {
    it('marks only the tasks with unread comments: red followed, grey unfollowed, none otherwise', () => {
        const store = makeStore()
        act(() => {
            store.dispatch(
                setChatNotificationsInProject(PROJECT_ID, [
                    notification('task-a', 'c1', true),
                    notification('task-a', 'c2', false),
                    notification('task-b', 'c3', false),
                    // Unread on a goal (or any other chat) never lights up a task tag.
                    notification('goal-1', 'c4', true),
                ])
            )
            // Same task id in another project must not leak across projects.
            store.dispatch(setChatNotificationsInProject(OTHER_PROJECT_ID, [notification('task-c', 'c5', true)]))
        })

        const tree = renderRows(store, ['task-a', 'task-b', 'task-c'])

        expect(dotsOf(tree)).toHaveLength(2)
        expect(dotOfTask(tree, 'task-a').dataSet).toEqual({ unreadDot: UNREAD_DOT_FOLLOWED })
        expect(flatStyle(dotOfTask(tree, 'task-a').style).backgroundColor).toBe(colors.UtilityRed200)
        expect(dotOfTask(tree, 'task-b').dataSet).toEqual({ unreadDot: UNREAD_DOT_UNFOLLOWED })
        expect(flatStyle(dotOfTask(tree, 'task-b').style).backgroundColor).toBe(colors.Gray500)
        expect(dotOfTask(tree, 'task-c')).toBeUndefined()
    })

    it('clears when the existing read logic deletes the notifications, leaving other tasks alone', () => {
        const store = makeStore()
        act(() => {
            store.dispatch(
                setChatNotificationsInProject(PROJECT_ID, [
                    notification('task-a', 'c1', true),
                    notification('task-b', 'c3', true),
                ])
            )
        })
        const tree = renderRows(store, ['task-a', 'task-b'])
        expect(dotsOf(tree)).toHaveLength(2)

        // markChatMessagesAsRead(projectId, 'task-a') deletes task-a's chatNotifications docs; the
        // watcher then delivers the remaining list for the project.
        act(() => {
            store.dispatch(setChatNotificationsInProject(PROJECT_ID, [notification('task-b', 'c3', true)]))
        })
        expect(dotOfTask(tree, 'task-a')).toBeUndefined()
        expect(dotOfTask(tree, 'task-b').dataSet).toEqual({ unreadDot: UNREAD_DOT_FOLLOWED })

        act(() => {
            store.dispatch(setChatNotificationsInProject(PROJECT_ID, []))
        })
        expect(dotsOf(tree)).toHaveLength(0)
    })

    // The comment popover captures its anchor DOM node when it opens, and opening it is what
    // clears the dot. The anchor must survive that change.
    it('keeps the same anchor and pill mounted when the dot clears', () => {
        const store = makeStore()
        act(() => {
            store.dispatch(setChatNotificationsInProject(PROJECT_ID, [notification('task-a', 'c1', true)]))
        })
        const tree = renderRows(store, ['task-a'])
        const pillBefore = tree.root.findByType(TouchableOpacity)
        const anchorBefore = pillBefore.parent

        act(() => {
            store.dispatch(setChatNotificationsInProject(PROJECT_ID, []))
        })
        const pillAfter = tree.root.findByType(TouchableOpacity)
        expect(dotsOf(tree)).toHaveLength(0)
        expect(pillAfter.instance).toBe(pillBefore.instance)
        expect(pillAfter.parent.instance).toBe(anchorBefore.instance)
    })

    it('keeps the preview, count and pill style identical with and without the dot', () => {
        const store = makeStore()
        act(() => {
            store.dispatch(setChatNotificationsInProject(PROJECT_ID, [notification('task-a', 'c1', true)]))
        })
        const tree = renderRows(store, ['task-a', 'task-b'], PROJECT_ID, BY_TIME_TAGS_STYLE)

        const pills = tree.root.findAll(node => node.type === TouchableOpacity)
        expect(pills).toHaveLength(2)
        expect(flatStyle(pills[0].props.style)).toEqual(flatStyle(pills[1].props.style))

        const texts = tree.root.findAll(node => node.type === require('react-native').Text)
        expect(texts.map(text => text.props.children)).toEqual(['Looks good to me +2', 'Looks good to me +2'])

        // Without a dot the tag renders exactly as before: the pill itself, no anchor around it.
        const plain = renderer.create(
            <TaskCommentsTag commentsData={COMMENTS_DATA} isOpen={false} onOpen={jest.fn()} compact={true} />
        )
        expect(plain.root.children[0].type).toBe(TouchableOpacity)
    })
})

describe('getUnreadDotOffsets', () => {
    it('lands on the pill corner by offsetting the pill margins', () => {
        expect(getUnreadDotOffsets([{ marginLeft: 8 }])).toEqual({ top: -2, right: -2 })
        expect(getUnreadDotOffsets([{ marginLeft: 8 }, BY_TIME_TAGS_STYLE])).toEqual({ top: -2, right: 6 })
        expect(getUnreadDotOffsets([{ margin: 4 }, { marginVertical: 1 }])).toEqual({ top: -1, right: 2 })
        expect(getUnreadDotOffsets([{ marginRight: 'auto' }])).toEqual({ top: -2, right: -2 })
    })
})
