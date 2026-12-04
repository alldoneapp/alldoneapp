import React from 'react'
import { View } from 'react-native'
import renderer, { act } from 'react-test-renderer'

jest.mock('./WordsList', () => 'WordsList')
jest.mock('./LeftTagsAndIcons', () => 'LeftTagsAndIcons')

import Content from './Content'

/**
 * AT-3206 — the badge spacer at the end of a task title. It must come AFTER the end-of-text marker:
 * the marker (and the completion sweep's text range between the two markers) describes the text
 * alone, and the overflow decision reads the marker's position.
 */

const render = props => {
    let tree
    act(() => {
        tree = renderer.create(<Content elementId="social_text_p_t_false" wordList={[]} wrapText {...props} />)
    })
    return tree
}

const spacers = tree => tree.root.findAll(node => node.props.dataSet?.titleBadgeSpacer === 'true' && node.type === View)

describe('Content trailing badge spacer', () => {
    it('renders no spacer by default', () => {
        expect(spacers(render({}))).toHaveLength(0)
    })

    it('renders a spacer of the given size after the end marker', () => {
        const tree = render({ trailingSpacerWidth: 240, trailingSpacerHeight: 30 })

        const [spacer] = spacers(tree)
        expect(spacer).toBeDefined()
        const style = Object.assign({}, ...[spacer.props.style].flat(Infinity).filter(Boolean))
        expect(style).toMatchObject({ width: 240, height: 30, flexShrink: 0 })
        expect(spacer.props.pointerEvents).toBe('none')

        const container = tree.root.findAllByType(View)[0]
        const children = React.Children.toArray(container.props.children)
        const markerIndex = children.findIndex(child => child.props?.nativeID === 'social_text_p_t_false')
        const spacerIndex = children.findIndex(child => child.props?.dataSet?.titleBadgeSpacer === 'true')
        expect(markerIndex).toBeGreaterThan(-1)
        expect(spacerIndex).toBe(markerIndex + 1)
        expect(spacerIndex).toBe(children.length - 1)
    })
})

/**
 * AT-3217 — task titles get a hanging indent: the leading chips (calendar time, priority, Gmail,
 * VM status) are one block, one title line tall, and the words wrap in a column beside it, so a
 * second line starts under the title's first word instead of under the time badge. The
 * alert/transcription reminder flows WITH the words (AT-2598), ahead of the start marker.
 */
describe('Content hanging indent', () => {
    const flat = node => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean))
    const hostViews = tree => tree.root.findAll(node => node.type === View)
    const byNativeId = (tree, id) => tree.root.find(node => node.type === View && node.props.nativeID === id)
    // The nearest enclosing react-native View (`.parent` of a View is its host element).
    const ownerView = node => {
        let parent = node.parent
        while (parent && parent.type !== View) parent = parent.parent
        return parent
    }

    it('keeps the single wrapping row when no hanging indent is asked for', () => {
        const tree = render({})
        const chips = tree.root.findAll(node => node.props.dataSet?.titleLeadingChips === 'true')
        expect(chips.length).toBe(0)
        const marker = byNativeId(tree, 'social_text_p_t_false')
        expect(ownerView(marker).findAllByType('LeftTagsAndIcons').length).toBe(1)
    })

    it('puts the chips in their own block, one line tall, and the words in a column beside it', () => {
        const tree = render({ hangingIndentLineHeight: 30 })
        const [chips] = tree.root.findAll(
            node => node.type === View && node.props.dataSet?.titleLeadingChips === 'true'
        )
        expect(chips.findAllByType('LeftTagsAndIcons').length).toBe(1)
        expect(flat(chips)).toMatchObject({ minHeight: 30, flexShrink: 0, alignContent: 'center' })

        const column = ownerView(byNativeId(tree, 'social_text_p_t_false'))
        expect(column === ownerView(chips)).toBe(false)
        expect(ownerView(column) === ownerView(chips)).toBe(true)
        // Both markers and the words share the column; the chips never sit between the markers.
        expect(ownerView(byNativeId(tree, 'social_text_p_t_false__text_start')) === column).toBe(true)
        expect(column.findAllByType('LeftTagsAndIcons').length).toBe(0)
        expect(flat(column)).toMatchObject({ flexWrap: 'wrap', flexGrow: 1, flexShrink: 1, width: 0 })
        // AT-3217 follow-up — never `flexBasis`: the app template's `* { flex-basis: auto !important }`
        // overrides it, the column became as wide as the whole one-line title, and wrapped below
        // the (for an ordinary task EMPTY, one-line-tall) chip block. `width` survives the reset.
        expect(flat(column).flexBasis).toBeUndefined()
        // A floor: with less room the column drops below the chips instead of becoming a sliver.
        expect(flat(column).minWidth).toBeGreaterThan(0)
        expect(flat(ownerView(chips))).toMatchObject({ flexWrap: 'wrap', alignItems: 'flex-start' })
    })

    it('starts an ordinary title (no leading chips) beside the empty chip block, not below it', () => {
        // The chip block is still one line tall (it centres real chips on the first line), so the
        // words column must share that line: a zero base width it grows from, and no own line.
        const tree = render({ hangingIndentLineHeight: 30, leftCustomElement: null })
        const column = ownerView(byNativeId(tree, 'social_text_p_t_false'))
        const style = flat(column)
        expect(style.width).toBe(0)
        expect(style.flexGrow).toBe(1)
        expect(style.minWidth).toBeLessThanOrEqual(120)
    })

    it('keeps the badge spacer last in the words column', () => {
        const tree = render({ hangingIndentLineHeight: 30, trailingSpacerWidth: 120, trailingSpacerHeight: 30 })
        const column = ownerView(byNativeId(tree, 'social_text_p_t_false'))
        const views = column.findAll(node => node.type === View && ownerView(node) === column)
        expect(views[views.length - 1].props.dataSet?.titleBadgeSpacer).toBe('true')
    })

    it('lets the reminder chip flow with the words, ahead of the start marker', () => {
        const reminder = <View testID="reminder" />
        const tree = render({ hangingIndentLineHeight: 30, inlineLeadingElement: reminder })
        const column = ownerView(byNativeId(tree, 'social_text_p_t_false'))
        const reminderNode = tree.root.find(node => node.type === View && node.props.testID === 'reminder')

        expect(column.findAll(node => node === reminderNode).length).toBe(1)
        const order = hostViews(tree).filter(
            node => node === reminderNode || node.props.nativeID === 'social_text_p_t_false__text_start'
        )
        expect(order[0] === reminderNode).toBe(true)
        // Its wrapper is one title line tall so it stays centred even alone on the first line.
        expect(flat(ownerView(reminderNode))).toMatchObject({ minHeight: 30, alignItems: 'center' })
    })
})
