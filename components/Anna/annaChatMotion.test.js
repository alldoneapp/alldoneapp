import { act, renderHook } from '@testing-library/react'
import useAnnaStreamingText from './useAnnaStreamingText'
import useAnnaChatScroll from './useAnnaChatScroll'

let mockReducedMotion = false
jest.mock('../UIComponents/Ghosts/ghostAnimation', () => ({ useReducedMotion: () => mockReducedMotion }))
let frames, time, nextId, resize, disconnect
const advance = (count = 1) => {
    for (let i = 0; i < count; i++) {
        act(() => {
            time += 16
            const pending = [...frames.values()]
            frames.clear()
            pending.forEach(callback => callback(time))
        })
    }
}
beforeEach(() => {
    frames = new Map()
    time = 0
    nextId = 0
    mockReducedMotion = false
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
        frames.set(++nextId, callback)
        return nextId
    })
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => frames.delete(id))
    disconnect = jest.fn()
    global.ResizeObserver = class {
        constructor(callback) {
            resize = callback
        }
        observe() {}
        disconnect = disconnect
    }
})
afterEach(() => {
    jest.restoreAllMocks()
    delete global.ResizeObserver
})

it('shows history immediately, paces appended snapshots and catches up to long responses within 180ms', () => {
    const { result, rerender } = renderHook(({ text }) => useAnnaStreamingText(text, true), {
        initialProps: { text: 'Existing history' },
    })
    expect(result.current).toBe('Existing history')
    const text = 'Existing history' + ' long answer'.repeat(500)
    rerender({ text })
    expect(result.current).toBe('Existing history')
    advance(2)
    expect(result.current.length).toBeGreaterThan(16)
    expect(result.current.length).toBeLessThan(text.length)
    rerender({ text: text + ' final words' })
    advance(12)
    expect(result.current).toBe(text + ' final words')
    expect(frames.size).toBe(0)
})

it('handles replacement, completion, reduced motion and cancellation without stale text or pending frames', () => {
    const { result, rerender, unmount } = renderHook(
        ({ text, enabled, reduced }) => useAnnaStreamingText(text, enabled, reduced),
        { initialProps: { text: '', enabled: true, reduced: false } }
    )
    rerender({ text: 'An answer with emoji 🧠 and text', enabled: true })
    advance(3)
    expect(result.current).not.toBe('An answer with emoji 🧠 and text')
    expect(/[\uD800-\uDBFF]$/.test(result.current)).toBe(false)
    rerender({ text: 'Replacement', enabled: true })
    expect(result.current).toBe('Replacement')
    rerender({ text: 'Replacement complete', enabled: false })
    expect(result.current).toBe('Replacement complete')
    rerender({ text: 'Replacement complete and more', enabled: true, reduced: true })
    expect(result.current).toBe('Replacement complete and more')
    expect(frames.size).toBe(0)
    rerender({ text: 'Replacement complete and more again', enabled: true, reduced: false })
    expect(frames.size).toBe(1)
    unmount()
    expect(frames.size).toBe(0)
})

function scroller() {
    const element = document.createElement('div')
    document.body.append(element)
    let height = 1000,
        viewport = 400,
        top = 0
    Object.defineProperties(element, {
        scrollHeight: { get: () => height },
        clientHeight: { get: () => viewport },
        scrollTop: {
            configurable: true,
            get: () => top,
            set: value => {
                top = Math.max(0, Math.min(height - viewport, value))
            },
        },
    })
    return {
        element,
        grow: value => {
            height = value
        },
        viewport: value => {
            viewport = value
        },
    }
}

it('follows late content and viewport resizing with one animation, without treating its own frames as user scrolling', () => {
    const node = scroller()
    const scroll = { current: node.element },
        content = { current: node.element }
    const { result, unmount } = renderHook(() => useAnnaChatScroll(scroll, content, true))
    expect(node.element.scrollTop).toBe(600)
    node.grow(1600)
    act(() => {
        resize()
        resize()
        result.current.update()
    })
    expect(frames.size).toBe(1)
    advance()
    expect(node.element.scrollTop).toBeGreaterThan(600)
    expect(node.element.scrollTop).toBeLessThan(1200)
    act(() => result.current.onScroll())
    expect(result.current.follow.current).toBe(true)
    node.grow(1800)
    advance(40)
    expect(node.element.scrollTop).toBeCloseTo(1400, 0)
    node.viewport(250)
    act(() => resize())
    advance(40)
    expect(node.element.scrollTop).toBeCloseTo(1550, 0)
    unmount()
    expect(disconnect).toHaveBeenCalled()
    expect(frames.size).toBe(0)
    node.element.remove()
})

