const {
    BASE_VM_TOKENS_PER_GOLD,
    OBSERVED_TOKEN_MIX,
    CODEX_REFERENCE_PRICES,
    CLAUDE_REFERENCE_PRICES,
    CLAUDE_MODEL_REFERENCE_PRICES,
    OPENROUTER_REFERENCE_PRICES,
    SOL_BLENDED_USD_PER_MILLION,
    blendedUsdPerMillionTokens,
    quantizeTokensPerGold,
    deriveTokensPerGold,
    resolveUpstreamPrice,
    resolveConservativeNativeRate,
    lookupClaudeReferencePrice,
    resolveTokensPerGold,
    resolveEffectiveTokensPerGold,
    resolveSolRelativeGoldFactor,
    calculateTokenGold,
    calculateTokenGoldForModel,
    formatTokenDiscountNote,
} = require('./vmTokenPricing')

const SOL = 'gpt-6.2-sol'
const SOL_6_1 = 'gpt-6.1-sol'
const LEGACY_SOL = 'gpt-5.6-sol'
const ASTRA = 'gpt-6.2-astra'
const LEGACY_ASTRA = 'gpt-6-astra'
const TERRA = 'gpt-6.1-terra'
const LEGACY_TERRA = 'gpt-5.6-terra'
const LUNA = 'gpt-6-luna'
const LEGACY_LUNA = 'gpt-5.6-luna'
const DEEPSEEK_PRO = 'openrouter:deepseek/deepseek-v4-pro'
const DEEPSEEK_FLASH = 'openrouter:deepseek/deepseek-v4-flash'
const DEEPSEEK_R1 = 'openrouter:deepseek/deepseek-r1'

