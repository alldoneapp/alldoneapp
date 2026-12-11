import { RAGE_LAYER_ATTRIBUTE } from './rageTargets'
import { HANGAR_ITEMS, MAX_BOMBS, MAX_CANNON_LEVEL } from './raidRun'
import { PICKUP_TYPES } from './raidPickups'

import { themed } from '../../Themes/colorMode'

/**
 * The raid's on-screen chrome, as plain DOM inside the arena's own layers (the arena is not React):
 * the status pill, the special-weapon bar, the boss bar, short announcements, the hangar between
 * missions and the game-over card. Nothing here owns game state; the arena passes it in.
 */

export const NARROW_HUD_WIDTH = 460
// The gap every overlay keeps to the screen edge (on top of the safe-area insets).
const EDGE = 12
// The width between the side safe-area insets. A `position: fixed` overlay ignores `<body>`'s
// padding, so on the iPhone Duo's outer display (an 84px status-bar column on the right, which the
// system keeps for itself: a tap there opens Control Center) a pill centred on the whole width ran
// its ✕ under the camera (2026-12-11). Overlays are centred in, and capped by, this width.
const SAFE_WIDTH = '(100vw - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px))'
const safeCentre = width =>
    `calc(env(safe-area-inset-left, 0px) + (${width}px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)) / 2)`

/**
 * The width the user can actually SEE. On a phone a page that overflows sideways widens the layout
 * viewport (`innerWidth`) past the screen, and `position: fixed` + `left: 50%` would then centre an
 * overlay on a point off to the right, pushing ✕ off screen.
 */
export const visibleWidth = () =>
    Math.min(
        window.innerWidth,
        document.documentElement.clientWidth || Infinity,
        (window.visualViewport && window.visualViewport.width) || Infinity
    )
// Likewise the visible height: bottom-anchored bars measured from a taller layout viewport end up
// below the screen.
export const visibleHeight = () =>
    Math.min(window.innerHeight, (window.visualViewport && window.visualViewport.height) || Infinity)

const FONT = 'Roboto, system-ui, sans-serif'
const NAVY = '#091540'

export const pillElement = (tag, style = {}) => {
    const element = document.createElement(tag)
    Object.assign(element.style, style)
    return element
}

const stopPointer = element => {
    element.addEventListener('pointerdown', event => event.stopPropagation())
    return element
}

export const hudButton = (label, text, onClick) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('aria-label', label)
    button.title = label
    button.textContent = text
    Object.assign(button.style, {
        pointerEvents: 'auto',
        border: 'none',
        background: 'rgba(255,255,255,0.14)',
        color: '#fff',
        minWidth: '30px',
        height: '30px',
        borderRadius: '15px',
        font: `600 14px ${FONT}`,
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 8px',
        boxSizing: 'border-box',
    })
    stopPointer(button)
    if (onClick)
        button.addEventListener('click', event => {
            event.stopPropagation()
            onClick()
        })
    return button
}

const wideButton = (text, primary, onClick) => {
    const button = hudButton(text, text, onClick)
    Object.assign(button.style, {
        height: 'auto',
        padding: 'clamp(8px, 2.4vw, 10px) clamp(10px, 3.6vw, 16px)',
        borderRadius: '16px',
        background: primary ? '#FFAE47' : 'rgba(255,255,255,0.14)',
        color: primary ? NAVY : '#FFFFFF',
        whiteSpace: 'nowrap',
    })
    return button
}

/**
 * A button that throws progress away asks twice: the first press turns it into "Sure? …" for a
 * few seconds, only a second press inside that window acts.
 */
const confirmingButton = (text, confirmText, onConfirm) => {
    let armed = false
    let timer = 0
    const button = wideButton(text, false, () => {
        if (armed) {
            clearTimeout(timer)
            armed = false
            button.textContent = text
            button.style.background = 'rgba(255,255,255,0.14)'
            onConfirm()
            return
        }
        armed = true
        button.textContent = confirmText
        button.style.background = '#E00000'
        timer = setTimeout(() => {
            armed = false
            button.textContent = text
            button.style.background = 'rgba(255,255,255,0.14)'
        }, 3000)
    })
    button.setAttribute('data-start-over', 'true')
    return button
}

const meter = (width, color) => {
    const track = pillElement('span', {
        display: 'inline-block',
        width,
        height: '8px',
        borderRadius: '4px',
        background: 'rgba(255,255,255,0.18)',
        overflow: 'hidden',
    })
    const fill = pillElement('span', {
        display: 'block',
        height: '100%',
        width: '100%',
        background: color,
        transition: 'width 200ms ease, background 200ms ease',
    })
    track.appendChild(fill)
    return { track, fill }
}

const fixedCentre = (zIndex, style) =>
    pillElement('div', {
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: String(zIndex),
        ...style,
    })

/**
 * Build every overlay. `actions` are the callbacks the buttons call: exit, toggleMute, bomb,
 * equip(id), buyHangar(id), launch, openGoldShop, playAgain, openHangar.
 */
