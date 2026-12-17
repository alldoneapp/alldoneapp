import { isEnterActivation } from './annaKeyboard'

describe('isEnterActivation (AT-3308)', () => {
    it('accepts a plain Enter', () => {
        expect(isEnterActivation({ key: 'Enter' })).toBe(true)
        expect(isEnterActivation({ key: 'Enter', nativeEvent: { isComposing: false } })).toBe(true)
    })

    it('ignores other keys, modified or repeated Enter and IME composition', () => {
        expect(isEnterActivation({ key: ' ' })).toBe(false)
        expect(isEnterActivation({ key: 'Escape' })).toBe(false)
        expect(isEnterActivation({ key: 'Enter', repeat: true })).toBe(false)
        expect(isEnterActivation({ key: 'Enter', shiftKey: true })).toBe(false)
        expect(isEnterActivation({ key: 'Enter', metaKey: true })).toBe(false)
        expect(isEnterActivation({ key: 'Enter', ctrlKey: true })).toBe(false)
        expect(isEnterActivation({ key: 'Enter', altKey: true })).toBe(false)
        expect(isEnterActivation({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(false)
    })
})