describe('Sol is the baseline the whole table hangs off', () => {
    test('Sol remains the 100-token billing baseline', () => {
        expect(BASE_VM_TOKENS_PER_GOLD).toBe(100)
        expect(resolveTokensPerGold(LEGACY_SOL)).toBe(BASE_VM_TOKENS_PER_GOLD)
        expect(resolveSolRelativeGoldFactor(LEGACY_SOL)).toBeCloseTo(100 / 240)
        expect(resolveTokensPerGold(SOL)).toBe(240)
        expect(resolveSolRelativeGoldFactor(SOL)).toBe(1)
    })

    test('current Claude aliases use official prices relative to the 100-token Sol baseline', () => {
        expect(resolveTokensPerGold('opus')).toBe(120)
        expect(resolveTokensPerGold('sonnet')).toBe(240)
        // Haiku 5.5's price for prompts over 100K tokens; the lower tier would be 4000.
        expect(resolveTokensPerGold('haiku')).toBe(800)
        expect(resolveTokensPerGold('fable')).toBe(67)
        expect(resolveTokensPerGold('mythos')).toBe(67)
        expect(resolveTokensPerGold('fable')).toBeLessThan(resolveTokensPerGold('opus'))
    })

    test('concrete Claude versions keep their own official price instead of inheriting an alias', () => {
        expect(resolveTokensPerGold('claude-fable-5-2')).toBe(67)
        expect(resolveTokensPerGold('claude-mythos-5-2')).toBe(67)
        expect(resolveTokensPerGold('claude-fable-5-1')).toBe(53)
        expect(resolveTokensPerGold('claude-mythos-5-1')).toBe(53)
        expect(resolveTokensPerGold('claude-fable-5')).toBe(40)
        expect(resolveTokensPerGold('claude-opus-5-6')).toBe(120)
        expect(resolveTokensPerGold('claude-opus-5-5')).toBe(120)
        expect(resolveTokensPerGold('claude-opus-5')).toBe(80)
        expect(resolveTokensPerGold('claude-opus-4-8')).toBe(80)
        expect(resolveTokensPerGold('claude-opus-4-1-20250805')).toBe(26)
        expect(resolveTokensPerGold('claude-sonnet-5-6')).toBe(240)
        expect(resolveTokensPerGold('claude-sonnet-5-5')).toBe(240)
        expect(resolveTokensPerGold('claude-sonnet-5')).toBe(200)
        expect(resolveTokensPerGold('claude-sonnet-4-6')).toBe(130)
        expect(resolveTokensPerGold('claude-haiku-5-5')).toBe(800)
        expect(resolveTokensPerGold('claude-haiku-4-5-20251001')).toBe(400)
        expect(resolveTokensPerGold('claude-3-5-haiku-20241022')).toBe(500)
        expect(resolveTokensPerGold('claude-3-haiku-20240307')).toBe(1400)
    })

    test('Opus 5.5 (AT-2625) uses its official $4 / $0.20 cache read / $20 price, not the unknown-model fallback', () => {
        expect(lookupClaudeReferencePrice('claude-opus-5-5')).toEqual({ input: 4, cachedInput: 0.2, output: 20 })
        // The moving `opus` alias follows the newest Opus release, so it bills at the Opus 5.5 rate.
        expect(lookupClaudeReferencePrice('opus')).toBe(lookupClaudeReferencePrice('claude-opus-5-5'))
        // Before AT-2625 the unlisted id fell through to the conservative Claude rate (26).
        expect(resolveTokensPerGold('claude-opus-5-5')).toBeGreaterThan(
            resolveConservativeNativeRate('claude-opus-5-5', 100)
        )
        expect(resolveTokensPerGold('claude-opus-5-5')).toBeGreaterThan(resolveTokensPerGold('claude-opus-5'))
    })

    test('an unlisted release of a known Claude family bills at the dearest price of its newest generation', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            // Opus 5 / Sonnet 5 / Haiku 5.5 / Fable 5, never the retired Opus 4.1 rate (26).
            expect(resolveTokensPerGold('claude-opus-5-9')).toBe(80)
            expect(resolveTokensPerGold('claude-opus-6')).toBe(80)
            expect(resolveTokensPerGold('claude-opus-6-20270101')).toBe(80)
            expect(resolveTokensPerGold('claude-sonnet-5-9')).toBe(200)
            expect(resolveTokensPerGold('claude-haiku-6')).toBe(800)
            expect(resolveTokensPerGold('claude-fable-6')).toBe(40)
            // An unlisted OLDER generation and an unknown family keep the provider-wide rate.
            expect(resolveTokensPerGold('claude-opus-4-3')).toBe(26)
            expect(resolveTokensPerGold('claude-saga-1')).toBe(26)
        } finally {
            warn.mockRestore()
        }
    })

    test('an unpriced model is logged once, a priced one never', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            resolveTokensPerGold('claude-opus-7-1')
            resolveTokensPerGold('claude-opus-7-1')
            resolveTokensPerGold('claude-opus-5-6')
            expect(warn).toHaveBeenCalledTimes(1)
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('No official price'), {
                model: 'claude-opus-7-1',
                tokensPerGold: 80,
            })
        } finally {
            warn.mockRestore()
        }
    })

    test('every researched Claude price derives from the same Sol blend', () => {
        for (const price of [
            ...Object.values(CLAUDE_REFERENCE_PRICES),
            ...Object.values(CLAUDE_MODEL_REFERENCE_PRICES),
        ]) {
            expect(deriveTokensPerGold(price)).toBeGreaterThan(0)
        }
    })
})

