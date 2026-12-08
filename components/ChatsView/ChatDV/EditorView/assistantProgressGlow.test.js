/**
 * AT-3238: the live "assistant is working" card glows blue → violet instead of the old flat
 * `#DFE7FA` border (a white outline in dark mode); Assistant Mode's workspace frame glows in the
 * same colours while a tool changes it. The rendering in real Chromium (both themes, reduced
 * motion, no layout shift, compositor-only keyframes) is pinned by `browser-tests/at3238`.
 */
import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { StyleSheet } from 'react-native'

import AssistantProgress from './AssistantProgress'
import { GLOW_COLORS, getAnnaWorkingGlowVariables, getGlowPhaseDelays } from './assistantProgressGlow'
import { ANNA_THEME_VARIABLES } from '../../../Anna/annaThemeVariables'

let mockReducedMotion = false
jest.mock('../../../UIComponents/Ghosts/ghostAnimation', () => ({
    useReducedMotion: () => mockReducedMotion,
}))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: key => key }))

const fs = require('fs')
const path = require('path')
const annaCss = fs.readFileSync(path.join(__dirname, '../../../Anna/anna.css'), 'utf8')
const progressSource = fs.readFileSync(path.join(__dirname, 'AssistantProgress.js'), 'utf8')

const render = props => {
    let tree
    act(() => {
        tree = renderer.create(<AssistantProgress activity={{ phase: 'thinking', startedAt: 1 }} {...props} />)
    })
    const style = testID => StyleSheet.flatten(tree.root.findByProps({ testID }).props.style)
    return { tree, style }
}

describe('AssistantProgress glow (AT-3238)', () => {
    afterEach(() => {
        mockReducedMotion = false
    })

    it('no longer draws the light #DFE7FA border that showed as a white outline in dark mode', () => {
        expect(progressSource).not.toMatch(/border(Color|Width)/)
        const { style } = render()
        expect(style('assistant-progress-card').borderWidth).toBeUndefined()
        expect(style('assistant-progress').borderWidth).toBeUndefined()
    })

    it('keeps the card geometry of the 1px border: the ring is the frame padding', () => {
        const { style } = render()
        expect(style('assistant-progress')).toEqual(expect.objectContaining({ padding: 1, borderRadius: 12 }))
        expect(style('assistant-progress-card')).toEqual(expect.objectContaining({ padding: 10, borderRadius: 11 }))
    })

    it('breathes and turns with motion allowed, on opacity and transform only', () => {
        const { style } = render()
        const halo = style('assistant-progress-glow-halo')
        const sweep = style('assistant-progress-glow-sweep')
        expect(halo.animationKeyframes).toEqual([{ '0%': { opacity: 0.45 }, '100%': { opacity: 1 } }])
        expect(halo.animationDuration).toBe('3.2s')
        expect(sweep.animationKeyframes).toEqual([
            { '0%': { transform: 'rotate(0deg)' }, '100%': { transform: 'rotate(360deg)' } },
        ])
        expect(sweep.animationDuration).toBe('6s')
        expect(halo.animationDelay).toMatch(/^-\d+ms$/)
        expect(sweep.animationDelay).toMatch(/^-\d+ms$/)
    })

    it('stands still under reduced motion and still glows', () => {
        mockReducedMotion = true
        const { style } = render()
        const halo = style('assistant-progress-glow-halo')
        const sweep = style('assistant-progress-glow-sweep')
        expect(halo.animationKeyframes).toBeUndefined()
        expect(sweep.animationKeyframes).toBeUndefined()
        expect(halo.opacity).toBe(0.8)
        expect(halo.boxShadow).toBeTruthy()
        expect(sweep.backgroundImage).toMatch(/^var\(--ad-mc-\d+\)$/)
        expect(GLOW_COLORS.light.arc).toMatch(/^conic-gradient/)
    })

    it('follows the colour mode on the page and always takes the dark glow on the popup card', () => {
        const page = render().style
        expect(page('assistant-progress-glow-halo').boxShadow).toMatch(/^var\(--ad-mc-\d+\)$/)
        expect(page('assistant-progress-glow-ring').backgroundImage).toMatch(/^var\(--ad-mc-\d+\)$/)
        const popup = render({ appearance: 'dark' }).style
        expect(popup('assistant-progress-glow-halo').boxShadow).toBe(GLOW_COLORS.dark.halo)
        expect(popup('assistant-progress-glow-ring').backgroundImage).toBe(GLOW_COLORS.dark.ring)
        expect(popup('assistant-progress-glow-sweep').backgroundImage).toBe(GLOW_COLORS.dark.arc)
    })

    it('hides the decorative layers from assistive technology and the pointer, keeping the live region', () => {
        const { tree, style } = render()
        for (const testID of ['assistant-progress-glow-halo', 'assistant-progress-glow-ring']) {
            expect(tree.root.findByProps({ testID }).props['aria-hidden']).toBe(true)
            expect(style(testID).pointerEvents).toBe('none')
            expect(style(testID).position).toBe('absolute')
        }
        const current = tree.root.findAllByProps({ testID: 'assistant-progress-step-text' }).pop()
        expect(current.props.accessibilityLiveRegion).toBe('polite')
    })

    it('keeps a remounted card in phase with the wall clock', () => {
        expect(getGlowPhaseDelays(12345)).toEqual({ sweep: '-345ms', breathe: '-5945ms' })
    })

    it('uses the Alldone blue and violet in both modes', () => {
        expect(GLOW_COLORS.light).toEqual(expect.objectContaining({ blue: '#0C66FF', violet: '#8743FF' }))
        expect(GLOW_COLORS.dark).toEqual(expect.objectContaining({ blue: '#5AACFF', violet: '#A16BFF' }))
    })
})

describe('Assistant Mode workspace frame glow (AT-3238)', () => {
    it('hands the glow variables to anna.css through the Anna theme', () => {
        const variables = getAnnaWorkingGlowVariables()
        for (const name of ['--anna-working-glow', '--anna-working-label-glow', '--anna-working-gradient'])
            expect(ANNA_THEME_VARIABLES[name]).toBe(variables[name])
        expect(variables['--anna-working-gradient']).toBe('linear-gradient(90deg, #0C66FF 0%, #8743FF 100%)')
    })

    it('lets the working frame glow with a still shadow (no per-frame repaint of the app)', () => {
        const working = annaCss.match(/\.anna-stage\.anna-stage-working \{[^}]*\}/)[0]
        expect(working).toMatch(/border-color: var\(--anna-accent\);/)
        expect(working).toMatch(/box-shadow: var\(--anna-working-glow\);/)
        expect(working).not.toMatch(/animation/)
    })

    it('lets the working label breathe, and stops it under reduced motion', () => {
        const label = annaCss.slice(annaCss.indexOf('Rises from the middle of the bottom bezel'))
        const labelRule = label.slice(0, label.indexOf('}'))
        expect(labelRule).toMatch(/background-image: var\(--anna-working-gradient\);/)
        expect(labelRule).toMatch(/animation: anna-working-glow-breathe 3\.2s ease-in-out infinite alternate;/)
        expect(annaCss).toMatch(
            /@media \(prefers-reduced-motion: reduce\) \{[^@]*\.anna-working-label \{\s*animation: none;/
        )
    })
})
