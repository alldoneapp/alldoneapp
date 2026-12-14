/**
 * Provider routing for in-app assistant models (AT-2238).
 *
 * ## The problem this solves
 *
 * Until now every assistant model was an OpenAI model, so "which provider" was never a question
 * anyone had to ask — the one exception, Perplexity, was handled by an inline
 * `modelKey.startsWith('MODEL_SONAR')` check at the single call site that cared. Adding a DeepSeek
 * model served through OpenRouter makes provider selection a real, repeated question, asked from at
 * least four places that must all answer it identically:
 *
 *   - `assistantHelper.interactWithChatStream`      (normal chat, heartbeats, background runs)
 *   - `Gmail/gmailPromptClassifier`                 (email labeling)
 *   - `GoogleCalendar/calendarProjectClassifier`    (calendar project routing)
 *   - `Assistant/delegationToolDescriptionHelper`   (delegation descriptions)
 *
 * Those last three already carry hand-copied `mapAssistantModelToOpenAIModel` functions that drifted
 * apart (two are byte-identical, one silently lacks Terra/Luna). Adding a fifth copy of a
 * *provider* decision on top of that drift is how a model ends up working in chat and silently
 * falling back to `gpt-5.2` in labeling. So the provider question gets exactly one answer, here.
 *
 * ## Why the model key stays opaque and the id lives in a table
 *
 * The VM harness solved its equivalent problem by encoding the source into the model string
 * (`openrouter:deepseek/...`, see `vmModelRouting.js`), because there the user picks from a live
 * catalog of hundreds of models and no table could keep up. The in-app assistant is the opposite
 * case: it offers a short, curated, product-named list (`MODEL_GPT6_SOL`, `MODEL_DEEPSEEK_V4_FLASH`)
 * whose keys are already persisted on assistant docs, Gmail configs and calendar configs. Those keys
 * must keep meaning what they mean, so the mapping stays a table and the key stays opaque.
 *
 * That difference is also what lets the upstream id be swapped without a migration: when DeepSeek
 * ships the next Flash release, `OPENROUTER_ASSISTANT_MODEL_IDS` changes on one line and every
 * stored `MODEL_DEEPSEEK_V4_FLASH` follows it.
 *
 * ## Why the OpenAI branch returns no model id
 *
 * `resolveAssistantModelProvider` deliberately answers only "which provider", never "which OpenAI
 * id". The OpenAI id mapping lives in `getModel` (`assistantModelRuntime.js`, re-exported by
 * `assistantHelper`), which requires this module, so reaching for it from here would be a require
 * cycle. Callers already have their own OpenAI mapper; they only need to be told when *not* to use it.
 *
 * Dependency-free on purpose, so the Gmail and Calendar classifiers can require it without pulling
 * the 13k-line `assistantHelper` (and firebase-admin behind it) into their module graph.
 */

/**
 * Product key for the DeepSeek Flash tier, served through OpenRouter. The key still names V4 because
 * it is persisted; which release it runs on is decided by the table below (AT-3163: V4.1 Flash).
 */
const MODEL_DEEPSEEK_V4_FLASH = 'MODEL_DEEPSEEK_V4_FLASH'

/** Product key for Google's Gemini 4 Neon, served through OpenRouter (added 2026-12-14). */
const MODEL_GEMINI4_NEON = 'MODEL_GEMINI4_NEON'

/**
 * Product key → OpenRouter model id.
 *
 * `deepseek/deepseek-v4.1-flash-1017` is the pinned dated release (the October 17, 2026 snapshot of
 * DeepSeek V4.1 Flash), verified against `GET https://openrouter.ai/api/v1/models` and
 * `/models/deepseek/deepseek-v4.1-flash-1017/endpoints` on 2026-11-26: 1,048,576 context, `tools` +
 * `structured_outputs` in `supported_parameters`, `input_modalities: ['text', 'image']`. It replaced
 * `deepseek/deepseek-v4-flash-0731` (AT-3163): DeepSeek's own pricing page lists V4 Flash as retired
 * and serves the legacy `deepseek-v4-flash` name with V4.1-Flash-1017.
 *
 * Pinned rather than floating on purpose. OpenRouter does publish an auto-following alias
 * (`~deepseek/deepseek-flash-latest`), but it would swap the model under live assistants,
 * heartbeats and labeling configs with no review of the quality or pricing change — and its `~`
 * prefix is not a legal `vendor/model` id anywhere else in this codebase. A new Flash release is a
 * one-line bump here instead.
 */