it.each(['wheel', 'touch', 'keyboard', 'scrollbar'])(
    'hands control to the reader via %s, keeps their position on growth and can resume',
    method => {
        const node = scroller()
        const { result, unmount } = renderHook(() =>
            useAnnaChatScroll({ current: node.element }, { current: node.element }, true)
        )
        node.grow(1700)
        act(() => result.current.update())
        advance(2)
        act(() => {
            if (method === 'wheel') result.current.onWheel({ deltaY: -10 })
            if (method === 'touch') {
                result.current.onTouchStart({ touches: [{ clientY: 100 }] })
                result.current.onTouchMove({ touches: [{ clientY: 110 }] })
            }
            if (method === 'keyboard') result.current.onKeyDown({ key: 'PageUp' })
            if (method === 'scrollbar') {
                node.element.scrollTop -= 20
                result.current.onScroll()
            }
        })
        const position = node.element.scrollTop
        node.grow(2200)
        act(() => resize())
        advance(20)
        expect(node.element.scrollTop).toBe(position)
        expect(result.current.follow.current).toBe(false)
        act(() => result.current.latest())
        advance(40)
        expect(node.element.scrollTop).toBeCloseTo(1800, 0)
        // Returning to the bottom manually also re-arms the follow.
        act(() => {
            result.current.stop()
            node.element.scrollTop = 1800
            result.current.onScroll()
        })
        expect(result.current.follow.current).toBe(true)
        unmount()
        node.element.remove()
    }
)

// AT-3391: on iOS a tap on "Latest messages" does not end the log's momentum, and setting scrollTop does
// not either. Its positions keep coming in between our frames, moving up, without any touch event.
describe('a requested jump to the latest messages while the log still coasts (AT-3391)', () => {
    const setup = () => {
        const node = scroller()
        node.grow(3000)
        const hook = renderHook(() => useAnnaChatScroll({ current: node.element }, { current: node.element }, true))
        const { current: motion } = hook.result
        act(() => {
            motion.stop()
            node.element.scrollTop = 1000
            motion.onScroll()
        })
        const coast = position =>
            act(() => {
                node.element.scrollTop = position
                motion.onScroll()
            })
        return { ...hook, node, motion, coast }
    }

    it.each([
        ['from where the jump has got to', false, false],
        ['along its own path', true, false],
        ['from where the jump has got to, with reduced motion', false, true],
        ['along its own path, with reduced motion', true, true],
    ])('ends at the newest message when the momentum goes on %s', (_, ownPath, reduced) => {
        mockReducedMotion = reduced
        const { node, motion, coast, unmount } = setup()
        act(() => motion.latest())
        let path = 1000
        for (let speed = 24; speed > 0.5; speed *= 0.95) {
            path -= speed
            coast(ownPath ? path : node.element.scrollTop - speed)
            expect(motion.follow.current).toBe(true)
            advance()
        }
        advance(60)
        expect(node.element.scrollTop).toBe(2600)
        // It comes to rest: no loop is left running, and new messages are followed as usual.
        expect(frames.size).toBe(0)
        node.grow(3300)
        act(() => resize())
        advance(60)
        expect(node.element.scrollTop).toBe(2900)
        expect(frames.size).toBe(0)
        unmount()
        node.element.remove()
    })

    it('follows the end through a closing keyboard and late content', () => {
        const { node, motion, coast, unmount } = setup()
        node.viewport(200)
        act(() => motion.latest())
        advance(2)
        coast(node.element.scrollTop - 10)
        node.viewport(536)
        act(() => resize())
        advance(3)
        node.grow(3400)
        act(() => motion.update({ immediate: true }))
        coast(node.element.scrollTop - 10)
        advance(60)
        expect(node.element.scrollTop).toBe(3400 - 536)
        expect(frames.size).toBe(0)
        unmount()
        node.element.remove()
    })

    it('comes to rest at an end between two whole pixels', () => {
        // scrollHeight and clientHeight are rounded, so the real end can lie short of their difference.
        const { node, motion, unmount } = setup()
        let top = 1000
        Object.defineProperty(node.element, 'scrollTop', {
            configurable: true,
            get: () => top,
            set: value => (top = Math.min(2599.3, value)),
        })
        act(() => motion.latest())
        advance(60)
        expect(top).toBe(2599.3)
        expect(frames.size).toBe(0)
        unmount()
        node.element.remove()
    })

    it.each(['wheel', 'touch', 'keyboard', 'scrollbar'])('still hands over to the reader via %s', method => {
        const { node, motion, coast, unmount } = setup()
        act(() => motion.latest())
        advance(3)
        act(() => {
            if (method === 'wheel') motion.onWheel({ deltaY: -10 })
            if (method === 'touch') {
                motion.onTouchStart({ touches: [{ clientY: 100 }] })
                motion.onTouchMove({ touches: [{ clientY: 110 }] })
            }
            if (method === 'keyboard') motion.onKeyDown({ key: 'PageUp' })
            if (method === 'scrollbar') motion.onMouseDown()
        })
        coast(node.element.scrollTop - 20)
        const position = node.element.scrollTop
        expect(position).toBeLessThan(2000)
        advance(60)
        expect(node.element.scrollTop).toBe(position)
        expect(motion.follow.current).toBe(false)
        unmount()
        node.element.remove()
    })

    // With AT-3389: the tap closes the keyboard, whose clamp arrives as a scroll event in a taller viewport
    // while the momentum goes on. Neither ends the jump, and afterwards the reader can leave the end again.
    it('survives the clamp of a closing keyboard together with the momentum', () => {
        const { node, motion, coast, unmount } = setup()
        node.viewport(200)
        act(() => motion.onScroll())
        act(() => motion.latest())
        advance(3)
        node.viewport(536)
        node.grow(3024)
        coast(node.element.scrollTop - 30)
        expect(motion.follow.current).toBe(true)
        act(() => resize())
        coast(node.element.scrollTop - 20)
        advance(60)
        expect(node.element.scrollTop).toBe(3024 - 536)
        expect(frames.size).toBe(0)
        act(() => motion.onScroll())
        coast(node.element.scrollTop - 60)
        expect(motion.follow.current).toBe(false)
        unmount()
        node.element.remove()
    })
})

