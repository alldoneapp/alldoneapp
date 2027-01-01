# Light / dark mode

Added 2026-11-11. Read this before touching colors, `components/styles/global.js`,
`Themes/`, or any new screen.

## How it works

- `Themes/colorMode.js` owns the mode. Preference `auto` (default) | `light` | `dark`;
  `auto` follows `prefers-color-scheme`, which the browser, the iOS app (Capacitor
  WKWebView) and the Android app (TWA) all report from the device setting, and it switches
  live when the OS switches (e.g. at sunset).
- Every color that differs between modes is a CSS custom property `var(--ad-<Token>)`.
  react-native-web passes `var(...)` colors straight to the DOM (`isWebColor`), so
  `StyleSheet.create` at module load still flips live: switching only changes
  `data-theme` on `<html>`, no reload or re-render.
- Palettes: `LIGHT_PALETTE` / `DARK_PALETTE` in `colorMode.js`. The `*100…*150` tints of
  the Utility families are derived in dark mode (accent mixed into the dark surface).
- `colors` in `components/styles/global.js` maps neutrals, text and tints to tokens
  (`colors.Text01`, `colors.Surface`, `colors.Grey300`, …). Accents (`Primary*`,
  `Secondary*`, `Utility*200/300`, project colors) stay hex and read fine on both.
- `Themes/ThemedColors.js` is the display version of `Themes/Colors.js`, used by the light
  ("modern") sidebar and top bar themes.
- Storage: `localStorage['alldone.colorMode']` (device, read by the inline boot script in
  `web-bundler/index.html` so the first paint and the `theme-color` meta are already right)
  and `users/{uid}.colorMode` (follows the user; `RootView` applies it). Settings row:
  `components/SettingsView/Customizations/Properties/Appearance.js`.
- The older "App theme" setting (`themeName`, Blue/Light) is the sidebar style and was
  relabelled "Sidebar theme" (Blue/Neutral). It is independent of light/dark.

## Rules

- New UI: use `colors.Surface` (not `'#ffffff'`) for backgrounds and `colors.Text0x` for
  text. White text/icons on colored buttons stay `'#ffffff'`.
- Never store a token. Values written to Firestore (highlight `hasStar`, project colors,
  editor text/background colors, `Themes/Colors.js`) stay plain hex.
- Stored light colors are mapped for display: `getHighlightDisplayColor(hex)` (dark tint of
  the same hue; white = surface), `adaptiveColor(hex)` (a `var()` doing the same for a
  hardcoded pastel background), and `PROJECT_COLOR_SYSTEM` tints are adaptive already.