export const buildRaidHud = ({ strings, zIndex, touch, muted, narrow, actions }) => {
    // On a phone the pill wraps onto a second row rather than running off the screen.
    const hud = fixedCentre(zIndex + 2, {
        top: 'calc(env(safe-area-inset-top, 0px) + 10px)',
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        alignItems: 'center',
        gap: narrow ? '4px 8px' : '10px',
        padding: narrow ? '5px 6px 5px 10px' : '5px 5px 5px 14px',
        // Sized to its content, capped at the screen: a fixed element at left: 50% would otherwise
        // only be offered half the screen and wrap far too early.
        width: 'max-content',
        maxWidth: `calc(${SAFE_WIDTH} - ${EDGE * 2}px)`,
        boxSizing: 'border-box',
        borderRadius: narrow ? '16px' : '20px',
        background: NAVY,
        boxShadow: '0 6px 24px rgba(9,21,64,0.35)',
        color: '#fff',
        font: `600 ${narrow ? 12 : 13}px ${FONT}`,
        whiteSpace: 'nowrap',
        userSelect: 'none',
        pointerEvents: 'none',
    })
    hud.setAttribute(RAGE_LAYER_ATTRIBUTE, 'hud')
    const mission = pillElement('span', { letterSpacing: '0.04em', textTransform: 'uppercase' })
    const scoreValue = pillElement('span', { fontVariantNumeric: 'tabular-nums', color: '#FFCE8F' })
    scoreValue.title = strings.score
    const creditsValue = pillElement('span', { fontVariantNumeric: 'tabular-nums', color: '#9CF0C8' })
    creditsValue.title = strings.credits
    const shield = meter(narrow ? '44px' : '76px', '#4FC3F7')
    shield.track.title = strings.shield
    const bombsValue = pillElement('span', { fontVariantNumeric: 'tabular-nums' })
    bombsValue.title = strings.bombs
    // On touch the 💣 button already shows the count; the pill needs the room.
    if (touch) bombsValue.style.display = 'none'
    const hint = pillElement('span', { color: 'rgba(255,255,255,0.6)', fontWeight: '400' })
    hint.textContent = strings.exitHint
    if (touch || narrow) hint.style.display = 'none'
    const greet = hudButton(strings.greet, '👋', actions.greet)
    // Only while there is progress to throw away.
    const restart = hudButton(strings.startOver, '↺', actions.requestStartOver)
    restart.style.display = 'none'
    restart.setAttribute('data-start-over', 'true')
    const mute = hudButton(muted ? strings.unmute : strings.mute, muted ? '🔇' : '🔊', actions.toggleMute)
    const exit = hudButton(strings.exit, '✕', actions.exit)
    // The combo: hidden until it is worth something, then ×1.5 … ×3 (×6 with a gold star).
    const comboValue = pillElement('span', {
        display: 'none',
        padding: '1px 7px',
        borderRadius: '9px',
        background: '#FF7043',
        color: '#FFFFFF',
        fontWeight: '800',
        fontVariantNumeric: 'tabular-nums',
        transition: 'transform 120ms ease',
    })
    comboValue.title = strings.combo
    hud.append(
        mission,
        scoreValue,
        comboValue,
        creditsValue,
        shield.track,
        bombsValue,
        hint,
        greet,
        restart,
        mute,
        exit
    )

    // The power-ups running, bottom left: an icon and a bar draining as it runs out.
    const buffBar = pillElement('div', {
        position: 'fixed',
        left: `calc(env(safe-area-inset-left, 0px) + ${EDGE}px)`,
        zIndex: String(zIndex + 2),
        display: 'flex',
        flexDirection: 'column-reverse',
        gap: '6px',
        pointerEvents: 'none',
    })
    buffBar.setAttribute(RAGE_LAYER_ATTRIBUTE, 'buffs')
    const buffChips = new Map()
    const setBuffs = list => {
        const ids = new Set(list.map(buff => buff.id))
        buffChips.forEach((chip, id) => {
            if (!ids.has(id)) {
                chip.root.remove()
                buffChips.delete(id)
            }
        })
        list.forEach(buff => {
            let chip = buffChips.get(buff.id)
            if (!chip) {
                const type = PICKUP_TYPES[buff.id]
                const root = pillElement('div', {
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 8px 4px 6px',
                    borderRadius: '14px',
                    background: NAVY,
                    boxShadow: '0 4px 16px rgba(9,21,64,0.3)',
                    color: '#FFFFFF',
                    font: `600 12px ${FONT}`,
                })
                root.setAttribute('data-buff', buff.id)
                const icon = pillElement('span', { fontSize: '16px' })
                icon.textContent = type.icon
                const track = pillElement('span', {
                    width: narrow ? '34px' : '54px',
                    height: '6px',
                    borderRadius: '3px',
                    background: 'rgba(255,255,255,0.18)',
                    overflow: 'hidden',
                })
                const fill = pillElement('span', { display: 'block', height: '100%', background: type.color })
                track.appendChild(fill)
                root.append(icon, track)
                buffBar.appendChild(root)
                chip = { root, fill }
                buffChips.set(buff.id, chip)
            }
            chip.fill.style.width = `${Math.max(0, Math.min(1, buff.share)) * 100}%`
        })
    }
    let shownCombo = 0
    const setCombo = (combo, multiplier) => {
        hud.dataset.combo = String(combo)
        if (multiplier <= 1) {
            comboValue.style.display = 'none'
            shownCombo = combo
            return
        }
        comboValue.style.display = 'inline-block'
        comboValue.textContent = `×${multiplier % 1 ? multiplier.toFixed(1) : multiplier}`
        if (combo !== shownCombo) {
            comboValue.style.transform = 'scale(1.25)'
            setTimeout(() => {
                comboValue.style.transform = 'scale(1)'
            }, 120)
        }
        shownCombo = combo
    }

    const help = fixedCentre(zIndex + 2, {
        padding: '8px 16px',
        borderRadius: '16px',
        background: 'rgba(9,21,64,0.8)',
        color: '#fff',
        font: `400 13px ${FONT}`,
        whiteSpace: narrow ? 'normal' : 'nowrap',
        maxWidth: `calc(${SAFE_WIDTH} - 32px)`,
        boxSizing: 'border-box',
        textAlign: 'center',
        pointerEvents: 'none',
        transition: 'opacity 600ms ease',
    })
    help.setAttribute(RAGE_LAYER_ATTRIBUTE, 'help')
    help.textContent = touch ? strings.touchHelp : strings.desktopHelp

    // The special weapons you own, bottom centre: tap one, or press its number.
    const weaponBar = fixedCentre(zIndex + 2, {
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        // Sized to its content, capped at the screen: a fixed element at left: 50% would otherwise
        // only be offered half the screen and wrap far too early.
        width: 'max-content',
        maxWidth: `calc(${SAFE_WIDTH} - ${EDGE * 2}px)`,
        boxSizing: 'border-box',
        gap: narrow ? '4px' : '6px',
        padding: '5px',
        borderRadius: '18px',
        background: NAVY,
        boxShadow: '0 6px 24px rgba(9,21,64,0.35)',
        userSelect: 'none',
        transition: 'opacity 300ms ease',
    })
    weaponBar.setAttribute(RAGE_LAYER_ATTRIBUTE, 'weapons')
    stopPointer(weaponBar)

    // On touch there is no Space bar: a big bomb button sits bottom right, under the thumb.
    const bombButton = hudButton(strings.bomb, '💣', actions.bomb)
    Object.assign(bombButton.style, {
        position: 'fixed',
        right: '16px',
        zIndex: String(zIndex + 2),
        width: '58px',
        height: '58px',
        borderRadius: '29px',
        fontSize: '24px',
        background: NAVY,
        boxShadow: '0 6px 24px rgba(9,21,64,0.35)',
        display: touch ? 'flex' : 'none',
    })
    bombButton.setAttribute(RAGE_LAYER_ATTRIBUTE, 'bomb')

    const bossBar = fixedCentre(zIndex + 2, {
        top: 'calc(env(safe-area-inset-top, 0px) + 56px)',
        width: `min(420px, calc(${SAFE_WIDTH} - 32px))`,
        display: 'none',
        flexDirection: 'column',
        gap: '4px',
        color: '#fff',
        font: `700 12px ${FONT}`,
        textAlign: 'center',
        textShadow: '0 1px 2px rgba(9,21,64,0.8)',
        pointerEvents: 'none',
    })
    bossBar.setAttribute(RAGE_LAYER_ATTRIBUTE, 'boss')
    const bossLabel = pillElement('div')
    const bossTrack = pillElement('div', {
        height: '10px',
        borderRadius: '5px',
        background: 'rgba(9,21,64,0.55)',
        overflow: 'hidden',
    })
    const bossFill = pillElement('div', {
        height: '100%',
        width: '100%',
        background: 'linear-gradient(90deg, #E00000, #FF7043)',
        transition: 'width 150ms ease',
    })
    bossTrack.appendChild(bossFill)
    bossBar.append(bossLabel, bossTrack)

    const toast = pillElement('div', {
        position: 'fixed',
        top: '36%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        zIndex: String(zIndex + 3),
        padding: narrow ? '10px 16px' : '12px 22px',
        borderRadius: '18px',
        background: NAVY,
        color: '#FFFFFF',
        font: `800 ${narrow ? 16 : 20}px ${FONT}`,
        boxShadow: '0 10px 40px rgba(9,21,64,0.45)',
        opacity: '0',
        transition: 'opacity 250ms ease',
        pointerEvents: 'none',
        // Long announcements wrap instead of being cut off at the screen edge.
        width: 'max-content',
        maxWidth: `min(460px, calc(${SAFE_WIDTH} - ${EDGE * 4}px))`,
        boxSizing: 'border-box',
        textAlign: 'center',
        lineHeight: '1.3',
    })
    toast.setAttribute(RAGE_LAYER_ATTRIBUTE, 'toast')

    let toastTimer = 0
    const showToast = (text, seconds = 1.8) => {
        toast.textContent = text
        toast.style.opacity = '1'
        clearTimeout(toastTimer)
        toastTimer = setTimeout(() => {
            toast.style.opacity = '0'
        }, seconds * 1000)
    }

    const update = run => {
        mission.textContent = narrow ? `🔥 ${run.mission}` : `🔥 ${strings.mission.replace('{n}', run.mission)}`
        scoreValue.textContent = `★ ${run.score.toLocaleString()}`
        creditsValue.textContent = `💳 ${run.credits.toLocaleString()}`
        const share = run.shield / run.maxShield
        shield.fill.style.width = `${share * 100}%`
        shield.fill.style.background = share > 0.5 ? '#4FC3F7' : share > 0.25 ? '#FFAE47' : '#E00000'
        bombsValue.textContent = `💣 ${run.bombs}`
        bombButton.textContent = `💣${run.bombs}`
        Object.assign(hud.dataset, {
            mission: String(run.mission),
            score: String(run.score),
            credits: String(run.credits),
            shield: String(run.shield),
            bombs: String(run.bombs),
        })
        placeBossBar()
    }

    const setMuted = isMuted => {
        mute.textContent = isMuted ? '🔇' : '🔊'
        mute.title = isMuted ? strings.unmute : strings.mute
        mute.setAttribute('aria-label', mute.title)
    }

    const renderWeapons = (weapons, owned, equipped) => {
        weaponBar.textContent = ''
        weapons.forEach((weapon, index) => {
            if (!owned.has(weapon.id)) return
            const label = strings.weapons && strings.weapons[weapon.id] ? strings.weapons[weapon.id].name : weapon.id
            const chip = hudButton(`${label} (${index + 1})`, weapon.icon, () => actions.equip(weapon.id))
            chip.setAttribute('data-weapon', weapon.id)
            Object.assign(chip.style, {
                width: narrow ? '32px' : '38px',
                height: narrow ? '30px' : '34px',
                minWidth: '0',
                borderRadius: '12px',
                fontSize: narrow ? '15px' : '18px',
                padding: '0',
                background: weapon.id === equipped ? '#FFAE47' : 'rgba(255,255,255,0.12)',
            })
            weaponBar.appendChild(chip)
        })
        // The Gold weapon shop, reachable in the middle of a mission too (B on a keyboard).
        const shop = hudButton(`${strings.shop} (B)`, '🛒', actions.openGoldShop)
        shop.setAttribute('data-shop', 'true')
        Object.assign(shop.style, {
            width: narrow ? '32px' : '38px',
            height: narrow ? '30px' : '34px',
            minWidth: '0',
            borderRadius: '12px',
            fontSize: narrow ? '15px' : '17px',
            padding: '0',
            background: 'rgba(255,255,255,0.12)',
        })
        weaponBar.appendChild(shop)
        hud.dataset.weapon = equipped
        layout()
    }

    // Everything bottom-anchored is placed against the VISIBLE height, which may be shorter than
    // the layout viewport on a phone.
    const layout = () => {
        const centre = safeCentre(visibleWidth())
        ;[hud, help, weaponBar, bossBar, toast].forEach(node => {
            node.style.left = centre
        })
        const height = visibleHeight()
        // The weapon bar sits on the bottom edge (it may wrap to two rows on a small phone); the
        // help line, the power-up chips and the bomb button all stack ABOVE it, never on it.
        weaponBar.style.top = `calc(${height}px - env(safe-area-inset-bottom, 0px) - ${EDGE}px)`
        weaponBar.style.transform = 'translate(-50%, -100%)'
        const barHeight = weaponBar.offsetHeight || 44
        const above = `calc(${height}px - env(safe-area-inset-bottom, 0px) - ${EDGE + barHeight + 8}px)`
        help.style.top = above
        help.style.transform = 'translate(-50%, -100%)'
        buffBar.style.bottom = 'auto'
        buffBar.style.top = above
        buffBar.style.transform = 'translateY(-100%)'
        bombButton.style.top = above
        bombButton.style.transform = 'translateY(-100%)'
        bombButton.style.right = `calc(env(safe-area-inset-right, 0px) + ${EDGE}px)`
        placeBossBar()
    }
    // The boss bar hangs just under the pill, however many rows the pill has wrapped to.
    const placeBossBar = () => {
        const bottom = hud.offsetHeight ? hud.offsetTop + hud.offsetHeight : 0
        bossBar.style.top = bottom ? `${bottom + 8}px` : 'calc(env(safe-area-inset-top, 0px) + 56px)'
    }
    layout()

    let canStartOver = false
    const hangar = buildHangar({ strings, zIndex: zIndex + 4, actions })
    const gameOver = buildGameOver({ strings, zIndex: zIndex + 4, actions, canStartOver: () => canStartOver })
    const profile = buildProfilePanel({ strings, zIndex: zIndex + 5, actions })
    const setCanStartOver = value => {
        canStartOver = !!value
        restart.style.display = canStartOver ? 'flex' : 'none'
        hud.dataset.saved = canStartOver ? 'true' : 'false'
    }

    return {
        elements: [
            hud,
            help,
            weaponBar,
            bombButton,
            buffBar,
            bossBar,
            toast,
            hangar.element,
            gameOver.element,
            profile.element,
        ],
        hud,
        help,
        weaponBar,
        bossBar,
        bossLabel,
        bossFill,
        hangar,
        gameOver,
        profile,
        setProfileStatus(status) {
            const waiting = status !== 'ready'
            ;[hud, help, weaponBar, bombButton, buffBar, bossBar, toast].forEach(element => {
                element.style.visibility = waiting ? 'hidden' : ''
            })
            profile.setStatus(status)
        },
        showToast,
        update,
        setMuted,
        setCanStartOver,
        setBuffs,
        setCombo,
        renderWeapons,
        layout,
        dispose() {
            clearTimeout(toastTimer)
        },
    }
}

