import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { Text } from 'react-native'

import ChatUiOpenLink, { ChatUiNavigationContext, ChatUiOpenerContext, getInAppLinkHref } from './ChatUiOpenLink'

// AT-3317: a chat card's object (ObjectCard, ObjectList row, in-app Link) is a real link, so Assistant
// Mode's link interception (AnnaShell `interceptLink`, which only sees `a[href]`) opens it like every
// other Anna link, and every other chat opens it with the app's router.

const mockProcessUrl = jest.fn(() => Promise.resolve())
jest.mock('../../../../../URLSystem/URLTrigger', () => ({
    __esModule: true,
    default: { processUrl: (...args) => mockProcessUrl(...args) },
}))
jest.mock('../../../../../utils/NavigationService', () => ({ __esModule: true, default: { navigate: () => {} } }))
jest.mock('../../../../../utils/LinkingHelper', () => ({
    getAppLinkOrigin: () => 'https://my.alldone.app',
}))

const PATH = '/projects/p1/tasks/t1/properties'
const renderLink = (wrap = node => node) =>
    render(
        wrap(
            <ChatUiOpenLink path={PATH} testID="card" accessibilityLabel="Release notes">
                <Text>Release notes</Text>
            </ChatUiOpenLink>
        )
    )

beforeEach(() => mockProcessUrl.mockClear())

test('renders a real link at the app’s link origin, which Anna’s interception can see', () => {
    renderLink()
    const link = screen.getByTestId('card')
    expect(link.tagName).toBe('A')
    expect(link.getAttribute('href')).toBe(`https://my.alldone.app${PATH}`)
    expect(link.getAttribute('aria-label')).toBe('Release notes')
})

test('a plain click opens the object in the app, not as a page load', () => {
    renderLink()
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    fireEvent(screen.getByTestId('card'), click)
    expect(click.defaultPrevented).toBe(true)
    expect(mockProcessUrl).toHaveBeenCalledWith(expect.any(Object), PATH)
})

test('a modified click (new tab or window) is left to the browser', () => {
    renderLink()
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
        const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
        fireEvent(screen.getByTestId('card'), click)
        expect(click.defaultPrevented).toBe(false)
    }
    expect(mockProcessUrl).not.toHaveBeenCalled()
})

test('a click Anna already took (defaultPrevented) does not navigate a second time', () => {
    renderLink(node => (
        <div onClickCapture={event => event.preventDefault()} data-testid="shell">
            {node}
        </div>
    ))
    fireEvent.click(screen.getByTestId('card'))
    expect(mockProcessUrl).not.toHaveBeenCalled()
})

test('the host closes first (the comment popup), then the app opens the object', () => {
    const calls = []
    mockProcessUrl.mockImplementationOnce((navigation, path) => {
        calls.push(`open ${path}`)
        return Promise.resolve()
    })
    renderLink(node => (
        <ChatUiNavigationContext.Provider value={() => calls.push('close')}>{node}</ChatUiNavigationContext.Provider>
    ))
    fireEvent.click(screen.getByTestId('card'))
    expect(calls).toEqual(['close', `open ${PATH}`])
})

test('a host opener (Anna’s task chat popup) takes the path instead of the router', () => {
    const opener = jest.fn(() => true)
    renderLink(node => <ChatUiOpenerContext.Provider value={opener}>{node}</ChatUiOpenerContext.Provider>)
    fireEvent.click(screen.getByTestId('card'))
    expect(opener).toHaveBeenCalledWith(PATH)
    expect(mockProcessUrl).not.toHaveBeenCalled()
})

test('a path the opener declines still opens with the app’s router', () => {
    const opener = jest.fn(() => false)
    renderLink(node => <ChatUiOpenerContext.Provider value={opener}>{node}</ChatUiOpenerContext.Provider>)
    fireEvent.click(screen.getByTestId('card'))
    expect(mockProcessUrl).toHaveBeenCalledWith(expect.any(Object), PATH)
})

test('only an in-app path becomes an href', () => {
    expect(getInAppLinkHref(PATH)).toBe(`https://my.alldone.app${PATH}`)
    expect(getInAppLinkHref('//evil.example/x')).toBeUndefined()
    expect(getInAppLinkHref('javascript:alert(1)')).toBeUndefined()
    expect(getInAppLinkHref('')).toBeUndefined()
})
