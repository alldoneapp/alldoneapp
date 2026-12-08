export const DEFAULT_FUNCTIONS_REGION = 'europe-west1'
export const ASSISTANT_CHAT_REGION = DEFAULT_FUNCTIONS_REGION
export const ASSISTANT_CHAT_CALLABLE = 'askToBotSecondGen'

// Routes interactive assistant chat callables to the single `europe-west1` service co-located
// with `europe-west1` Firestore. Sharing one service for warmup, quick-topic creation, Anna
// thread setup, Typesense search credentials, and prompt runs eliminates separate container
// cold starts on the interactive hot path.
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
                functionName: ASSISTANT_CHAT_CALLABLE,
                data,
                region: ASSISTANT_CHAT_REGION,
                fallbackFunctionName: null,
                fallbackData: null,
            }
        case 'createBotQuickTopicSecondGen':
            return {
                functionName: ASSISTANT_CHAT_CALLABLE,
                data: { ...(data || {}), _assistantChatAction: 'createBotQuickTopic' },
                region: ASSISTANT_CHAT_REGION,
                fallbackFunctionName: 'createBotQuickTopicSecondGen',
                fallbackData: data,
            }
        case 'getAnnaConversationSecondGen':
            return {
                functionName: ASSISTANT_CHAT_CALLABLE,
                data: { ...(data || {}), _assistantChatAction: 'getAnnaConversation' },
                region: ASSISTANT_CHAT_REGION,
                fallbackFunctionName: 'getAnnaConversationSecondGen',
                fallbackData: data,
            }
        case 'getTypesenseScopedSearchCredentialsSecondGen':
            return {
                functionName: ASSISTANT_CHAT_CALLABLE,
                data: { ...(data || {}), _assistantChatAction: 'getTypesenseScopedSearchCredentials' },
                region: ASSISTANT_CHAT_REGION,
                fallbackFunctionName: 'getTypesenseScopedSearchCredentialsSecondGen',
                fallbackData: data,
            }
        case 'warmAssistantChatSecondGen':
            return {
                functionName: ASSISTANT_CHAT_CALLABLE,
                data: { warmup: true },
                region: ASSISTANT_CHAT_REGION,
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
