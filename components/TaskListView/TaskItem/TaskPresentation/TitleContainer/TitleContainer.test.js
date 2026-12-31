import React from 'react'
import { Animated, Text } from 'react-native'
import renderer, { act } from 'react-test-renderer'

jest.mock('react-redux', () => ({ useSelector: selector => selector({ smallScreenNavigation: false }) }))
jest.mock('../../../../UIControls/SocialText/SocialText', () => 'SocialText')
jest.mock('../../../../Tags/GmailTag', () => 'GmailTag')
const mockIsGmailTask = jest.fn(() => false)
const mockIsInboxSummaryTask = jest.fn(() => false)
jest.mock('../../../../../utils/Gmail/gmailTaskUtils', () => ({
    isGmailLabelFollowUpTask: () => mockIsGmailTask(),
    isInboxSummaryGmailTask: () => mockIsInboxSummaryTask(),
}))

import TitleContainer from './TitleContainer'

/**
 * AT-2404. The title is where the completion progress bar is mounted, and the things worth pinning
 * here are the ones a unit test of the bar itself cannot see: that an ordinary row does not pay for
 * the overlay at all, that the confirmation clock is threaded through with the sweep, and that the
 * DOM id handed to it is the one the title actually renders under — get that wrong and the bar
 * silently falls back to spanning the whole column, which looks almost right and is very easy to
 * miss.
 */

const task = { id: 'task-1', name: 'Write the launch brief', extendedName: '', isSubtask: false, linkBack: [] }

const renderTitle = (completionProgress, props = {}) => {
    let tree
    act(() => {
        tree = renderer.create(
            <TitleContainer
                task={task}
                projectId={'project-1'}
                isObservedTask={false}
                setTaskTitleIsMultiline={jest.fn()}
                completionProgress={completionProgress}
                {...props}
            />
        )
    })
    return tree
}

const overlays = tree => tree.root.findAllByProps({ testID: 'task-completion-progress' })
const completing = () => ({ progress: new Animated.Value(0), pulse: new Animated.Value(0), animated: true })

describe('TitleContainer completion progress', () => {
    it('mounts no overlay for a task that is not being completed', () => {
        // Every row in every list renders this component, so the overlay must not exist until there
        // is actually something to sweep.
        expect(overlays(renderTitle(null))).toHaveLength(0)
    })

    it('sweeps the title while the row is completing', () => {
        expect(overlays(renderTitle(completing()))).not.toHaveLength(0)
    })

    it('threads the confirmation clock through with the sweep', () => {
        const completion = completing()
        const tree = renderTitle(completion)

        // Dropping `pulse` here would leave the bar filling to 100% and simply stopping — the
        // failure is invisible in a snapshot, because everything else still animates.
        const progressBar = tree.root.findByProps({ testID: 'task-completion-progress' }).parent
        expect(progressBar.props.pulse).toBe(completion.pulse)
        expect(progressBar.props.progress).toBe(completion.progress)
    })

    it('measures against the same DOM id the title renders under', () => {
        const tree = renderTitle(completing())

        const socialTextId = tree.root.findByType('SocialText').props.elementId
        const overlayId = tree.root.findByProps({ testID: 'task-completion-progress' }).parent.props.elementId

        // Derived from the rendered title rather than written out, so renaming the id cannot leave
        // the sweep measuring an element that no longer exists.
        expect(overlayId).toBe(socialTextId)
        expect(overlayId).toBe('social_text_project-1_task-1_false')
    })
})

/**
 * AT-3217 follow-up 3 — one rule for every task row outside the by-time (My Day) layout: all leading
 * chips (VM status and calendar time come from `LeftTagsAndIcons`; priority, Email badge, inbox
 * envelope and reminder from here) flow WITH the title words, held by `Content` in one wrapper one
 * title line tall. The first line starts beside them, wrapped lines directly below the first chip.
 */
