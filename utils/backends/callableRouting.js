export const DEFAULT_FUNCTIONS_REGION = 'europe-west1'
export const ASSISTANT_CHAT_US_REGION = 'us-central1'
export const ASSISTANT_CHAT_US_CALLABLE = 'askToBotUsSecondGen'

// Routes interactive assistant chat callables to the single `us-central1` service co-located with
// `nam5` Firestore. Sharing one service for warmup, quick-topic creation, Anna thread setup, and
// prompt runs avoids cross-Atlantic server RTTs and eliminates separate container cold starts.
export function resolveCallableRoute(functionName, data, options = {}) {
    if (options?.region) {
        return {
            functionName,
            data,
            region: options.region,
            fallbackFunctionName: null,
            fallbackData: null,
        }
    }

    switch (functionName) {
        case 'askToBotSecondGen':
            return {
                functionName: ASSISTANT_CHAT_US_CALLABLE,
                data,
                region: ASSISTANT_CHAT_US_REGION,
                fallbackFunctionName: 'askToBotSecondGen',
                fallbackData: data,
            }
        case 'createBotQuickTopicSecondGen':
            return {
                functionName: ASSISTANT_CHAT_US_CALLABLE,
                data: { ...(data || {}), _assistantChatAction: 'createBotQuickTopic' },
                region: ASSISTANT_CHAT_US_REGION,
                fallbackFunctionName: 'createBotQuickTopicSecondGen',
                fallbackData: data,
            }
        case 'getAnnaConversationSecondGen':
            return {
                functionName: ASSISTANT_CHAT_US_CALLABLE,
                data: { ...(data || {}), _assistantChatAction: 'getAnnaConversation' },
                region: ASSISTANT_CHAT_US_REGION,
                fallbackFunctionName: 'getAnnaConversationSecondGen',
                fallbackData: data,
            }
        case 'getTypesenseScopedSearchCredentialsSecondGen':
            return {
                functionName: ASSISTANT_CHAT_US_CALLABLE,
                data: { ...(data || {}), _assistantChatAction: 'getTypesenseScopedSearchCredentials' },
                region: ASSISTANT_CHAT_US_REGION,
                fallbackFunctionName: 'getTypesenseScopedSearchCredentialsSecondGen',
                fallbackData: data,
            }
        case 'warmAssistantChatSecondGen':
            return {
                functionName: ASSISTANT_CHAT_US_CALLABLE,
                data: { warmup: true },
                region: ASSISTANT_CHAT_US_REGION,
                fallbackFunctionName: null,
                fallbackData: null,
            }
        default:
            return {
                functionName,
                data,
                region: DEFAULT_FUNCTIONS_REGION,
                fallbackFunctionName: null,
                fallbackData: null,
            }
    }
}

export function isCallableNotFoundError(error) {
    const code = String(error?.code || '').toLowerCase()
    return code === 'not-found' || code === 'functions/not-found'
}
