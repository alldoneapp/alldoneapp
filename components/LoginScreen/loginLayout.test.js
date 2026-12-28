import { getLoginColumnLayout, getLoginInsetBalance, isSideBySideLogin } from './loginLayout'

describe('isSideBySideLogin', () => {
    it('puts the video beside the sign-in on wide, short windows', () => {
        expect(isSideBySideLogin(951, 669)).toBe(true)
        expect(isSideBySideLogin(844, 390)).toBe(true)
        expect(isSideBySideLogin(1024, 700)).toBe(true)
    })

    it('keeps the column on phones, portrait screens and tall desktop windows', () => {
        expect(isSideBySideLogin(466, 678)).toBe(false)
        expect(isSideBySideLogin(669, 951)).toBe(false)
        expect(isSideBySideLogin(1440, 900)).toBe(false)
    })
})

describe('getLoginColumnLayout', () => {
    it('tightens the spacing on the iPhone Duo outer display and keeps the video', () => {
        expect(getLoginColumnLayout(466, 678)).toEqual({ compact: true, videoHeight: 320 })
    })

    it('shrinks the video when the tight spacing is not enough, down to a minimum', () => {
        expect(getLoginColumnLayout(375, 667, { top: 20, bottom: 0 })).toEqual({ compact: true, videoHeight: 307 })
        expect(getLoginColumnLayout(320, 460)).toEqual({ compact: true, videoHeight: 160 })
    })

    it('leaves tall windows as they are', () => {
        expect(getLoginColumnLayout(430, 932, { top: 59, bottom: 34 })).toEqual({ compact: false, videoHeight: 320 })
        expect(getLoginColumnLayout(1440, 1000)).toEqual({ compact: false, videoHeight: 480 })
    })
})

describe('getLoginInsetBalance', () => {
    it('pads the side opposite a one-sided inset, so the login sits in the middle of the screen', () => {
        // iPhone Duo outer display: status-bar column on the right.
        expect(getLoginInsetBalance({ left: 0, right: 84 })).toEqual({ paddingLeft: 84, paddingRight: 0 })
        // Landscape iPhone with the camera on the left.
        expect(getLoginInsetBalance({ left: 59, right: 0 })).toEqual({ paddingLeft: 0, paddingRight: 59 })
    })

    it('adds nothing where the insets already match', () => {
        expect(getLoginInsetBalance({ left: 0, right: 0 })).toBeNull()
        expect(getLoginInsetBalance({ left: 47, right: 47 })).toBeNull()
        expect(getLoginInsetBalance()).toBeNull()
    })
})
