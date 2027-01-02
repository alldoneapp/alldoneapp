import { createLazyScreen } from '../../LazyScreen/LazyScreen'
import { colors } from '../../styles/global'

/**
 * The calendar of every date picker. The grid (CalendarGrid.js, react-native-calendars and the
 * libraries it brings along) is a file of its own: nothing at start needs it. It is fetched while the
 * app is idle after the start, so it is normally there when a picker opens; until then the picker keeps
 * the room of a month with five weeks, so that the popup does not jump.
 */
export const CALENDAR_MIN_HEIGHT = 319

const AppCalendar = createLazyScreen('CalendarGrid', {
    containerStyle: { flexGrow: 0, flexShrink: 0, minHeight: CALENDAR_MIN_HEIGHT },
    textStyle: { color: colors.Text03 },
})

export default AppCalendar
