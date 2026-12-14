import { getModelOptions, getReasoningEffortOptions } from './AISettingsArea'

test('Sol and Astra overrides omit none; other model overrides keep it', () => {
    expect(getReasoningEffortOptions('MODEL_GPT6_ASTRA').map(option => option.value)).not.toContain('none')
    expect(getReasoningEffortOptions('MODEL_GPT6_SOL').map(option => option.value)).not.toContain('none')
    expect(getReasoningEffortOptions('MODEL_GPT5_6_TERRA').map(option => option.value)).toContain('none')
})
import {
    INHERIT_ASSISTANT_REASONING_EFFORT,
    MODEL_DEFAULT_REASONING_EFFORT,
} from '../../../../functions/Assistant/preConfigTaskReasoningEffort'

jest.mock('../../../../i18n/TranslationService', () => ({
    translate: (value, values = {}) => value.replace('%{tokens}', values.tokens || ''),
    getDeviceLanguage: () => 'en',
}))
jest.mock('./DropDown', () => 'DropDown')
jest.mock('../../../Feeds/CommentsTextInput/CustomTextInput3', () => 'CustomTextInput3')
jest.mock('../../../Feeds/CommentsTextInput/textInputHelper', () => ({
    NEW_TOPIC_MODAL_THEME: 'theme',
}))
jest.mock('../../../styles/global', () => ({
    __esModule: true,
    default: { subtitle1: {}, subtitle2: {}, body1: {} },
    colors: { Text01: '#fff', Text02: '#fff', Text03: '#fff', Grey400: '#333' },
}))

describe('pre-configured task advanced AI settings', () => {
    test('shows Gold pricing on every explicit model choice', () => {
        expect(getModelOptions().map(option => option.label)).toEqual([
            'Use assistant model',
            'GPT 6.3 Astra · 1 Gold = 50 tokens',
            'Gemini 4 Neon · 1 Gold = 133 tokens',
            'GPT 6.2 Sol · 1 Gold = 200 tokens',
            'GPT 6.1 Terra · 1 Gold = 400 tokens',
            'GPT 6 Luna · 1 Gold = 1,000 tokens',
            'DeepSeek V4.1 Flash · 1 Gold = 2,000 tokens',
        ])
    })

    test('offers reasoning effort choices instead of temperature choices', () => {
        const options = getReasoningEffortOptions()

        expect(options.map(option => option.value)).toEqual([
            INHERIT_ASSISTANT_REASONING_EFFORT,
            MODEL_DEFAULT_REASONING_EFFORT,
            'none',
            'low',
            'medium',
            'high',
            'xhigh',
            'max',
        ])
        expect(options.map(option => option.label)).not.toContain('Temperature')
    })
})
