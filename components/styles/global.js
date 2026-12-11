import { Dimensions } from 'react-native'
import MyPlatform from '../MyPlatform'
import { alphaColor, themed } from '../../Themes/colorMode'

export const em2px = em => {
    const base = 1 / 16
    const px = em / base

    return px
}

/**
 * Convert a hexadecimal color to RGBa
 * @param hexColor
 * @param alpha
 * @returns {string}
 */
export const hexColorToRGBa = (hexColor, alpha) => {
    // Light/dark palette tokens (`var(--ad-…)`) get their own alpha variable per mode.
    if (typeof hexColor === 'string' && hexColor.startsWith('var(')) return alphaColor(hexColor, alpha || 1)
    hexColor = hexColor.replace('#', '')
    let r = parseInt(hexColor.length === 3 ? hexColor.slice(0, 1).repeat(2) : hexColor.slice(0, 2), 16)
    let g = parseInt(hexColor.length === 3 ? hexColor.slice(1, 2).repeat(2) : hexColor.slice(2, 4), 16)
    let b = parseInt(hexColor.length === 3 ? hexColor.slice(2, 3).repeat(2) : hexColor.slice(4, 6), 16)
    if (alpha) {
        return `rgba(${r},${g},${b},${alpha})`
    } else {
        return `rgb(${r},${g},${b})`
    }
}

export const windowTagStyle = () => {
    const { osType, browserType } = MyPlatform
    if (osType === 'windows' && (browserType === 'edge' || browserType === 'chrome')) {
        return { paddingTop: 1 }
    }
}

export const sideMenuLabelColor = 'rgb(108,143,201)'
export const tasksViewLabelColor = themed.Text03