describe('OpenAI model rates track the current upstream price table', () => {
    test('Astra is dearer than Sol while Terra and Luna remain cheaper', () => {
        expect(resolveSolRelativeGoldFactor(ASTRA)).toBeCloseTo(60 / 240)
        expect(resolveSolRelativeGoldFactor(TERRA)).toBeCloseTo(480 / 240)
        expect(resolveSolRelativeGoldFactor(LUNA)).toBeCloseTo(4000 / 240)
        expect(resolveTokensPerGold(ASTRA)).toBe(60)
        expect(resolveTokensPerGold(TERRA)).toBe(480)
        expect(resolveTokensPerGold(LUNA)).toBe(4000)
        expect(resolveTokensPerGold(LEGACY_LUNA)).toBe(1900)
        expect(resolveUpstreamPrice(ASTRA)).toEqual(CODEX_REFERENCE_PRICES.astra)
    })

    // AT-3163: OpenAI list prices on 2026-11-26 (developers.openai.com/api/docs/models/<id>).
    test('the current releases carry their verified list prices', () => {
        expect(resolveUpstreamPrice(ASTRA)).toEqual({ input: 8, cachedInput: 0.4, output: 40 })
        expect(resolveUpstreamPrice(SOL)).toMatchObject({ input: 2, cachedInput: 0.1, output: 10 })
        expect(resolveUpstreamPrice(TERRA)).toEqual({ input: 1, cachedInput: 0.05, output: 5 })
        expect(resolveUpstreamPrice(LUNA)).toEqual({ input: 0.1, cachedInput: 0.01, output: 0.5 })
    })

    test('a superseded release keeps its own price, so a job started on it is billed for it', () => {
        expect(resolveTokensPerGold(SOL_6_1)).toBe(resolveTokensPerGold(SOL))
        expect(resolveTokensPerGold(LEGACY_ASTRA)).toBe(40)
        expect(resolveTokensPerGold(LEGACY_TERRA)).toBe(190)
        expect(resolveUpstreamPrice(LEGACY_TERRA)).toEqual({ input: 2, cachedInput: 0.2, output: 12 })
    })

    test.each([
        ['a typical run', 2_500_000],
        ['a long run', 100_000_000],
    ])('%s bills the current Sol-relative proportions', (_label, tokens) => {
        const sol = calculateTokenGoldForModel(tokens, SOL)
        const terra = calculateTokenGoldForModel(tokens, TERRA)
        const luna = calculateTokenGoldForModel(tokens, LUNA)

        expect(luna).toBeGreaterThan(0)
        expect(sol / terra).toBeCloseTo(480 / 240, 2)
        expect(sol / luna).toBeCloseTo(4000 / 240, 2)
    })

    test('an unlisted GPT release bills at the dearest price of its family newest generation', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            // GPT-6 Sol / 6.1 Terra / 6 Luna / 6 Astra, never the Astra rate for a cheaper family.
            expect(resolveTokensPerGold('gpt-6.3-sol')).toBe(200)
            expect(resolveTokensPerGold('gpt-7-sol')).toBe(200)
            expect(resolveTokensPerGold('gpt-7-terra')).toBe(480)
            expect(resolveTokensPerGold('gpt-7-luna')).toBe(4000)
            expect(resolveTokensPerGold('gpt-7-astra')).toBe(40)
            // An unlisted OLDER generation and an unknown family keep the provider-wide rate.
            expect(resolveTokensPerGold('gpt-5.7-sol')).toBe(60)
            expect(resolveTokensPerGold('gpt-7-nova')).toBe(60)
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('No official price'), {
                model: 'gpt-6.3-sol',
                tokensPerGold: 200,
            })
        } finally {
            warn.mockRestore()
        }
    })

    // Exactly 0.04x in decimal is 24.999999999999996 in binary; a bare floor() to two significant
    // figures would publish 2400 tokens/Gold and quietly overcharge every Luna run by 4%.
    test('an exact decimal multiple is not lost to floating-point dust', () => {
        expect(quantizeTokensPerGold(2500 * (1 - Number.EPSILON))).toBe(2500)
        expect(quantizeTokensPerGold(250 * (1 - Number.EPSILON))).toBe(250)
    })
})

