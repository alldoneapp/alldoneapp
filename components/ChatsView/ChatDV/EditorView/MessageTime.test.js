import React from 'react'
import { act, render } from '@testing-library/react'

import MessageTime from './MessageTime'
import { createServerClock } from '../../../../hooks/Chats/useServerClock'

jest.mock('../../../../utils/BackendBridge', () => ({}))
jest.mock('../../Utils/ChatHelper', () => ({
    parseLastEdited: (now, then) => (now ? `${Math.floor((now - then) / 60000)} min` : undefined),
}))

it('follows the clock, and renders only when the shown text changes', () => {
    const clock = createServerClock()
    const onRender = jest.fn()
    const { container } = render(
        <React.Profiler id="time" onRender={onRender}>
            <MessageTime clock={clock} timestamp={1000} />
        </React.Profiler>
    )
    act(() => clock.setTime(61000))
    expect(container.textContent).toBe(' • 1 min')
    onRender.mockClear()
    for (let second = 62; second < 121; second++) act(() => clock.setTime(second * 1000))
    expect(onRender).not.toHaveBeenCalled()
    act(() => clock.setTime(121000))
    expect(container.textContent).toBe(' • 2 min')
    expect(onRender).toHaveBeenCalledTimes(1)
})