export const colors = {
    // Values marked themed.* are CSS variables that switch between the light and dark palette
    // (Themes/colorMode.js). The rest are accents that read well in both modes.
    Surface: themed.Surface,
    SurfaceRaised: themed.SurfaceRaised,
    AppBackground: themed.AppBackground,
    Backdrop: themed.Backdrop,
    Shadow: themed.Shadow,
    funnyWhite: hexColorToRGBa('#FFFFFF', 0.2),

    UtilityRed100: themed.UtilityRed100,
    UtilityRed112: themed.UtilityRed112,
    UtilityRed125: themed.UtilityRed125,
    UtilityRed150: themed.UtilityRed150,
    UtilityRed200: '#E00000',
    UtilityRed300: '#BD0303',

    UtilityBlue100: themed.UtilityBlue100,
    UtilityBlue112: themed.UtilityBlue112,
    UtilityBlue125: themed.UtilityBlue125,
    UtilityBlue150: themed.UtilityBlue150,
    UtilityBlue200: '#5AACFF',
    UtilityBlue300: '#0070E0',

    UtilityDarkBlue125: themed.UtilityDarkBlue125,
    UtilityDarkBlue300: '#0055FF',

    UtilityGreen100: themed.UtilityGreen100,
    UtilityGreen112: themed.UtilityGreen112,
    UtilityGreen125: themed.UtilityGreen125,
    UtilityGreen150: themed.UtilityGreen150,
    UtilityGreen200: '#00C282',
    UtilityGreen300: '#07A873',

    UtilityYellow100: themed.UtilityYellow100,
    UtilityYellow112: themed.UtilityYellow112,
    UtilityYellow125: themed.UtilityYellow125,
    UtilityYellow150: themed.UtilityYellow150,
    UtilityYellow200: '#FFAE47',
    UtilityYellow300: '#F58E0A',

    UtilityLime100: themed.UtilityLime100,
    UtilityLime112: themed.UtilityLime112,
    UtilityLime125: themed.UtilityLime125,
    UtilityLime150: themed.UtilityLime150,
    UtilityLime200: '#B5C200',
    UtilityLime300: '#A8A700',

    UtilityOrange100: themed.UtilityOrange100,
    UtilityOrange112: themed.UtilityOrange112,
    UtilityOrange125: themed.UtilityOrange125,
    UtilityOrange150: themed.UtilityOrange150,
    UtilityOrange200: '#FF7043',
    UtilityOrange300: '#E64A19',
    UtilityOrange400: '#FFC887',

    UtilityViolet100: themed.UtilityViolet100,
    UtilityViolet112: themed.UtilityViolet112,
    UtilityViolet125: themed.UtilityViolet125,
    UtilityViolet150: '#A16BFF',
    UtilityViolet200: '#8743FF',
    UtilityViolet300: '#702EE6',

    Green125: themed.UtilityGreen125,
    Green300: '#07A873',
    Green400: '#057651',
    Yellow300: '#F58E0A',
    Yellow400: '#A66007',
    Yellow112: themed.UtilityYellow112,
    Yellow125: themed.UtilityYellow125,
    Violet125: themed.UtilityViolet125,
    Violet150: '#A16BFF',
    Violet300: '#702EE6',
    Grey100: themed.Grey100,
    Grey200: themed.Grey200,
    Grey300: themed.Grey300,
    Grey400: themed.Grey400,
    Grey500: themed.Grey500Bg,
    Red200: '#E00000',
    Text01: themed.Text01,
    Text02: themed.Text02,
    Text03: themed.Text03,
    Text04: themed.Text04,
    Gray200: themed.Grey200,
    Gray300: themed.Grey300,
    Gray400: themed.Grey400,
    Gray500: themed.Gray500,
    Secondary100: '#4F66BA',
    // Popup navies: themed so popups match the Undo bar in dark mode (docs/claude/dark-mode.md)
    Secondary200: themed.PopupControl,
    Secondary250: '#172C78',
    Secondary300: themed.PopupRaised,
    Secondary400: themed.Popup,
    SecondaryButton: themed.SecondaryButton,
    Primary100: '#007FFF',
    Primary200: '#0C66FF',
    Primary300: '#0D55CF',
    Primary350: '#0C4DBB',
    Primary400: '#0A44A5',
    ProjectColor100: '#06EEC1',
    ProjectColor200: '#E17055',
    ProjectColor300: '#7F71EA',
    ProjectColor400: '#00CEC9',
    ProjectColor500: '#FDCB6E',
    ProjectColor600: '#1DE686',
    ProjectColor700: '#FB70A1',
    ProjectColor800: '#45AFFC',
    ProjectColor900: '#B4E44E',
    ProjectColor1000: '#E06EFD',
    UtilityBlue: themed.UtilityBlue100,
}

export const collabColors = [
    '#e57373',
    '#ef5350',
    '#ff1744',
    '#d50000',
    '#f06292',
    '#ec407a',
    '#ff4081',
    '#f50057',
    '#ba68c8',
    '#ab47bc',
    '#e040fb',
    '#d500f9',
    '#b39ddb',
    '#9575cd',
    '#7e57c2',
    '#7c4dff',
    '#651fff',
    '#9fa8da',
    '#7986cb',
    '#536dfe',
    '#3d5afe',
    '#90caf9',
    '#64b5f6',
    '#448aff',
    '#2979ff',
    '#81d4fa',
    '#4fc3f7',
    '#40c4ff',
    '#00b0ff',
    '#80deea',
    '#4dd0e1',
    '#18ffff',
    '#00e5ff',
    '#80cbc4',
    '#4db6ac',
    '#64ffda',
    '#1de9b6',
    '#a5d6a7',
    '#81c784',
    '#69f0ae',
    '#00e676',
    '#c5e1a5',
    '#aed581',
    '#b2ff59',
    '#76ff03',
    '#e6ee9c',
    '#dce775',
    '#eeff41',
    '#c6ff00',
    '#fff59d',
    '#fff176',
    '#ffff00',
    '#ffea00',
    '#ffe082',
    '#ffd54f',
    '#ffd740',
    '#ffc400',
    '#ffcc80',
    '#ffb74d',
    '#ffab40',
    '#ff9100',
    '#ffab91',
    '#ff8a65',
    '#ff6e40',
    '#ff3d00',
    '#bcaaa4',
    '#a1887f',
]