describe('blending uses the measured mix, and cache pricing dominates it', () => {
    test('the observed mix is read-heavy and cache-heavy, which is what makes the table correct', () => {
        const { inputTokens, cacheReadTokens, outputTokens } = OBSERVED_TOKEN_MIX
        const total = inputTokens + cacheReadTokens + outputTokens

        // Output is a rounding error in an agentic coding run; cache reads are the whole ballgame.
        expect(outputTokens / total).toBeLessThan(0.01)
        expect(cacheReadTokens / total).toBeGreaterThan(0.8)
    })

    test('Sol blends to its published mix-weighted cost', () => {
        expect(SOL_BLENDED_USD_PER_MILLION).toBeCloseTo(1.005, 3)
        expect(blendedUsdPerMillionTokens(CODEX_REFERENCE_PRICES.sol)).toBeCloseTo(0.417)
    })

    // The single most dangerous line in the module: `Number(null)` is 0, so treating a missing
    // cache-read price as a number would price 85% of a run's tokens at FREE and make a model with no
    // caching the cheapest in the table. It must fall back to the full input price instead.
    test('a model with no cache pricing bills cache reads at full input price', () => {
        const withoutCache = blendedUsdPerMillionTokens({ input: 1, cachedInput: null, output: 2 })
        const cachedAtFree = blendedUsdPerMillionTokens({ input: 1, cachedInput: 0, output: 2 })
        const allInput = blendedUsdPerMillionTokens({ input: 1, cachedInput: 1, output: 2 })

        expect(withoutCache).toBe(allInput)
        expect(withoutCache).toBeGreaterThan(cachedAtFree * 5)
        for (const missing of [undefined, null]) {
            expect(blendedUsdPerMillionTokens({ input: 1, cachedInput: missing, output: 2 })).toBe(allInput)
        }
    })

    // The finding that overturned "DeepSeek is uniformly cheap": R1 publishes no cache-read price, so
    // at this workload's mix it is barely cheaper than Sol, while V4 Pro — dearer per output token —
    // is ~18x cheaper because its cache reads cost $0.003625/1M. One vendor-wide rate cannot be
    // honest across that spread, which is why rates are per model line.
    test('DeepSeek is not one price: R1 is an order of magnitude dearer than V4 Pro', () => {
        expect(resolveTokensPerGold(DEEPSEEK_PRO)).toBe(1400)
        expect(resolveTokensPerGold(DEEPSEEK_FLASH)).toBe(2200)
        expect(resolveTokensPerGold(DEEPSEEK_R1)).toBe(140)

        expect(resolveTokensPerGold(DEEPSEEK_PRO) / resolveTokensPerGold(DEEPSEEK_R1)).toBeGreaterThan(9)
        // And R1 is dearer than Luna, so it must NOT be priced as a discount off Luna.
        expect(resolveTokensPerGold(DEEPSEEK_R1)).toBeLessThan(resolveTokensPerGold(LUNA))
    })

    test('the researched rates match the published table', () => {
        expect(resolveTokensPerGold('openrouter:deepseek/deepseek-v4-flash-0731')).toBe(3800)
        expect(resolveTokensPerGold('openrouter:deepseek/deepseek-v3.2')).toBe(640)
        expect(resolveTokensPerGold('openrouter:deepseek/deepseek-chat')).toBe(380)
        expect(resolveTokensPerGold('openrouter:qwen/qwen3-coder')).toBe(750)
        expect(resolveTokensPerGold('openrouter:z-ai/glm-4.6')).toBe(600)
        expect(resolveTokensPerGold('openrouter:moonshotai/kimi-k2-thinking')).toBe(440)
    })

    test('every rate is a faithful inversion of the blended cost ratio', () => {
        for (const [modelId, price] of Object.entries(OPENROUTER_REFERENCE_PRICES)) {
            const expected = (SOL_BLENDED_USD_PER_MILLION * 100) / (240 * blendedUsdPerMillionTokens(price))
            const actual = resolveSolRelativeGoldFactor(`openrouter:${modelId}`)
            // Quantization only ever rounds down, and never by more than one significant step.
            expect(actual).toBeLessThanOrEqual(expected + 1e-9)
            expect(actual).toBeGreaterThan(expected * 0.9)
        }
    })
})

