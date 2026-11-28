import { runWithPostponeMotion } from './sectionPostponeExitMotion'

/**
 * AT-3188 — the light half of `projectPostponeMotion.js`: the globally mounted postpone popup gets a
 * short-lived handle to the project card it postpones, exactly like `goalPostponeMotion` does for a
 * goal section. Kept free of board/Firestore imports so the popup does not load them.
 */

const motionByProject = new Map()

export const registerProjectPostponeMotion = (projectId, begin) => {
    if (!projectId || typeof begin !== 'function') return () => {}
    motionByProject.set(projectId, begin)
    return () => {
        if (motionByProject.get(projectId) === begin) motionByProject.delete(projectId)
    }
}

// Auto always leaves today (its ladder starts at 3 days), like Someday.
const targetDateFor = (date, mode) => (mode === 'auto' ? Number.MAX_SAFE_INTEGER : date)

export const postponeProjectWithMotion = ({ projectId, date, mode = 'date' }, write) => {
    const begin = motionByProject.get(projectId)
    return runWithPostponeMotion(begin && (() => begin({ date, mode })), targetDateFor(date, mode), write)
}

/** Test seam. */
export const resetProjectPostponeMotionRegistry = () => {
    motionByProject.clear()
}
