/**
 * The one place Lottie and its animation files are loaded, as chunks of their own. Kept in a module
 * of its own so tests can replace it: Jest's Babel setup does not transform dynamic `import()`.
 *
 * lottie-web (~270 KB) and the animation JSON (~1 MB: the new-day stars, cloud and gold coin, the
 * fallback gold chain and coins) used to sit in the boot bundle. Webpack evaluates a JSON module into
 * a live object the moment the bundle runs, so every phone kept all of it in memory for animations
 * shown once a day, or never where the 3D coins run.
 */
const ANIMATION_LOADERS = {
    newDayStars: () => import(/* webpackChunkName: "lottie-new-day" */ '../../../assets/animations/stars.json'),
    newDayCloud: () => import(/* webpackChunkName: "lottie-new-day" */ '../../../assets/animations/cloud.json'),
    goldCoin: () => import(/* webpackChunkName: "lottie-new-day" */ '../../../assets/animations/coin-gold.json'),
}

export const loadLottie = () => import(/* webpackChunkName: "lottie" */ 'lottie-react')

export const loadLottieAnimationData = name => {
    const load = ANIMATION_LOADERS[name]
    return load ? load() : Promise.reject(new Error(`Unknown Lottie animation: ${name}`))
}

export const loadLottieGoldFallback = () => import(/* webpackChunkName: "gold-lottie" */ './lottieGoldFallback')