// AT-3389: closing the keyboard grows the viewport, which clamps scrollTop upwards, and gives the log its
// full bottom padding back before the scroll event arrives.
it.each([true, false])('a closing keyboard is not a reader scrolling up (at the end: %s)', atEnd => {
    const node = scroller()
    const { result, unmount } = renderHook(() =>
        useAnnaChatScroll({ current: node.element }, { current: node.element }, true)
    )
    node.viewport(100)
    act(() => resize())
    advance(40)
    act(() => result.current.onScroll())
    expect(node.element.scrollTop).toBe(900)
    if (!atEnd)
        act(() => {
            result.current.onWheel({ deltaY: -10 })
            node.element.scrollTop = 580
            result.current.onScroll()
        })
    node.viewport(400)
    node.element.scrollTop = Math.min(node.element.scrollTop, 600)
    node.grow(1024)
    act(() => {
        result.current.onScroll()
        resize()
    })
    advance(40)
    expect(result.current.follow.current).toBe(atEnd)
    expect(node.element.scrollTop).toBe(atEnd ? 624 : 580)
    // The next scroll event in the same viewport is the reader's again.
    act(() => {
        result.current.onScroll()
        node.element.scrollTop -= 60
        result.current.onScroll()
    })
    expect(result.current.follow.current).toBe(false)
    unmount()
    node.element.remove()
})

it('snaps on each activation, cancels old motion and smoothly follows later content', () => {
    const node = scroller()
    const scroll = { current: node.element },
        content = { current: node.element }
    const { result, rerender, unmount } = renderHook(({ visible }) => useAnnaChatScroll(scroll, content, visible), {
        initialProps: { visible: true },
    })
    node.grow(1600)
    act(() => result.current.update())
    expect(frames.size).toBe(1)
    act(() => result.current.activate())
    expect(frames.size).toBe(0)
    expect(node.element.scrollTop).toBe(1200)
    for (let cycle = 0; cycle < 3; cycle++) {
        act(() => {
            result.current.stop()
            node.element.scrollTop = 100
        })
        rerender({ visible: false })
        node.viewport(0)
        act(() => result.current.onScroll())
        expect(result.current.follow.current).toBe(false)
        rerender({ visible: true })
        act(() => result.current.activate())
        node.viewport(400)
        act(() => resize())
        expect(node.element.scrollTop).toBe(node.element.scrollHeight - 400)
        expect(frames.size).toBe(0)
        node.grow(node.element.scrollHeight + 300)
        act(() => resize())
        advance()
        expect(node.element.scrollTop).toBeLessThan(node.element.scrollHeight - 400)
        advance(40)
        expect(node.element.scrollTop).toBeCloseTo(node.element.scrollHeight - 400, 0)
    }
    unmount()
    node.element.remove()
})

it('respects a live reduced-motion change and does not animate a hidden mobile pane', () => {
    const node = scroller()
    const scroll = { current: node.element },
        content = { current: node.element }
    const { result, rerender, unmount } = renderHook(({ visible }) => useAnnaChatScroll(scroll, content, visible), {
        initialProps: { visible: true },
    })
    node.grow(1600)
    act(() => result.current.update())
    expect(frames.size).toBe(1)
    mockReducedMotion = true
    rerender({ visible: true })
    expect(node.element.scrollTop).toBe(1200)
    expect(frames.size).toBe(0)
    rerender({ visible: false })
    node.grow(2000)
    act(() => resize())
    expect(node.element.scrollTop).toBe(1200)
    rerender({ visible: true })
    expect(node.element.scrollTop).toBe(1600)
    unmount()
    node.element.remove()
})