const OPENROUTER_ASSISTANT_MODEL_IDS = Object.freeze({
    [MODEL_DEEPSEEK_V4_FLASH]: 'deepseek/deepseek-v4.1-flash-1017',
    // Verified against `/models/google/gemini-4-neon/endpoints` on 2026-12-14: 1,048,576 context,
    // `tools`, `structured_outputs` and `reasoning` in `supported_parameters`, text/image/file/audio/
    // video input, $3 / $15 per 1M tokens (above 200K prompt tokens $5.40 / $27). Google publishes no
    // dated snapshot of Neon yet, so this is the plain release id; the floating
    // `~google/gemini-neon-latest` alias is avoided for the same reason as DeepSeek's.
    [MODEL_GEMINI4_NEON]: 'google/gemini-4-neon',
})

/**
 * Product key → whether the upstream model accepts image input.
 *
 * Modality lives next to the pinned id because it is a fact about that exact upstream release, not
 * about the product name: `deepseek/deepseek-v4-flash-0731` reported `input_modalities: ['text']`,
 * while `deepseek/deepseek-v4.1-flash-1017` reports `['text', 'image']`. An unlisted OpenRouter model is treated as
 * text-only, which is the safe direction — a stripped image degrades to a placeholder the model can
 * explain, while sending an image to a text-only model fails the entire request.
 */
const OPENROUTER_ASSISTANT_MODEL_IMAGE_SUPPORT = Object.freeze({
    [MODEL_DEEPSEEK_V4_FLASH]: true,
    [MODEL_GEMINI4_NEON]: true,
})

const PROVIDER_OPENAI = 'openai'
const PROVIDER_OPENROUTER = 'openrouter'
const PROVIDER_PERPLEXITY = 'perplexity'

/** Perplexity keys are a family rather than a fixed list, matching the existing runtime check. */
const PERPLEXITY_MODEL_KEY_PREFIX = 'MODEL_SONAR'

function normalizeKey(modelKey) {
    return typeof modelKey === 'string' ? modelKey.trim() : ''
}

/** True when the key names a model this app serves through OpenRouter. */
function isOpenRouterAssistantModel(modelKey) {
    return Object.prototype.hasOwnProperty.call(OPENROUTER_ASSISTANT_MODEL_IDS, normalizeKey(modelKey))
}

/**
 * The upstream OpenRouter id for a key, or `null` when the key is not an OpenRouter model.
 *
 * Returning `null` rather than a fallback id is deliberate: a caller that mistakenly asks for a
 * non-OpenRouter key must get an obvious nothing, not a plausible wrong model.
 */
function getOpenRouterAssistantModelId(modelKey) {
    return OPENROUTER_ASSISTANT_MODEL_IDS[normalizeKey(modelKey)] || null
}

function isPerplexityAssistantModel(modelKey) {
    return normalizeKey(modelKey).startsWith(PERPLEXITY_MODEL_KEY_PREFIX)
}

/**
 * The single question every call site asks: which upstream serves this model key?
 *
 * `model` is the ready-to-send upstream id for OpenRouter, and `null` for OpenAI and Perplexity —
 * those two have their own key→id mappers (`getModel` in `assistantModelRuntime.js`), and duplicating them here
 * is exactly the drift this module exists to stop.
 *
 * An unknown key resolves to OpenAI, which is the pre-AT-2238 behaviour: it then flows into the
 * existing `getModel` fallback (`gpt-6.2-sol`) rather than failing the run.
 */
/**
 * Whether a model key can be sent image parts.
 *
 * Consulted by the OpenRouter transport, which must otherwise choose between failing the request
 * and silently dropping the image. The OpenAI answer is `true` because every model reachable
 * through the selectable list and the Responses path is multimodal; Perplexity's Sonar family is
 * text-only.
 */
function assistantModelSupportsImageInput(modelKey) {
    const key = normalizeKey(modelKey)

    if (isOpenRouterAssistantModel(key)) return OPENROUTER_ASSISTANT_MODEL_IMAGE_SUPPORT[key] === true
    if (isPerplexityAssistantModel(key)) return false

    return true
}

function resolveAssistantModelProvider(modelKey) {
    const key = normalizeKey(modelKey)

    const openRouterModel = getOpenRouterAssistantModelId(key)
    if (openRouterModel) return { provider: PROVIDER_OPENROUTER, model: openRouterModel, modelKey: key }

    if (isPerplexityAssistantModel(key)) return { provider: PROVIDER_PERPLEXITY, model: null, modelKey: key }

    return { provider: PROVIDER_OPENAI, model: null, modelKey: key }
}

module.exports = {
    MODEL_DEEPSEEK_V4_FLASH,
    MODEL_GEMINI4_NEON,
    OPENROUTER_ASSISTANT_MODEL_IDS,
    OPENROUTER_ASSISTANT_MODEL_IMAGE_SUPPORT,
    PROVIDER_OPENAI,
    PROVIDER_OPENROUTER,
    PROVIDER_PERPLEXITY,
    isOpenRouterAssistantModel,
    isPerplexityAssistantModel,
    getOpenRouterAssistantModelId,
    assistantModelSupportsImageInput,
    resolveAssistantModelProvider,
}