export const POPOVER_TABLET_WIDTH_V2 = 558
export const POPOVER_DESKTOP_WIDTH_V2 = 758

export const POPOVER_MOBILE_WIDTH = 304
export const POPOVER_TABLET_WIDTH = 368
export const POPOVER_DESKTOP_WIDTH = 432
export const SIDEBAR_MENU_WIDTH = 263
export const SIDEBAR_MENU_COLLAPSED_WIDTH = 56
// Sidebar row heights (2026-12-11, iPhone Duo P2): 4px less per section and link item and 8px less
// per project-level row (All projects, a project, Settings, the collapse button) than before (48 / 56),
// so more of the sidebar shows at once on every screen. Items keep Apple's 44pt touch target.
export const SIDEBAR_ITEM_HEIGHT = 44
export const SIDEBAR_ROW_HEIGHT = 48
// The main views' side margins on desktop (104) and on a middle screen (56), as CSS variables with
// those numbers as fallback: AnnaShell lets Alldone beside the chat use its pane's full width
// (AT-3121, anna.css) without each view knowing about the pane.
export const CONTENT_MARGIN = 'var(--ad-content-margin, 104px)'
export const CONTENT_MARGIN_TABLET = 'var(--ad-content-margin-tablet, 56px)'
export const SCREEN_BREAKPOINT_MIDDLE = 1052
export const SCREEN_BREAKPOINT = 970
export const SCREEN_BREAKPOINT_NAV = 818
export const SCREEN_BREAKPOINT_NAV_SIDEBAR_COLLAPSED = 611
// Above this width and up to SCREEN_BREAKPOINT_NAV an expanded sidebar is docked beside the phone
// layout instead of floating over it (`sidebarDocked`, responsiveLayout.js): the iPhone Duo's
// portrait inner display (669px) and small tablets keep the sidebar open next to a content area of
// phone width (2026-12-11). It matches MODAL_SHEET_BREAKPOINT (modals.js), where popups stop being
// bottom sheets.
export const SCREEN_BREAKPOINT_SIDEBAR_DOCKED = 640
export const SCREEN_SMALL_BREAKPOINT_NAV = 459

// Geometry of the icon-only action pills on the project lines (`AddTaskTag`,
// `AddGoalTag`) once `smallScreenNavigation` drops their labels.
//
// The height is fixed by the row, not by the pill: `TagsArea.container` and
// `AllProjectsLine.leftContainer` are both `height: 24, maxHeight: 24` inside a
// 56px header row that has only 25px of slack under its `paddingTop`, so a
// taller pill is clipped and misaligns the whole cluster. Width is therefore the
// only axis available, and a bare 24x24 box around a 16px icon was a genuinely
// hard-to-hit target on a phone. 40px keeps the capsule compact while making the
// tap area ~67% bigger; the clusters are `flexShrink: 0` and the title block on
// their left is the one that gives way (AT-2263), so the extra width is paid for
// in the project title's truncation point rather than in overflow.
//
// Shared rather than duplicated because the two pills sit side by side on the
// same rows: widening one without the other visibly desyncs the pair.
//
// NB: `hitSlop` is NOT an alternative here. react-native-web >= 0.19 rebuilt
// `TouchableOpacity` on `usePressEvents`, which never reads it, and it is absent
// from `modules/forwardedProps` so it is dropped before the DOM node exists -
// the same dead-prop trap as `title`, documented in `ProjectLineActionButton`.
export const PROJECT_LINE_TAG_HEIGHT = 24
export const PROJECT_LINE_TAG_MOBILE_WIDTH = 40

export const isSmallScreen = () => Dimensions.get('window').width < SCREEN_BREAKPOINT
export const getRandomCollabColor = () => collabColors[Math.floor(Math.random() * (collabColors.length - 1))]