- Anything that needs a concrete color (Animated color `interpolate`, canvas, three.js,
  chart libraries) must call `resolveColor` / `resolveColors` / `resolveSurfaceColor` and
  re-render through `useColorMode()`. Animated interpolation of a `var(...)` breaks.
  A token fails quietly elsewhere too: three.js warns `Unknown color model var(--ad-…)` and paints
  white, and a 2D canvas ignores the assignment and keeps its previous fill (the skyline's legends
  were white or took today's blue until 2026-12-11). Imperative code that cannot re-render listens
  with `subscribeColorMode`. A light source (lamp, glow, fire) resolves against the light palette,
  `resolveColor(token, COLOR_MODE_LIGHT)`: in dark mode a `*100…*150` tint is the accent mixed into
  the dark surface, so a lamp in it glows brown.
- Variants made at runtime (`alphaColor`, `modeColor`, `adaptiveColor`) are added with `insertRule`,
  so the text of `#alldone-color-mode-alpha` is empty: read its `sheet.cssRules`. Adding text made
  the browser parse every variant again for each new one, about 150 ms of a slow phone's start
  (AT-3457).
- Alpha: `alphaColor(token, a)` or `hexColorToRGBa(token, a)` (delegates). Never
  concatenate (`colors.Text03 + '33'`) on a token.
- Plain CSS files use `var(--ad-<Token>, <light fallback>)`. A light background without a
  token uses `var(--ad-hl-RRGGBB, #RRGGBB)` and must be listed in `CSS_ADAPTIVE_COLORS`.
- Popups are navy in light mode and one raised neutral card (`#1C2230`, the dark
  `SurfaceRaised`) in dark mode, and the Undo bar uses the same card. Tokens:
  `colors.Secondary400` (card), `Secondary300` (rows, hover, dividers) and `Secondary200`
  (chips, inner buttons) are `Popup`, `PopupRaised` and `PopupControl`; an edit form's field
  is `themed.PopupFieldBorder` + `PopupFieldFill`, its button bar `themed.PopupField` (recessed,
  darker than the card in dark mode); the card shadow is `themed.PopupShadow` (adds a hairline
  ring in dark mode). Never hardcode `'#091540'` / `'#162764'` or the shadow literal.
  For one release (!1041) the dark card was a step lighter (`#2A3141`) so a menu stood out from
  the page's cards; on 2026-12-14 Karsten chose "Backdrop heller, Popup dunkel" instead: the card
  is the dark `SurfaceRaised` again and the veil behind sheets and modals (`MODAL_BACKDROP_COLOR`
  = `themed.ModalScrim`) is a lighter grey in dark mode (`rgba(160,172,194,0.34)`), so the page
  under it is lighter than the card. Light mode keeps its veil (Text03 at 24%). Pinned by
  `colorMode.test.js`.
  Popovers (no sheet) get the same veil in dark mode (Karsten, same day): `AppPopover` adds
  `ad-popover-scrim` to the container of every popup that would be a sheet on a phone (`useSheet`),
  and `web-bundler/index.html` draws `var(--ad-ModalScrim)` as a 200vmax spread shadow of that
  container. A shadow takes no clicks, so a click beside the card still closes the popover; nested
  popovers stack their veils like nested sheets. Light mode keeps popovers without a veil.
  three.js / canvas code that wants the navy uses the hex.
- Popup content keeps the LIGHT palette in dark mode. It was designed for a navy card, so it
  uses light tokens (`Text04`, `Grey400`, `UtilityBlue125`) as text. `colorMode.js` re-declares
  every token except the popup's own surfaces with its light value inside
  `.react-tiny-popover-container` and `[data-ad-popup]` (the bottom sheet sets
  `dataSet={{ adPopup: 'true' }}`). A new popup surface outside those two needs that dataSet.
  Consequence: a popup whose root is `colors.Surface` stays white in dark mode.
- The way back: a card designed for the page that renders inside a popup (the VM agent
  question/approval card, `VmInteractionCard`, in a task's comment popup) marks its root with
  `dataSet={{ adPagePalette: 'true' }}` (`data-ad-page-palette`, `PAGE_PALETTE_SCOPE_ATTRIBUTE`).
  In dark mode that re-declares the dark values of every popup-scoped token (alpha variants and
  `modeColor` pairs included), so `colors.Grey100`, `Text01`, `UtilityBlue100` mean what they mean
  on the page. No effect in light mode or outside popups. Before 2026-11-13 the card was a white
  panel in the dark comment popup (AT-3039). Pinned by `Themes/colorMode.test.js` and
  `VmInteractionCard.test.js`.
- Chat cards (A2UI, `ChatUi/ChatUiCard.js`) carry the same marker on their root, and so does the
  panel the comment popup draws around them (`Comment.js`), so every card follows the mode on every
  surface (AT-3350; both were white in the dark popup). Their accents are `ChatUi/chatUiColors.js`:
  `Primary100` in light mode (Karsten, 2026-12-23: light mode stays as it is, although captions are
  3.1:1 and links 3.8:1 there), lighter or stronger blues and a lighter red in dark mode, so all text
  reaches 4.5:1. A new catalog component takes its accents from there.
- The app hides every focus outline (`*:focus { outline: none }`, `HelperFunctions.setRootStyles`), so
  a new surface has no visible keyboard focus until it adds a `:focus-visible` rule. Chat cards do in
  `ChatUi/chatUi.css` (scope `data-ad-chat-ui`). Pinned by `ChatUi/ChatUiTheme.test.js` and
  `browser-tests/at3350` (contrast, ring and live switch in the chat, popup and Assistant Mode).
- Blue text on a blue tint (milestone date chips) uses `themed.AccentText`, not `Primary300`,
  which is too dark on the dark tint. For a runtime pair with no token (a project's own colour),
  `modeColor(lightValue, darkValue)` returns one `var()` that flips with the mode.
- Lines and fills that carry structure on a project card do not use the adaptive project tints:
  those are quiet backgrounds, and a violet project's goal frame came out at 1.05:1 on the dark
  card (blue at 1.5:1), so the task board lost its structure. `PROJECT_COLOR_SYSTEM` has its own
  entries, the light pastel in light mode and the project colour mixed to a fixed contrast against
  the dark card (`tintForContrast`): `PROJECT_ITEM_SECTION_BORDER` (the frame around a goal and its
  tasks, 2:1; `ProjectSection` supplies it through `useProjectSectionBorder`), `PROJECT_GOAL_BAR`
  (goal progress fill, 1.3:1) and `PROJECT_GOAL_BOX_BORDER` (the empty percentage box). A new
  divider or outline on a project card takes one of these. Pinned by
  `Themes/Modern/ProjectColors.test.js`.
- A class component that resolves Animated colors in `render()` has no `useColorMode()`; it
  subscribes with `subscribeColorMode` and re-renders (see `GoalItemPresentation`).
- Glows and gradients (box-shadow and gradient strings) follow the mode through `modeColor` too;
  see the assistant working status (AT-3238, `assistantProgressGlow.js`) for the pattern.
- Never derive a background from a text token (`hexColorToRGBa(colors.Text01, …)`): `Text01`
  is near-white in dark mode. Floating bars with white text (the Undo bar) use `themed.Snackbar`
  and `themed.SnackbarShadow`.

## Known gaps (not yet themed)

- Login / onboarding / public booking pages that import `Themes/Colors` directly still use
  light colors where they hardcode them.
- Remaining hardcoded hex values that are not exact palette matches (e.g. one-off greys)
  and HTML/email templates rendered into iframes. (MCP Apps views are themed: the host sends the
  mode and resolved style variables, see `assistant-models-and-tools.md`, AT-3209.)
- Unstyled `<Text>` falls back to react-native-web's black. Give text a `colors.Text0x` color
  (the boot loading screens were black on the dark surface until this was fixed).

Tests: `Themes/colorMode.test.js`.
