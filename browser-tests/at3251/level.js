/**
 * Synthetic microphone levels for the harness (`?level=`):
 *   speech       syllable-like bursts with short pauses, peaks ~0.05–0.35 like real dictation
 *   silence      a quiet room: noise under the waveform's floor
 *   unavailable  the level cannot be measured (no Web Audio / suspended iOS AudioContext) → null
 * `window.__level` can switch it at runtime.
 */
const params = new URLSearchParams(window.location.search)
window.__level = params.get('level') || 'speech'

export function syntheticLevel(now = performance.now()) {
    const mode = window.__level
    if (mode === 'unavailable') return null
    if (mode === 'silence') return 0.004 + 0.002 * Math.random()
    const t = now / 1000
    const phrase = Math.sin(t * 0.9) > -0.55 ? 1 : 0.05
    const syllable = Math.abs(Math.sin(t * Math.PI * 4.2)) ** 1.5
    const accent = 0.55 + 0.45 * Math.abs(Math.sin(t * 1.7))
    return Math.max(0.004, 0.33 * phrase * syllable * accent + 0.01 * Math.random())
}