const styles = {
    title1: {
        fontFamily: 'Roboto-Regular',
        fontSize: 56,
        lineHeight: 64,
        color: colors.Text01,
    },
    title2: {
        fontFamily: 'Roboto-Medium',
        fontSize: 40,
        lineHeight: 48,
        color: colors.Text01,
    },
    title3: {
        fontFamily: 'Roboto-Medium',
        fontSize: 32,
        lineHeight: 40,
        color: colors.Text01,
    },
    title4: {
        fontFamily: 'Roboto-Medium',
        fontSize: 24,
        lineHeight: 32,
        color: colors.Text01,
    },
    title5: {
        fontFamily: 'Roboto-Regular',
        fontSize: 24,
        lineHeight: 32,
    },
    title6: {
        fontFamily: 'Roboto-Medium',
        fontSize: 20,
        lineHeight: 28,
        color: colors.Text01,
    },
    title7: {
        fontFamily: 'Roboto-Medium',
        fontSize: 18,
        lineHeight: 26,
        color: colors.Text01,
    },
    subtitle1: {
        fontFamily: 'Roboto-Medium',
        fontSize: 16,
        lineHeight: 24,
        letterSpacing: em2px(0.01),
    },
    subtitle2: {
        fontFamily: 'Roboto-Medium',
        fontSize: 14,
        lineHeight: 22,
        letterSpacing: em2px(0.01),
        color: colors.Text01,
    },
    body1: {
        fontFamily: 'Roboto-Regular',
        fontSize: 16,
        lineHeight: 24,
        letterSpacing: em2px(0.02),
        color: colors.Text01,
    },
    body2: {
        fontFamily: 'Roboto-Regular',
        fontSize: 14,
        lineHeight: 22,
        letterSpacing: em2px(0.02),
        color: colors.Text01,
    },
    body3: {
        fontFamily: 'Roboto-Regular',
        fontSize: 11,
        lineHeight: 20,
        letterSpacing: em2px(0.03),
        color: colors.Text03,
    },
    caption1: {
        fontFamily: 'Roboto-Medium',
        fontSize: 12,
        lineHeight: 20,
        letterSpacing: em2px(0.03),
        color: colors.Text01,
    },
    caption2: {
        fontFamily: 'Roboto-Regular',
        fontSize: 12,
        lineHeight: 20,
        letterSpacing: em2px(0.03),
        color: colors.Text01,
    },
    overline: {
        fontFamily: 'Roboto-Regular',
        fontSize: 11,
        lineHeight: 20,
        letterSpacing: 1.5,
        color: colors.Text01,
    },
    overlineNormal: {
        fontFamily: 'Roboto-Regular',
        fontSize: 16,
        lineHeight: 22,
        letterSpacing: 0.5,
        fontWeight: 700,
        color: '#FFF',
    },
    button: {
        fontFamily: 'Roboto-Medium',
        fontSize: 14,
        lineHeight: 14,
        letterSpacing: em2px(0.05),
        color: colors.Text01,
    },
    buttonLabel: {
        fontFamily: 'Roboto-Medium',
        fontStyle: 'normal',
        fontSize: 14,
        lineHeight: 14,
        letterSpacing: em2px(0.05),
    },
    masterButton: {
        fontFamily: 'Roboto-Medium',
        fontSize: 24,
        lineHeight: 32,
        color: colors.Text01,
    },
    inactiveWhite: {
        color: 'white',
        opacity: 0.8,
    },
    activeWhite: {
        color: 'white',
    },
    inactiveGray: {
        color: themed.Grey400,
    },
    inactiveGray2: {
        color: colors.Text03,
    },
    impressumText: {
        fontFamily: 'Roboto-Regular',
        fontSize: 16,
        lineHeight: 24,
        letterSpacing: em2px(0.02),
        color: colors.Text01,
    },
    indicatorText: {
        fontFamily: 'Roboto-Regular',
        fontWeight: 'bold',
        fontSize: 9,
        lineHeight: 10,
        color: '#ffffff',
    },
}

export default styles
