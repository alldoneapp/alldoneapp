// iPhone Duo P2 (2026-12-11). Wide and short: landscape, at least a large phone's width, and too low
// for the video above the sign-in (480px of video, the logo, the title, the button and the terms).
// The Duo's inner display in landscape (951×669) is one; so are phones and tablets in landscape.
export const isSideBySideLogin = (width, height) => width >= 640 && width > height && height < 760
