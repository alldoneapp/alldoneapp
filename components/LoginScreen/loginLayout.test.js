import { isSideBySideLogin } from './loginLayout'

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
