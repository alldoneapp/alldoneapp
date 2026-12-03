const { validateChatUi } = require('../Assistant/chatUi/chatUiCatalog')
const {
    LIMITS,
    buildChatCardPayload,
    buildListPickerContent,
    buildNumberedChoicesText,
    buildQuickReplyContent,
    deliverWhatsAppChatCard,
    extractWhatsAppCardChoices,
    parseChatCardPayload,
    planWhatsAppCardDelivery,
} = require('./whatsAppChatCards')

// Cards as the server stores them: through the real validator, so a change of the stored shape shows
// up here and not first on a phone.
const stored = (args, surfaceId = 'card_call_1') => {
    const result = validateChatUi(args, { surfaceId })
    if (!result.ok) throw new Error(result.errors.join('\n'))
    return result.ui
}

const pickerCard = (labels, question = 'Which project?') =>
    stored({
        fallbackText: `${question} ${labels.join(' / ')}`,
        components: [
            { id: 'root', component: 'Card', child: 'col' },
            { id: 'col', component: 'Column', children: ['q', 'pick'] },
            { id: 'q', component: 'Text', text: question, variant: 'title' },
            {
                id: 'pick',
                component: 'ChoicePicker',
                options: labels.map((label, index) => ({ label, value: `v${index}` })),
            },
        ],
    })

const buttonCard = () =>
    stored({
        fallbackText: 'Send the invoice? Yes, send it / Not yet',
        dataModel: { no: 'Not yet' },
        components: [
            { id: 'root', component: 'Card', child: 'col' },
            { id: 'col', component: 'Column', children: ['q', 'yes', 'no'] },
            { id: 'q', component: 'Text', text: 'Send the invoice?' },
            {
                id: 'yes',
                component: 'Button',
                child: 'yesText',
                variant: 'primary',
                action: { event: { name: 'reply' } },
            },
            { id: 'yesText', component: 'Text', text: 'Yes, send it' },
            { id: 'no', component: 'Button', child: 'noText', action: { event: { name: 'reply' } } },
            { id: 'noText', component: 'Text', text: { '@path': '/no' } },
        ],
    })

const objectCard = () =>
    stored({
        fallbackText: 'Task: Ship the release (open)',
        components: [
            { id: 'root', component: 'Card', child: 'obj' },
            { id: 'obj', component: 'ObjectCard', objectType: 'task', objectId: 'T1', projectId: 'p1' },
        ],
    })

// The catalog allows 8 options today; WhatsApp lists take 10, so the 9-10 case is built by hand.
const withOptions = (ui, labels) => {
    const copy = JSON.parse(JSON.stringify(ui))
    copy.surface.createSurface.components.find(c => c.component === 'ChoicePicker').options = labels.map(label => ({
        label,
        value: label,
    }))
    return copy
}

const target = { chatId: 'BotChat20261203user1', commentId: '3f1c2a0e-1111-4222-8333-944455556666' }

