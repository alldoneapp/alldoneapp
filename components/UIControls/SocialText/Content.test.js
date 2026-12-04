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
 * AT-3217 follow-up 3 — task titles: the leading chips (VM status, calendar time, priority, Email
 * badge, reminder) flow WITH the words as the row's first items (each in a slot one title line
 * tall, see LeftTagsAndIcons.test.js). The first line starts beside them; wrapped lines start
 * directly below the first chip's left edge. (!984 put them in a block with the words in a column
 * beside it: a hanging indent under the first word, which read as a gap. Dropped for every row.)
 */
describe('Content leading chips', () => {
    const flat = node => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean))
    const row = tree => tree.root.findAllByType(View)[0]
    const rowChildren = tree => React.Children.toArray(row(tree).props.children)

    it('keeps the chips as plain siblings of the words when no line height is given (My Day, other texts)', () => {
        const tree = render({})
        const [chips] = tree.root.findAllByType('LeftTagsAndIcons')
        expect(chips.props.chipLineHeight).toBeUndefined()
        expect(rowChildren(tree)[0].type).toBe('LeftTagsAndIcons')
    })

    it('puts the chips, one line tall each, first in the SAME wrapping row as the words', () => {
        const tree = render({ leadingChipsLineHeight: 30 })
        const chips = tree.root.findAllByType('LeftTagsAndIcons')
        expect(chips).toHaveLength(1)
        expect(chips[0].props.chipLineHeight).toBe(30)

        // One row for chips, markers and words: wrapped lines start at the row's left edge, which
        // is the first chip's left edge. No words column (the old hanging indent).
        expect(chips[0].parent.parent === row(tree)).toBe(true)
        const children = rowChildren(tree)
        expect(children[0].props.children.type).toBe('LeftTagsAndIcons')
        expect(children[1].props.nativeID).toBe('social_text_p_t_false__text_start')
        expect(flat(row(tree))).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' })
        expect(tree.root.findAll(node => node.props.dataSet?.titleLeadingChips === 'true')).toHaveLength(0)
    })

    it('sizes nothing with flexBasis (the app template resets it with !important)', () => {
        const style = flat(row(render({ leadingChipsLineHeight: 30 })))
        expect(style.flexBasis).toBeUndefined()
        expect(style.minWidth).toBeUndefined()
        expect(style.width).toBeUndefined()
    })

    it('keeps the badge spacer last in the row', () => {
        const tree = render({ leadingChipsLineHeight: 30, trailingSpacerWidth: 120, trailingSpacerHeight: 30 })
        const children = rowChildren(tree)
        expect(children[children.length - 1].props.dataSet?.titleBadgeSpacer).toBe('true')
    })
})
