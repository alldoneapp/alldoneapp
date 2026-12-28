import { Platform, StyleSheet } from 'react-native'

import { modeColor } from '../../../../Themes/colorMode'

/**
 * AT-3238: the frame of the live "assistant is working" card (`AssistantProgress`) is a softly
 * glowing blue → sky blue line instead of a flat border. Before, it was a hardcoded `#DFE7FA`, which
 * did not follow dark mode and read as a white outline around the card on the dark page.
 *
 * Three layers, none of which takes part in layout (the card keeps the exact size it had with a
 * 1px border, so nothing shifts when a run starts or ends):
 *   - halo:  a coloured box-shadow just outside the card that "breathes" (opacity only);
 *   - ring:  the 1px frame itself, a static blue → sky blue gradient;
 *   - sweep: a brighter arc of light that travels around the ring (rotate only).
 * Opacity and transform are the two properties the browser animates on the compositor, so the
 * glow never repaints the card's text and cannot flicker. Under `prefers-reduced-motion` both
 * animations are dropped and the same glow stands still.
 *
 * Colours: Alldone blue (`Primary200` #0C66FF, `UtilityBlue200` #5AACFF) and a sky blue (#38A3FF,
 * #8FD0FF), the family of the chat bubbles (chatColors.js); violet until 2026-12-28. Light mode uses the deeper tones at a
 * lower strength so the card stays calm on white; dark mode uses the lighter tones so the line
 * still reads on the dark surface. The card's own fill and text colours are in chatColors.js, so text
 * contrast does not depend on the glow. The workspace frame in Assistant Mode uses the same colours
 * (`anna.css`, `--anna-working-glow`), pinned by `assistantProgressGlow.test.js`.
 */

export const GLOW_COLORS = {
    light: {
        blue: '#0C66FF',
        sky: '#38A3FF',
        ring: 'linear-gradient(135deg, rgba(12,102,255,0.5) 0%, rgba(56,163,255,0.5) 100%)',
        arc: 'conic-gradient(from 0deg, rgba(12,102,255,0) 0deg, rgba(12,102,255,0) 200deg, rgba(12,102,255,0.95) 285deg, rgba(56,163,255,0.95) 330deg, rgba(56,163,255,0) 360deg)',
        halo: '0px 0px 10px rgba(12,102,255,0.2), 0px 2px 16px rgba(56,163,255,0.16)',
        dot: '0px 0px 6px rgba(12,102,255,0.45)',
        // Assistant Mode's workspace frame while a tool changes it (`anna.css`).
        workspace:
            '0px 0px 0px 1px rgba(12,102,255,0.12), 0px 0px 14px rgba(12,102,255,0.22), 0px 0px 28px rgba(56,163,255,0.14)',
        label: '0px 0px 12px rgba(56,163,255,0.45)',
    },
    dark: {
        blue: '#5AACFF',
        sky: '#8FD0FF',
        ring: 'linear-gradient(135deg, rgba(90,172,255,0.55) 0%, rgba(143,208,255,0.55) 100%)',
        arc: 'conic-gradient(from 0deg, rgba(90,172,255,0) 0deg, rgba(90,172,255,0) 200deg, rgba(143,198,255,1) 285deg, rgba(190,226,255,1) 330deg, rgba(143,208,255,0) 360deg)',
        halo: '0px 0px 12px rgba(90,172,255,0.3), 0px 0px 22px rgba(56,163,255,0.26)',
        dot: '0px 0px 8px rgba(90,172,255,0.7)',
        workspace:
            '0px 0px 0px 1px rgba(90,172,255,0.16), 0px 0px 16px rgba(90,172,255,0.3), 0px 0px 32px rgba(56,163,255,0.24)',
        label: '0px 0px 14px rgba(143,208,255,0.6)',
    },
}

export const GLOW_SWEEP_DURATION = '6s'
export const GLOW_BREATHE_DURATION = '3.2s'
const SWEEP_MS = 6000
const BREATHE_MS = 6400 // one full in-and-out cycle (two alternating 3.2s halves)

