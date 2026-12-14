import { listenForTouchFloatDismiss } from './touchFloatDismiss'

// jsdom has no PointerEvent: a plain event carries the pointer type the handlers read.
const pointerDown = (target, pointerType) => {
    const event = new Event('pointerdown', { bubbles: true })
    Object.defineProperty(event, 'pointerType', { value: pointerType })
    target.dispatchEvent(event)
}

describe('listenForTouchFloatDismiss', () => {
    let sidebar
    let item
    let content
    let close
    let stop

    beforeEach(() => {
        jest.useFakeTimers()
        document.body.innerHTML =
            '<div id="app-sidebar"><button id="item">Anna</button></div><main id="content"></main>'
        sidebar = document.getElementById('app-sidebar')
        item = document.getElementById('item')
        content = document.getElementById('content')
        close = jest.fn()
        stop = listenForTouchFloatDismiss(() => sidebar, close)
        window.history.replaceState(null, '', '/projects/tasks/open')
    })

    afterEach(() => {
        stop()
        jest.useRealTimers()
    })

    it('closes on a touch outside the sidebar', () => {
        pointerDown(content, 'touch')
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('leaves mouse hover alone: the mouse sends its own mouseleave', () => {
        pointerDown(content, 'mouse')
        expect(close).not.toHaveBeenCalled()
    })

    it('closes after a touch pick inside that navigates, such as entering the assistant', () => {
        pointerDown(item, 'touch')
        item.click()
        window.history.pushState(null, '', '/projects/tasks/open?assistant=1')
        jest.runAllTimers()
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('stays open after a touch inside that does not navigate (folding a project, a menu)', () => {
        pointerDown(item, 'touch')
        item.click()
        jest.runAllTimers()
        expect(close).not.toHaveBeenCalled()
    })

    // Karsten (2026-12-14): after All projects or the assistant button the sidebar stayed open, unlike
    // after a project, because that pick need not change the URL.
    it('closes after a marked pick even when the URL does not change (All projects, the assistant)', () => {
        sidebar.innerHTML = '<div data-sidebar-pick="true"><span id="pick">All projects</span></div>'
        const pick = document.getElementById('pick')
        pointerDown(pick, 'touch')
        pick.click()
        jest.runAllTimers()
        expect(close).toHaveBeenCalledTimes(1)
    })

    // Closing first collapsed the sidebar and dropped the tapped label, so the row's press never ran:
    // the sidebar closed, but the assistant or All projects did not open (iPhone Duo, 2026-12-14).
    it('lets the marked pick handle its press before it closes', () => {
        sidebar.innerHTML = '<div data-sidebar-pick="true"><span id="pick">All projects</span></div>'
        const pick = document.getElementById('pick')
        const closedAtPress = []
        sidebar.addEventListener('click', () => closedAtPress.push(close.mock.calls.length))
        pointerDown(pick, 'touch')
        pick.click()
        expect(closedAtPress).toEqual([0])
        jest.runAllTimers()
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('closes after a marked pick whose press redraws the sidebar (between the assistant and the app)', () => {
        sidebar.innerHTML = '<div data-sidebar-pick="true"><span id="pick">Anna</span></div>'
        const pick = document.getElementById('pick')
        pointerDown(pick, 'touch')
        pick.click()
        stop()
        expect(close).toHaveBeenCalledTimes(1)
        jest.runAllTimers()
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('closes when the sidebar is redrawn while a pick inside is still being checked', () => {
        pointerDown(item, 'touch')
        item.click()
        stop()
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('stops listening once the float has ended', () => {
        stop()
        pointerDown(content, 'touch')
        expect(close).not.toHaveBeenCalled()
    })
})
