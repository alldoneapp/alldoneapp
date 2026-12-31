import React, { createContext, useContext, useLayoutEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

import { FLAT_GROUP_GAP, FLAT_ROW_INSET } from '../flatList'
import { LINK_ROW_PADDING } from '../../UIControls/ShowMoreButton'

/**
 * "Later tasks | Later tasks across all projects": one row at the end of the All projects board.
 *
 * The first link belongs to the last project on screen, the second one to the whole board. Which
 * project is last changes while the board loads and when a project empties, so every project says
 * here whether it is shown and where its row is, and the board's links are drawn into the row of
 * the last one. Without such a row (no later tasks there, or a project below it still loading)
 * they keep a row of their own under the list.
 */
export const LaterTasksRowContext = createContext(null)

export const createLaterTasksRows = () => {
    const shownProjects = new Set()
    const rows = new Map()
    const listeners = new Set()
    const notify = () => listeners.forEach(listener => listener())

    return {
        subscribe: listener => {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
        addShownProject: projectId => {
            shownProjects.add(projectId)
            notify()
            return () => {
                shownProjects.delete(projectId)
                notify()
            }
        },
        addRow: (projectId, node) => {
            rows.set(projectId, node)
            notify()
            return () => {
                if (rows.get(projectId) !== node) return
                rows.delete(projectId)
                notify()
            }
        },
        /** `loadedProjects[i]` is false while project i is still a placeholder. */
        getLastRow: (projectIds, loadedProjects) => {
            for (let index = projectIds.length - 1; index >= 0; index--) {
                if (!loadedProjects[index]) return null
                if (shownProjects.has(projectIds[index])) return rows.get(projectIds[index]) || null
            }
            return null
        },
    }
}

/** Layout effects: the links are in the right row before the browser paints. */
export const useShownInLaterTasksRows = (projectId, shown) => {
    const laterTasksRows = useContext(LaterTasksRowContext)
    useLayoutEffect(
        () => (laterTasksRows && shown ? laterTasksRows.addShownProject(projectId) : undefined),
        [laterTasksRows, projectId, shown]
    )
}

/** Where the board's links go in a project's row. */
export function AllProjectsLinksSlot({ projectId }) {
    const laterTasksRows = useContext(LaterTasksRowContext)
    const slotRef = useRef(null)
    useLayoutEffect(
        () => (laterTasksRows && slotRef.current ? laterTasksRows.addRow(projectId, slotRef.current) : undefined),
        [laterTasksRows, projectId]
    )
    return laterTasksRows ? <View ref={slotRef} style={localStyles.slot} /> : null
}

/**
 * Every link in it brings the line at its left edge. The first of each line lies outside the box
 * and is cut off, so there is none in front of a link that wrapped to the next line on a phone.
 */
export default function LaterTasksRow({ children, style }) {
    return (
        <View style={[localStyles.box, style]}>
            <View style={localStyles.links}>{children}</View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    // Belongs to the rows above it, so it takes back the gap every group ends with.
    box: {
        overflow: 'hidden',
        // The first link's text starts where the rows do.
        marginLeft: FLAT_ROW_INSET - LINK_ROW_PADDING + 1,
        marginTop: -FLAT_GROUP_GAP,
        marginBottom: FLAT_GROUP_GAP,
    },
    links: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginLeft: -1,
    },
    slot: {
        display: 'contents',
    },
})