describe('a model dearer than Sol costs more Gold, not less', () => {
    // "Park everything else at Luna level" would have billed this at ~1/150 of upstream cost.
    test('an expensive model priced live resolves below the base rate', () => {
        const opusViaOpenRouter = {
            upstreamPrice: { input: 30, cachedInput: 3, output: 150 },
        }
        const rate = resolveTokensPerGold('openrouter:anthropic/claude-opus-4.7-fast', undefined, opusViaOpenRouter)

        expect(rate).toBeLessThan(BASE_VM_TOKENS_PER_GOLD)
        expect(rate).toBeGreaterThan(0)
        expect(
            resolveSolRelativeGoldFactor('openrouter:anthropic/claude-opus-4.7-fast', opusViaOpenRouter)
        ).toBeLessThan(1)
    })

    test('a free model is capped rather than dividing by zero', () => {
        const rate = resolveTokensPerGold('openrouter:someone/free-model', undefined, {
            upstreamPrice: { input: 0, cachedInput: 0, output: 0 },
        })
        expect(Number.isFinite(rate)).toBe(true)
        expect(rate).toBeGreaterThan(0)
    })
})

describe('price source preference and safe release-day fallbacks', () => {
    test('a live catalog price overrides the researched static entry', () => {
        const liveHalfPrice = { upstreamPrice: { input: 0.2175, cachedInput: 0.0018125, output: 0.435 } }
        const live = resolveTokensPerGold(DEEPSEEK_PRO, undefined, liveHalfPrice)

        expect(live).toBeGreaterThan(resolveTokensPerGold(DEEPSEEK_PRO))
        expect(resolveUpstreamPrice(DEEPSEEK_PRO, liveHalfPrice)).toBe(liveHalfPrice.upstreamPrice)
    })

    test('an unusable live price falls through to the researched entry instead of mispricing', () => {
        for (const upstreamPrice of [null, undefined, {}, { input: 'abc', output: 1 }, { input: -1, output: 1 }]) {
            expect(resolveTokensPerGold(DEEPSEEK_PRO, undefined, { upstreamPrice })).toBe(1400)
        }
    })

    // A new dated release must inherit its line's price on day one, not fall back to the Sol rate.
    test('an unknown release inherits its model line by longest-prefix match', () => {
        expect(resolveTokensPerGold('openrouter:deepseek/deepseek-v4-pro-0901')).toBe(
            resolveTokensPerGold(DEEPSEEK_PRO)
        )
        // The dated Flash entry must win over the shorter `deepseek-v4-flash` prefix.
        expect(resolveTokensPerGold('openrouter:deepseek/deepseek-v4-flash-0731')).not.toBe(
            resolveTokensPerGold(DEEPSEEK_FLASH)
        )
    })

    // Fail-safe direction: an unpriced model must never be cheap by accident. Under-billing is a
    // silent revenue hole; over-billing is visible and correctable.
    test('a model we have no price for at all charges the Sol base rate, never free', () => {
        for (const model of [
            'openrouter:brandnew/unheard-of-model',
            'openrouter:tngtech/deepseek-r1t-chimera', // a DeepSeek derivative is not DeepSeek's hosting
            undefined,
            null,
            '',
            '   ',
            42,
            {},
            'not-a-model',
            'openrouter:',
            'openrouter:deepseek',
            'openrouter:deepseek/',
            'openrouter:/deepseek-chat',
        ]) {
            expect(resolveTokensPerGold(model)).toBe(BASE_VM_TOKENS_PER_GOLD)
        }
    })

    test('a newly discovered native family uses a conservative provider rate until it is priced', () => {
        const newOpenAiRate = resolveTokensPerGold('gpt-7-nova')
        const newClaudeRate = resolveTokensPerGold('claude-verse-6')

        expect(newOpenAiRate).toBe(resolveConservativeNativeRate('gpt-7-nova', BASE_VM_TOKENS_PER_GOLD))
        expect(newClaudeRate).toBe(resolveConservativeNativeRate('claude-verse-6', BASE_VM_TOKENS_PER_GOLD))
        expect(newOpenAiRate).toBeLessThanOrEqual(resolveTokensPerGold(ASTRA))
        expect(newClaudeRate).toBeLessThanOrEqual(resolveTokensPerGold('fable'))
        expect(newOpenAiRate).toBeGreaterThan(0)
        expect(newClaudeRate).toBeGreaterThan(0)
    })
})

