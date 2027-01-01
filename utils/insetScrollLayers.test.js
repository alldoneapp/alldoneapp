/** @jest-environment jsdom */

import { LAYER_ATTRIBUTE, THROUGH_ATTRIBUTE, createInsetScrollLayers, getScrollerAttribute } from './insetScrollLayers'

// jsdom has no layout: every element gets its box from `box`, and the scroller grows under the inset the
// way the rules in index.html make it.
const SCROLLER_ATTRIBUTE = getScrollerAttribute('right')
const INSETS = { top: 0, right: 84, bottom: 0, left: 0 }
const EDGE = 382
const BLUE = 'rgb(214, 235, 255)'
const ORANGE = 'rgb(250, 229, 204)'
const WHITE = 'rgb(255, 255, 255)'

const box = (element, { left = 0, right = EDGE, top, bottom }) => {
    element.getBoundingClientRect = () => {
        const isGrown = element.hasAttribute(SCROLLER_ATTRIBUTE) && !element.dataset.stubborn
        const end = isGrown ? right + INSETS.right : right
        return { left, right: end, top, bottom, width: end - left, height: bottom - top }
    }
    return element
}

const add = (parent, rect, style = '') => {
    const element = document.createElement('div')
    element.style.cssText = style
    parent.appendChild(element)
    return box(element, rect)
}

const buildPage = ({ rows = true, stubborn = false } = {}) => {
    document.body.innerHTML = ''
    const pane = add(document.body, { top: 0, bottom: 678 }, `background-color:${WHITE}`)
    const clip = add(pane, { top: 0, bottom: 678 }, 'overflow-x:hidden;overflow-y:hidden')
    const scroller = add(clip, { top: 0, bottom: 678 }, 'overflow-x:hidden;overflow-y:auto')
    if (stubborn) scroller.dataset.stubborn = 'true'
    const content = add(scroller, { top: -100, bottom: 1100 }, 'position:relative')
    if (rows) {
        // The section starts at 0; its strip sticks to the top of the list, 100px into the content.
        const section = add(content, { top: -60, bottom: 900 })
        add(section, { top: 0, bottom: 44 }, `position:sticky;top:0;background-color:${BLUE}`)
        const list = add(section, { left: 16, right: EDGE - 16, top: -16, bottom: 900 })
        add(list, { top: 200, bottom: 250 }, `background-color:${ORANGE}`)
        // Far below the screen, where no hit test reaches.
        add(list, { top: 800, bottom: 850 }, `background-color:${ORANGE}`)
        // Does not reach the edge; is invisible; is cut off by a folded group.
        add(list, { right: 300, top: 300, bottom: 350 }, 'background-color:rgb(1, 1, 1)')
        add(list, { top: 400, bottom: 450 }, 'background-color:rgb(2, 2, 2);opacity:0')
        const folded = add(list, { top: 500, bottom: 500.5 }, 'overflow-x:hidden;overflow-y:hidden')
        add(folded, { top: 500, bottom: 600 }, 'background-color:rgb(3, 3, 3)')
    }
    document.elementsFromPoint = () => [content, scroller, clip, pane, document.body]
    return { pane, clip, scroller, content }
}

const layerOf = content => content.querySelector(`[${LAYER_ATTRIBUTE}]`)
const describeBand = element => [element.style.top, element.style.height, element.style.backgroundColor]

