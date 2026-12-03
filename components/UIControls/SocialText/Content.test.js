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