describe('TitleContainer leading tags', () => {
    const childrenOf = element => React.Children.toArray(element?.props?.children)
    const isGmailTag = child => child.type === 'GmailTag'

    it('lets the leading chips flow with the words, one title line tall', () => {
        expect(renderTitle(null).root.findByType('SocialText').props.leadingChipsLineHeight).toBe(30)
        const subtask = renderTitle(null, { task: { ...task, isSubtask: true } })
        expect(subtask.root.findByType('SocialText').props.leadingChipsLineHeight).toBe(28)
    })

    it('orders priority, then the reminder, after the VM status chip', () => {
        const priorityTag = <Text key="p">Priority</Text>
        const reminderTag = <Text key="r">Reminder</Text>
        const vmTag = <Text>VM</Text>
        const tree = renderTitle(null, {
            leadingPriorityTag: priorityTag,
            leadingReminderTag: reminderTag,
            leadingVmStatusTag: vmTag,
        })
        const socialText = tree.root.findByType('SocialText')

        expect(socialText.props.leadingStatusElement).toBe(vmTag)
        expect(childrenOf(socialText.props.leftCustomElement).map(child => child.props.children)).toEqual([
            'Priority',
            'Reminder',
        ])
        // No second, hanging-indent channel any more (!984 had `inlineLeadingElement`).
        expect(socialText.props.inlineLeadingElement).toBeUndefined()
        expect(socialText.props.hangingIndentLineHeight).toBeUndefined()
    })

    describe('Gmail badges', () => {
        afterEach(() => {
            mockIsGmailTask.mockReturnValue(false)
            mockIsInboxSummaryTask.mockReturnValue(false)
        })

        const gmailTask = { ...task, gmailData: { messageId: 'm-1' } }

        it('puts the Email badge between priority and reminder', () => {
            mockIsGmailTask.mockReturnValue(true)
            const tree = renderTitle(null, {
                task: gmailTask,
                leadingPriorityTag: <Text key="p">Priority</Text>,
                leadingReminderTag: <Text key="r">Reminder</Text>,
            })
            const chips = childrenOf(tree.root.findByType('SocialText').props.leftCustomElement)

            expect(chips).toHaveLength(3)
            expect(isGmailTag(chips[1])).toBe(true)
            expect(chips[1].props.showLabel).toBe(true)
        })

        it('moves the inbox-summary envelope into the title flow (it used to sit beside the title)', () => {
            mockIsInboxSummaryTask.mockReturnValue(true)
            const tree = renderTitle(null, { task: gmailTask })
            const chips = childrenOf(tree.root.findByType('SocialText').props.leftCustomElement).filter(isGmailTag)

            expect(chips).toHaveLength(1)
            expect(chips[0].props.showLabel).toBeUndefined()
        })

        it('keeps the Email badge, and no inbox envelope, in the by-time (My Day) layout', () => {
            mockIsGmailTask.mockReturnValue(true)
            const tree = renderTitle(null, { task: gmailTask, inMyDayAndNotSubtask: true })
            expect(
                childrenOf(tree.root.findByType('SocialText').props.leftCustomElement).filter(isGmailTag)
            ).toHaveLength(1)

            mockIsGmailTask.mockReturnValue(false)
            mockIsInboxSummaryTask.mockReturnValue(true)
            const summary = renderTitle(null, { task: gmailTask, inMyDayAndNotSubtask: true })
            expect(
                childrenOf(summary.root.findByType('SocialText').props.leftCustomElement).filter(isGmailTag)
            ).toHaveLength(0)
        })
    })

    it('keeps the by-time (My Day) title as it was: no flowing chips, no reminder or priority in the title', () => {
        const tree = renderTitle(null, {
            inMyDayAndNotSubtask: true,
            leadingReminderTag: <Text>Reminder</Text>,
            leadingPriorityTag: <Text>Priority</Text>,
        })
        const socialText = tree.root.findByType('SocialText')

        expect(socialText.props.leadingChipsLineHeight).toBeUndefined()
        expect(socialText.props.leadingStatusElement).toBeNull()
        expect(childrenOf(socialText.props.leftCustomElement)).toHaveLength(0)
    })
})

/**
 * AT-3206. The trailing badges (recurrence, task ID, …) are drawn over the row's bottom-right
 * corner; the title must reserve their exact width at its end so it wraps around them instead of
 * running underneath them, and must keep its three lines of its own.
 */
describe('TitleContainer trailing badge space', () => {
    const socialText = tree => tree.root.findByType('SocialText')
    const maxHeightOf = tree =>
        socialText(tree)
            .props.style.flat()
            .filter(Boolean)
            .reduce((height, style) => (style.maxHeight !== undefined ? style.maxHeight : height), undefined)

    it('reserves the measured badge width at the end of the title, one line high', () => {
        const tree = renderTitle(null, { trailingTagsWidth: 251.2, titleTextOverflows: false })

        expect(socialText(tree).props.trailingSpacerWidth).toBe(252)
        expect(socialText(tree).props.trailingSpacerHeight).toBe(30)
        // Three title lines + the line the badges may drop to.
        expect(maxHeightOf(tree)).toBe(120)
    })

    it('reserves nothing in the by-time layout and keeps the plain three-line box', () => {
        const tree = renderTitle(null, { trailingTagsWidth: 251, inMyDayAndNotSubtask: true })

        expect(socialText(tree).props.trailingSpacerWidth).toBe(0)
        expect(maxHeightOf(tree)).toBe(90)
    })

    it('drops the spacer for a title longer than three lines (its badges get their own line)', () => {
        const tree = renderTitle(null, { trailingTagsWidth: 251, titleTextOverflows: true })

        expect(socialText(tree).props.trailingSpacerWidth).toBe(0)
        expect(maxHeightOf(tree)).toBe(90)
    })

    it('reports overflow and multiline from where the TEXT ends, not from the box height', () => {
        const setTaskTitleIsMultiline = jest.fn()
        const setTitleTextOverflows = jest.fn()
        const tree = renderTitle(null, { trailingTagsWidth: 251, setTaskTitleIsMultiline, setTitleTextOverflows })

        const row = document.createElement('div')
        const marker = document.createElement('div')
        marker.id = 'social_text_project-1_task-1_false'
        row.appendChild(marker)
        document.body.appendChild(row)
        row.getBoundingClientRect = () => ({ top: 0 })

        // One title line, badges on a second line: box 60 high, text still one line.
        marker.getBoundingClientRect = () => ({ top: 15 })
        act(() => socialText(tree).props.onTextLayout({ nativeEvent: { layout: { height: 60 } } }))
        expect(setTaskTitleIsMultiline).toHaveBeenLastCalledWith(false)
        expect(setTitleTextOverflows).toHaveBeenLastCalledWith(false)

        // Text ends on a fourth line: overflow.
        marker.getBoundingClientRect = () => ({ top: 105 })
        act(() => socialText(tree).props.onTextLayout({ nativeEvent: { layout: { height: 120 } } }))
        expect(setTaskTitleIsMultiline).toHaveBeenLastCalledWith(true)
        expect(setTitleTextOverflows).toHaveBeenLastCalledWith(true)

        document.body.innerHTML = ''
    })
})
