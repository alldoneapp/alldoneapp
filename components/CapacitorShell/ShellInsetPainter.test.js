import React from 'react'
import { act, render, screen, cleanup, waitFor } from '@testing-library/react'

let mockState = { loggedUser: { themeName: undefined }, loggedIn: null }
jest.mock('react-redux', () => ({
    useSelector: fn => fn(mockState),
}))
jest.mock('../../utils/safeAreaInsets', () => ({
    getSafeAreaInsets: jest.fn(() => ({ top: 0, right: 0, bottom: 0, left: 0 })),
}))
jest.mock('../../utils/useWindowSize', () => () => [1024, 768])
jest.mock('../../utils/edgeSurfaceBands', () => ({
    ...jest.requireActual('../../utils/edgeSurfaceBands'),
    sampleEdgeBands: jest.fn(() => null),
}))

import { getSafeAreaInsets } from '../../utils/safeAreaInsets'
import { sampleEdgeBands } from '../../utils/edgeSurfaceBands'
import ShellInsetPainter from './ShellInsetPainter'

const DUO_OUTER_INSETS = { top: 0, right: 84, bottom: 21, left: 0 }

describe('ShellInsetPainter', () => {
    afterEach(() => {
        cleanup()
        mockState = { loggedUser: { themeName: undefined }, loggedIn: null }
        delete window.Capacitor
        sampleEdgeBands.mockReset()
        sampleEdgeBands.mockReturnValue(null)
    })

    it('paints no top strip outside the Capacitor shell (the PWA keeps its light status bar)', () => {
        getSafeAreaInsets.mockReturnValue({ top: 59, right: 0, bottom: 34, left: 0 })
        render(<ShellInsetPainter routeName={'LoginScreen'} />)
        expect(screen.queryByTestId('system-inset-paint')).toBeNull()
    })

    it('renders nothing when there is no top or side inset (bottom is never painted)', () => {
        window.Capacitor = { isNativePlatform: () => true, Plugins: {} }
        getSafeAreaInsets.mockReturnValue({ top: 0, right: 0, bottom: 34, left: 0 })
        const { container } = render(<ShellInsetPainter routeName={'Root'} />)
        expect(container.innerHTML).toBe('')
        expect(document.body.querySelector('[data-testid^="system-inset-paint"]')).toBeNull()
        expect(sampleEdgeBands).not.toHaveBeenCalled()
    })

    it('paints only a top strip, in the login gradient color, on login-like routes', () => {
        window.Capacitor = { isNativePlatform: () => true, Plugins: {} }
        getSafeAreaInsets.mockReturnValue({ top: 59, right: 0, bottom: 34, left: 0 })
        render(<ShellInsetPainter routeName={'LoginScreen'} />)
        const strip = screen.getByTestId('system-inset-paint')
        expect(strip.parentElement).toBe(document.body)
        expect(strip.style.height).toBe('59px')
        expect(strip.style.backgroundColor).toBe('rgb(173, 204, 255)')
    })

    it('paints the theme header color on app routes', () => {
        window.Capacitor = { isNativePlatform: () => true, Plugins: {} }
        getSafeAreaInsets.mockReturnValue({ top: 59, right: 0, bottom: 34, left: 0 })
        render(<ShellInsetPainter routeName={'Root'} />)
        expect(screen.getByTestId('system-inset-paint').parentElement).toBe(document.body)
        expect(screen.getByTestId('system-inset-paint').style.backgroundColor).not.toBe('')
    })

    describe('side insets (iPhone Duo outer display, landscape iPhones)', () => {
        it('continues the login gradient into a side inset, in the browser as well as in the shell', () => {
            getSafeAreaInsets.mockReturnValue(DUO_OUTER_INSETS)
            render(<ShellInsetPainter routeName={'LoginScreen'} />)
            const strip = screen.getByTestId('system-inset-paint-right')
            expect(strip.parentElement).toBe(document.body)
            expect(strip.style.width).toBe('84px')
            expect(strip.style.right).toBe('0px')
            expect(strip.style.backgroundImage).toContain('linear-gradient')
            expect(screen.queryByTestId('system-inset-paint-left')).toBeNull()
            expect(sampleEdgeBands).not.toHaveBeenCalled()
        })

        // Every reload starts on the login route, which shows the plain loading screen while a
        // signed-in user's data loads. The column flashed the login gradient there (2026-12-14).
        it('does not paint the login gradient beside the loading screen of a signed-in reload', () => {
            mockState = { ...mockState, loggedIn: true }
            getSafeAreaInsets.mockReturnValue(DUO_OUTER_INSETS)
            sampleEdgeBands.mockImplementation(({ side }) =>
                side === 'right' ? [{ top: 0, height: 678, color: 'rgb(255, 255, 255)' }] : null
            )
            render(<ShellInsetPainter routeName={'LoginScreen'} />)

            const strip = screen.getByTestId('system-inset-paint-right')
            expect(strip.style.backgroundImage).toBe('')
            expect(strip.style.backgroundColor).toBe('rgb(255, 255, 255)')
        })

        it('does not paint the login gradient while a shared link is being resolved', () => {
            mockState = { ...mockState, loggedIn: false, resolvingSharedResource: true }
            getSafeAreaInsets.mockReturnValue(DUO_OUTER_INSETS)
            render(<ShellInsetPainter routeName={'LoginScreen'} />)
            expect(screen.queryByTestId('system-inset-paint-right')).toBeNull()
        })

        it('paints the sampled surfaces beside the edge on app routes, skipping unpainted stretches', () => {
            getSafeAreaInsets.mockReturnValue(DUO_OUTER_INSETS)
            sampleEdgeBands.mockImplementation(({ side }) =>
                side === 'right'
                    ? [
                          { top: 0, height: 56, color: 'rgb(241, 243, 244)' },
                          { top: 56, height: 500, color: 'rgb(255, 255, 255)' },
                          { top: 556, height: 122, color: null },
                      ]
                    : null
            )
            render(<ShellInsetPainter routeName={'Root'} />)

            const strips = screen.getAllByTestId('system-inset-paint-right')
            expect(strips).toHaveLength(2)
            expect(strips.map(strip => [strip.style.top, strip.style.height, strip.style.backgroundColor])).toEqual([
                ['0px', '56px', 'rgb(241, 243, 244)'],
                ['56px', '500px', 'rgb(255, 255, 255)'],
            ])
            strips.forEach(strip => {
                expect(strip.style.position).toBe('fixed')
                expect(strip.style.pointerEvents).toBe('none')
            })
            expect(sampleEdgeBands).toHaveBeenCalledWith(expect.objectContaining({ side: 'right', inset: 84, top: 0 }))
        })

        it('follows a list that keeps the fixed strips on every frame while it scrolls', () => {
            getSafeAreaInsets.mockReturnValue(DUO_OUTER_INSETS)
            sampleEdgeBands.mockReturnValue(null)
            const frames = []
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback))
            const list = document.body.appendChild(document.createElement('div'))
            list.style.overflowY = 'auto'
            list.getBoundingClientRect = () => ({ left: 0, right: 940, top: 0, bottom: 768, width: 940, height: 768 })
            const row = list.appendChild(document.createElement('div'))
            row.style.backgroundColor = 'rgb(250, 229, 204)'
            row.getBoundingClientRect = () => ({ left: 0, right: 940, top: 0, bottom: 50, width: 940, height: 50 })
            document.elementsFromPoint = () => [list]
            render(<ShellInsetPainter routeName={'Root'} />)
            frames.length = 0
            sampleEdgeBands.mockClear()

            document.body.dispatchEvent(new Event('scroll'))
            expect(frames).toHaveLength(0)
            list.dispatchEvent(new Event('scroll'))
            list.dispatchEvent(new Event('scroll'))
            expect(frames).toHaveLength(1)
            act(() => frames[0]())
            expect(sampleEdgeBands).toHaveBeenCalledTimes(2) // left and right, once

            window.requestAnimationFrame.mockRestore()
            delete document.elementsFromPoint
            list.remove()
        })

        // AT-3457: the full measuring ran every 120ms during every animation and left 5 frames per second.
        describe('while something keeps moving', () => {
            const wait = ms => act(() => new Promise(resolve => setTimeout(resolve, ms)))
            const addBox = () => document.body.appendChild(document.createElement('div'))
            const move = (element, property = 'transform') => {
                let step = 0
                const write = () => {
                    step++
                    element.style[property] = property === 'transform' ? `translateX(${step}px)` : `${step}px`
                }
                write()
                const timer = setInterval(write, 16)
                return () => clearInterval(timer)
            }
            const renderPainter = async () => {
                getSafeAreaInsets.mockReturnValue(DUO_OUTER_INSETS)
                render(<ShellInsetPainter routeName={'Root'} />)
                await wait(200)
                sampleEdgeBands.mockClear()
            }

            it.each(['transform', 'width'])('samples only after an animated %s has stopped', async property => {
                const box = addBox()
                await renderPainter()
                const stop = move(box, property)
                await wait(400)
                expect(sampleEdgeBands).not.toHaveBeenCalled()
                stop()
                await wait(200)
                expect(sampleEdgeBands).toHaveBeenCalledTimes(2) // left and right, once
                box.remove()
            })

            it('follows a drawer that has arrived although a spinner never stops', async () => {
                const [spinner, drawer] = [addBox(), addBox()]
                await renderPainter()
                const stopSpinner = move(spinner)
                await wait(1100)
                const stopDrawer = move(drawer)
                await wait(300)
                expect(sampleEdgeBands).not.toHaveBeenCalled()
                stopDrawer()
                await wait(200)
                expect(sampleEdgeBands).toHaveBeenCalledTimes(2)
                stopSpinner()
                spinner.remove()
                drawer.remove()
            })

            it('waits for the animation that a change of the page has started', async () => {
                const box = addBox()
                await renderPainter()
                box.appendChild(document.createElement('i'))
                const stop = move(box)
                await wait(400)
                expect(sampleEdgeBands).not.toHaveBeenCalled()
                stop()
                await wait(200)
                expect(sampleEdgeBands).toHaveBeenCalledTimes(2)
                box.remove()
            })

            it('samples about once a second while the page itself keeps changing', async () => {
                const box = addBox()
                await renderPainter()
                const timer = setInterval(() => box.appendChild(document.createElement('i')), 30)
                await wait(700)
                expect(sampleEdgeBands).not.toHaveBeenCalled()
                await wait(600)
                expect(sampleEdgeBands).toHaveBeenCalledTimes(2)
                clearInterval(timer)
                box.remove()
            })
        })

        it('samples again once the page settles after a change', async () => {
            getSafeAreaInsets.mockReturnValue(DUO_OUTER_INSETS)
            sampleEdgeBands.mockImplementation(({ side }) =>
                side === 'right' ? [{ top: 0, height: 678, color: 'rgb(255, 255, 255)' }] : null
            )
            render(<ShellInsetPainter routeName={'Root'} />)
            expect(screen.getByTestId('system-inset-paint-right').style.backgroundColor).toBe('rgb(255, 255, 255)')

            // Dark mode switches: the page changes, the strip follows.
            sampleEdgeBands.mockImplementation(({ side }) =>
                side === 'right' ? [{ top: 0, height: 678, color: 'rgb(21, 26, 35)' }] : null
            )
            document.documentElement.setAttribute('data-theme', 'dark')
            try {
                await waitFor(() =>
                    expect(screen.getByTestId('system-inset-paint-right').style.backgroundColor).toBe('rgb(21, 26, 35)')
                )
            } finally {
                document.documentElement.removeAttribute('data-theme')
            }
        })
    })
})