/**
 * The custom properties `anna.css` reads for the workspace frame and its "… is working here" label
 * (spread into `ANNA_THEME_VARIABLES`). The label keeps its white text on a gradient
 * of two deep blues in both modes (white on #0C66FF 4.9:1, on #0D55CF 6.6:1).
 */
export const getAnnaWorkingGlowVariables = () => ({
    '--anna-working-glow': modeColor(GLOW_COLORS.light.workspace, GLOW_COLORS.dark.workspace),
    '--anna-working-label-glow': modeColor(GLOW_COLORS.light.label, GLOW_COLORS.dark.label),
    '--anna-working-gradient': `linear-gradient(90deg, ${GLOW_COLORS.light.blue} 0%, #0D55CF 100%)`,
})

// The page card follows the colour mode; the popup card (`appearance="dark"`) is always a dark
// card (navy in light mode, raised neutral in dark mode), so it always takes the dark glow.
const pageGlow = key => modeColor(GLOW_COLORS.light[key], GLOW_COLORS.dark[key])

/**
 * Negative delays that put every card's animation at the same point of its cycle, derived from the
 * wall clock. A card that is replaced by another (the pending card becoming the live run card, a
 * remount after scrolling) continues the glow where it was instead of restarting it, and two cards
 * on screen glow in step.
 */
export const getGlowPhaseDelays = (now = Date.now()) => ({
    sweep: `-${now % SWEEP_MS}ms`,
    breathe: `-${now % BREATHE_MS}ms`,
})

const RADIUS = 12
const RING = 1

const web = (style, fallback = {}) => Platform.select({ web: style, default: fallback })

export const glowStyles = StyleSheet.create({
    // Replaces the old 1px border: the frame's padding is the ring, so the card inside keeps the
    // same outer size and its content the same position.
    frame: {
        position: 'relative',
        alignSelf: 'flex-start',
        width: '100%',
        padding: RING,
        borderRadius: RADIUS,
    },
    layer: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        borderRadius: RADIUS,
        pointerEvents: 'none',
    },
    halo: web({ boxShadow: pageGlow('halo') }),
    darkHalo: web({ boxShadow: GLOW_COLORS.dark.halo }),
    haloBreathing: web({
        animationKeyframes: [{ '0%': { opacity: 0.45 }, '100%': { opacity: 1 } }],
        animationDuration: GLOW_BREATHE_DURATION,
        animationDirection: 'alternate',
        animationIterationCount: 'infinite',
        animationTimingFunction: 'ease-in-out',
    }),
    haloStill: { opacity: 0.8 },
    ring: {
        overflow: 'hidden',
        ...web({ backgroundImage: pageGlow('ring') }, { borderWidth: 1, borderColor: GLOW_COLORS.light.blue }),
    },
    darkRing: web({ backgroundImage: GLOW_COLORS.dark.ring }, { borderColor: GLOW_COLORS.dark.blue }),
    // A square larger than the card's diagonal, centred on it, so the arc reaches every edge
    // while it turns. Only the 1px the card leaves free is ever visible.
    sweep: {
        position: 'absolute',
        top: '50%',
        left: '-15%',
        width: '130%',
        aspectRatio: 1,
        marginTop: '-65%',
        ...web({ backgroundImage: pageGlow('arc') }),
    },
    darkSweep: web({ backgroundImage: GLOW_COLORS.dark.arc }),
    sweepTurning: web({
        // Inside keyframes the transform must be a CSS string (see ghostAnimation.js).
        animationKeyframes: [{ '0%': { transform: 'rotate(0deg)' }, '100%': { transform: 'rotate(360deg)' } }],
        animationDuration: GLOW_SWEEP_DURATION,
        animationIterationCount: 'infinite',
        animationTimingFunction: 'linear',
    }),
    // Reduced motion: the arc rests on the top-left corner, where the header starts.
    sweepStill: web({ transform: 'rotate(-20deg)' }),
    card: {
        borderRadius: RADIUS - RING,
        overflow: 'hidden',
    },
    dot: web({ boxShadow: pageGlow('dot') }),
    darkDot: web({ boxShadow: GLOW_COLORS.dark.dot }),
})
