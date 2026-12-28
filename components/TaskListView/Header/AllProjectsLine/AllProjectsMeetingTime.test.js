/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer from 'react-test-renderer'

import AllProjectsMeetingTime from './AllProjectsMeetingTime'

const mockDensity = jest.fn(() => 'density')
const mockView = { status: 'ready', meetingMinutes: 60, meetingCount: 1, workingHours: {} }

jest.mock('./useMeetingTimeToday', () => ({ __esModule: true, default: () => mockView }))
jest.mock('./MeetingTimeToday', () => ({
    __esModule: true,
    getTimeButtonDensity: (...args) => mockDensity(...args),
}))
jest.mock('../../DailyPlan/DailyPlanEntry', () => ({ __esModule: true, default: 'DailyPlanEntry' }))

// AT-3315 (Variant A of AT-3313): one button for the remaining time and "Plan my day".
describe('AllProjectsMeetingTime', () => {
    beforeEach(() => mockDensity.mockClear())

    it('renders ONE plan button fed by the meeting view, with no separate time display', () => {
        const root = renderer.create(<AllProjectsMeetingTime />).root
        const entries = root.findAllByType('DailyPlanEntry')
        expect(entries).toHaveLength(1)
        expect(entries[0].props.meetingView).toBe(mockView)
        expect(entries[0].props.density).toBe('density')
    })

    it('is the full form on desktop', () => {
        renderer.create(<AllProjectsMeetingTime />)
        expect(mockDensity).toHaveBeenCalledWith(false, 0, false)
    })

    it('passes the measured width of the one-row line on mobile and narrow lines', () => {
        renderer.create(<AllProjectsMeetingTime mobile lineWidth={358} />)
        expect(mockDensity).toHaveBeenCalledWith(true, 358, false)
    })

    // AT-3157: the after-work label is wider than a figure, so the density knows about it.
    it('tells the density when the working hours are over', () => {
        mockView.workdayPhase = 'after'
        try {
            renderer.create(<AllProjectsMeetingTime mobile lineWidth={358} />)
            expect(mockDensity).toHaveBeenCalledWith(true, 358, true)
        } finally {
            delete mockView.workdayPhase
        }
    })
})