describe('both charge sites resolve one rate from one persisted state', () => {
    // The invariant the whole module exists for. The proxy charges incrementally mid-run and the
    // runner settles the remainder; if they resolved different rates, a higher settlement rate would
    // silently overcharge and a lower one would clamp the subtraction to zero and hide it entirely.
    test('the persisted rate is preferred over re-deriving from the model id', () => {
        const jobState = { tokensPerGold: 1800, agentModel: DEEPSEEK_PRO }
        expect(resolveEffectiveTokensPerGold(jobState)).toBe(1800)

        // Even if the catalog moves underneath the run, the frozen rate is what both sites use.
        expect(resolveEffectiveTokensPerGold({ tokensPerGold: 4321, agentModel: DEEPSEEK_PRO })).toBe(4321)
    })

    test('a job written before the field existed still bills exactly as it did', () => {
        for (const tokensPerGold of [undefined, null, 0, -5, NaN, 'abc']) {
            expect(resolveEffectiveTokensPerGold({ tokensPerGold, agentModel: LUNA })).toBe(resolveTokensPerGold(LUNA))
        }
        expect(resolveEffectiveTokensPerGold({})).toBe(BASE_VM_TOKENS_PER_GOLD)
        expect(resolveEffectiveTokensPerGold()).toBe(BASE_VM_TOKENS_PER_GOLD)
    })

    test('the incremental and settlement paths agree to the Gold on the same run', () => {
        const rate = resolveEffectiveTokensPerGold({ tokensPerGold: 2500, agentModel: LUNA })

        // Proxy: charge incrementally against the cumulative total.
        let cumulative = 0
        let proxyCharged = 0
        for (const chunk of [120_000, 45_000, 900_000, 12_345, 3_000_000]) {
            cumulative += chunk
            proxyCharged += Math.max(0, calculateTokenGold(cumulative, rate) - proxyCharged)
        }

        // Runner: settle the remainder from the same rate and the same total.
        const settlementTotal = calculateTokenGold(cumulative, rate)
        expect(proxyCharged).toBe(settlementTotal)
        expect(Math.max(0, settlementTotal - proxyCharged)).toBe(0)
    })
})

