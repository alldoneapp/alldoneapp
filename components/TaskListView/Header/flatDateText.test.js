import moment from 'moment'

import { getFlatMomentText } from './flatDateText'

jest.mock('../../../i18n/TranslationService', () => ({ translate: text => text }))
jest.mock('../../UIComponents/FloatModals/DateFormatPickerModal', () => ({
    getDateFormat: withoutYear => (withoutYear ? 'DD.MM.' : 'DD.MM.YYYY'),
    getTimeFormat: () => 'HH:mm',
}))

describe('getFlatMomentText', () => {
    beforeEach(() => jest.useFakeTimers().setSystemTime(new Date(2026, 11, 31, 13, 0)))
    afterEach(() => jest.useRealTimers())

    it.each([
        ['2026-12-31T01:16', '01:16', 'Today, 01:16'],
        ['2026-12-30T18:12', 'Yesterday', 'Yesterday, 18:12'],
        ['2026-12-20T18:12', '20.12.', '20.12.'],
        ['2025-12-31T18:12', '31.12.2025', '31.12.2025'],
    ])('%s is "%s" at the right and "%s" in a line', (date, short, inLine) => {
        expect(getFlatMomentText(moment(date).valueOf())).toBe(short)
        expect(getFlatMomentText(moment(date).valueOf(), true)).toBe(inLine)
    })
})
