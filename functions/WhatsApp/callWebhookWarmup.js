'use strict'

const http = require('http')
const https = require('https')
const { getWhatsAppCallConfig } = require('./whatsAppCallConfig')

const MAX_WAIT_MS = 1000

/**
 * Makes the OpenAI webhook load its code before the call reaches it. Its first request after a deployment or a
 * pause took 20 seconds on 2026-12-30 (AT-3423), and an unanswered SIP call fails after about 15.
 *
 * Resolves once the request is sent, without waiting for the answer: after the response of our own function its
 * CPU is throttled, and a request still waiting there might never leave. Never rejects.
 */
function wakeOpenAIWebhook({ url = getWhatsAppCallConfig().openAiWebhookUrl, maxWaitMs = MAX_WAIT_MS } = {}) {
    if (!url) return Promise.resolve()
    return new Promise(resolve => {
        const timer = setTimeout(resolve, maxWaitMs)
        const done = () => {
            clearTimeout(timer)
            resolve()
        }
        try {
            const request = (url.startsWith('https:') ? https : http).request(url, { method: 'GET' })
            request.on('response', response => response.resume())
            request.on('finish', done)
            request.on('error', done)
            request.end()
        } catch (_) {
            done()
        }
    })
}

module.exports = { wakeOpenAIWebhook }
