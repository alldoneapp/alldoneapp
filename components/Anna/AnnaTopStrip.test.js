import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import AnnaTopStrip, { getStripColumnGroups } from './AnnaTopStrip'
import { resetStatusColumnClaims } from '../TopBar/StatusColumn/useStatusColumn'
import {
    getStatusColumnBottomLimit,
    getStatusColumnButtonSize,
    STATUS_COLUMN_BUTTON_SIZE,
    STATUS_COLUMN_TOP_LANDSCAPE,
} from '../TopBar/StatusColumn/statusColumnLayout'

jest.mock('react-redux', () => ({
    connect: () => component => component,
    useDispatch: () => jest.fn(),
    useSelector: selector => selector({ loggedUser: { isAnonymous: false } }),
}))
let mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }
jest.mock('../../utils/safeAreaInsets', () => ({
    getSafeAreaInsets: () => mockInsets,
    invalidateSafeAreaInsets: jest.fn(),
}))
// The real bar portals into <body> above the inset paint; in place is enough here.
jest.mock('../TopBar/StatusColumn/StatusColumnBar', () => ({
    __esModule: true,
    default: ({ children }) => <div data-testid="status-column-bar">{children}</div>,
    StatusColumnGroup: ({ children, testID, onClickCapture }) => (
        <div data-testid={testID} onClickCapture={onClickCapture}>
            {children}
        </div>
    ),
}))
const mockAppPresses = []
jest.mock('../TopBar/TopBarMobile/MobileNotificationArea', () => props => (
    <button
        type="button"
        data-testid="column-notifications"
        data-size={props.columnButtonSize}
        onClick={() => mockAppPresses.push('search')}
    />
))
jest.mock('../TopBar/GoldArea', () => props => <div data-testid="gold" data-vertical={String(!!props.vertical)} />)
jest.mock('../TopBar/ConnectionStatusChip', () => () => null)
jest.mock('../TopBar/NotificationArea', () => () => null)
const mockSwitchPresses = []
jest.mock('./AnnaViewSwitch', () => props => (
    <button
        type="button"
        data-testid="view-switch"
        data-icons-only={String(!!props.iconsOnly)}
        onClick={() => mockSwitchPresses.push('switch')}
    />
))
const mockHomePresses = []
jest.mock('../TopBar/HomeButton', () => () => (
    <button type="button" data-testid="home-button" onClick={() => mockHomePresses.push('home')} />
))
jest.mock('../Icon', () => () => null)
const mockNavigateToHome = jest.fn()
jest.mock(
    '../../utils/navigateToHome',
    () =>
        (...args) =>
            mockNavigateToHome(...args)
)
let mockStatistics = null
jest.mock('../TopBar/TopBarStatisticArea', () => props => {
    mockStatistics = props
    return null
})

// What the statistics need with what they show: labels, the done-task count. No XP bar since AT-3068.
const neededFor = ({ compact, showTasksStatistics }) => 120 + (compact ? 0 : 200) + (showTasksStatistics ? 60 : 0)

let room = 0
let container
let root
// The strip takes a step back only when its left side changes size: a ResizeObserver stand-in.
let resizeCallbacks = []
class FakeResizeObserver {
    constructor(callback) {
        this.callback = callback
    }
    observe() {
        resizeCallbacks.push(this.callback)
    }
    disconnect() {
        resizeCallbacks = resizeCallbacks.filter(callback => callback !== this.callback)
    }
}
const resizeTo = width =>
    act(() => {
        room = width
        resizeCallbacks.forEach(callback => callback())
    })
const render = () =>
    act(() => root.render(<AnnaTopStrip layout="alldone" canSplit assistantName="Anna" onSelect={() => {}} />))

beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }
    resetStatusColumnClaims()
    resizeCallbacks = []
    global.ResizeObserver = FakeResizeObserver
    jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function () {
        return this.classList.contains('anna-strip-left') ? room : 0
    })
    jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function () {
        return this.classList.contains('anna-strip-left') ? Math.max(room, neededFor(mockStatistics)) : 0
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
    jest.restoreAllMocks()
    delete global.ResizeObserver
})

describe('the strip’s statistics when short of room', () => {
    it('shows everything where it fits, and never an XP bar (AT-3068)', () => {
        room = 600
        render()
        expect(mockStatistics).toEqual({ compact: false, showTasksStatistics: true })
        expect(mockStatistics).not.toHaveProperty('showXp')
    })

    it('drops the labels first, then the done-task count, and takes them back', () => {
        // Everything needs 380, with icons 180, without the count 120.
        room = 300
        render()
        expect(mockStatistics).toEqual({ compact: true, showTasksStatistics: true })

        resizeTo(350)
        // Not yet the 380 the labels needed: they stay away, so nothing flickers.
        expect(mockStatistics).toEqual({ compact: true, showTasksStatistics: true })

        resizeTo(150)
        expect(mockStatistics).toEqual({ compact: true, showTasksStatistics: false })

        // One size change takes back every step the side is wide enough for.
        resizeTo(1000)
        expect(mockStatistics).toEqual({ compact: false, showTasksStatistics: true })
    })

    it('never takes a step back on a mere re-render', () => {
        room = 300
        render()
        expect(mockStatistics.compact).toBe(true)
        room = 1000
        render()
        render()
        expect(mockStatistics.compact).toBe(true)
    })
})

