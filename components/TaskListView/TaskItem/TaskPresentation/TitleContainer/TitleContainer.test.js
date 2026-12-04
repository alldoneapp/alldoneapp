import React from 'react'
import { Animated, Text } from 'react-native'
import renderer, { act } from 'react-test-renderer'

jest.mock('../../../../UIControls/SocialText/SocialText', () => 'SocialText')
jest.mock('../../../../Tags/GmailTag', () => 'GmailTag')
const mockIsGmailTask = jest.fn(() => false)
jest.mock('../../../../../utils/Gmail/gmailTaskUtils', () => ({ isGmailLabelFollowUpTask: () => mockIsGmailTask() }))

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

describe('TitleContainer leading tags', () => {
    // AT-2598 — the reminder flows with the title words; only the first line follows it. Under the
    // AT-3217 hanging indent that makes it the first item of the title column, not a leading chip.
    it('puts the reminder in the title column so it never indents the following lines', () => {
        const reminderTag = <Text>Reminder</Text>
        const tree = renderTitle(null, { inMyDayAndNotSubtask: false, leadingReminderTag: reminderTag })
        const socialText = tree.root.findByType('SocialText')

        expect(socialText.props.inlineLeadingElement).toBe(reminderTag)
        expect(socialText.props.leftCustomElement.props.children).not.toContain(reminderTag)
    })

    it('keeps the priority chip in the leading block', () => {
        const priorityTag = <Text>Priority</Text>
        const tree = renderTitle(null, { inMyDayAndNotSubtask: false, leadingPriorityTag: priorityTag })

        expect(tree.root.findByType('SocialText').props.leftCustomElement.props.children[0]).toBe(priorityTag)
    })

    // AT-3217 follow-up — the Gmail "Email" badge flows with the words like the reminder: the first
    // line sits beside it, wrapped lines start directly below its left edge, not under the first
    // title word.
    describe('Gmail Email badge', () => {
        beforeEach(() => mockIsGmailTask.mockReturnValue(true))
        afterEach(() => mockIsGmailTask.mockReturnValue(false))

        const gmailTask = { ...task, gmailData: { messageId: 'm-1' } }
        const childrenOf = element => React.Children.toArray(element?.props?.children)
        const isGmailTag = child => child.type === 'GmailTag'

        it('puts the badge in the title column, not in the hanging leading block', () => {
            const priorityTag = <Text>Priority</Text>
            const tree = renderTitle(null, { task: gmailTask, leadingPriorityTag: priorityTag })
            const socialText = tree.root.findByType('SocialText')

            expect(childrenOf(socialText.props.inlineLeadingElement).filter(isGmailTag)).toHaveLength(1)
            expect(childrenOf(socialText.props.leftCustomElement).filter(isGmailTag)).toHaveLength(0)
            // The other chips keep their hanging indent.
            expect(childrenOf(socialText.props.leftCustomElement)).toHaveLength(1)
            expect(socialText.props.hangingIndentLineHeight).toBe(30)
        })

        it('leads the reminder when both are present', () => {
            const reminderTag = <Text key="r">Reminder</Text>
            const tree = renderTitle(null, { task: gmailTask, leadingReminderTag: reminderTag })
            const inline = childrenOf(tree.root.findByType('SocialText').props.inlineLeadingElement)

            expect(inline).toHaveLength(2)
            expect(isGmailTag(inline[0])).toBe(true)
            expect(inline[1].props.children).toBe('Reminder')
        })

        it('keeps the badge as a leading chip in the by-time (My Day) layout', () => {
            const tree = renderTitle(null, { task: gmailTask, inMyDayAndNotSubtask: true })
            const socialText = tree.root.findByType('SocialText')

            expect(socialText.props.inlineLeadingElement).toBeNull()
            expect(childrenOf(socialText.props.leftCustomElement).filter(isGmailTag)).toHaveLength(1)
        })
    })

    // AT-3217 — wrapped title lines start under the title, not under the leading chips.
    it('asks for a hanging indent one title line tall', () => {
        expect(renderTitle(null).root.findByType('SocialText').props.hangingIndentLineHeight).toBe(30)
        const subtask = renderTitle(null, { task: { ...task, isSubtask: true } })
        expect(subtask.root.findByType('SocialText').props.hangingIndentLineHeight).toBe(28)
    })

    it('keeps the by-time (My Day) title as it was: no hanging indent, no reminder in the title', () => {
        const reminderTag = <Text>Reminder</Text>
        const tree = renderTitle(null, { inMyDayAndNotSubtask: true, leadingReminderTag: reminderTag })
        const socialText = tree.root.findByType('SocialText')

        expect(socialText.props.hangingIndentLineHeight).toBeUndefined()
        expect(socialText.props.inlineLeadingElement).toBeNull()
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
