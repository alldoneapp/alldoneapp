import React from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { colors } from '../../../../styles/global'
import { resolveText } from './chatUiModel'

// Read-only data on a chat card: key figures (Kpi) and a small table. The validator keeps both small
// (4 figures; 5 columns x 12 rows), so neither scrolls: a long cell wraps.

export function ChatUiKpi({ component, dataModel }) {
    const items = Array.isArray(component.items) ? component.items : []
    return (
        <View style={styles.kpis} testID="chat-ui-kpi">
            {items.map((item, index) => (
                <View key={index} style={styles.kpi}>
                    <Text style={styles.kpiValue}>{resolveText(item?.value, dataModel)}</Text>
                    <Text style={styles.kpiLabel}>{resolveText(item?.label, dataModel)}</Text>
                    {!!item?.caption && <Text style={styles.kpiCaption}>{resolveText(item.caption, dataModel)}</Text>}
                </View>
            ))}
        </View>
    )
}

export function ChatUiTable({ component, dataModel }) {
    const columns = Array.isArray(component.columns) ? component.columns : []
    const rows = Array.isArray(component.rows) ? component.rows : []
    return (
        <View style={styles.table} accessibilityRole="table" testID="chat-ui-table">
            <View style={[styles.row, styles.headerRow]} accessibilityRole="row">
                {columns.map((column, index) => (
                    <Text key={index} style={[styles.cell, styles.headerCell]} accessibilityRole="columnheader">
                        {resolveText(column, dataModel)}
                    </Text>
                ))}
            </View>
            {rows.map((row, rowIndex) => (
                <View
                    key={rowIndex}
                    style={[styles.row, rowIndex === rows.length - 1 && styles.lastRow]}
                    accessibilityRole="row"
                >
                    {columns.map((_, index) => (
                        <Text key={index} style={styles.cell} accessibilityRole="cell">
                            {resolveText(Array.isArray(row) ? row[index] : '', dataModel)}
                        </Text>
                    ))}
                </View>
            ))}
        </View>
    )
}

const styles = StyleSheet.create({
    kpis: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginRight: -8,
    },
    kpi: {
        flexGrow: 1,
        flexBasis: 100,
        marginRight: 8,
        marginBottom: 8,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.Surface,
    },
    kpiValue: {
        fontSize: 20,
        fontWeight: '600',
        color: colors.Text01,
    },
    kpiLabel: {
        marginTop: 2,
        fontSize: 13,
        color: colors.Text02,
    },
    kpiCaption: {
        marginTop: 2,
        fontSize: 12,
        color: colors.Text03,
    },
    table: {
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.Surface,
    },
    row: {
        flexDirection: 'row',
        borderBottomWidth: 1,
        borderBottomColor: colors.Grey300,
    },
    lastRow: {
        borderBottomWidth: 0,
    },
    headerRow: {
        backgroundColor: colors.SurfaceRaised,
    },
    cell: {
        flex: 1,
        minWidth: 0,
        paddingVertical: 6,
        paddingHorizontal: 8,
        fontSize: 13,
        color: colors.Text01,
    },
    headerCell: {
        fontWeight: '600',
        color: colors.Text02,
    },
})