describe('the rate can never produce a zero, negative or non-finite charge', () => {
    test('resolveTokensPerGold always returns a positive finite divisor', () => {
        for (const base of [0, -100, NaN, Infinity, -Infinity, undefined, null, 'abc']) {
            for (const model of [SOL, LUNA, DEEPSEEK_PRO, DEEPSEEK_R1, 'openrouter:unknown/model']) {
                const rate = resolveTokensPerGold(model, base)
                expect(Number.isFinite(rate)).toBe(true)
                expect(rate).toBeGreaterThan(0)
            }
        }
    })

    // Scaling the divisor rather than baking in absolute prices is what makes every researched
    // multiple survive a reprice of the base. The ratio is preserved up to quantization only: at a
    // base of 250 Luna derives about 4913, which rounding to two significant figures publishes as 4900
    // (19.6x). That is the intended trade — a readable, jitter-proof rate — and it always errs
    // downward, i.e. never in the user's favour by accident.
    test('an injected base rate scales the whole table, preserving its ratios up to quantization', () => {
        const repricedBase = 250
        const sol = resolveTokensPerGold(SOL, repricedBase)
        const luna = resolveTokensPerGold(LUNA, repricedBase)

        expect(sol).toBe(600)
        expect(luna / sol).toBeCloseTo(10000 / 600)
    })

    test('a bad divisor falls back to the base rate rather than charging Infinity', () => {
        expect(calculateTokenGold(1000, 0)).toBe(calculateTokenGold(1000, BASE_VM_TOKENS_PER_GOLD))
        expect(calculateTokenGold(1000, NaN)).toBe(10)
        expect(calculateTokenGold(1000, -5)).toBe(10)
        expect(Number.isFinite(calculateTokenGold(1000, Infinity))).toBe(true)
    })

    test('non-positive or non-finite token counts charge nothing', () => {
        for (const tokens of [0, -1, NaN, Infinity, undefined, null, 'abc']) {
            expect(calculateTokenGold(tokens, resolveTokensPerGold(LUNA))).toBe(0)
        }
    })

    test('deriveTokensPerGold reports an unusable price instead of guessing at one', () => {
        for (const price of [null, undefined, 'free', {}, { input: 1 }, { output: 1 }, { input: NaN, output: 1 }]) {
            expect(deriveTokensPerGold(price)).toBeNull()
        }
        expect(quantizeTokensPerGold(0)).toBeNull()
        expect(quantizeTokensPerGold(-5)).toBeNull()
        expect(quantizeTokensPerGold(NaN)).toBeNull()
    })

    // The hazard the cheap end of the table introduces: at 3800 tokens/Gold the rounding threshold is
    // 38x higher than at the Sol rate, so a small request rounds to zero far more often. Safe only
    // because both charge sites round against the run's CUMULATIVE total — dust is banked, not lost.
    test('token dust below the rounding threshold is deferred, not discarded', () => {
        const rate = resolveTokensPerGold('openrouter:deepseek/deepseek-v4-flash-0731')
        expect(rate).toBe(3800)
        expect(calculateTokenGold(1000, rate)).toBe(0)

        let cumulative = 0
        let charged = 0
        for (let i = 0; i < 100; i++) {
            cumulative += 1000
            charged += Math.max(0, calculateTokenGold(cumulative, rate) - charged)
        }
        expect(cumulative).toBe(100_000)
        expect(charged).toBe(calculateTokenGold(cumulative, rate))
        expect(charged).toBe(26) // round(100000 / 3800) — nothing lost to per-request rounding
    })

    test('a realistic run always bills something on every tier', () => {
        for (const model of [SOL, TERRA, LUNA, DEEPSEEK_PRO, DEEPSEEK_FLASH, DEEPSEEK_R1]) {
            expect(calculateTokenGoldForModel(5_000_000, model)).toBeGreaterThan(0)
        }
        expect(calculateTokenGoldForModel(1_000_000, SOL)).toBe(4167)
        expect(calculateTokenGoldForModel(1_000_000, LUNA)).toBe(250)
    })
})

describe('the rate is disclosed to the user', () => {
    test('a model away from the Sol baseline names its multiple; Sol itself adds nothing', () => {
        expect(formatTokenDiscountNote(SOL)).toBe('')
        expect(formatTokenDiscountNote(undefined)).toBe('')

        expect(formatTokenDiscountNote('opus')).toContain('2x the Sol rate')
        expect(formatTokenDiscountNote('sonnet')).toBe('')
        expect(formatTokenDiscountNote('claude-sonnet-5')).toContain('1.2x the Sol rate')
        expect(formatTokenDiscountNote('fable')).toContain('3.6x the Sol rate')
        expect(formatTokenDiscountNote(LUNA)).toContain('1/16.7')
        expect(formatTokenDiscountNote(TERRA)).toContain('1/2 of the Sol rate')
        expect(formatTokenDiscountNote(LEGACY_TERRA)).toContain('1.3x the Sol rate')
        expect(formatTokenDiscountNote(DEEPSEEK_PRO)).toContain('1/5.8')
        expect(formatTokenDiscountNote(DEEPSEEK_R1)).toContain('1.7x the Sol rate')
    })

    test('a model dearer than Sol says so rather than implying a discount', () => {
        const note = formatTokenDiscountNote('openrouter:anthropic/claude-opus-4.7-fast', {
            upstreamPrice: { input: 30, cachedInput: 3, output: 150 },
        })
        expect(note).toContain('x the Sol rate')
        expect(note).not.toContain('1/')
    })

    // The quoted number must be the billed number, so the note prefers the rate frozen on the job
    // rather than independently re-deriving one that could differ.
    test('the note quotes the persisted rate, not a second derivation of it', () => {
        expect(formatTokenDiscountNote(SOL, { tokensPerGold: 2500 })).toContain('1/10.4')
        expect(formatTokenDiscountNote(DEEPSEEK_PRO, { tokensPerGold: resolveTokensPerGold(SOL) })).toBe('')
    })
})
