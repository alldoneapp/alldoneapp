import React from 'react'
import renderer, { act } from 'react-test-renderer'
import moment from 'moment'

import { contrastRatio } from '../../Themes/colorMode'
import * as ProjectColors from '../../Themes/Modern/ProjectColors'
import en from '../../i18n/translations/en.json'
import de from '../../i18n/translations/de.json'
import es from '../../i18n/translations/es.json'
import { getFlatGoalTitle } from './FlatGoalRow'
import { getFlatMilestoneText, getShortFlatMilestoneText } from './flatMilestoneText'
import { toRingPercent } from './GoalProgressRing'
import AddGoals from './AddGoals'
import { FlatListContext } from '../TaskListView/flatList'

jest.mock('./GoalProgressWrapper', () => 'GoalProgressWrapper')
jest.mock('./EditGoal', () => 'EditGoal')
jest.mock('./AddGoalsPresentation', () => 'AddGoalsPresentation')
jest.mock('../UIComponents/DismissibleItem', () => {
    const React = require('react')
    return React.forwardRef(({ defaultComponent }, ref) => {
        React.useImperativeHandle(ref, () => ({ openModal: () => {} }))
        return defaultComponent || null
    })
})
jest.mock('../UIComponents/FloatModals/DateFormatPickerModal', () => ({
    getDateFormat: withoutYear => (withoutYear ? 'DD.MM' : 'DD.MM.YYYY'),
}))
jest.mock('../../i18n/TranslationService', () => ({
    getDeviceLanguage: () => 'en',
    translate: (key, values) => (values ? `${key}|${values.date}` : key),
}))

describe('goals in the flat list (AT-3448)', () => {
    it.each([
        [undefined, 0],
        [-5, 0],
        [34.6, 35],
        ['89', 89],
        [140, 100],
    ])('draws %s as %s percent', (value, percent) => expect(toRingPercent(value)).toBe(percent))

    it('leaves links out of a title unless there is nothing else', () => {
        expect(getFlatGoalTitle({ extendedName: 'Ship it https://a.example/x today' })).toBe('Ship it today')
        expect(getFlatGoalTitle({ extendedName: 'https://a.example/x' })).toBe('https://a.example/x')
    })

    it('names a milestone by its date, and says when it is overdue', () => {
        const at = days => moment().add(days, 'days').valueOf()
        const late = moment(at(-3)).format('DD.MM')
        expect(getFlatMilestoneText(at(-3))).toMatchObject({ overdue: true })
        expect(getFlatMilestoneText(at(-3)).text).toMatch(new RegExp(`^flatList milestone overdue\\|.*${late}`))
        // Without room for the word the date stays.
        expect(getFlatMilestoneText(at(-3), { withOverdueWord: false }).text).toMatch(/^flatList milestone\|/)
        expect(getFlatMilestoneText(at(-3), { withOverdueWord: false }).overdue).toBe(true)
        expect(getShortFlatMilestoneText(at(-3)).text).toMatch(new RegExp(`^${late}`))
        expect(getShortFlatMilestoneText(at(-3)).overdue).toBe(true)
        expect(getShortFlatMilestoneText(at(5)).overdue).toBe(false)
        expect(getFlatMilestoneText(at(-1), { done: true })).toMatchObject({ overdue: false })
        expect(getFlatMilestoneText(at(0)).text).toMatch(/^flatList milestone today\|/)
        expect(getFlatMilestoneText(at(0), { withDate: true }).text).toMatch(/^flatList milestone today date\|/)
        expect(getFlatMilestoneText(at(1)).text).toBe('flatList milestone tomorrow')
        expect(getFlatMilestoneText(at(5)).text).toMatch(/^flatList milestone\|/)
    })

    it('has every text in all three languages, with the same placeholders', () => {
        const placeholders = text => (text.match(/\{\{\w+\}\}|%\{\w+\}/g) || []).sort()
        const keys = Object.keys(en).filter(key => key.startsWith('flatList '))
        expect(keys.length).toBeGreaterThan(5)
        keys.forEach(key =>
            [de, es].forEach(texts => {
                expect(texts[key]).toEqual(expect.any(String))
                expect(placeholders(texts[key])).toEqual(placeholders(en[key]))
            })
        )
    })

    it('draws the ring of every project colour clearly enough on white', () => {
        const { getFlatRingColor, FLAT_RING_CONTRAST } = jest.requireActual('../TaskListView/flatList')
        const { getProjectPalette } = jest.requireActual('../TaskListView/ProjectSection')
        const { resolveColor } = jest.requireActual('../../Themes/colorMode')
        const projectColors = Object.entries(ProjectColors)
            .filter(([name, value]) => name.startsWith('PROJECT_COLOR_') && typeof value === 'string')
            .map(([, value]) => value)
        expect(projectColors.length).toBeGreaterThan(5)
        projectColors.forEach(color => {
            const ring = resolveColor(getFlatRingColor(getProjectPalette(color)))
            expect(contrastRatio(ring, '#FFFFFF')).toBeGreaterThanOrEqual(FLAT_RING_CONTRAST)
        })
    })

    it.each([
        [false, {}, 1],
        [true, {}, 0],
        [true, { showLineInFlatList: true }, 1],
    ])('shows the "add goal" line only where a list would be empty (flat: %s, %j)', (flat, props, lines) => {
        const setDismissibleRefs = jest.fn()
        let tree
        act(() => {
            tree = renderer.create(
                <FlatListContext.Provider value={flat}>
                    <AddGoals projectId="p" refId="r" setDismissibleRefs={setDismissibleRefs} {...props} />
                </FlatListContext.Provider>
            )
        })
        expect(tree.root.findAllByType('AddGoalsPresentation')).toHaveLength(lines)
        // Mounted either way: the board opens the editor through this ref.
        expect(setDismissibleRefs).toHaveBeenCalledWith(
            expect.objectContaining({ openModal: expect.any(Function) }),
            'r'
        )
        act(() => tree.unmount())
    })
})