describe('what a card offers on WhatsApp', () => {
    test('a ChoicePicker: its question and its labels in order', () => {
        expect(extractWhatsAppCardChoices(pickerCard(['Alldone Product', 'Privat']))).toEqual({
            surfaceId: 'card_call_1',
            prompt: 'Which project?',
            options: ['Alldone Product', 'Privat'],
            fallbackText: 'Which project? Alldone Product / Privat',
        })
    })

    test('Buttons: their Text labels (data bindings resolved), which are not part of the question', () => {
        const choices = extractWhatsAppCardChoices(buttonCard())
        expect(choices.prompt).toBe('Send the invoice?')
        expect(choices.options).toEqual(['Yes, send it', 'Not yet'])
    })

    test('anything that is not one choice keeps only its fallbackText', () => {
        expect(extractWhatsAppCardChoices(objectCard()).options).toBeNull()

        const mixed = stored({
            fallbackText: 'Pick one or cancel',
            components: [
                { id: 'root', component: 'Column', children: ['pick', 'cancel'] },
                {
                    id: 'pick',
                    component: 'ChoicePicker',
                    options: [
                        { label: 'A', value: 'a' },
                        { label: 'B', value: 'b' },
                    ],
                },
                { id: 'cancel', component: 'Button', child: 'c', action: { event: { name: 'reply' } } },
                { id: 'c', component: 'Text', text: 'Cancel' },
            ],
        })
        expect(extractWhatsAppCardChoices(mixed).options).toBeNull()

        const fourButtons = stored({
            fallbackText: 'One, Two, Three or Four',
            components: [
                { id: 'root', component: 'Column', children: ['b1', 'b2', 'b3', 'b4'] },
                ...[1, 2, 3, 4].flatMap(n => [
                    { id: `b${n}`, component: 'Button', child: `t${n}`, action: { event: { name: 'reply' } } },
                    { id: `t${n}`, component: 'Text', text: `Option ${n}` },
                ]),
            ],
        })
        expect(extractWhatsAppCardChoices(fourButtons).options).toBeNull()
    })

    test('a card from another catalog or without root is not read at all', () => {
        const ui = pickerCard(['A', 'B'])
        expect(
            extractWhatsAppCardChoices({
                ...ui,
                surface: { createSurface: { ...ui.surface.createSurface, catalogId: 'x' } },
            })
        ).toBeNull()
        expect(extractWhatsAppCardChoices(null)).toBeNull()
    })
})

