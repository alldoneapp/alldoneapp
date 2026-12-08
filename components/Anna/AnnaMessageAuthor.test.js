import React from 'react'
import { render } from '@testing-library/react'
import AnnaMessageAuthor, { getAnnaMessageChannelLabel } from './AnnaMessageAuthor'

jest.mock('../AdminPanel/Assistants/AssistantAvatar', () => () => <span data-testid="avatar" />)
jest.mock('../ChatsView/ChatDV/EditorView/MessageSendStatus', () => () => null)
jest.mock('./AnnaTimestamp', () => () => <time>10:00</time>)
jest.mock('../../i18n/TranslationService', () => ({
    translate: key =>
        ({
            You: 'You',
            WhatsApp: 'WhatsApp',
            annaChannelHeartbeat: 'Heartbeat',
            annaChannelWhatsAppCall: 'WhatsApp call',
            annaChannelPhoneCall: 'Phone call',
            annaChannelVoiceCall: 'Voice call',
            annaChannelMacApp: 'Mac App',
            annaChannelEmail: 'Email',
        })[key] || key,
}))

describe('AnnaMessageAuthor channel provenance (AT-3225)', () => {
    it('maps channel metadata to localized labels and omits plain web chat messages', () => {
        expect(getAnnaMessageChannelLabel({ commentText: 'hi' })).toBeNull()
        expect(getAnnaMessageChannelLabel({ source: 'whatsapp' })).toBe('WhatsApp')
        expect(getAnnaMessageChannelLabel({ source: 'whatsapp', isWhatsAppResultMirror: true })).toBeNull()
        expect(getAnnaMessageChannelLabel({ source: 'whatsapp_call' })).toBe('WhatsApp call')
        expect(getAnnaMessageChannelLabel({ source: 'phone_call' })).toBe('Phone call')
        expect(getAnnaMessageChannelLabel({ source: 'browser_call' })).toBe('Voice call')
        expect(getAnnaMessageChannelLabel({ isCallTranscript: true })).toBe('Voice call')
        expect(getAnnaMessageChannelLabel({ source: 'menubar' })).toBe('Mac App')
        expect(getAnnaMessageChannelLabel({ source: 'email' })).toBe('Email')
        expect(getAnnaMessageChannelLabel({ heartbeatMessage: { commentId: 'c1' }, source: 'whatsapp' })).toBe(
            'Heartbeat'
        )
    })

    it('renders the channel pill in the author row when present', () => {
        const { container, rerender } = render(
            <AnnaMessageAuthor
                message={{ id: 'm1', created: 1000, source: 'whatsapp' }}
                creator={{ displayName: 'Anna', isAssistant: true }}
                own={false}
            />
        )
        expect(container.querySelector('.anna-message-channel')?.textContent).toBe('WhatsApp')

        rerender(
            <AnnaMessageAuthor
                message={{ id: 'm2', created: 1000 }}
                creator={{ displayName: 'Anna', isAssistant: true }}
                own={false}
            />
        )
        expect(container.querySelector('.anna-message-channel')).toBeNull()
    })
})
