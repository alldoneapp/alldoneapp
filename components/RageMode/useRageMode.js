import { useCallback, useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'

import { translate } from '../../i18n/TranslationService'
import { canRenderSkyline } from '../SettingsView/Profile/Achievements/Skyline/webglSupport'
import { useReducedMotion } from '../UIComponents/Ghosts/ghostAnimation'
import { isRageModeEnabled } from './rageModeFlag'
import { loadRageArena } from './loadRageArena'
import { findLaunchPoint } from './rageLaunchAnchor'
import {
    loadRageLeaderboard,
    loadRageProfile,
    purchaseRageItem,
    saveRageProgress,
    setRageName,
    submitRageScore,
} from './rageModeBackend'
import { buildRageStrings } from './rageStrings'
import getAllProjectsOpenTasksAmount from '../../utils/Tasks/getAllProjectsOpenTasksAmount'
import { PROJECT_COLOR_SYSTEM } from '../../Themes/Modern/ProjectColors'

const rageStrings = () => buildRageStrings(translate)

// The bunkers on the ground wear their project's colour. The map is read from the store when the
// game asks, not subscribed to: callers must not re-render on every write to it (AT-2336). The
// store is required lazily, like `rageModeBackend.js`, so suites rendering menus or the assistant
// line do not pull it in.
const readProjectsMap = () => {
    try {
        const store = require('../../redux/store').default
        return store.getState().loggedUserProjectsMap || {}
    } catch (error) {
        return {}
    }
}

/**
 * Shared lifecycle for launching Rage mode from any persistent trigger (the All Projects "..."
 * menu or the Empty inbox card). The arena stops cleanly if the host component unmounts (e.g.
 * navigating away from the tasks view).
 */
export default function useRageMode() {
    const isAnonymous = useSelector(state => !!state.loggedUser?.isAnonymous)
    const uid = useSelector(state => state.loggedUser?.uid)
    const gold = useSelector(state => state.loggedUser?.gold)
    const openTasksToday = useSelector(state =>
        getAllProjectsOpenTasksAmount(
            state.sidebarNumbers,
            state.loggedUser?.uid,
            state.loggedUser?.archivedProjectIds,
            state.loggedUser?.templateProjectIds
        )
    )
    // The arena reads these live (the shop shows the balance, the boss is built from the count), so
    // they are handed over as getters over refs rather than as values frozen at start.
    const goldRef = useRef(gold)
    goldRef.current = gold
    const openTasksRef = useRef(openTasksToday)
    openTasksRef.current = openTasksToday
    const reducedMotion = useReducedMotion()
    const [enabled] = useState(isRageModeEnabled)
    const [active, setActive] = useState(false)
    const activeRef = useRef(false)
    activeRef.current = active
    const arenaRef = useRef(null)
    const mountedRef = useRef(true)

    useEffect(
        () => () => {
            mountedRef.current = false
            // Leaving the view that owns the trigger must not strand an arena.
            if (arenaRef.current) arenaRef.current.stop({ immediate: true })
        },
        []
    )

    const available = enabled && !isAnonymous && !reducedMotion && canRenderSkyline()

    const launch = useCallback(
        anchorElement => {
            if (!available || activeRef.current) return
            // Anna comes out of (and goes back into) the assistant line's avatar when on screen.
            const from = findLaunchPoint(anchorElement)
            activeRef.current = true
            setActive(true)
            loadRageArena()
                .then(({ startRageArena }) => {
                    if (!mountedRef.current) return
                    arenaRef.current = startRageArena({
                        strings: rageStrings(),
                        from,
                        // Missions completed are remembered per user, on every device (raidProgress.js).
                        progressScope: uid,
                        services: {
                            loadProfile: loadRageProfile,
                            purchase: purchaseRageItem,
                            submitScore: submitRageScore,
                            saveProgress: saveRageProgress,
                            loadLeaderboard: loadRageLeaderboard,
                            setName: setRageName,
                            getGold: () => goldRef.current,
                            getOpenTasksToday: () => openTasksRef.current,
                            getProjectColor: projectId => {
                                const projects = readProjectsMap()
                                const project = projects && projects[projectId]
                                const color = project && PROJECT_COLOR_SYSTEM[project.color]
                                return color ? color.MARKER : null
                            },
                        },
                        onExit: () => {
                            arenaRef.current = null
                            activeRef.current = false
                            if (mountedRef.current) setActive(false)
                        },
                    })
                })
                .catch(error => {
                    console.warn('[rage mode] Could not start the arena', error)
                    activeRef.current = false
                    if (mountedRef.current) setActive(false)
                })
        },
        [available, uid]
    )

    return { available, active, launch }
}