describe('how a card goes out', () => {
    test('up to 3 options of at most 20 characters are quick-reply buttons', () => {
        expect(planWhatsAppCardDelivery(extractWhatsAppCardChoices(buttonCard()))).toBe('quick-reply')
        expect(
            planWhatsAppCardDelivery(extractWhatsAppCardChoices(pickerCard(['A', 'B', '12345678901234567890'])))
        ).toBe('quick-reply')
    })

    test('a label too long for a button but within 24 characters makes a list, never a cut button', () => {
        const choices = extractWhatsAppCardChoices(pickerCard(['Yes', 'Alldone Product Roadmap']))
        expect(choices.options[1]).toHaveLength(23)
        expect(planWhatsAppCardDelivery(choices)).toBe('list-picker')
    })

    test('4 to 10 options of at most 24 characters are a list', () => {
        const eight = pickerCard(['1', '2', '3', '4', '5', '6', '7', 'Exactly twenty-four char'])
        expect(planWhatsAppCardDelivery(extractWhatsAppCardChoices(eight))).toBe('list-picker')
        const ten = withOptions(eight, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'])
        expect(planWhatsAppCardDelivery(extractWhatsAppCardChoices(ten))).toBe('list-picker')
    })

    test('a label over 24 characters, or more than 10 options, is the numbered list', () => {
        expect(
            planWhatsAppCardDelivery(extractWhatsAppCardChoices(pickerCard(['Yes', 'This label is 25 chars ok'])))
        ).toBe('numbered')
        const eleven = withOptions(pickerCard(['a', 'b']), 'abcdefghijk'.split(''))
        expect(planWhatsAppCardDelivery(extractWhatsAppCardChoices(eleven))).toBe('numbered')
    })

    test('a card without a choice sends its fallbackText; nothing at all sends nothing', () => {
        expect(planWhatsAppCardDelivery(extractWhatsAppCardChoices(objectCard()))).toBe('text')
        expect(planWhatsAppCardDelivery(null)).toBe('none')
    })
})

describe('payloads', () => {
    test('round-trip: a payload names the chat, the answer, the surface and the option', () => {
        const payload = buildChatCardPayload({ ...target, surfaceId: 'card_call_1', optionIndex: 2 })
        expect(payload).toBe('ac1:BotChat20261203user1:3f1c2a0e-1111-4222-8333-944455556666:card_call_1:2')
        expect(parseChatCardPayload(payload)).toEqual({ ...target, surfaceId: 'card_call_1', optionIndex: 2 })
    })

    test('a payload that would not fit 200 characters is not built', () => {
        const payload = buildChatCardPayload({
            chatId: `BotChat20261203${'u'.repeat(100)}`,
            commentId: 'c'.repeat(60),
            surfaceId: 's'.repeat(40),
            optionIndex: 0,
        })
        expect(payload).toBeNull()
        expect(LIMITS.payload).toBe(200)
    })

    test('anything else is not a payload', () => {
        for (const raw of [
            '',
            null,
            'Yes',
            'ac1:SomeChat:c:s:1',
            'ac1:BotChat2026user1:c:s:1:extra',
            'ac1:BotChat20261203user1:c/../x:s:1',
            'ac2:BotChat20261203user1:c:s:1',
        ]) {
            expect(parseChatCardPayload(raw)).toBeNull()
        }
    })
})

describe('content shapes', () => {
    test('one quick-reply content per option count, every text a variable', () => {
        const { key, definition } = buildQuickReplyContent(2)
        expect(key).toBe('v1_quick_reply_2')
        expect(definition).toEqual({
            friendly_name: 'alldone_chat_card_v1_quick_reply_2',
            language: 'en',
            variables: { 1: 'Which one?', 2: 'Option 1', 3: 'option_1', 4: 'Option 2', 5: 'option_2' },
            types: {
                'twilio/quick-reply': {
                    body: '{{1}}',
                    actions: [
                        { title: '{{2}}', id: '{{3}}' },
                        { title: '{{4}}', id: '{{5}}' },
                    ],
                },
            },
        })
    })

    test('one list-picker content per option count, with the list button as a variable', () => {
        const { key, definition } = buildListPickerContent(4)
        expect(key).toBe('v1_list_picker_4')
        expect(definition.types['twilio/list-picker']).toEqual({
            body: '{{1}}',
            button: '{{2}}',
            items: [
                { item: '{{3}}', id: '{{4}}' },
                { item: '{{5}}', id: '{{6}}' },
                { item: '{{7}}', id: '{{8}}' },
                { item: '{{9}}', id: '{{10}}' },
            ],
        })
        expect(Object.keys(definition.variables)).toHaveLength(10)
    })
})

describe('deliverWhatsAppChatCard', () => {
    const makeService = (overrides = {}) => ({
        getSessionContentSid: jest.fn(async () => 'HXshape'),
        sendWhatsAppContentMessage: jest.fn(async () => ({ success: true, sid: 'SMcard' })),
        sendWhatsAppMessage: jest.fn(async () => ({ success: true, sid: 'SMtext' })),
        ...overrides,
    })
    const deliver = (service, ui, extra = {}) =>
        deliverWhatsAppChatCard({
            service,
            to: 'whatsapp:+491700000001',
            ui,
            projectId: 'p1',
            ...target,
            language: 'de',
            delayMs: 0,
            ...extra,
        })

    beforeEach(() => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        jest.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => jest.restoreAllMocks())

    test('quick replies: one cached content shape, labels and payloads as variables, no text', async () => {
        const service = makeService()
        await expect(deliver(service, buttonCard())).resolves.toEqual({ kind: 'quick-reply', sent: true })

        expect(service.getSessionContentSid).toHaveBeenCalledWith(
            'v1_quick_reply_2',
            buildQuickReplyContent(2).definition
        )
        expect(service.sendWhatsAppContentMessage).toHaveBeenCalledWith(
            'whatsapp:+491700000001',
            'HXshape',
            {
                1: 'Send the invoice?',
                2: 'Yes, send it',
                3: `ac1:${target.chatId}:${target.commentId}:card_call_1:0`,
                4: 'Not yet',
                5: `ac1:${target.chatId}:${target.commentId}:card_call_1:1`,
            },
            { contentKey: 'v1_quick_reply_2' }
        )
        expect(service.sendWhatsAppMessage).not.toHaveBeenCalled()
    })

    test('a list: the localized list button, and a short prompt when the card asks nothing', async () => {
        const service = makeService()
        const ui = pickerCard(['Alldone Product Roadmap', 'Privat'])
        ui.surface.createSurface.components = ui.surface.createSurface.components.filter(c => c.id !== 'q')
        ui.surface.createSurface.components.find(c => c.id === 'col').children = ['pick']

        await expect(deliver(service, ui)).resolves.toEqual({ kind: 'list-picker', sent: true })
        const variables = service.sendWhatsAppContentMessage.mock.calls[0][2]
        expect(variables[1]).toBe('Tippe auf deine Antwort:')
        expect(variables[2]).toBe('Auswählen')
        expect(variables[3]).toBe('Alldone Product Roadmap')
    })

    test('a label that would be cut sends the numbered list and touches no content', async () => {
        const service = makeService()
        const result = await deliver(service, pickerCard(['Yes', 'This label is 25 chars ok']), { language: 'en' })

        expect(result).toEqual({ kind: 'numbered', sent: true })
        expect(service.getSessionContentSid).not.toHaveBeenCalled()
        expect(service.sendWhatsAppMessage).toHaveBeenCalledWith(
            'whatsapp:+491700000001',
            'Which project?\n\n1. Yes\n2. This label is 25 chars ok\n\nReply with the number or your answer.',
            { projectId: 'p1', objectId: target.chatId, objectType: 'topics' }
        )
    })

    test('any Twilio failure ends in the numbered list, sent once', async () => {
        for (const overrides of [
            { getSessionContentSid: jest.fn(async () => Promise.reject(new Error('Content API down'))) },
            { sendWhatsAppContentMessage: jest.fn(async () => ({ success: false, code: 21655 })) },
            {
                sendWhatsAppContentMessage: jest.fn(async () => {
                    throw new Error('socket hang up')
                }),
            },
        ]) {
            const service = makeService(overrides)
            await expect(deliver(service, buttonCard())).resolves.toEqual({
                kind: 'numbered',
                sent: true,
                fallbackFrom: 'quick-reply',
            })
            expect(service.sendWhatsAppMessage).toHaveBeenCalledTimes(1)
            expect(service.sendWhatsAppMessage.mock.calls[0][1]).toBe(
                'Send the invoice?\n\n1. Yes, send it\n2. Not yet\n\nAntworte mit der Nummer oder deiner Antwort.'
            )
        }
    })

    test('a card without a choice sends its fallbackText', async () => {
        const service = makeService()
        await expect(deliver(service, objectCard())).resolves.toEqual({ kind: 'text', sent: true })
        expect(service.sendWhatsAppMessage).toHaveBeenCalledWith(
            'whatsapp:+491700000001',
            'Task: Ship the release (open)',
            expect.any(Object)
        )
        expect(service.sendWhatsAppContentMessage).not.toHaveBeenCalled()
    })

    test('waits before sending so the choices do not overtake the answer', async () => {
        const service = makeService()
        const sleep = jest.fn(async () => {})
        await deliver(service, buttonCard(), { delayMs: 1000, sleep })
        expect(sleep).toHaveBeenCalledWith(1000)
        expect(sleep.mock.invocationCallOrder[0]).toBeLessThan(
            service.sendWhatsAppContentMessage.mock.invocationCallOrder[0]
        )
    })

    test('never throws, even when nothing can be sent', async () => {
        const service = makeService({
            getSessionContentSid: jest.fn(async () => Promise.reject(new Error('down'))),
            sendWhatsAppMessage: jest.fn(async () => {
                throw new Error('down too')
            }),
        })
        await expect(deliver(service, buttonCard())).resolves.toEqual({ kind: 'quick-reply', sent: false })
        await expect(deliver(service, { not: 'a card' })).resolves.toEqual({ kind: 'none', sent: false })
    })

    test('the numbered list keeps the question and numbers every option', () => {
        expect(buildNumberedChoicesText({ prompt: '', options: ['A', 'B'] }, 'es')).toBe(
            '1. A\n2. B\n\nResponde con el número o tu respuesta.'
        )
    })
})
