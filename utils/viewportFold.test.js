import { getViewportFold } from './viewportFold'

const setWindow = ({ width, height, coarse = true, segments }) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
    window.matchMedia = jest.fn(query => ({ matches: coarse && query === '(pointer: coarse)' }))
    if (segments === undefined) delete window.viewport
    else window.viewport = { segments }
}

describe('getViewportFold', () => {
    afterEach(() => {
        delete window.viewport
        delete window.matchMedia
    })

    it('finds the iPhone Duo inner display in landscape by its size, in the shell and in Safari', () => {
        setWindow({ width: 951, height: 669 })
        expect(getViewportFold()).toEqual({ x: 475.5 })
        setWindow({ width: 951, height: 590 })
        expect(getViewportFold()).toEqual({ x: 475.5 })
    })

    it('leaves the outer display, portrait and a desktop window of the same width alone', () => {
        setWindow({ width: 466, height: 678 })
        expect(getViewportFold()).toBeNull()
        setWindow({ width: 669, height: 951 })
        expect(getViewportFold()).toBeNull()
        setWindow({ width: 951, height: 669, coarse: false })
        expect(getViewportFold()).toBeNull()
    })

    it('follows the Viewport Segments API where the browser offers it', () => {
        setWindow({
            width: 1200,
            height: 800,
            coarse: false,
            segments: [
                { x: 610, y: 0, width: 590, height: 800 },
                { x: 0, y: 0, width: 590, height: 800 },
            ],
        })
        expect(getViewportFold()).toEqual({ x: 600 })
    })

    it('ignores a fold between halves stacked on top of each other, and an unfolded screen', () => {
        setWindow({
            width: 951,
            height: 669,
            segments: [
                { x: 0, y: 0, width: 951, height: 330 },
                { x: 0, y: 339, width: 951, height: 330 },
            ],
        })
        expect(getViewportFold()).toBeNull()
        setWindow({ width: 951, height: 669, segments: [{ x: 0, y: 0, width: 951, height: 669 }] })
        expect(getViewportFold()).toBeNull()
    })
})
