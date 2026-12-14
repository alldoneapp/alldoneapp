const {
    DEFAULT_PROMPT,
    HEARTBEAT_MODEL_OPTIONS,
    normalizeHeartbeatIntervalMs,
    normalizeHeartbeatChancePercent,
    parseHeartbeatTimeString,
    getEffectiveHeartbeatModel,
    getEffectiveHeartbeatReasoningEffort,
    getNormalizedHeartbeatSettings,
    buildHeartbeatSettingsContextMessage,
} = require('./heartbeatSettingsHelper')
const { SELECTABLE_ASSISTANT_MODELS } = require('./selectableAssistantModels')

describe('heartbeatSettingsHelper', () => {
    test('allows exactly the shared selectable models as heartbeat selections', () => {
        expect(HEARTBEAT_MODEL_OPTIONS).toEqual(SELECTABLE_ASSISTANT_MODELS.map(option => option.model))
        expect(HEARTBEAT_MODEL_OPTIONS).toEqual([
            'MODEL_GPT6_ASTRA',
            'MODEL_GEMINI4_NEON',
            'MODEL_GPT6_SOL',
            'MODEL_GPT5_6_TERRA',
            'MODEL_GPT6_LUNA',
            'MODEL_DEEPSEEK_V4_FLASH',
        ])
    })

    test('rounds and clamps heartbeat interval to the supported range', () => {
        expect(normalizeHeartbeatIntervalMs(17 * 60 * 1000)).toBe(15 * 60 * 1000)
        expect(normalizeHeartbeatIntervalMs(63 * 60 * 1000)).toBe(60 * 60 * 1000)
        expect(normalizeHeartbeatIntervalMs(1 * 60 * 1000)).toBe(5 * 60 * 1000)
    })

    test('clamps heartbeat chance percent to 0..100', () => {
        expect(normalizeHeartbeatChancePercent(-5)).toBe(0)
        expect(normalizeHeartbeatChancePercent(35)).toBe(35)
        expect(normalizeHeartbeatChancePercent(120)).toBe(100)
    })

    test('parses heartbeat times in HH:mm format', () => {
        expect(parseHeartbeatTimeString('08:15')).toBe((8 * 60 + 15) * 60 * 1000)
        expect(parseHeartbeatTimeString('23:59')).toBe((23 * 60 + 59) * 60 * 1000)
        expect(parseHeartbeatTimeString('24:00')).toBeNull()
        expect(parseHeartbeatTimeString('9am')).toBeNull()
    })

    test('applies effective defaults for chance, WhatsApp, and prompt', () => {
        expect(
            getNormalizedHeartbeatSettings(
                {
                    isDefault: true,
                },
                {
                    projectId: 'project-1',
                    userData: { defaultProjectId: 'project-1', phone: '+49123456' },
                }
            )
        ).toMatchObject({
            intervalMinutes: 30,
            chancePercent: 10,
            chanceNoReplyPercent: 10,
            sendWhatsApp: true,
            model: 'MODEL_GPT6_SOL',
            prompt: DEFAULT_PROMPT,
        })
    })

    test('uses an explicit heartbeat model and otherwise inherits the assistant model', () => {
        expect(
            getEffectiveHeartbeatModel({
                model: 'MODEL_GPT6_SOL',
                heartbeatModel: 'MODEL_GPT5_6_TERRA',
            })
        ).toBe('MODEL_GPT5_6_TERRA')
        expect(getEffectiveHeartbeatModel({ model: 'MODEL_GPT5_5' })).toBe('MODEL_GPT5_5')
        expect(getEffectiveHeartbeatModel({ heartbeatModel: 'MODEL_GPT5_6_LUNA' })).toBe('MODEL_GPT6_LUNA')
        expect(getEffectiveHeartbeatModel({ model: 'MODEL_GPT5_6_SOL' })).toBe('MODEL_GPT6_SOL')
    })

    test('inherits assistant effort unless the heartbeat has an explicit effort setting', () => {
        expect(getEffectiveHeartbeatReasoningEffort({ reasoningEffort: 'high' })).toBe('high')
        expect(getEffectiveHeartbeatReasoningEffort({ reasoningEffort: 'high', heartbeatReasoningEffort: 'low' })).toBe(
            'low'
        )
        expect(
            getEffectiveHeartbeatReasoningEffort({ reasoningEffort: 'high', heartbeatReasoningEffort: null })
        ).toBeNull()
    })

    test('builds context text including the current heartbeat prompt', () => {
        const contextMessage = buildHeartbeatSettingsContextMessage(
            {
                heartbeatIntervalMs: 20 * 60 * 1000,
                heartbeatChancePercent: 45,
                heartbeatChanceNoReplyPercent: 15,
                heartbeatAwakeStart: 9 * 60 * 60 * 1000,
                heartbeatAwakeEnd: 18 * 60 * 60 * 1000,
                heartbeatSendWhatsApp: false,
                heartbeatModel: 'MODEL_GPT6_LUNA',
                heartbeatReasoningEffort: 'xhigh',
                heartbeatPrompt: 'Check progress and remind about the focus task.',
            },
            { projectId: 'project-1', userData: { defaultProjectId: 'project-1' } }
        )

        expect(contextMessage).toContain('Current heartbeat settings for this assistant:')
        expect(contextMessage).toContain('Awake time: 09:00 - 18:00')
        expect(contextMessage).toContain('Heartbeat interval: 20 minutes')
        expect(contextMessage).toContain(
            'Execution chance after the user replies to the latest visible heartbeat that local day: 45%'
        )
        expect(contextMessage).toContain(
            'Execution chance until the user replies to the latest visible heartbeat that local day: 15%'
        )
        expect(contextMessage).toContain('Reply state resets after every new visible heartbeat')
        expect(contextMessage).toContain('A message sent before the latest heartbeat does not count')
        expect(contextMessage).toContain('HEARTBEAT_OK does not reset reply state')
        expect(contextMessage).toContain('WhatsApp notification: disabled')
        expect(contextMessage).toContain('Heartbeat model: MODEL_GPT6_LUNA')
        expect(contextMessage).toContain('Heartbeat reasoning effort: xhigh')
        expect(contextMessage).toContain('Check progress and remind about the focus task.')
    })
})
