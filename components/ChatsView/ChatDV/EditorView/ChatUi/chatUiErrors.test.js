import { CHAT_UI_ERROR_REASONS, chatUiErrorText } from './chatUiErrors'
import en from '../../../../../i18n/translations/en.json'
import de from '../../../../../i18n/translations/de.json'
import es from '../../../../../i18n/translations/es.json'

jest.mock('../../../../../i18n/TranslationService', () => ({
    translate: (key, params) => (params && Object.keys(params).length ? `${key}:${JSON.stringify(params)}` : key),
}))

describe('chatUiErrorText', () => {
    test('a known reason is translated with its names', () => {
        expect(chatUiErrorText('fieldRequired', { field: 'Name' }, 'Name is required.')).toBe(
            'chat_ui_error_fieldRequired:{"field":"Name"}'
        )
        expect(chatUiErrorText('onlyOwner', { name: 'Karsten' })).toBe('chat_ui_only_owner:{"name":"Karsten"}')
    })

    test('what a tool said follows the sentence', () => {
        expect(chatUiErrorText('taskNotCompleted', { detail: 'Task is locked' })).toBe(
            'chat_ui_error_taskNotCompleted:{"detail":"Task is locked"} (Task is locked)'
        )
    })

    test('an unknown or missing reason keeps the server’s text', () => {
        expect(chatUiErrorText('somethingNewer', {}, 'Server words.')).toBe('Server words.')
        expect(chatUiErrorText(undefined, undefined, 'Server words.')).toBe('Server words.')
        expect(chatUiErrorText(null, null)).toBe('')
    })

    test('only string values are passed on', () => {
        expect(chatUiErrorText('fieldRequired', { field: 'Name', id: 7, empty: '' })).toBe(
            'chat_ui_error_fieldRequired:{"field":"Name"}'
        )
    })

    test('every reason has its text in en, de and es', () => {
        for (const reason of CHAT_UI_ERROR_REASONS) {
            const key = reason === 'onlyOwner' ? 'chat_ui_only_owner' : `chat_ui_error_${reason}`
            for (const table of [en, de, es]) expect(typeof table[key]).toBe('string')
        }
    })
})
