import { useSelector } from 'react-redux'
import {
    alphaColor,
    COLOR_MODE_DARK,
    COLOR_MODE_LIGHT,
    contrastRatio,
    DARK_PALETTE,
    mixHex,
    modeColor,
    resolveColor,
    tintForContrast,
} from '../../../../Themes/colorMode'
import { PROJECT_COLOR_DEFAULT, PROJECT_COLOR_SYSTEM } from '../../../../Themes/Modern/ProjectColors'
import { CHAT_OWN_SURFACE } from './chatColors'

// AT-3395: a message (or activity card) about another project than the chat it is shown in takes a
// quiet tint, an edge and a chip of that project. Used by Assistant Mode, the object chats and the
// comment popup. "Another" is measured against the project of the thread on screen, like the
// "Project · Actor" line of the activity cards (AT-3046).

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value)

/**
 * The project a message is about, from the structured references the server stores, or ''. Never
 * from the message's words or links:
 *   sourceObject  what a notice of Anna is about (functions/Assistant/noticeSourceObject.js)
 *   replyTarget   the task chat a notice asks the user to answer in (AT-3244)
 *   mirroredFrom  where a result copied into the WhatsApp day topic was produced
 */
export const getMessageSourceProjectId = message =>
    [message?.sourceObject, message?.replyTarget, message?.mirroredFrom]
        .map(reference => reference?.projectId)
        .find(validId) || ''

// White text on your own bubble: at least the contrast it has on the plain blue (chatColors.js).
const OWN_TEXT_CONTRAST = 4.8
const DARK_SURFACE_CONTRAST = 1.25
const DARK_BORDER_CONTRAST = 2

// Your own bubble stays blue: a fifth of the project colour, darkened until white text reads on it.
const getOwnSurface = (marker, mode) => {
    let surface = mixHex(marker, resolveColor(CHAT_OWN_SURFACE, mode), 0.2)
    while (contrastRatio('#FFFFFF', surface) < OWN_TEXT_CONTRAST) surface = mixHex('#000000', surface, 0.04)
    return surface
}

// In dark mode one fixed contrast against the page, so every project colour is equally quiet.
const getTones = color => {
    const { MARKER } = PROJECT_COLOR_SYSTEM[color]
    const light = name => resolveColor(PROJECT_COLOR_SYSTEM[color][name], COLOR_MODE_LIGHT)
    const dark = contrast => tintForContrast(MARKER, DARK_PALETTE.Surface, contrast)
    return {
        page: {
            other: {
                // Between the two palest pastels: as quiet as the plain answer, but a hue of its own.
                backgroundColor: modeColor(
                    mixHex(light('PROJECT_ITEM_ACTIVE'), light('PROJECT_ITEM_SECTION_ITEM'), 0.5),
                    dark(DARK_SURFACE_CONTRAST)
                ),
                borderColor: modeColor(light('PROJECT_ITEM_SECTION_ACTIVE'), dark(DARK_BORDER_CONTRAST)),
            },
            own: {
                backgroundColor: modeColor(
                    getOwnSurface(MARKER, COLOR_MODE_LIGHT),
                    getOwnSurface(MARKER, COLOR_MODE_DARK)
                ),
                borderColor: MARKER,
            },
        },
        // The comment popup is a dark card in both modes, so the tint is laid over it.
        popup: {
            other: { backgroundColor: alphaColor(MARKER, 0.18), borderColor: alphaColor(MARKER, 0.5) },
            own: { borderColor: MARKER },
        },
    }
}

const PROJECT_TONES = Object.fromEntries(Object.keys(PROJECT_COLOR_SYSTEM).map(color => [color, getTones(color)]))

/**
 * A project's colour as everywhere in the app: a missing or invalid one is the default colour, and
 * a project this session does not know has none ('').
 */
export const selectProjectColor = (state, projectId) => {
    const project = projectId ? state.loggedUserProjectsMap?.[projectId] : null
    if (!project) return ''
    return Object.hasOwn(PROJECT_COLOR_SYSTEM, project.color) ? project.color : PROJECT_COLOR_DEFAULT
}

/**
 * `{ projectId, name, color, tones }` when `sourceProjectId` is another project than the chat's and
 * known to this session, else null: the message keeps its usual role colours.
 */
export const useForeignProject = (sourceProjectId, currentProjectId) => {
    const projectId = sourceProjectId && currentProjectId && sourceProjectId !== currentProjectId ? sourceProjectId : ''
    const color = useSelector(state => selectProjectColor(state, projectId))
    const name = useSelector(state => (projectId && state.loggedUserProjectsMap?.[projectId]?.name) || '')
    return color ? { projectId, name, color, tones: PROJECT_TONES[color] } : null
}

export const useForeignMessageProject = (message, currentProjectId) =>
    useForeignProject(getMessageSourceProjectId(message), currentProjectId)
