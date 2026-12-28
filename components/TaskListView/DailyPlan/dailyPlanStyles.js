import { StyleSheet } from 'react-native'

import styles, { colors } from '../../styles/global'
import { MODAL_BACKDROP_COLOR } from '../../styles/modals'
import { themed } from '../../../Themes/colorMode'

// Navy popup palette (docs/claude/dark-mode.md): Secondary400 card, Secondary300 rows/dividers,
// Secondary200 chips; light tokens as text. The root carries dataSet adPopup so dark mode keeps
// these light values.
export const planStyles = StyleSheet.create({
    scrim: {
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: MODAL_BACKDROP_COLOR,
        alignItems: 'center',
        justifyContent: 'center',
    },
    card: {
        backgroundColor: colors.Secondary400,
        borderRadius: 8,
        boxShadow: themed.PopupShadow,
        overflow: 'hidden',
    },
    sheetCard: {
        borderRadius: 12,
    },
    header: {
        paddingHorizontal: 16,
        paddingTop: 16,
        paddingBottom: 8,
        paddingRight: 48,
    },
    title: {
        ...styles.title7,
        color: '#ffffff',
    },
    subtitle: {
        ...styles.body2,
        color: colors.Text03,
        marginTop: 4,
    },
    closeButton: {
        position: 'absolute',
        right: 8,
        top: 8,
        width: 36,
        height: 36,
        alignItems: 'center',
        justifyContent: 'center',
    },
    scroll: {
        paddingHorizontal: 16,
    },
    footer: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderTopWidth: 1,
        borderTopColor: colors.Secondary300,
    },
    footerStacked: {
        flexDirection: 'column-reverse',
        flexWrap: 'nowrap',
        alignItems: 'stretch',
        rowGap: 8,
    },
    footerButtonStacked: {
        alignSelf: 'stretch',
        maxWidth: '100%',
        justifyContent: 'center',
    },
    footerSpacer: {
        flex: 1,
        minWidth: 8,
    },
    infoCard: {
        backgroundColor: colors.Secondary300,
        borderRadius: 6,
        padding: 12,
        marginBottom: 12,
    },
    measuringTitle: {
        ...styles.subtitle2,
        color: '#ffffff',
    },
    infoText: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 4,
    },
    // Under the list: time statistics (AT-3315: the header no longer links there), connect a calendar.
    links: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        columnGap: 24,
        rowGap: 8,
        paddingVertical: 12,
    },
    warning: {
        color: colors.UtilityOrange200,
    },
    ok: {
        color: colors.UtilityGreen200,
    },
    linkText: {
        ...styles.caption1,
        color: colors.UtilityBlue125 || colors.Primary100,
    },
    bodyText: {
        ...styles.body2,
        color: '#ffffff',
    },
    mutedText: {
        ...styles.caption2,
        color: colors.Text03,
    },
    // project groups
    projectGap: {
        marginTop: 32,
    },
    projectHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        paddingTop: 12,
        paddingBottom: 6,
        borderBottomWidth: 1,
        borderBottomColor: colors.Secondary300,
    },
    projectHeaderText: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        flex: 1,
        minWidth: 0,
        marginRight: 8,
    },
    projectDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: colors.Text03,
        marginRight: 8,
    },
    projectName: {
        ...styles.subtitle1,
        color: '#ffffff',
        flexShrink: 1,
        marginRight: 8,
    },
    projectMeta: {
        ...styles.caption1,
        color: colors.Grey400,
        marginRight: 8,
    },
    projectNote: {
        ...styles.caption2,
        color: colors.Text03,
    },
    taskRow: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 48,
        paddingVertical: 4,
        borderBottomWidth: 1,
        borderBottomColor: colors.Secondary300,
    },
    taskRowLast: {
        borderBottomWidth: 0,
    },
    rowText: {
        flex: 1,
        minWidth: 0,
        marginRight: 8,
    },
    taskName: {
        ...styles.body2,
        color: '#ffffff',
    },
    // The note follows the name and moves to the next line, never cut off, when the name is long.
    taskNameLine: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'baseline',
    },
    taskNameInLine: {
        flexShrink: 1,
        minWidth: 0,
        marginRight: 6,
    },
    // A name with tags: the words flow as in the task lists and are cut after three lines.
    taskNameWords: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        flexShrink: 1,
        minWidth: 0,
        maxHeight: 90,
        overflow: 'hidden',
        marginRight: 2,
    },
    taskNote: {
        ...styles.body2,
        color: colors.Text03,
        flexShrink: 0,
        maxWidth: '100%', // a long reason breaks instead of running under the buttons
    },
    reason: {
        ...styles.caption2,
        color: colors.Text03,
    },
    smallChip: {
        minHeight: 26,
        minWidth: 40,
        paddingHorizontal: 8,
        borderRadius: 4,
        backgroundColor: colors.Secondary200,
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 6,
    },
    smallChipText: {
        ...styles.caption1,
        color: '#ffffff',
    },
    // How sure Anna has to be
    certaintyRow: {
        flexDirection: 'row',
        columnGap: 16,
        marginTop: 8,
    },
    // "grow from zero": width 0 + flexGrow (index.html resets flex-basis)
    certaintyColumn: {
        width: 0,
        flexGrow: 1,
        minWidth: 0,
    },
    certaintyLine: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        columnGap: 12,
    },
    certaintyLabel: {
        ...styles.subtitle2,
        color: '#ffffff',
    },
    certaintyValue: {
        ...styles.subtitle2,
        color: '#ffffff',
    },
    // What is left for today against the green, yellow and red zone (always on the dark card)
    load: {
        marginTop: 12,
        paddingTop: 12,
        borderTopWidth: 1,
        borderTopColor: colors.Secondary200,
    },
    loadCounts: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        columnGap: 12,
    },
    loadCount: {
        flexShrink: 1,
        minWidth: 0,
    },
    loadNumber: {
        ...styles.title5,
        color: '#ffffff',
    },
    loadNumberQuiet: {
        color: colors.Text03,
    },
    loadLine: {
        marginTop: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        columnGap: 12,
        rowGap: 4,
    },
    loadBadge: {
        paddingHorizontal: 10,
        paddingVertical: 2,
        borderRadius: 12,
    },
    loadGreen: {
        backgroundColor: colors.UtilityGreen200,
    },
    loadYellow: {
        backgroundColor: '#FFD43B', // clearly apart from the red; the app's yellow is an orange
    },
    loadRed: {
        backgroundColor: '#FF6B6B', // the app's red is too dark for the badge text and this card
    },
    loadBadgeText: {
        ...styles.subtitle2,
        color: '#091540',
    },
    loadBar: {
        height: 12,
        borderRadius: 6,
        overflow: 'hidden',
        backgroundColor: 'rgba(255, 255, 255, 0.12)',
        marginTop: 8,
        marginBottom: 8,
    },
    loadPart: {
        position: 'absolute',
        top: 0,
        bottom: 0,
    },
    loadZone: {
        opacity: 0.35,
    },
    // Goal groups inside a project: the goal card of the task list (TaskHierarchy, GoalItemPresentation) on navy
    goalGroup: {
        marginTop: 8,
        borderWidth: 1,
        borderRadius: 8,
        borderColor: colors.Secondary200,
    },
    goalRows: {
        paddingHorizontal: 8,
    },
    goalLine: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 40,
        paddingVertical: 4,
        paddingLeft: 4,
        paddingRight: 8,
        borderTopLeftRadius: 7,
        borderTopRightRadius: 7,
        borderBottomWidth: 1,
        borderBottomColor: colors.Secondary200,
        overflow: 'hidden',
    },
    goalBar: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        backgroundColor: colors.Secondary300,
    },
    goalProgress: {
        width: 52,
        height: 32,
        flexShrink: 0,
        borderRadius: 4,
        borderWidth: 2,
        borderColor: colors.Text03,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 15,
    },
    goalProgressText: {
        ...styles.subtitle1,
        color: colors.Text03,
    },
    goalName: {
        ...styles.body1,
        color: '#ffffff',
    },
    generalLine: {
        minHeight: 36,
        paddingTop: 8,
        paddingBottom: 5,
        marginHorizontal: 8,
        justifyContent: 'flex-end',
        borderBottomWidth: 1,
        borderBottomColor: colors.Secondary200,
    },
    generalName: {
        ...styles.subtitle2,
        color: colors.Text03,
    },
    // Above the Must list. Left: what the first step postponed, or why there is no way back to it. Right: the button
    // that switches everything off, above the column of the Should and Must buttons (goal card: border + padding).
    listActions: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        columnGap: 12,
        rowGap: 8,
        paddingRight: 9,
        marginBottom: 4,
    },
    postponedLine: {
        flexShrink: 1,
        flexDirection: 'row',
        flexWrap: 'wrap',
        columnGap: 12,
    },
    // Must step
    intro: {
        marginBottom: 8,
    },
    introText: {
        ...styles.body2,
        color: '#ffffff',
    },
    introHint: {
        ...styles.body2,
        color: colors.Text03,
    },
    clearAll: {
        marginLeft: 'auto',
        flexShrink: 0,
        justifyContent: 'center',
        minHeight: 32,
        paddingHorizontal: 12,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Text03,
    },
    clearAllDisabled: {
        opacity: 0.4,
    },
    clearAllText: {
        ...styles.subtitle2,
        color: '#ffffff',
    },
    // The padding makes the small buttons easy to hit on a phone.
    priorityTouch: {
        paddingVertical: 8,
        paddingLeft: 6,
        flexShrink: 0,
    },
    priorityChip: {
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: 58,
        minHeight: 28,
        paddingHorizontal: 8,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: colors.Secondary200,
    },
    // Quieter than a Must, so the Must tasks still stand out.
    shouldChipOn: {
        backgroundColor: colors.Secondary200,
        borderColor: colors.Primary100,
    },
    mustChipOn: {
        backgroundColor: colors.Primary100,
        borderColor: colors.Primary100,
    },
    priorityChipText: {
        ...styles.caption1,
        color: colors.Text03,
    },
    priorityChipTextOn: {
        color: '#ffffff',
    },
    // postpone
    tickArea: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        minWidth: 0,
        minHeight: 48,
    },
    checkbox: {
        width: 20,
        height: 20,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Grey400,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 12,
    },
    checkboxChecked: {
        backgroundColor: colors.Primary100,
        borderColor: colors.Primary100,
    },
    error: {
        ...styles.body2,
        color: colors.UtilityOrange200,
        paddingHorizontal: 16,
        paddingTop: 8,
    },
})
