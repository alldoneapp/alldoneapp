import { FLAT_GROUP_GAP, useFlatList } from '../flatList'

/**
 * The gap between two task groups of one day on the open-tasks board: a goal card, an empty goal
 * or a "General tasks" group. The main list and the Calendar section both use it, so a goal reads
 * the same in either place. The last group of a list has no gap below it.
 */
export const TASK_GROUP_SPACING = 32

export const getTaskGroupSpacingStyle = isLast => ({ marginBottom: isLast ? 0 : TASK_GROUP_SPACING })

/** AT-3448: in the flat list every group ends with the same gap, also the last one. */
export const useTaskGroupSpacing = () => {
    const flat = useFlatList()
    return isLast => (flat ? { marginBottom: FLAT_GROUP_GAP } : getTaskGroupSpacingStyle(isLast))
}
