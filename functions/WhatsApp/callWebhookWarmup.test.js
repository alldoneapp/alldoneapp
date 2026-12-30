const http = require('http')

jest.mock('./whatsAppCallConfig', () => ({ getWhatsAppCallConfig: jest.fn(() => ({})) }))

const { getWhatsAppCallConfig } = require('./whatsAppCallConfig')
const { wakeOpenAIWebhook } = require('./callWebhookWarmup')

describe('wakeOpenAIWebhook', () => {
    let server
    const listen = handler =>
        new Promise(resolve => {
            server = http.createServer(handler).listen(0, '127.0.0.1', () => {
                resolve(`http://127.0.0.1:${server.address().port}/openAIRealtimeCallWebhook`)
            })
        })

    afterEach(() => {
        server?.closeAllConnections()
        server?.close()
        server = null
    })

    test('sends the request and does not wait for the answer', async () => {
        let arrived
        const received = new Promise(resolve => (arrived = resolve))
        // Never answers, like a webhook that is still loading.
        const url = await listen(req => arrived(req))
        getWhatsAppCallConfig.mockReturnValueOnce({ openAiWebhookUrl: url })

        const startedAt = Date.now()
        await wakeOpenAIWebhook({ maxWaitMs: 10000 })
        expect(Date.now() - startedAt).toBeLessThan(5000)
        await expect(received).resolves.toMatchObject({ method: 'GET', url: '/openAIRealtimeCallWebhook' })
    })

    test('never fails or holds up the call', async () => {
        const url = await listen(() => {})
        await new Promise(resolve => server.close(resolve))
        await expect(wakeOpenAIWebhook({ url })).resolves.toBeUndefined()
        await expect(wakeOpenAIWebhook({ url: 'not a url' })).resolves.toBeUndefined()
        await expect(wakeOpenAIWebhook()).resolves.toBeUndefined()
    })
})
