import { clampFlatTitle, subscribeToFontsLoaded } from './flatTitle'

const ID = 'social_text_p_t'
const WIDTH = 200

/** `items`: [line, right edge, height]. The words sit in lines of 20px, as in the browser. */
const buildTitle = items => {
    const root = document.createElement('div')
    const row = document.createElement('div')
    row.getBoundingClientRect = () => ({ left: 0, right: WIDTH, top: 0, bottom: 100, width: WIDTH, height: 100 })
    const nodes = items.map(([line, right, height = 20]) => {
        const node = document.createElement('span')
        const top = line * 20 + (20 - height) / 2
        node.getBoundingClientRect = () =>
            node.style.display === 'none'
                ? { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }
                : { left: right - 30, right, top, bottom: top + height, width: 30, height }
        row.appendChild(node)
        return node
    })
    const marker = document.createElement('span')
    marker.id = ID
    row.appendChild(marker)
    root.appendChild(row)
    return { root, nodes }
}
const shown = nodes => nodes.map(node => node.style.display !== 'none')
const cutAt = nodes => nodes.findIndex(node => node.dataset.titleCut)

describe('clampFlatTitle (AT-3448)', () => {
    it('leaves a title alone that fits', () => {
        const { root, nodes } = buildTitle([
            [0, 50],
            [0, 190],
            [1, 60],
        ])
        expect(clampFlatTitle({ root, elementId: ID, maxLines: 2 })).toBe(false)
        expect(shown(nodes)).toEqual([true, true, true])
        expect(cutAt(nodes)).toBe(-1)
    })

    it('hides what follows the last line and the word the ellipsis needs the room of', () => {
        const { root, nodes } = buildTitle([
            [0, 50],
            [1, 100],
            [1, 195],
            [2, 60],
        ])
        expect(clampFlatTitle({ root, elementId: ID, maxLines: 2 })).toBe(true)
        expect(shown(nodes)).toEqual([true, true, false, false])
        expect(cutAt(nodes)).toBe(1)
    })

    it('keeps a single long word that fills the last line', () => {
        const { root, nodes } = buildTitle([
            [0, 200],
            [1, 60],
        ])
        clampFlatTitle({ root, elementId: ID, maxLines: 1 })
        expect(shown(nodes)).toEqual([true, false])
        expect(cutAt(nodes)).toBe(0)
    })

    it('counts a taller chip to the line it is on', () => {
        const { root, nodes } = buildTitle([
            [0, 50],
            [0, 120, 24],
            [0, 150],
        ])
        expect(clampFlatTitle({ root, elementId: ID, maxLines: 1 })).toBe(false)
        expect(shown(nodes)).toEqual([true, true, true])
    })

    it('undoes the previous cut first, so more room shows more words', () => {
        const { root, nodes } = buildTitle([
            [0, 50],
            [1, 100],
            [2, 60],
        ])
        clampFlatTitle({ root, elementId: ID, maxLines: 1 })
        expect(shown(nodes)).toEqual([true, false, false])
        expect(clampFlatTitle({ root, elementId: ID, maxLines: 3 })).toBe(false)
        expect(shown(nodes)).toEqual([true, true, true])
        expect(cutAt(nodes)).toBe(-1)
    })
})

it('listens for fonts and stops listening', () => {
    const original = Object.getOwnPropertyDescriptor(document, 'fonts')
    const fonts = new EventTarget()
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
    const callback = jest.fn()
    const unsubscribe = subscribeToFontsLoaded(callback)
    fonts.dispatchEvent(new Event('loadingdone'))
    unsubscribe()
    fonts.dispatchEvent(new Event('loadingdone'))
    expect(callback).toHaveBeenCalledTimes(1)
    if (original) Object.defineProperty(document, 'fonts', original)
    else delete document.fonts
})
