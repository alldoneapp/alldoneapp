import React, { useEffect, useMemo, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../../styles/global'
import { translate } from '../../../../../i18n/TranslationService'
import { formatPlanDate } from '../../../../TaskListView/DailyPlan/dailyPlanText'

// Every task a day plan card will change, with its new date or priority (AT-3354). The card stores ids only, because
// every member of the chat can read the comment; the names are read here with the viewer's own access, and
// ChatUiCard draws the rows for the card's owner alone.

const store = () => require('../../../../../redux/store').default
const firestoreBackend = () => require('../../../../../utils/backends/firestore')

const PRIORITY_LABELS = { must_do: 'Must do', should_do: 'Should do', none: 'chat_ui_dayPlan_cleared' }
const keyOf = ({ projectId, taskId }) => `${projectId}/${taskId}`
const nameOf = task => task?.name || task?.extendedName || ''

const targetText = row => {
    if (row.priority) return translate(PRIORITY_LABELS[row.priority] || row.priority)
    return row.date ? formatPlanDate(new Date(`${row.date}T12:00:00`)) : translate('Someday')
}

/** The names of the rows' tasks: from the open tasks the app has, the rest read once. '' = not readable. */
function useTaskNames(rows) {
    const known = useMemo(() => {
        const openTasksMap = store().getState().openTasksMap || {}
        return Object.fromEntries(
            rows
                .map(row => [keyOf(row), nameOf(openTasksMap[row.projectId]?.[row.taskId])])
                .filter(([, name]) => !!name)
        )
    }, [rows])
    const [loaded, setLoaded] = useState({})
    useEffect(() => {
        let active = true
        const missing = rows.filter(row => !known[keyOf(row)])
        Promise.all(
            missing.map(async row => {
                try {
                    return [keyOf(row), nameOf(await firestoreBackend().getTaskData(row.projectId, row.taskId))]
                } catch (_) {
                    return [keyOf(row), '']
                }
            })
        ).then(entries => active && entries.length && setLoaded(Object.fromEntries(entries)))
        return () => {
            active = false
        }
    }, [rows, known])
    return { ...loaded, ...known }
}

const NO_ROWS = []

export default function ChatUiDayPlanRows({ host }) {
    const rows = Array.isArray(host?.rows) ? host.rows : NO_ROWS
    const names = useTaskNames(rows)
    // The server sends the rows in the dialog's order, project by project.
    const projects = []
    rows.forEach(row => {
        const last = projects[projects.length - 1]
        if (last?.projectId === row.projectId) last.rows.push(row)
        else projects.push({ projectId: row.projectId, rows: [row] })
    })
    const projectsById = store().getState().loggedUserProjectsMap || {}
    return (
        <ScrollView style={styles.list} nestedScrollEnabled testID="chat-ui-day-plan-rows">
            {projects.map(project => (
                <View key={project.projectId} style={styles.project}>
                    <Text style={styles.projectName}>{projectsById[project.projectId]?.name || ''}</Text>
                    {project.rows.map(row => {
                        const name = names[keyOf(row)]
                        return (
                            <View key={row.taskId} style={styles.row}>
                                <Text style={[styles.name, !name && styles.muted]} numberOfLines={2}>
                                    {name || translate(name === '' ? 'chat_ui_not_available' : 'Loading')}
                                </Text>
                                <Text style={styles.target}>{targetText(row)}</Text>
                            </View>
                        )
                    })}
                </View>
            ))}
        </ScrollView>
    )
}

const styles = StyleSheet.create({
    list: {
        maxHeight: 360,
        marginBottom: 8,
    },
    project: {
        marginBottom: 8,
    },
    projectName: {
        marginBottom: 2,
        fontSize: 12,
        fontWeight: '600',
        color: colors.Text03,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingVertical: 4,
        borderBottomWidth: 1,
        borderBottomColor: colors.Grey300,
    },
    name: {
        width: 0,
        flexGrow: 1,
        marginRight: 12,
        fontSize: 14,
        lineHeight: 20,
        color: colors.Text01,
    },
    muted: {
        color: colors.Text03,
    },
    target: {
        fontSize: 13,
        lineHeight: 20,
        color: colors.Text02,
    },
})