describe('insetScrollLayers', () => {
    let layers
    beforeEach(() => {
        window.innerWidth = 466
        window.innerHeight = 678
        window.CSS = { supports: () => true }
        layers = createInsetScrollLayers()
    })
    afterEach(() => {
        layers.clear()
        delete document.elementsFromPoint
        delete window.CSS
    })

    it('puts the colours of the whole list into its content, also those below the screen', () => {
        const { scroller, content, clip } = buildPage()
        const { live, fixed } = layers.sync(INSETS)

        expect([...live.right]).toEqual([scroller])
        expect(live.left.size + fixed.size).toBe(0)
        expect(scroller.hasAttribute(SCROLLER_ATTRIBUTE)).toBe(true)
        expect(clip.hasAttribute(THROUGH_ATTRIBUTE)).toBe(true)
        expect(document.documentElement.hasAttribute('data-inset-live')).toBe(true)

        const layer = layerOf(content)
        expect(layer.style.backgroundColor).toBe(WHITE)
        const [first, second, track] = layer.children
        expect(layer.children).toHaveLength(3)
        expect(describeBand(first)).toEqual(['300px', '50px', ORANGE])
        expect(describeBand(second)).toEqual(['900px', '50px', ORANGE])

        // The strip's colour sticks like the strip: from the section's start to its end.
        expect([track.style.top, track.style.height]).toEqual(['40px', '960px'])
        const strip = track.firstElementChild
        expect([strip.style.position, strip.style.top, strip.style.height]).toEqual(['sticky', '0px', '44px'])
        expect(describeBand(strip.firstElementChild)).toEqual(['0px', '44px', BLUE])
    })

    it('continues a colour of the content itself', () => {
        const { content } = buildPage({ rows: false })
        content.style.backgroundColor = BLUE
        layers.sync(INSETS)
        expect([...layerOf(content).children].map(describeBand)).toEqual([['0px', '1200px', BLUE]])
    })

    it('draws nothing again while the page stays the same', () => {
        const { content } = buildPage()
        layers.sync(INSETS)
        const [first] = layerOf(content).children
        layers.sync(INSETS)
        expect(content.querySelectorAll(`[${LAYER_ATTRIBUTE}]`)).toHaveLength(1)
        expect(layerOf(content).children[0]).toBe(first)
    })

    it('redraws the colours of a changed list without a hit test (AT-3457)', () => {
        const { content } = buildPage()
        layers.sync(INSETS)
        document.elementsFromPoint = jest.fn(() => [])
        add(content, { top: 1000, bottom: 1050 }, `background-color:${BLUE}`)
        expect(layers.redraw()).toBe(true)
        expect([...layerOf(content).children].map(describeBand)).toContainEqual(['1100px', '50px', BLUE])
        expect(document.elementsFromPoint).not.toHaveBeenCalled()
    })

    it('asks for a full sync when a list has lost its colours or its layer (AT-3457)', () => {
        const { content } = buildPage()
        layers.sync(INSETS)
        layerOf(content).remove()
        expect(layers.redraw()).toBe(false)
        layers.sync(INSETS)
        expect(layers.redraw()).toBe(true)
        ;[...content.children].filter(child => child !== layerOf(content)).forEach(child => child.remove())
        expect(layers.redraw()).toBe(false)
    })

    it('knows what lies inside a list that carries its colours', () => {
        const { content, scroller } = buildPage()
        expect(layers.isInLiveList(content.firstElementChild)).toBe(false)
        layers.sync(INSETS)
        expect(layers.isInLiveList(content.firstElementChild)).toBe(true)
        expect(layers.isInLiveList(content)).toBe(false)
        expect(layers.isInLiveList(scroller)).toBe(false)
    })

    it('lets only the outermost of several boxes of one height clip', () => {
        const { clip, scroller } = buildPage()
        const inner = add(clip, { top: 0, bottom: 678 }, 'overflow-x:hidden;overflow-y:hidden')
        inner.appendChild(scroller)
        layers.sync(INSETS)
        expect([clip, inner].map(element => element.getAttribute(THROUGH_ATTRIBUTE))).toEqual(['clip', 'open'])
    })

    const expectUntouched = ({ scroller, content, clip }) => {
        expect(scroller.hasAttribute(SCROLLER_ATTRIBUTE)).toBe(false)
        expect(clip.hasAttribute(THROUGH_ATTRIBUTE)).toBe(false)
        expect(layerOf(content)).toBe(null)
        expect(document.documentElement.hasAttribute('data-inset-live')).toBe(false)
    }

    // Its colours stay on the fixed strips, which then have to follow it.
    const expectFixed = ({ scroller }) => {
        const { live, fixed } = layers.sync(INSETS)
        expect(live.right.size).toBe(0)
        expect([...fixed]).toEqual([scroller])
    }

    it('leaves a list without colours at the edge as it is', () => {
        const page = buildPage({ rows: false })
        const { live, fixed } = layers.sync(INSETS)
        expect(live.right.size + fixed.size).toBe(0)
        expectUntouched(page)
    })

    it('takes everything back when the list cannot grow under the inset, and does not try again', () => {
        const page = buildPage({ stubborn: true })
        expectFixed(page)
        expectUntouched(page)
        const setAttribute = jest.spyOn(page.scroller, 'setAttribute')
        expectFixed(page)
        expect(setAttribute).not.toHaveBeenCalled()
    })

    it.each([
        ['a sideways scroller around it', { overflowX: 'auto' }],
        ['a box that ends elsewhere', { right: 200 }],
    ])('stays out of %s', (_, { overflowX, right }) => {
        const page = buildPage()
        if (overflowX) page.clip.style.overflowX = overflowX
        if (right) box(page.clip, { right, top: 0, bottom: 678 })
        expectFixed(page)
        expectUntouched(page)
    })

    it('needs overflow: clip', () => {
        window.CSS = { supports: () => false }
        const page = buildPage()
        expectFixed(page)
        expectUntouched(page)
    })

    it('cleans up when the inset goes away', () => {
        const page = buildPage()
        layers.sync(INSETS)
        layers.sync({ ...INSETS, right: 0 })
        expectUntouched(page)
    })
})
