import {
    ASSISTANT_CHAT_US_CALLABLE,
    ASSISTANT_CHAT_US_REGION,
    DEFAULT_FUNCTIONS_REGION,
    isCallableNotFoundError,
    resolveCallableRoute,
} from './callableRouting'

describe('callableRouting', () => {
    test('routes interactive assistant chat callables to the shared us-central1 service', () => {
        expect(resolveCallableRoute('askToBotSecondGen', { messageId: 'm1' })).toEqual({
            functionName: ASSISTANT_CHAT_US_CALLABLE,
            data: { messageId: 'm1' },
            region: ASSISTANT_CHAT_US_REGION,
            fallbackFunctionName: 'askToBotSecondGen',
            fallbackData: { messageId: 'm1' },
        })

        expect(resolveCallableRoute('createBotQuickTopicSecondGen', { chatId: 'c1' })).toEqual({
            functionName: ASSISTANT_CHAT_US_CALLABLE,
            data: { chatId: 'c1', _assistantChatAction: 'createBotQuickTopic' },
            region: ASSISTANT_CHAT_US_REGION,
            fallbackFunctionName: 'createBotQuickTopicSecondGen',
            fallbackData: { chatId: 'c1' },
        })

        expect(resolveCallableRoute('getAnnaConversationSecondGen', { includeHistory: false })).toEqual({
            functionName: ASSISTANT_CHAT_US_CALLABLE,
            data: { includeHistory: false, _assistantChatAction: 'getAnnaConversation' },
            region: ASSISTANT_CHAT_US_REGION,
            fallbackFunctionName: 'getAnnaConversationSecondGen',
            fallbackData: { includeHistory: false },
        })

        expect(resolveCallableRoute('getTypesenseScopedSearchCredentialsSecondGen', { warmupAssistant: true })).toEqual(
            {
                functionName: ASSISTANT_CHAT_US_CALLABLE,
                data: { warmupAssistant: true, _assistantChatAction: 'getTypesenseScopedSearchCredentials' },
                region: ASSISTANT_CHAT_US_REGION,
                fallbackFunctionName: 'getTypesenseScopedSearchCredentialsSecondGen',
                fallbackData: { warmupAssistant: true },
            }
        )

        expect(resolveCallableRoute('warmAssistantChatSecondGen', { warmup: true })).toEqual({
            functionName: ASSISTANT_CHAT_US_CALLABLE,
            data: { warmup: true },
            region: ASSISTANT_CHAT_US_REGION,
            fallbackFunctionName: null,
            fallbackData: null,
        })
    })

    test('keeps all other callables on europe-west1 unless an explicit region is passed', () => {
        expect(resolveCallableRoute('awardXpSecondGen', { amount: 5 })).toEqual({
            functionName: 'awardXpSecondGen',
            data: { amount: 5 },
            region: DEFAULT_FUNCTIONS_REGION,
            fallbackFunctionName: null,
            fallbackData: null,
        })

        expect(resolveCallableRoute('customFn', { ok: true }, { region: 'us-east1' })).toEqual({
            functionName: 'customFn',
            data: { ok: true },
            region: 'us-east1',
            fallbackFunctionName: null,
            fallbackData: null,
        })
    })

    test('identifies Firebase callable not-found errors for safe fallback', () => {
        expect(isCallableNotFoundError({ code: 'not-found' })).toBe(true)
        expect(isCallableNotFoundError({ code: 'functions/not-found' })).toBe(true)
        expect(isCallableNotFoundError({ code: 'permission-denied' })).toBe(false)
        expect(isCallableNotFoundError(null)).toBe(false)
    })
})