const panel = zIndex => {
    const backdrop = pillElement('div', {
        position: 'fixed',
        inset: '0',
        zIndex: String(zIndex),
        display: 'none',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(9,21,64,0.35)',
        padding: `calc(env(safe-area-inset-top, 0px) + ${EDGE}px) calc(env(safe-area-inset-right, 0px) + ${EDGE}px) calc(env(safe-area-inset-bottom, 0px) + ${EDGE}px) calc(env(safe-area-inset-left, 0px) + ${EDGE}px)`,
        boxSizing: 'border-box',
    })
    stopPointer(backdrop)
    const card = pillElement('div', {
        width: '100%',
        maxWidth: '460px',
        maxHeight: '100%',
        overflowY: 'auto',
        background: NAVY,
        color: '#FFFFFF',
        borderRadius: '22px',
        boxShadow: '0 12px 48px rgba(9,21,64,0.5)',
        font: `400 14px ${FONT}`,
        padding: 'clamp(14px, 4.5vw, 20px) clamp(12px, 4.5vw, 20px) clamp(10px, 3vw, 14px)',
        boxSizing: 'border-box',
    })
    backdrop.appendChild(card)
    return { backdrop, card }
}

/** Loading progress precedes take-off; an unsuccessful read never offers an offline launch. */
const buildProfilePanel = ({ strings, zIndex, actions }) => {
    const { backdrop, card } = panel(zIndex)
    backdrop.setAttribute(RAGE_LAYER_ATTRIBUTE, 'profile')
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-modal', 'true')
    card.setAttribute('aria-label', strings.title)
    // A static launch badge costs no animation frames or image downloads. Wider outer AND inner
    // gutters keep the launch briefing comfortable on small phones, including safe areas.
    backdrop.style.paddingLeft = 'calc(env(safe-area-inset-left, 0px) + clamp(28px, 7vw, 56px))'
    backdrop.style.paddingRight = 'calc(env(safe-area-inset-right, 0px) + clamp(28px, 7vw, 56px))'
    card.style.padding = 'clamp(28px, 7vw, 40px) clamp(28px, 7vw, 40px) 28px'
    card.style.textAlign = 'center'
    card.style.background = 'linear-gradient(145deg, #152650, #091540 75%)'
    card.style.border = '1px solid rgba(255,206,143,0.2)'
    const badge = pillElement('div', {
        width: '76px',
        height: '76px',
        margin: '0 auto 20px',
        borderRadius: '24px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: '36px',
        background: 'rgba(255,174,71,0.12)',
        border: '1px solid rgba(255,174,71,0.3)',
        boxShadow: '6px 6px 0 rgba(255,174,71,0.06)',
    })
    // Pixel Anna uses the blonde/blue palette of rageModels, and works without emoji fonts.
    badge.innerHTML = `<svg viewBox="0 0 64 64" width="56" height="56" focusable="false" aria-hidden="true">
        <path fill="#8C95A8" d="M12 30h10v18H12zm30 0h10v18H42z"/>
        <path fill="#0C66FF" d="M12 30h4v18h-4zm36 0h4v18h-4z"/>
        <path fill="#FFAE47" d="M12 50h10v6h-3v6h-4v-6h-3zm30 0h10v6h-3v6h-4v-6h-3z"/>
        <path fill={themed.UtilityYellow125} d="M15 50h4v6h-4zm30 0h4v6h-4z"/>
        <path fill="#F7DC96" d="M20 6h24v4h4v20h-8V14H24v16h-8V10h4z"/>
        <path fill="#F7D6BD" d="M24 14h16v16H24zM18 40h6v6h-6zm22 0h6v6h-6z"/>
        <path fill="#DDB872" d="M16 26h8v6h-8zm24 0h8v6h-8z"/>
        <path fill="#2E2A33" d="M26 19h3v3h-3zm9 0h3v3h-3z"/>
        <path fill="#FFFFFF" d="M28 25h8v3h-8z"/>
        <path fill="#AFD0F4" d="M24 32h16v16H24zM18 32h6v8h-6zm22 0h6v8h-6z"/>
        <path fill="#C4DBF4" d="M24 32h16v3H24z"/>
        <path fill="#1D2B4F" d="M24 48h7v8h-7zm9 0h7v8h-7z"/>
        <path fill="#8DB5E4" d="M31 37h2v2h-2zm0 5h2v2h-2z"/>
    </svg>`
    badge.setAttribute('aria-hidden', 'true')
    const eyebrow = pillElement('div', {
        color: '#FFCE8F',
        fontSize: '11px',
        fontWeight: '700',
        letterSpacing: '2px',
        marginBottom: '10px',
    })
    eyebrow.textContent = strings.title.toLocaleUpperCase()
    const heading = pillElement('div', {
        fontWeight: '800',
        fontSize: 'clamp(22px, 5.6vw, 28px)',
        lineHeight: '1.2',
        marginBottom: '14px',
    })
    heading.textContent = strings.launchLoading
    const message = pillElement('div', { lineHeight: '1.6', color: 'rgba(255,255,255,0.78)' })
    message.setAttribute('role', 'status')
    message.setAttribute('aria-live', 'polite')
    const buttons = pillElement('div', { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '16px' })
    const retry = wideButton(strings.retry, true, actions.retryProfile)
    retry.setAttribute('data-retry-profile', 'true')
    const exit = wideButton(strings.exit, false, actions.exit)
    buttons.append(retry, exit)
    buttons.style.justifyContent = 'center'
    ;[retry, exit].forEach(button => {
        button.style.whiteSpace = 'normal'
        button.style.minHeight = '44px'
    })
    card.append(badge, eyebrow, heading, message, buttons)
    return {
        element: backdrop,
        focusNext(reverse) {
            const available = retry.disabled ? [exit] : [retry, exit]
            const current = available.indexOf(document.activeElement)
            available[(current + (reverse ? -1 : 1) + available.length) % available.length].focus()
        },
        setStatus(status) {
            if (status === 'ready' && backdrop.contains(document.activeElement)) document.activeElement.blur()
            backdrop.dataset.status = status
            backdrop.style.display = status === 'ready' ? 'none' : 'flex'
            const error = status === 'error' || status === 'save-error'
            const saving = status === 'saving' || status === 'save-error'
            card.setAttribute('aria-busy', status === 'loading' || status === 'saving' ? 'true' : 'false')
            heading.textContent = saving ? strings.saveHeading : strings.launchLoading
            message.textContent = saving
                ? error
                    ? strings.saveError
                    : strings.saveLoading
                : error
                  ? strings.profileError
                  : strings.profileLoading
            retry.style.display = error ? 'flex' : 'none'
            retry.disabled = !error
            if (status !== 'ready') (error ? retry : exit).focus()
        },
    }
}

