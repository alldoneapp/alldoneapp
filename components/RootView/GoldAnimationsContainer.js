import React, { useEffect, useMemo, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'

import GoldCoinFlight, { goldCoinsUnavailable } from './GoldCoins/GoldCoinFlight'
import { canRenderSkyline } from '../SettingsView/Profile/Achievements/Skyline/webglSupport'
import { currentReducedMotionPreference } from '../UIComponents/Ghosts/ghostAnimation'
import { loadLottieGoldFallback } from '../UIComponents/LazyLottie/loadLottieAnimation'
import { hideGoldChain, hideGoldCoin } from '../../redux/actions'

// The fallback pair, once its chunk has loaded. Shared by every mounted container.
let loadedFallback = null

/**
 * The reward animation for gold earned by completing a task. Where the browser can draw WebGL and
 * motion is welcome, real 3D coins fly from the checkbox into the Gold counter (`GoldCoinFlight`).
 * Everywhere else — no WebGL, reduced motion, or the 3D coins failing to start — it is the original
 * pair of Lottie animations: coins at the checkbox and a coin chain at the top bar. That pair and
 * lottie-web come as a chunk of their own (`loadLottieGoldFallback`), loaded as soon as this
 * container knows it needs them, so devices with 3D coins never load them at all.
 */
export default function GoldAnimationsContainer() {
    const dispatch = useDispatch()
    const showGoldChain = useSelector(state => state.showGoldChain)
    const showGoldCoin = useSelector(state => state.showGoldCoin)
    const coins3d = useMemo(() => canRenderSkyline() && !currentReducedMotionPreference(), [])
    const useFallback = !coins3d || goldCoinsUnavailable()
    const [fallback, setFallback] = useState(loadedFallback)

    useEffect(() => {
        if (!useFallback || fallback) return undefined
        let active = true
        loadLottieGoldFallback().then(
            module => {
                loadedFallback = module
                if (active) setFallback(module)
            },
            error => {
                console.warn('Could not load the gold animation', error?.message || error)
                // Nothing will play and dispatch the hides, so the flags must not stay raised.
                dispatch(hideGoldChain())
                dispatch(hideGoldCoin())
            }
        )
        return () => {
            active = false
        }
    }, [useFallback, fallback])

    if (!useFallback) return <GoldCoinFlight />
    if (!fallback) return null

    const { GoldChain, GoldEarnedAnimation } = fallback
    return (
        <>
            {showGoldChain && <GoldChain />}
            {showGoldCoin && <GoldEarnedAnimation />}
        </>
    )
}

export const __resetGoldAnimationsContainerForTests = () => {
    loadedFallback = null
}
