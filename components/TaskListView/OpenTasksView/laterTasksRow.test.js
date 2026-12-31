import { createLaterTasksRows } from './laterTasksRow'

const IDS = ['a', 'b', 'c']
const LOADED = [true, true, true]

describe('the row that takes the links for all projects', () => {
    let rows
    beforeEach(() => {
        rows = createLaterTasksRows()
    })

    it('is the one of the last project on screen', () => {
        rows.addShownProject('a')
        rows.addShownProject('b')
        rows.addRow('a', 'row-a')
        rows.addRow('b', 'row-b')
        expect(rows.getLastRow(IDS, LOADED)).toBe('row-b')
    })

    it('moves up when the last project leaves the board', () => {
        rows.addShownProject('a')
        rows.addRow('a', 'row-a')
        rows.addRow('b', 'row-b')
        const hideB = rows.addShownProject('b')
        const listener = jest.fn()
        rows.subscribe(listener)
        hideB()
        expect(listener).toHaveBeenCalled()
        expect(rows.getLastRow(IDS, LOADED)).toBe('row-a')
    })

    it('is none when the last project has no later tasks', () => {
        rows.addShownProject('a')
        rows.addShownProject('b')
        rows.addRow('a', 'row-a')
        expect(rows.getLastRow(IDS, LOADED)).toBeNull()
    })

    it('is none while a project below is still loading', () => {
        rows.addShownProject('a')
        rows.addRow('a', 'row-a')
        expect(rows.getLastRow(IDS, [true, true, false])).toBeNull()
        expect(rows.getLastRow([], [])).toBeNull()
    })

    it('keeps the new row when the old one is removed late', () => {
        rows.addShownProject('a')
        const removeOld = rows.addRow('a', 'old')
        rows.addRow('a', 'new')
        removeOld()
        expect(rows.getLastRow(IDS, LOADED)).toBe('new')
    })
})
