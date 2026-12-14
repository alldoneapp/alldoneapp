import React, { useEffect, useState } from 'react'
import { View } from 'react-native'

import { loadLottie, loadLottieAnimationData } from './loadLottieAnimation'

// Settled loads by animation name. The names are a fixed set, so this never grows past it.
const loadedByName = new Map()
const pendingByName = new Map()

const unwrap = module => (module && module.default !== undefined ? module.default : module)

export const loadLazyLottie = name => {
    if (loadedByName.has(name)) return Promise.resolve(loadedByName.get(name))
    if (!pendingByName.has(name)) {
        const pending = Promise.all([loadLottie(), loadLottieAnimationData(name)])
            .then(([lottieModule, dataModule]) => {
                const loaded = { Lottie: unwrap(lottieModule), animationData: unwrap(dataModule) }
                loadedByName.set(name, loaded)
                return loaded
            })
            .finally(() => pendingByName.delete(name))
        pendingByName.set(name, pending)
    }
    return pendingByName.get(name)
}

/**
 * A Lottie animation that loads lottie-web and its JSON on first render (see
 * `loadLottieAnimation.js`). Until then, and if loading fails (offline before the chunk was
 * cached), it keeps the animation's box empty, so the layout does not move.
 *
 * @param {object} props
 * @param {string} props.animation one of the names in `loadLottieAnimation.js`
 */
export default function LazyLottie({ animation, style, ...lottieProps }) {
    const [loaded, setLoaded] = useState(() => loadedByName.get(animation) || null)

    useEffect(() => {
        let active = true
        setLoaded(loadedByName.get(animation) || null)
        loadLazyLottie(animation).then(
            result => active && setLoaded(result),
            error => console.warn('Could not load animation', animation, error?.message || error)
        )
        return () => {
            active = false
        }
    }, [animation])

    if (!loaded) return <View testID={`lazy-lottie-${animation}`} style={style} />
    const { Lottie, animationData } = loaded
    return <Lottie animationData={animationData} style={style} {...lottieProps} />
}

export const __resetLazyLottieForTests = () => {
    loadedByName.clear()
    pendingByName.clear()
}
