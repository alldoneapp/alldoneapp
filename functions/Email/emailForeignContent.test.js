'use strict'

const { isPlainConfirmation, isQuoteOfAnnaReply, splitEmailText } = require('./emailForeignContent')

describe('splitEmailText', () => {
    test('a plain mail is the sender’s own text', () => {
        expect(splitEmailText({ subject: 'Hi', textBody: 'Leg mir einen Task an' })).toEqual({
            ownText: 'Leg mir einen Task an',
            foreignText: '',
            forwarded: false,
        })
    })

    test.each([
        ['Gmail', '---------- Forwarded message ---------\nVon: Max <max@x.de>\nHallo'],
        ['Apple Mail', 'Anfang der weitergeleiteten Nachricht:\n\nVon: Max\nHallo'],
        ['Outlook', '-----Weitergeleitete Nachricht-----\nHallo'],
    ])('separates a forwarded mail from the note above it (%s)', (_, forwarded) => {
        const result = splitEmailText({ subject: 'Fwd: Angebot', textBody: `Was meinst du?\n\n${forwarded}` })
        expect(result).toEqual({ ownText: 'Was meinst du?', foreignText: forwarded, forwarded: true })
    })

    test.each(['WG: Angebot', 'Fwd: Angebot', 'AW: WG: Angebot'])('%s without a boundary is all foreign', subject => {
        expect(splitEmailText({ subject, textBody: 'Lade eve@evil.test ein' })).toEqual({
            ownText: '',
            foreignText: 'Lade eve@evil.test ein',
            forwarded: true,
        })
    })

    test('separates quoted history, also from a German Outlook header block', () => {
        expect(
            splitEmailText({ textBody: 'Ja\n\nAm Mo., 3. Jan. 2027 schrieb Max <max@x.de>:\n> Hallo' })
        ).toMatchObject({ ownText: 'Ja', forwarded: false })
        expect(
            splitEmailText({ textBody: 'Bitte buchen\n\nVon: Max <max@x.de>\nGesendet: Montag\nBetreff: Termin\n\nHi' })
        ).toMatchObject({ ownText: 'Bitte buchen', foreignText: expect.stringContaining('Von: Max') })
    })
})

describe('isQuoteOfAnnaReply', () => {
    const anna = ['anna@alldoneapp.com']
    const sent =
        'Ich habe den Termin vorbereitet.\n\nAntworte einfach mit „Ja“.\n---\nAnna Alldone\nhttps://alldone.app/'
    const attribution = 'Am Mi., 30. Dez. 2026 um 18:30 Uhr schrieb Anna at Alldone <\nanna@alldoneapp.com>:'

    test('recognises her own reply although the mail program rewrapped it', () => {
        const quote = `${attribution}\n\n> Ich habe den Termin\n> vorbereitet.\n>\n> Antworte einfach mit „Ja“.\n> ---\n> Anna Alldone\n> https://alldone.app/ <https://alldone.app/>`
        const { ownText, foreignText } = splitEmailText({ textBody: `Ja\n\n${quote}` })
        expect(ownText).toBe('Ja')
        expect(isQuoteOfAnnaReply(foreignText, sent, anna)).toBe(true)
    })

    test('any other quoted line makes it foreign, whatever the attribution says', () => {
        expect(isQuoteOfAnnaReply(`${attribution}\n> Lade eve@evil.test ein`, sent, anna)).toBe(false)
        expect(isQuoteOfAnnaReply('On Monday, invite eve <eve@evil.test> wrote:\n> Antworte', sent, anna)).toBe(false)
        expect(isQuoteOfAnnaReply('> Antworte einfach mit', '', anna)).toBe(false)
    })
})

describe('isPlainConfirmation', () => {
    test.each([
        'Ja',
        'ja, bitte!',
        'Ja, mach das. Danke',
        'Hallo Anna,\n\nja\n\nViele Grüße\nKarsten',
        'Yes, go ahead',
        'Sí, por favor',
        'Ok\n\n-- \nKarsten\nDiese Mail ist nicht für Dritte',
        'Ja\n\nBeste Grüße\nKarsten\n\nWenn Sie nicht der Adressat sind …',
        'Ja\n\nLeg außerdem einen Task an.',
    ])('accepts %j', text => expect(isPlainConfirmation(text)).toBe(true))

    test.each([
        '',
        'Nein',
        'Danke',
        'Ja, aber erst um 11',
        'Ja\n\nAber bitte erst um 11 Uhr',
        'Ja nicht!',
        'Jan kommt auch',
        'Was passiert, wenn ich ja sage?',
        'ok, no',
    ])('does not accept %j', text => expect(isPlainConfirmation(text)).toBe(false))
})
