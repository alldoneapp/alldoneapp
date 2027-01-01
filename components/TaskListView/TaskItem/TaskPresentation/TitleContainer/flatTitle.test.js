import { clampFlatTitles, cutFlatTitleAfterRender, cutFlatTitleInNextFrame, subscribeToFontsLoaded } from './flatTitle'

const clampFlatTitle = title => clampFlatTitles([title])[0]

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

describe('clampFlatTitles (AT-3448)', () => {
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

// AT-3457: a read after a write makes the browser lay out the whole page again. With one read and one write
// per title, every render of a list of 120 tasks did that about 100 times.
describe('costs one layout for the whole list (AT-3457)', () => {
    const LONG = [
        [0, 50],
        [1, 100],
        [2, 60],
    ]
    const watch = titles => {
        const log = []
        titles.forEach(({ nodes }) =>
            nodes.forEach(node => {
                const read = node.getBoundingClientRect
                node.getBoundingClientRect = () => {
                    log.push('read')
                    return read()
                }
                const { style } = node
                Object.defineProperty(node, 'style', {
                    get: () => ({
                        get display() {
                            return style.display
                        },
                        set display(value) {
                            log.push('write')
                            style.display = value
                        },
                    }),
                })
            })
        )
        return log
    }
    const blocks = log => log.filter((entry, index) => entry !== log[index - 1])
    const request = ({ root }, maxLines = 2) => ({ root, elementId: ID, maxLines })
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve))

    it('undoes, reads and writes all titles in three blocks', () => {
        const titles = [buildTitle(LONG), buildTitle(LONG), buildTitle(LONG)]
        clampFlatTitles(titles.map(title => request(title)))
        const log = watch(titles)
        expect(clampFlatTitles(titles.map(title => request(title)))).toEqual([true, true, true])
        expect(blocks(log)).toEqual(['write', 'read', 'write'])
    })

    it('collects the rows of one commit and cuts them before the next task', async () => {
        const titles = [buildTitle(LONG), buildTitle(LONG)]
        const log = watch(titles)
        titles.forEach(title => cutFlatTitleAfterRender(request(title)))
        expect(log).toEqual([])
        await Promise.resolve()
        expect(blocks(log)).toEqual(['read', 'write'])
        titles.forEach(({ nodes }) => expect(shown(nodes)).toEqual([true, true, false]))
    })

    it('measures nothing when a render left the title as it was', async () => {
        const title = buildTitle(LONG)
        cutFlatTitleAfterRender(request(title))
        await Promise.resolve()
        const log = watch([title])
        cutFlatTitleAfterRender(request(title))
        await Promise.resolve()
        expect(log).toEqual([])
    })

    it('cuts again when the text, a chip or the number of lines changed', async () => {
        const title = buildTitle(LONG)
        cutFlatTitleAfterRender(request(title))
        await Promise.resolve()
        const log = watch([title])
        const cutAgain = async maxLines => {
            log.length = 0
            cutFlatTitleAfterRender(request(title, maxLines))
            await Promise.resolve()
            return log.includes('read')
        }
        title.nodes[0].textContent = 'Changed'
        expect(await cutAgain()).toBe(true)
        title.root.firstElementChild.prepend(document.createElement('i'))
        expect(await cutAgain()).toBe(true)
        expect(await cutAgain()).toBe(false)
        expect(await cutAgain(1)).toBe(true)
        expect(shown(title.nodes)).toEqual([true, false, false])
    })

    it('always measures after a layout or font change, once per frame for all rows', async () => {
        const titles = [buildTitle(LONG), buildTitle(LONG)]
        clampFlatTitles(titles.map(title => request(title)))
        const log = watch(titles)
        titles.forEach(title => cutFlatTitleInNextFrame(request(title)))
        await Promise.resolve()
        expect(log).toEqual([])
        await nextFrame()
        expect(blocks(log)).toEqual(['write', 'read', 'write'])
    })

    it('does not make a render wait for the next frame because another row does', async () => {
        const [waiting, rendered] = [buildTitle(LONG), buildTitle(LONG)]
        cutFlatTitleInNextFrame(request(waiting))
        cutFlatTitleAfterRender(request(rendered))
        await Promise.resolve()
        expect(shown(rendered.nodes)).toEqual([true, true, false])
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