const itemStatus = (strings, item, run) => {
    if (item.id === 'repair') return `${Math.round(run.shield)} / ${run.maxShield}`
    if (item.id === 'bomb') return `${run.bombs} / ${MAX_BOMBS}`
    if (item.id === 'cannon') return `${run.cannonLevel} / ${MAX_CANNON_LEVEL}`
    return `${run.maxShield}`
}

/**
 * The global leaderboard: the top five, where you stand if you are not among them, and the name
 * you play under (editable in place). Shown on the hangar and the game-over card. `set(state)`
 * takes `{ status: 'loading' | 'ready' | 'error', top, you, total, name, nameChosen, nameError }`.
 */
export const NAME_INPUT_ATTRIBUTE = 'data-rage-name-input'
const buildLeaderboard = ({ strings, actions }) => {
    const root = pillElement('div', {
        marginTop: '14px',
        padding: '12px 12px 10px',
        borderRadius: '14px',
        background: 'rgba(255,255,255,0.07)',
        textAlign: 'left',
    })
    root.setAttribute('data-leaderboard', 'true')
    let state = { status: 'loading' }
    let editing = false
    const text = (tag, content, style) => {
        const element = pillElement(tag, style)
        element.textContent = content
        return element
    }
    const row = (entry, you) => {
        const line = pillElement('div', {
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '4px 8px',
            borderRadius: '8px',
            background: you ? 'rgba(255,174,71,0.22)' : 'transparent',
            fontWeight: you ? '700' : '400',
        })
        line.setAttribute('data-rank', String(entry.rank))
        if (you) line.setAttribute('data-you', 'true')
        const medal = entry.rank === 1 ? '🥇' : entry.rank === 2 ? '🥈' : entry.rank === 3 ? '🥉' : `#${entry.rank}`
        line.append(
            text('span', medal, { width: '30px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }),
            text('span', you ? `${entry.name} (${strings.leaderboard.you})` : entry.name, {
                flex: '1',
                minWidth: '0',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
            }),
            text('span', entry.score.toLocaleString(), { color: '#FFCE8F', fontVariantNumeric: 'tabular-nums' })
        )
        return line
    }
    const render = () => {
        root.textContent = ''
        const labels = strings.leaderboard
        const header = pillElement('div', { display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '6px' })
        header.append(text('div', `🏆 ${labels.title}`, { font: `700 15px ${FONT}`, flex: '1' }))
        if (state.status === 'ready' && state.you)
            header.append(
                text(
                    'div',
                    labels.rank.replace('{rank}', state.you.rank).replace('{total}', state.total || state.you.rank),
                    { color: '#9CF0C8', fontWeight: '700', fontSize: '13px' }
                )
            )
        root.appendChild(header)
        if (state.status === 'loading')
            root.appendChild(text('div', labels.loading, { opacity: '0.7', fontSize: '13px' }))
        else if (state.status === 'error')
            root.appendChild(text('div', labels.error, { opacity: '0.7', fontSize: '13px' }))
        else {
            const top = state.top || []
            if (!top.length) root.appendChild(text('div', labels.empty, { opacity: '0.7', fontSize: '13px' }))
            top.forEach(entry => root.appendChild(row(entry, entry.you)))
            const youInTop = top.some(entry => entry.you)
            if (state.you && !youInTop) {
                root.appendChild(text('div', '⋯', { textAlign: 'center', opacity: '0.5', lineHeight: '12px' }))
                root.appendChild(row(state.you, true))
            }
            if (!state.you)
                root.appendChild(text('div', labels.notRanked, { opacity: '0.7', fontSize: '12px', marginTop: '4px' }))
        }
        // The name you play under, and changing it.
        const nameLine = pillElement('div', {
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            marginTop: '10px',
            fontSize: '12px',
            flexWrap: 'wrap',
        })
        if (editing) {
            const input = document.createElement('input')
            input.setAttribute(NAME_INPUT_ATTRIBUTE, 'true')
            input.type = 'text'
            input.maxLength = 20
            input.value = state.name || ''
            input.setAttribute('aria-label', labels.rename)
            Object.assign(input.style, {
                flex: '1',
                minWidth: '120px',
                padding: '7px 10px',
                borderRadius: '10px',
                border: '1px solid rgba(255,255,255,0.3)',
                background: 'rgba(255,255,255,0.1)',
                color: '#FFFFFF',
                font: `600 13px ${FONT}`,
                outline: 'none',
            })
            stopPointer(input)
            const save = wideButton(labels.save, true, () => actions.saveName(input.value))
            save.style.padding = '7px 12px'
            const cancel = wideButton('✕', false, () => {
                editing = false
                render()
            })
            cancel.style.padding = '7px 10px'
            nameLine.append(input, save, cancel)
            root.appendChild(nameLine)
            if (state.nameError)
                root.appendChild(
                    text('div', labels.invalidName, { color: '#FF8A80', fontSize: '12px', marginTop: '4px' })
                )
            setTimeout(() => {
                input.focus()
                input.select()
            }, 0)
        } else {
            nameLine.append(
                text('span', labels.playingAs.replace('{name}', state.name || '…'), { opacity: '0.8' }),
                (() => {
                    const edit = wideButton(`✎ ${labels.rename}`, false, () => {
                        editing = true
                        render()
                    })
                    edit.setAttribute('data-rename', 'true')
                    edit.style.padding = '4px 10px'
                    edit.style.fontSize = '12px'
                    return edit
                })()
            )
            root.appendChild(nameLine)
            root.appendChild(text('div', labels.public, { opacity: '0.5', fontSize: '11px', marginTop: '4px' }))
        }
    }
    render()
    return {
        element: root,
        set(next) {
            state = { ...state, ...next }
            if (next.nameSaved) editing = false
            render()
        },
        cancelEdit() {
            if (!editing) return false
            editing = false
            render()
            return true
        },
        isEditing: () => editing,
    }
}

/**
 * Between missions: the debrief, the credits you have, what they buy, the Gold weapon shop, and the
 * button that launches the next mission.
 */
const buildHangar = ({ strings, zIndex, actions }) => {
    const { backdrop, card } = panel(zIndex)
    const leaderboard = buildLeaderboard({ strings, actions })
    backdrop.setAttribute(RAGE_LAYER_ATTRIBUTE, 'hangar')
    let current = null

    const render = () => {
        if (!current) return
        const { run, debrief, message } = current
        card.textContent = ''
        const title = pillElement('div', { font: `800 20px ${FONT}`, marginBottom: '4px' })
        // Opened from the game-over card, it says what the lost game still earned.
        title.textContent = debrief.lost
            ? `💥 ${strings.missionLost.replace('{n}', debrief.mission)}`
            : `🏁 ${strings.missionComplete.replace('{n}', debrief.mission)}`
        const summary = pillElement('div', { color: 'rgba(255,255,255,0.75)', marginBottom: '12px' })
        summary.textContent = (debrief.lost ? strings.creditsKept : strings.debrief)
            .replace('{kills}', debrief.kills.toLocaleString())
            .replace('{credits}', debrief.credits.toLocaleString())
        const heading = pillElement('div', { display: 'flex', alignItems: 'center', gap: '10px', marginTop: '6px' })
        const label = pillElement('div', { font: `700 16px ${FONT}`, flex: '1' })
        label.textContent = `🛠️ ${strings.hangar}`
        const balance = pillElement('div', { color: '#9CF0C8', fontWeight: '700' })
        balance.textContent = `💳 ${run.credits.toLocaleString()} ${strings.credits}`
        heading.append(label, balance)
        card.append(title, summary, heading)

        HANGAR_ITEMS.forEach((item, index) => {
            const text = strings.hangarItems[item.id]
            const row = pillElement('div', {
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: '10px 0',
                borderTop: index ? '1px solid rgba(255,255,255,0.1)' : 'none',
            })
            row.setAttribute('data-hangar-item', item.id)
            const icon = pillElement('div', { fontSize: '24px', width: '32px', textAlign: 'center' })
            icon.textContent = item.icon
            const body = pillElement('div', { flex: '1', minWidth: '0' })
            const name = pillElement('div', { fontWeight: '600' })
            name.textContent = `${text.name} · ${itemStatus(strings, item, run)}`
            const description = pillElement('div', { color: 'rgba(255,255,255,0.65)', fontSize: '12px' })
            description.textContent = text.description
            body.append(name, description)
            if (message && message.id === item.id) {
                const note = pillElement('div', { fontSize: '12px', marginTop: '3px', color: '#FF8A80' })
                note.textContent = message.text
                body.appendChild(note)
            }
            let action
            if (!item.available(run)) {
                action = pillElement('span', { color: 'rgba(255,255,255,0.5)', fontSize: '13px', fontWeight: '600' })
                action.textContent = strings.maxed
            } else {
                action = wideButton(`💳 ${item.price(run)}`, run.credits >= item.price(run), () =>
                    actions.buyHangar(item.id)
                )
                action.style.padding = '7px 12px'
            }
            row.append(icon, body, action)
            card.appendChild(row)
        })

        const footer = pillElement('div', {
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            justifyContent: 'flex-end',
            marginTop: '14px',
        })
        const gold = wideButton(`🪙 ${strings.goldWeapons}`, false, actions.openGoldShop)
        const restart = confirmingButton(`↺ ${strings.startOver}`, strings.startOverConfirm, actions.startOver)
        const leave = wideButton(strings.exit, false, actions.exit)
        const launch = wideButton(`🚀 ${strings.launchMission.replace('{n}', run.mission + 1)}`, true, actions.launch)
        launch.setAttribute('data-launch', 'true')
        // The thing you came for first, full width; the rest share the row(s) below.
        launch.style.flex = '1 1 100%'
        ;[gold, restart, leave].forEach(button => {
            button.style.flex = '1 1 auto'
        })
        footer.append(launch, gold, restart, leave)
        card.appendChild(footer)
        card.appendChild(leaderboard.element)
    }

    return {
        element: backdrop,
        leaderboard,
        show(state) {
            current = state
            render()
            backdrop.style.display = 'flex'
        },
        update(state) {
            current = { ...current, ...state }
            render()
        },
        hide() {
            backdrop.style.display = 'none'
            current = null
        },
        isOpen: () => backdrop.style.display !== 'none',
    }
}

/** The game-over card: score, best, and "play again" / "exit". */
const buildGameOver = ({ strings, zIndex, actions, canStartOver }) => {
    const { backdrop, card } = panel(zIndex)
    backdrop.setAttribute(RAGE_LAYER_ATTRIBUTE, 'gameover')
    card.style.textAlign = 'center'
    card.style.maxWidth = '340px'
    const title = pillElement('div', { font: `800 22px ${FONT}`, marginBottom: '10px' })
    title.textContent = `💥 ${strings.gameOver}`
    const scoreLine = pillElement('div', { font: `700 30px ${FONT}`, color: '#FFCE8F' })
    const missionLine = pillElement('div', { color: 'rgba(255,255,255,0.7)', marginTop: '2px' })
    const bestLine = pillElement('div', { color: 'rgba(255,255,255,0.7)', marginTop: '4px' })
    const newBest = pillElement('div', { color: '#9CF0C8', fontWeight: '700', marginTop: '6px', display: 'none' })
    const keptLine = pillElement('div', { color: '#9CF0C8', marginTop: '6px', display: 'none' })
    newBest.textContent = `🏆 ${strings.newHighscore}`
    const buttons = pillElement('div', { display: 'flex', gap: '8px', justifyContent: 'center', marginTop: '16px' })
    const restart = confirmingButton(`↺ ${strings.startOver}`, strings.startOverConfirm, actions.startOver)
    buttons.style.flexWrap = 'wrap'
    // Spend the Gold on a better weapon before the next go.
    const shop = wideButton(`🪙 ${strings.goldWeapons}`, false, actions.openGoldShop)
    shop.setAttribute('data-shop', 'true')
    const again = wideButton(strings.playAgain, true, actions.playAgain)
    const leave = wideButton(strings.exit, false, actions.exit)
    // The credits this game earned are banked: spend them before the next go.
    const hangar = wideButton(`🛠️ ${strings.hangar}`, false, actions.openHangar)
    hangar.setAttribute('data-open-hangar', 'true')
    again.style.flex = '1 1 100%'
    ;[hangar, shop, restart, leave].forEach(button => {
        button.style.flex = '1 1 auto'
    })
    buttons.append(again, hangar, shop, restart, leave)
    const saveStatus = pillElement('div', { marginTop: '12px', fontSize: '12px', lineHeight: '1.5' })
    saveStatus.setAttribute('role', 'status')
    saveStatus.setAttribute('aria-live', 'polite')
    const saveMessage = pillElement('div')
    const retrySave = wideButton(strings.retry, false, actions.retrySave)
    retrySave.setAttribute('data-retry-save', 'true')
    retrySave.style.margin = '8px auto 0'
    saveStatus.append(saveMessage, retrySave)
    const leaderboard = buildLeaderboard({ strings, actions })
    card.style.maxWidth = '380px'
    card.append(title, scoreLine, missionLine, bestLine, newBest, keptLine, buttons, saveStatus, leaderboard.element)
    return {
        element: backdrop,
        leaderboard,
        show({ score, best, isNew, mission, credits = 0, kept = 0 }) {
            scoreLine.textContent = score.toLocaleString()
            missionLine.textContent = strings.mission.replace('{n}', mission)
            hangar.textContent = `🛠️ ${strings.hangar} · 💳 ${credits.toLocaleString()}`
            keptLine.textContent = strings.creditsKeptShort.replace('{credits}', kept.toLocaleString())
            keptLine.style.display = kept > 0 ? 'block' : 'none'
            bestLine.textContent = `${strings.best}: ${best.toLocaleString()}`
            newBest.style.display = isNew ? 'block' : 'none'
            restart.style.display = canStartOver() ? 'flex' : 'none'
            backdrop.style.display = 'flex'
        },
        setSaveStatus(status) {
            saveStatus.style.display = status === 'ready' ? 'none' : 'block'
            saveMessage.textContent = status === 'error' ? strings.saveError : strings.saveLoading
            retrySave.style.display = status === 'error' ? 'flex' : 'none'
            retrySave.disabled = status !== 'error'
        },
        update({ best, isNew }) {
            bestLine.textContent = `${strings.best}: ${best.toLocaleString()}`
            newBest.style.display = isNew ? 'block' : 'none'
        },
        hide() {
            backdrop.style.display = 'none'
        },
        isOpen: () => backdrop.style.display !== 'none',
    }
}
