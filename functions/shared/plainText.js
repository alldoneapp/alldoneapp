'use strict'

// Widgets, the Apple Watch app and push notifications show plain text. The app stores mentions, uploads, hashtags and links as
// tokens and URLs and draws them as tags; here they become the words a person reads on those tags.

const {
    getMentionData,
    cleanTextMetaData,
    REGEX_ATTACHMENT,
    REGEX_IMAGE,
    REGEX_VIDEO,
} = require('../Utils/parseTextUtils')
const { removeColor } = require('../Utils/hashtagUtils')

const MAX_LINK_TITLES = 40

// While a text is worked on, a tag is wrapped in characters nobody types: its kind, the words, the end.
const TAG_END = '\uE000'
const TAG_START = { mention: '\uE001', link: '\uE002', hashtag: '\uE003', file: '\uE004' }
const KIND_BY_START = Object.fromEntries(Object.entries(TAG_START).map(([kind, start]) => [start, kind]))
const TAG = /[\uE001-\uE004][^\uE000]*\uE000/

// The label has a limit, or a text full of "[" takes seconds.
const MARKDOWN_LINK = /(!?)\[([^\]\n]{0,1000})\]\(<?((?:[^()\s<>]|\([^()\s]*\))*)>?(?:\s+"[^"\n]*")?\)/g
const TAG_OR_WORD = new RegExp(`${TAG.source}|[^\\s\\uE000-\\uE004]+`, 'g')
const URL_IN_WORD = /(?:(?:https?|capacitor):\/\/|www\.)[^\s<>]+/gi
// The words between spaces, with the signs that may stand before and after the token itself.
const MENTION_WORD = /^([^\p{L}\p{N}@#]*)@([^\s#]+)(?:#([\w@-]+))?(###\S*)?(.*)$/u
const HASHTAG_WORD = /^([^\p{L}\p{N}@#]*)(#[\p{L}\p{N}_].*?)([.,;:!?)\]}"'*]*)$/u
const MEDIA_TOKENS = [REGEX_ATTACHMENT, REGEX_IMAGE, REGEX_VIDEO]
const OTHER_TOKEN = /^(pMP4SB2IsTQr8LN|qM54HU5TsTOe3Yw)/

const tag = (kind, words) => `${TAG_START[kind]}${words}${TAG_END}`

/** A URL without the punctuation of the sentence around it. */
function splitUrl(match) {
    let url = match
    for (;;) {
        const shorter = url.replace(/[.,;:!?"'”’*`\]}]+$/, '')
        const isUnbalanced = shorter.endsWith(')') && shorter.split(')').length > shorter.split('(').length
        const next = isUnbalanced ? shorter.slice(0, -1) : shorter
        if (next === url) return [url, match.slice(url.length)]
        url = next
    }
}

// The iOS app once stored its own address in links (utils/LinkingHelper.js).
const toAppUrl = (url, appBaseUrl) => url.replace(/^capacitor:\/\/localhost(?=\/|$)/i, appBaseUrl)

/** Like LinkTag in the app: the title of the task, note …, or else only the domain. */
function urlWords(url, { titles, appBaseUrl }) {
    const appUrl = toAppUrl(url, appBaseUrl)
    const title = titles.get(appUrl)
    if (title) return title
    const [, host, rest] = appUrl.match(/^(?:[a-z]+:\/\/)?(?:www\.)?([^/?#]*)(.*)$/i)
    return rest.length > 1 ? `${host}…` : host
}

function renderWord(word, links) {
    if (TAG.test(word)) return word
    if (MEDIA_TOKENS.some(token => token.test(word))) return tag('file', cleanTextMetaData(word))
    if (OTHER_TOKEN.test(word)) return cleanTextMetaData(word)

    const mention = word.match(MENTION_WORD)
    if (mention) {
        const [, before, rawName, userId, avatar, after] = mention
        // Only a typed "@name" can have the punctuation still on it.
        const name = userId || avatar ? rawName : rawName.replace(/[.,;:!?)\]}"'*]+$/, '')
        if (!name) return word
        const words = getMentionData(`@${name}`, true).mentionText.trim()
        return `${before}${tag('mention', words)}${rawName.slice(name.length)}${after}`
    }
    const hashtag = word.match(HASHTAG_WORD)
    if (hashtag) return `${hashtag[1]}${tag('hashtag', removeColor(hashtag[2]))}${hashtag[3]}`

    return word.replace(URL_IN_WORD, match => {
        const [url, after] = splitUrl(match)
        return `${tag('link', urlWords(url, links))}${after}`
    })
}

function renderMarkdownLink(isImage, label, url, links) {
    const words = label.replace(/\*\*|__|`+/g, '').trim()
    if (isImage) return tag('file', words || 'Image')
    return tag('link', words && !/^(https?:\/\/|www\.)/i.test(words) ? words : urlWords(url, links))
}

// Lines without words: the fence of a code block, a horizontal rule, the line under a table's header.
const WORDLESS_LINES = [
    /^[^\S\n]*```[\w+#-]*[^\S\n]*(\n|$)/gm,
    /^[^\S\n]*([-*_])(?:[^\S\n]*\1){2,}[^\S\n]*(\n|$)/gm,
    /^[^\S\n]*\|?(?:[^\S\n]*:?-+:?[^\S\n]*\|)+(?:[^\S\n]*:?-+:?)?[^\S\n]*(\n|$)/gm,
]
const TABLE_ROW = /^[^\S\n]*\|(.*)\|[^\S\n]*$/gm
const PAIRED_SIGNS = new RegExp(`(${TAG.source})|\\*\\*|__|~~|\`+`, 'g')
// *one* or _one_, not 2 * 3 or snake_case.
const EMPHASIS = new RegExp(
    `(${TAG.source})|(?<![\\p{L}\\p{N}*_])([*_])(?=\\S)([^*_\\n]+)(?<=\\S)\\2(?![\\p{L}\\p{N}*_])`,
    'gu'
)

/** The assistant's Markdown signs go. What a tag says stays as it is. */
const stripMarkdown = text =>
    WORDLESS_LINES.reduce((rest, line) => rest.replace(line, ''), text)
        .replace(/\[(quote|header)\]/g, '')
        .replace(/^[^\S\n]*(#{1,6}|>)\s+/gm, '')
        .replace(/^[^\S\n]*[-*+]\s+\[([ x])\]\s+/gim, (match, mark) => (mark === ' ' ? '☐ ' : '☑ '))
        .replace(/^[^\S\n]*[-*+]\s+/gm, '• ')
        .replace(TABLE_ROW, (match, cells) =>
            cells
                .split('|')
                .map(cell => cell.trim())
                .filter(Boolean)
                .join(' · ')
        )
        .replace(PAIRED_SIGNS, (match, wholeTag) => wholeTag || '')
        .replace(EMPHASIS, (match, wholeTag, sign, words) => wholeTag || words)

function toParts(text) {
    return text
        .split(new RegExp(`(${TAG.source})`))
        .filter(Boolean)
        .map(part => {
            const kind = KIND_BY_START[part[0]]
            return kind ? { text: part.slice(1, -1), kind } : { text: part }
        })
}

function shorten(parts, maxLength) {
    if (parts.reduce((length, part) => length + part.text.length, 0) <= maxLength) return parts
    const kept = []
    let room = maxLength - 1
    for (const part of parts) {
        if (room <= 0) break
        kept.push({ ...part, text: part.text.slice(0, room) })
        room -= part.text.length
    }
    const last = kept.pop()
    return [...kept, { ...last, text: `${last.text}…` }]
}

/**
 * @param {object} options `links` from `loadLinkTitles`; `keepLines` for a view with room for them;
 *   `isMarkdown` for a message, whose Markdown signs go
 * @returns {{text: string, parts?: {text: string, kind?: string}[]}} `parts` is the same text with its
 *   mentions, links, hashtags and files marked; missing when it has none
 */
function renderPlainText(raw, { links, maxLength, keepLines = false, isMarkdown = false }) {
    const tagged = String(raw || '')
        .replace(/[\uE000-\uE004]/g, '')
        .replace(MARKDOWN_LINK, (match, image, label, url) => renderMarkdownLink(!!image, label, url, links))
        .replace(/<((?:https?:\/\/|www\.)[^\s<>]+)>/gi, '$1')
        .replace(/<\/?[a-z][^<>]*>/gi, '')
        .replace(TAG_OR_WORD, word => renderWord(word, links))
    const plain = (isMarkdown ? stripMarkdown(tagged) : tagged)
        .replace(keepLines ? /[^\S\n]+/g : /\s+/g, ' ')
        .replace(/\n\s*\n\s*/g, '\n\n')
        .trim()
    const parts = shorten(toParts(plain), maxLength)
    const text = parts.map(part => part.text).join('')
    return parts.some(({ kind }) => kind) ? { text, parts } : { text }
}

/** The titles of the tasks, notes … that these texts link to, as far as the user may see them. */
async function loadLinkTitles(
    db,
    userId,
    texts,
    appBaseUrl = require('../MenubarApp/menubarApp').__private__.getAppBaseUrl()
) {
    const { resolveMenubarRichTextLinks } = require('../MenubarApp/menubarRichText')
    const titles = new Map()
    try {
        const urls = texts
            .flatMap(text => String(text || '').match(URL_IN_WORD) || [])
            .map(match => toAppUrl(splitUrl(match)[0], appBaseUrl))
        const resolved = await resolveMenubarRichTextLinks(db, urls.join(' '), userId, appBaseUrl, {
            maxLinks: MAX_LINK_TITLES,
            withArtifacts: true,
        })
        resolved.forEach(({ url, title }) => titles.set(url, title))
    } catch (error) {
        // The links then show their domain.
        console.warn('plainText: link titles unavailable', { error: error.message })
    }
    return { titles, appBaseUrl }
}

module.exports = { loadLinkTitles, renderPlainText }
