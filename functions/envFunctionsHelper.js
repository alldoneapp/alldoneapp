const fs = require('fs')
const path = require('path')

// Load environment variables from .env file in emulator mode
if (process.env.FUNCTIONS_EMULATOR) {
    require('dotenv').config()
}

// Helper function to detect placeholder values
function isPlaceholderValue(value) {
    if (!value || value === '') return true
    const placeholderPatterns = [
        /^your_.*_here$/i,
        /^replace_.*$/i,
        /^placeholder$/i,
        /^example_.*$/i,
        /^test_.*$/i,
        /^dummy_.*$/i,
    ]
    return placeholderPatterns.some(pattern => pattern.test(value))
}

// Helper function to check if environment object has real (non-placeholder) values
function hasRealValues(envObject) {
    return Object.values(envObject).some(val => val && !isPlaceholderValue(val))
}

const getEnvFunctions = () => {
    // console.log('hello')
    const isEmulator = !!process.env.FUNCTIONS_EMULATOR

    let envFunctions = {}
    let source = 'none'

    // In emulator mode, prioritize process.env (from .env file)
    if (isEmulator) {
        source = 'process.env (.env file)'
        envFunctions = {
            PERPLEXITY_API_KEY: process.env.PERPLEXITY_API_KEY || '',
            STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || '',
            STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
            REVENUECAT_WEBHOOK_AUTH: process.env.REVENUECAT_WEBHOOK_AUTH || '',
            REVENUECAT_ALLOW_SANDBOX: process.env.REVENUECAT_ALLOW_SANDBOX || '',
            GOOGLE_FIREBASE_DEPLOY_TOKEN: process.env.GOOGLE_FIREBASE_DEPLOY_TOKEN || '',
            GOOGLE_OAUTH_CLIENT_ID: process.env.GOOGLE_FIREBASE_WEB_CLIENT_ID || '',
            GOOGLE_OAUTH_CLIENT_SECRET: process.env.GOOGLE_OAUTH_CLIENT_SECRET || '',
            MICROSOFT_OAUTH_CLIENT_ID: process.env.MICROSOFT_OAUTH_CLIENT_ID || '',
            MICROSOFT_OAUTH_CLIENT_SECRET: process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '',
            OPEN_AI_KEY: process.env.OPENAI_API_KEY || process.env.OPEN_AI_KEY || '',
            TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID || '',
            TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN || '',
            TWILIO_WHATSAPP_FROM: process.env.TWILIO_WHATSAPP_FROM || '',
            SIB_API_KEY: process.env.SIB_API_KEY || '',
            SIB_MARKETING_SERVICE_LIST: process.env.SIB_MARKETING_SERVICE_LIST || '5',
            IP_REGISTRY_API_KEY: process.env.IP_REGISTRY_API_KEY || '',
            GIPHY_API_KEY: process.env.GIPHY_API_KEY || '',
            ANALYTICS_ENABLED: process.env.ANALYTICS_ENABLED || '',
            GOOGLE_ANALYTICS_KEY: process.env.GOOGLE_ANALYTICS_KEY || '',
            GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET:
                process.env.GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET || '',
            ANNA_EMAIL_WEBHOOK_BEARER_TOKEN: process.env.ANNA_EMAIL_WEBHOOK_BEARER_TOKEN || '',
            ANNA_EMAIL_PUBLIC_ADDRESS: process.env.ANNA_EMAIL_PUBLIC_ADDRESS || '',
            ANNA_EMAIL_WEBHOOK_BASIC_USER: process.env.ANNA_EMAIL_WEBHOOK_BASIC_USER || '',
            ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD: process.env.ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD || '',
            DEEPGRAM_API_KEY: process.env.DEEPGRAM_API_KEY || '',
            APNS_KEY_ID: process.env.APNS_KEY_ID || '',
            APNS_TEAM_ID: process.env.APNS_TEAM_ID || '',
            APNS_PRIVATE_KEY: process.env.APNS_PRIVATE_KEY || '',
            ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY || '',
            TAVILY_API_KEY: process.env.TAVILY_API_KEY || '',
            ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
            OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '',
            E2B_API_KEY: process.env.E2B_API_KEY || '',
            VM_PROXY_SIGNING_SECRET: process.env.VM_PROXY_SIGNING_SECRET || '',
            VM_LLM_PROXY_BASE_URL: process.env.VM_LLM_PROXY_BASE_URL || '',
            BROWSER_WORKER_URL: process.env.BROWSER_WORKER_URL || '',
            BROWSER_WORKER_SIGNING_SECRET: process.env.BROWSER_WORKER_SIGNING_SECRET || '',
            BROWSER_ALLOWED_DOMAINS: process.env.BROWSER_ALLOWED_DOMAINS || '',
            MENUBAR_APP_WEBHOOK_SECRET: process.env.MENUBAR_APP_WEBHOOK_SECRET || '',
            EXTERNAL_TOOLS_SIGNING_SECRET: process.env.EXTERNAL_TOOLS_SIGNING_SECRET || '',
        }
    } else {
        // In production/staging, try to load from env_functions.json first
        const envJsonPath = path.join(__dirname, 'env_functions.json')
        if (fs.existsSync(envJsonPath)) {
            try {
                const envJson = JSON.parse(fs.readFileSync(envJsonPath, 'utf8'))

                const jsonEnvFunctions = {
                    PERPLEXITY_API_KEY: envJson.PERPLEXITY_API_KEY || '',
                    STRIPE_SECRET_KEY: envJson.STRIPE_SECRET_KEY || '',
                    STRIPE_WEBHOOK_SECRET: envJson.STRIPE_WEBHOOK_SECRET || '',
                    REVENUECAT_WEBHOOK_AUTH: envJson.REVENUECAT_WEBHOOK_AUTH || '',
                    REVENUECAT_ALLOW_SANDBOX: envJson.REVENUECAT_ALLOW_SANDBOX || '',
                    GOOGLE_FIREBASE_DEPLOY_TOKEN: envJson.GOOGLE_FIREBASE_DEPLOY_TOKEN || '',
                    GOOGLE_OAUTH_CLIENT_ID: envJson.GOOGLE_OAUTH_CLIENT_ID || '',
                    GOOGLE_OAUTH_CLIENT_SECRET: envJson.GOOGLE_OAUTH_CLIENT_SECRET || '',
                    MICROSOFT_OAUTH_CLIENT_ID: envJson.MICROSOFT_OAUTH_CLIENT_ID || '',
                    MICROSOFT_OAUTH_CLIENT_SECRET: envJson.MICROSOFT_OAUTH_CLIENT_SECRET || '',
                    OPEN_AI_KEY: envJson.OPENAI_API_KEY || envJson.OPEN_AI_KEY || '',
                    TWILIO_ACCOUNT_SID: envJson.TWILIO_ACCOUNT_SID || '',
                    TWILIO_AUTH_TOKEN: envJson.TWILIO_AUTH_TOKEN || '',
                    TWILIO_WHATSAPP_FROM: envJson.TWILIO_WHATSAPP_FROM || '',
                    SIB_API_KEY: envJson.SIB_API_KEY || '',
                    SIB_MARKETING_SERVICE_LIST: envJson.SIB_MARKETING_SERVICE_LIST || '5',
                    IP_REGISTRY_API_KEY: envJson.IP_REGISTRY_API_KEY || '',
                    GIPHY_API_KEY: envJson.GIPHY_API_KEY || '',
                    GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET:
                        envJson.GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET ||
                        envJson.GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET_PROD ||
                        '',
                    ANALYTICS_ENABLED: envJson.ANALYTICS_ENABLED || '',
                    GOOGLE_ANALYTICS_KEY: envJson.GOOGLE_ANALYTICS_KEY || '',
                    GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET:
                        envJson.GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET || '',
                    ANNA_EMAIL_WEBHOOK_BEARER_TOKEN: envJson.ANNA_EMAIL_WEBHOOK_BEARER_TOKEN || '',
                    ANNA_EMAIL_PUBLIC_ADDRESS: envJson.ANNA_EMAIL_PUBLIC_ADDRESS || '',
                    ANNA_EMAIL_WEBHOOK_BASIC_USER: envJson.ANNA_EMAIL_WEBHOOK_BASIC_USER || '',
                    ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD: envJson.ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD || '',
                    DEEPGRAM_API_KEY: envJson.DEEPGRAM_API_KEY || '',
                    APNS_KEY_ID: envJson.APNS_KEY_ID || '',
                    APNS_TEAM_ID: envJson.APNS_TEAM_ID || '',
                    APNS_PRIVATE_KEY: envJson.APNS_PRIVATE_KEY || '',
                    ELEVENLABS_API_KEY: envJson.ELEVENLABS_API_KEY || '',
                    TAVILY_API_KEY: envJson.TAVILY_API_KEY || '',
                    ANTHROPIC_API_KEY: envJson.ANTHROPIC_API_KEY || '',
                    // AT-2230. This map is an explicit allowlist, NOT a passthrough of the JSON: a
                    // key added to GOOGLE_FUNCTIONS_ENV_DEV/_PROD but missing here is silently
                    // invisible to every caller of getEnvFunctions(). That is exactly how the
                    // platform OpenRouter key was configured in CI and still read as unconfigured.
                    OPENROUTER_API_KEY: envJson.OPENROUTER_API_KEY || '',
                    E2B_API_KEY: envJson.E2B_API_KEY || '',
                    VM_PROXY_SIGNING_SECRET: envJson.VM_PROXY_SIGNING_SECRET || '',
                    VM_LLM_PROXY_BASE_URL: envJson.VM_LLM_PROXY_BASE_URL || '',
                    BROWSER_WORKER_URL: envJson.BROWSER_WORKER_URL || '',
                    BROWSER_WORKER_SIGNING_SECRET: envJson.BROWSER_WORKER_SIGNING_SECRET || '',
                    BROWSER_ALLOWED_DOMAINS: envJson.BROWSER_ALLOWED_DOMAINS || '',
                    MENUBAR_APP_WEBHOOK_SECRET: envJson.MENUBAR_APP_WEBHOOK_SECRET || '',
                    EXTERNAL_TOOLS_SIGNING_SECRET: envJson.EXTERNAL_TOOLS_SIGNING_SECRET || '',
                    OPENAI_PROJECT_ID: envJson.OPENAI_PROJECT_ID || '',
                    OPENAI_WEBHOOK_SECRET: envJson.OPENAI_WEBHOOK_SECRET || '',
                    WHATSAPP_CALL_ROUTING_SECRET: envJson.WHATSAPP_CALL_ROUTING_SECRET || '',
                    OPENAI_REALTIME_MODEL: envJson.OPENAI_REALTIME_MODEL || '',
                    OPENAI_REALTIME_TRANSCRIPTION_MODEL: envJson.OPENAI_REALTIME_TRANSCRIPTION_MODEL || '',
                    OPENAI_REALTIME_REASONING_EFFORT: envJson.OPENAI_REALTIME_REASONING_EFFORT || '',
                    WHATSAPP_CALLS_ENABLED: envJson.WHATSAPP_CALLS_ENABLED || '',
                    PHONE_CALLS_ENABLED: envJson.PHONE_CALLS_ENABLED || '',
                    BROWSER_CALLS_ENABLED: envJson.BROWSER_CALLS_ENABLED || '',
                    WHATSAPP_CALL_MAX_DURATION_SECONDS: envJson.WHATSAPP_CALL_MAX_DURATION_SECONDS || '',
                    GOOGLE_MAPS_API_KEY: envJson.GOOGLE_MAPS_API_KEY || '',
                    TYPESENSE_HOST: envJson.TYPESENSE_HOST || '',
                    TYPESENSE_ADMIN_API_KEY: envJson.TYPESENSE_ADMIN_API_KEY || '',
                    TYPESENSE_SCOPED_SEARCH_PARENT_API_KEY: envJson.TYPESENSE_SCOPED_SEARCH_PARENT_API_KEY || '',
                    // Shared with alldone-notes-collab-server (NOTES_ACCESS_SECRET there).
                    NOTES_COLLAB_ACCESS_SECRET: envJson.NOTES_COLLAB_ACCESS_SECRET || '',
                }

                // Check if JSON file has real values or just placeholders
                if (hasRealValues(jsonEnvFunctions)) {
                    envFunctions = jsonEnvFunctions
                    source = 'env_functions.json (CI/CD)'
                } else {
                    source = 'process.env (fallback from placeholders)'
                    envFunctions = {
                        PERPLEXITY_API_KEY: process.env.PERPLEXITY_API_KEY || '',
                        STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || '',
                        STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
                        GOOGLE_FIREBASE_DEPLOY_TOKEN: process.env.GOOGLE_FIREBASE_DEPLOY_TOKEN || '',
                        GOOGLE_OAUTH_CLIENT_ID: process.env.GOOGLE_FIREBASE_WEB_CLIENT_ID || '',
                        GOOGLE_OAUTH_CLIENT_SECRET: process.env.GOOGLE_OAUTH_CLIENT_SECRET || '',
                        MICROSOFT_OAUTH_CLIENT_ID: process.env.MICROSOFT_OAUTH_CLIENT_ID || '',
                        MICROSOFT_OAUTH_CLIENT_SECRET: process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '',
                        OPEN_AI_KEY: process.env.OPENAI_API_KEY || process.env.OPEN_AI_KEY || '',
                        TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID || '',
                        TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN || '',
                        TWILIO_WHATSAPP_FROM: process.env.TWILIO_WHATSAPP_FROM || '',
                        SIB_API_KEY: process.env.SIB_API_KEY || '',
                        SIB_MARKETING_SERVICE_LIST: process.env.SIB_MARKETING_SERVICE_LIST || '5',
                        IP_REGISTRY_API_KEY: process.env.IP_REGISTRY_API_KEY || '',
                        GIPHY_API_KEY: process.env.GIPHY_API_KEY || '',
                        GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET:
                            process.env.GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET ||
                            process.env.GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET_PROD ||
                            '',
                        ANALYTICS_ENABLED: process.env.ANALYTICS_ENABLED || '',
                        GOOGLE_ANALYTICS_KEY: process.env.GOOGLE_ANALYTICS_KEY || '',
                        GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET:
                            process.env.GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET || '',
                        ANNA_EMAIL_WEBHOOK_BEARER_TOKEN: process.env.ANNA_EMAIL_WEBHOOK_BEARER_TOKEN || '',
                        ANNA_EMAIL_PUBLIC_ADDRESS: process.env.ANNA_EMAIL_PUBLIC_ADDRESS || '',
                        ANNA_EMAIL_WEBHOOK_BASIC_USER: process.env.ANNA_EMAIL_WEBHOOK_BASIC_USER || '',
                        ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD: process.env.ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD || '',
                        DEEPGRAM_API_KEY: process.env.DEEPGRAM_API_KEY || '',
                        APNS_KEY_ID: process.env.APNS_KEY_ID || '',
                        APNS_TEAM_ID: process.env.APNS_TEAM_ID || '',
                        APNS_PRIVATE_KEY: process.env.APNS_PRIVATE_KEY || '',
                        ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY || '',
                        TAVILY_API_KEY: process.env.TAVILY_API_KEY || '',
                        ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
                        E2B_API_KEY: process.env.E2B_API_KEY || '',
                        VM_PROXY_SIGNING_SECRET: process.env.VM_PROXY_SIGNING_SECRET || '',
                        VM_LLM_PROXY_BASE_URL: process.env.VM_LLM_PROXY_BASE_URL || '',
                        BROWSER_WORKER_URL: process.env.BROWSER_WORKER_URL || '',
                        BROWSER_WORKER_SIGNING_SECRET: process.env.BROWSER_WORKER_SIGNING_SECRET || '',
                        BROWSER_ALLOWED_DOMAINS: process.env.BROWSER_ALLOWED_DOMAINS || '',
                    }
                }
            } catch (error) {
                console.error('Error reading env_functions.json:', error)
                source = 'process.env (fallback from JSON error)'
                envFunctions = {
                    PERPLEXITY_API_KEY: process.env.PERPLEXITY_API_KEY || '',
                    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || '',
                    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
                    GOOGLE_FIREBASE_DEPLOY_TOKEN: process.env.GOOGLE_FIREBASE_DEPLOY_TOKEN || '',
                    GOOGLE_OAUTH_CLIENT_ID: process.env.GOOGLE_FIREBASE_WEB_CLIENT_ID || '',
                    GOOGLE_OAUTH_CLIENT_SECRET: process.env.GOOGLE_OAUTH_CLIENT_SECRET || '',
                    MICROSOFT_OAUTH_CLIENT_ID: process.env.MICROSOFT_OAUTH_CLIENT_ID || '',
                    MICROSOFT_OAUTH_CLIENT_SECRET: process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '',
                    OPEN_AI_KEY: process.env.OPENAI_API_KEY || process.env.OPEN_AI_KEY || '',
                    TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID || '',
                    TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN || '',
                    TWILIO_WHATSAPP_FROM: process.env.TWILIO_WHATSAPP_FROM || '',
                    SIB_API_KEY: process.env.SIB_API_KEY || '',
                    SIB_MARKETING_SERVICE_LIST: process.env.SIB_MARKETING_SERVICE_LIST || '5',
                    IP_REGISTRY_API_KEY: process.env.IP_REGISTRY_API_KEY || '',
                    GIPHY_API_KEY: process.env.GIPHY_API_KEY || '',
                    GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET:
                        process.env.GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET ||
                        process.env.GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET_PROD ||
                        '',
                    ANALYTICS_ENABLED: process.env.ANALYTICS_ENABLED || '',
                    GOOGLE_ANALYTICS_KEY: process.env.GOOGLE_ANALYTICS_KEY || '',
                    GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET:
                        process.env.GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET || '',
                    ANNA_EMAIL_WEBHOOK_BEARER_TOKEN: process.env.ANNA_EMAIL_WEBHOOK_BEARER_TOKEN || '',
                    ANNA_EMAIL_PUBLIC_ADDRESS: process.env.ANNA_EMAIL_PUBLIC_ADDRESS || '',
                    ANNA_EMAIL_WEBHOOK_BASIC_USER: process.env.ANNA_EMAIL_WEBHOOK_BASIC_USER || '',
                    ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD: process.env.ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD || '',
                    DEEPGRAM_API_KEY: process.env.DEEPGRAM_API_KEY || '',
                    APNS_KEY_ID: process.env.APNS_KEY_ID || '',
                    APNS_TEAM_ID: process.env.APNS_TEAM_ID || '',
                    APNS_PRIVATE_KEY: process.env.APNS_PRIVATE_KEY || '',
                    ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY || '',
                    TAVILY_API_KEY: process.env.TAVILY_API_KEY || '',
                    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
                    E2B_API_KEY: process.env.E2B_API_KEY || '',
                    VM_PROXY_SIGNING_SECRET: process.env.VM_PROXY_SIGNING_SECRET || '',
                    VM_LLM_PROXY_BASE_URL: process.env.VM_LLM_PROXY_BASE_URL || '',
                    BROWSER_WORKER_URL: process.env.BROWSER_WORKER_URL || '',
                    BROWSER_WORKER_SIGNING_SECRET: process.env.BROWSER_WORKER_SIGNING_SECRET || '',
                    BROWSER_ALLOWED_DOMAINS: process.env.BROWSER_ALLOWED_DOMAINS || '',
                }
            }
        } else {
            // No JSON file, use process.env
            source = 'process.env (no JSON file)'
            envFunctions = {
                PERPLEXITY_API_KEY: process.env.PERPLEXITY_API_KEY || '',
                STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || '',
                STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
                GOOGLE_FIREBASE_DEPLOY_TOKEN: process.env.GOOGLE_FIREBASE_DEPLOY_TOKEN || '',
                GOOGLE_OAUTH_CLIENT_ID: process.env.GOOGLE_FIREBASE_WEB_CLIENT_ID || '',
                GOOGLE_OAUTH_CLIENT_SECRET: process.env.GOOGLE_OAUTH_CLIENT_SECRET || '',
                MICROSOFT_OAUTH_CLIENT_ID: process.env.MICROSOFT_OAUTH_CLIENT_ID || '',
                MICROSOFT_OAUTH_CLIENT_SECRET: process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '',
                OPEN_AI_KEY: process.env.OPENAI_API_KEY || process.env.OPEN_AI_KEY || '',
                TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID || '',
                TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN || '',
                TWILIO_WHATSAPP_FROM: process.env.TWILIO_WHATSAPP_FROM || '',
                SIB_API_KEY: process.env.SIB_API_KEY || '',
                SIB_MARKETING_SERVICE_LIST: process.env.SIB_MARKETING_SERVICE_LIST || '5',
                IP_REGISTRY_API_KEY: process.env.IP_REGISTRY_API_KEY || '',
                GIPHY_API_KEY: process.env.GIPHY_API_KEY || '',
                GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET:
                    process.env.GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET ||
                    process.env.GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET_PROD ||
                    '',
                ANALYTICS_ENABLED: process.env.ANALYTICS_ENABLED || '',
                GOOGLE_ANALYTICS_KEY: process.env.GOOGLE_ANALYTICS_KEY || '',
                GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET:
                    process.env.GOOGLE_ANALYTICS_MEASURE_PROTOCOL_API_SECRET || '',
                ANNA_EMAIL_WEBHOOK_BEARER_TOKEN: process.env.ANNA_EMAIL_WEBHOOK_BEARER_TOKEN || '',
                ANNA_EMAIL_PUBLIC_ADDRESS: process.env.ANNA_EMAIL_PUBLIC_ADDRESS || '',
                ANNA_EMAIL_WEBHOOK_BASIC_USER: process.env.ANNA_EMAIL_WEBHOOK_BASIC_USER || '',
                ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD: process.env.ANNA_EMAIL_WEBHOOK_BASIC_PASSWORD || '',
                DEEPGRAM_API_KEY: process.env.DEEPGRAM_API_KEY || '',
                APNS_KEY_ID: process.env.APNS_KEY_ID || '',
                APNS_TEAM_ID: process.env.APNS_TEAM_ID || '',
                APNS_PRIVATE_KEY: process.env.APNS_PRIVATE_KEY || '',
                ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY || '',
                TAVILY_API_KEY: process.env.TAVILY_API_KEY || '',
                ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
                OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '',
                E2B_API_KEY: process.env.E2B_API_KEY || '',
                VM_PROXY_SIGNING_SECRET: process.env.VM_PROXY_SIGNING_SECRET || '',
                VM_LLM_PROXY_BASE_URL: process.env.VM_LLM_PROXY_BASE_URL || '',
                BROWSER_WORKER_URL: process.env.BROWSER_WORKER_URL || '',
                BROWSER_WORKER_SIGNING_SECRET: process.env.BROWSER_WORKER_SIGNING_SECRET || '',
                BROWSER_ALLOWED_DOMAINS: process.env.BROWSER_ALLOWED_DOMAINS || '',
            }
        }
    }

    // Runtime environment variables/secrets can override missing realtime calling values.
    // Listed here rather than only in the maps above so the JSON-missing / JSON-error / no-JSON
    // fallback branches resolve them too.
    ;[
        'OPENROUTER_API_KEY',
        'MENUBAR_APP_WEBHOOK_SECRET',
        'EXTERNAL_TOOLS_SIGNING_SECRET',
        'OPENAI_PROJECT_ID',
        'OPENAI_WEBHOOK_SECRET',
        'WHATSAPP_CALL_ROUTING_SECRET',
        'OPENAI_REALTIME_MODEL',
        'OPENAI_REALTIME_TRANSCRIPTION_MODEL',
        'OPENAI_REALTIME_REASONING_EFFORT',
        'WHATSAPP_CALLS_ENABLED',
        'PHONE_CALLS_ENABLED',
        'BROWSER_CALLS_ENABLED',
        'WHATSAPP_CALL_MAX_DURATION_SECONDS',
        'GOOGLE_MAPS_API_KEY',
        'TYPESENSE_HOST',
        'TYPESENSE_ADMIN_API_KEY',
        'TYPESENSE_SCOPED_SEARCH_PARENT_API_KEY',
        'NOTES_COLLAB_ACCESS_SECRET',
    ].forEach(key => {
        if (!envFunctions[key]) envFunctions[key] = process.env[key] || ''
    })

    // Enhanced logging removed to reduce console noise

    if (!envFunctions.PERPLEXITY_API_KEY || isPlaceholderValue(envFunctions.PERPLEXITY_API_KEY)) {
        console.warn('Warning: PERPLEXITY_API_KEY is not set or is a placeholder')
    }
    if (!envFunctions.STRIPE_SECRET_KEY || isPlaceholderValue(envFunctions.STRIPE_SECRET_KEY)) {
        console.warn('Warning: STRIPE_SECRET_KEY is not set or is a placeholder')
    }
    if (!envFunctions.STRIPE_WEBHOOK_SECRET || isPlaceholderValue(envFunctions.STRIPE_WEBHOOK_SECRET)) {
        console.warn('Warning: STRIPE_WEBHOOK_SECRET is not set or is a placeholder')
    }
    if (!envFunctions.OPEN_AI_KEY || isPlaceholderValue(envFunctions.OPEN_AI_KEY)) {
        console.warn('Warning: OPENAI_API_KEY is not set or is a placeholder')
    }
    if (!envFunctions.SIB_API_KEY || isPlaceholderValue(envFunctions.SIB_API_KEY)) {
        console.warn('Warning: SIB_API_KEY is not set or is a placeholder')
    }
    if (!envFunctions.DEEPGRAM_API_KEY || isPlaceholderValue(envFunctions.DEEPGRAM_API_KEY)) {
        console.warn('Warning: DEEPGRAM_API_KEY is not set or is a placeholder')
    }

    return envFunctions
}

module.exports = { getEnvFunctions }