// Where the strip spans the window, it starts with Alldone's logo, which opens All projects like the
// sidebar's, in the view the person chose; in Alldone's top bar slot the sidebar's logo is beside it.
describe('the strip’s logo', () => {
    const logo = () => container.querySelector('.anna-strip-logo')
    const renderWith = props =>
        act(() =>
            root.render(<AnnaTopStrip layout="alldone" canSplit assistantName="Anna" onSelect={() => {}} {...props} />)
        )

    it('shows only where the strip spans the window, and opens All projects', () => {
        room = 1000
        renderWith({})
        expect(logo()).toBeNull()
        renderWith({ showLogo: true })
        expect(logo().getAttribute('aria-label')).toBe('Alldone.app')
        act(() => logo().click())
        expect(mockNavigateToHome).toHaveBeenCalledTimes(1)
    })

    it('keeps the view: unlike the rest of the left side, it does not leave the chat', () => {
        room = 1000
        const onLeaveChat = jest.fn()
        renderWith({ showLogo: true, onLeaveChat })
        act(() => logo().click())
        expect(mockNavigateToHome).toHaveBeenCalled()
        expect(onLeaveChat).not.toHaveBeenCalled()
        // Anything else on the left still leaves it.
        act(() => logo().parentElement.click())
        expect(onLeaveChat).toHaveBeenCalledTimes(1)
    })
})

// AT-3121: with the "Anna on top" sidebar, Anna's button at its top switches, so the strip has no
// switch; Alldone's home button with the open-task count takes its place, as on a phone.
describe('the view switch', () => {
    it.each([
        [undefined, true],
        [true, true],
        [false, false],
    ])('with showSwitch %s shows it: %s', (showSwitch, shown) => {
        act(() =>
            root.render(
                <AnnaTopStrip
                    layout="alldone"
                    canSplit
                    assistantName="Anna"
                    onSelect={() => {}}
                    showSwitch={showSwitch}
                />
            )
        )
        expect(!!container.querySelector('[data-testid="view-switch"]')).toBe(shown)
        expect(!!container.querySelector('.anna-strip-home [data-testid="home-button"]')).toBe(!shown)
        expect(container.querySelector('.anna-strip').children).toHaveLength(3)
    })

    it('leaves the chat before the home button goes home', () => {
        mockHomePresses.length = 0
        const onLeaveChat = jest.fn(() => mockHomePresses.push('leave'))
        act(() =>
            root.render(
                <AnnaTopStrip
                    layout="chat"
                    canSplit
                    assistantName="Anna"
                    onSelect={() => {}}
                    onLeaveChat={onLeaveChat}
                    showSwitch={false}
                />
            )
        )
        act(() => container.querySelector('[data-testid="home-button"]').click())
        expect(mockHomePresses).toEqual(['leave', 'home'])
    })
})

// iPhone Duo's inner display (2026-12-14): the status bar's column on the right takes the strip's
// buttons, and the row goes, as the phone bar does on the outer display.
describe('in the status-bar column', () => {
    const setWindow = (width, height) => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
    }
    const renderStrip = props =>
        act(() =>
            root.render(<AnnaTopStrip layout="chat" canSplit assistantName="Anna" onSelect={() => {}} {...props} />)
        )
    beforeEach(() => {
        setWindow(951, 669)
        mockInsets = { top: 0, right: 84, bottom: 20, left: 0 }
        mockSwitchPresses.length = 0
        mockAppPresses.length = 0
    })

    it('drops the row and floats the switch, the notifications with ⋯ and gold', () => {
        renderStrip()
        expect(container.querySelector('.anna-strip')).toBeNull()
        const groups = [...container.querySelectorAll('[data-testid="status-column-bar"] > div')]
        expect(groups.map(group => group.dataset.testid)).toEqual([
            'status-column-navigation',
            'status-column-notifications',
            'status-column-gold',
        ])
        expect(container.querySelector('[data-testid="view-switch"]').dataset.iconsOnly).toBe('true')
        expect(container.querySelector('[data-testid="column-notifications"]').dataset.size).toBe(
            String(STATUS_COLUMN_BUTTON_SIZE)
        )
        expect(container.querySelector('[data-testid="gold"]').dataset.vertical).toBe('true')
    })

    it('leaves the chat for the app buttons, not for the switch', () => {
        const onLeaveChat = jest.fn(() => mockAppPresses.push('leave'))
        renderStrip({ onLeaveChat })
        act(() => container.querySelector('[data-testid="view-switch"]').click())
        expect(onLeaveChat).not.toHaveBeenCalled()
        act(() => container.querySelector('[data-testid="column-notifications"]').click())
        expect(mockAppPresses).toEqual(['leave', 'search'])
    })

    it('puts the home button in the switch’s place without a switch, and leaves the chat first', () => {
        mockHomePresses.length = 0
        const onLeaveChat = jest.fn(() => mockHomePresses.push('leave'))
        renderStrip({ showSwitch: false, onLeaveChat })
        expect(container.querySelector('[data-testid="view-switch"]')).toBeNull()
        act(() =>
            container.querySelector('[data-testid="status-column-navigation"] [data-testid="home-button"]').click()
        )
        expect(mockHomePresses).toEqual(['leave', 'home'])
    })

    it('keeps the row without the column', () => {
        mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }
        renderStrip()
        expect(container.querySelector('.anna-strip')).not.toBeNull()
        expect(container.querySelector('[data-testid="status-column-bar"]')).toBeNull()
    })

    it('fits the full-size buttons above the "+" on the inner display, Both included', () => {
        const size = getStatusColumnButtonSize({
            groups: getStripColumnGroups({ canSplit: true }),
            top: STATUS_COLUMN_TOP_LANDSCAPE,
            bottomLimit: getStatusColumnBottomLimit(669, 20),
        })
        expect(size).toBe(STATUS_COLUMN_BUTTON_SIZE)
    })
})
