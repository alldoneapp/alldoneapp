jest.mock('../UIComponents/FloatModals/DateFormatPickerModal', () => ({
    getDateFormat: () => 'DD.MM.YYYY',
    getTimeFormat: () => 'HH:mm',
}))

import {
    canPreviewArtifact,
    canShowLinkedUploadInline,
    formatArtifactDate,
    formatArtifactSize,
    getArtifactThumbnail,
    limitArtifacts,
    getArtifactKindIcon,
    getArtifactSourceLabelKey,
    isInlineTextArtifact,
    MAX_INLINE_TEXT_BYTES,
} from './artifactPresentation'

describe('artifact presentation', () => {
    // AT-2887: never "Invalid date", never a made-up date.
    it('formats real times and leaves out sentinels and malformed stamps', () => {
        const t = new Date(2023, 0, 11, 19, 45).getTime()
        expect(formatArtifactDate(t)).toBe('11.01.2023 19:45')
        expect(formatArtifactDate({ seconds: t / 1000, nanoseconds: 0 })).toBe('11.01.2023 19:45')
        expect(formatArtifactDate(t / 1000)).toBe('11.01.2023 19:45')
        for (const value of [Number.MAX_SAFE_INTEGER, undefined, null, 0, 'Invalid date', {}, NaN]) {
            expect(formatArtifactDate(value)).toBe('')
        }
    })

    it('formats sizes the way a list row reads them', () => {
        expect(formatArtifactSize(512)).toBe('512 B')
        expect(formatArtifactSize(2048)).toBe('2 KB')
        expect(formatArtifactSize(5.5 * 1024 * 1024)).toBe('5.5 MB')
        expect(formatArtifactSize(undefined)).toBe('0 B')
    })

    it('names where an artifact came from, and treats an unknown source as an upload', () => {
        expect(getArtifactSourceLabelKey('assistant')).toBe('Artifact source assistant')
        expect(getArtifactSourceLabelKey('vm')).toBe('Artifact source vm')
        expect(getArtifactSourceLabelKey(undefined)).toBe('Artifact source upload')
    })

    it('has an icon for every kind and falls back for unknown ones', () => {
        expect(getArtifactKindIcon('web')).toBe('globe')
        expect(getArtifactKindIcon('something-new')).toBe('paperclip')
    })

    it('previews what the app can show and offers the rest as a download', () => {
        expect(canPreviewArtifact({ kind: 'web' })).toBe(true)
        expect(canPreviewArtifact({ kind: 'pdf' })).toBe(true)
        expect(canPreviewArtifact({ kind: 'file' })).toBe(false)
        expect(canPreviewArtifact(null)).toBe(false)
    })

    it('renders small text kinds inline, but not spreadsheets or large files', () => {
        expect(isInlineTextArtifact({ kind: 'markdown', mimeType: 'text/markdown', sizeBytes: 100 })).toBe(true)
        expect(isInlineTextArtifact({ kind: 'data', mimeType: 'text/csv', sizeBytes: MAX_INLINE_TEXT_BYTES + 1 })).toBe(
            false
        )
        expect(
            isInlineTextArtifact({
                kind: 'data',
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                sizeBytes: 10,
            })
        ).toBe(false)
        expect(isInlineTextArtifact({ kind: 'web', mimeType: 'text/html', sizeBytes: 10 })).toBe(false)
    })
})

describe('artifact kind groups', () => {
    const {
        filterArtifactsByKindGroup,
        getArtifactKindGroupKey,
        getPresentArtifactKindGroups,
    } = require('./artifactPresentation')

    it('groups kinds the way people look for them, unknown kinds as files', () => {
        expect(getArtifactKindGroupKey('web')).toBe('pages')
        expect(getArtifactKindGroupKey('pdf')).toBe('documents')
        expect(getArtifactKindGroupKey('video')).toBe('media')
        expect(getArtifactKindGroupKey('something-new')).toBe('files')
    })

    it('offers only the groups present, and none when there is only one', () => {
        const artifacts = [{ kind: 'image' }, { kind: 'web' }, { kind: 'audio' }]
        expect(getPresentArtifactKindGroups(artifacts).map(group => group.key)).toEqual(['pages', 'media'])
        expect(getPresentArtifactKindGroups([{ kind: 'web' }, { kind: 'web' }])).toEqual([])
        expect(filterArtifactsByKindGroup(artifacts, 'media')).toEqual([{ kind: 'image' }, { kind: 'audio' }])
        expect(filterArtifactsByKindGroup(artifacts, null)).toBe(artifacts)
    })
})

describe('row thumbnails and the file viewer', () => {
    const upload = (kind, extra = {}) => ({
        id: `upload:x.${kind}`,
        kind,
        linkedUpload: true,
        url: 'https://storage.test/file?token=t',
        ...extra,
    })
    const serve = artifact => `https://serve.test/${artifact.id}`

    it('draws an uploaded image from its stored thumbnail, else from the file itself', () => {
        expect(getArtifactThumbnail(upload('image', { thumbnailUrl: 'https://storage.test/thumb' }))).toEqual({
            type: 'image',
            url: 'https://storage.test/thumb',
        })
        expect(getArtifactThumbnail(upload('image'))).toEqual({
            type: 'image',
            url: 'https://storage.test/file?token=t',
        })
        expect(getArtifactThumbnail(upload('video'))).toEqual({
            type: 'video',
            url: 'https://storage.test/file?token=t',
        })
        expect(getArtifactThumbnail(upload('pdf'))).toBeNull()
        expect(getArtifactThumbnail(upload('image', { url: null }))).toBeNull()
    })

    it('draws a full image artifact through its serve address and nothing else', () => {
        expect(getArtifactThumbnail({ id: 'a', kind: 'image' }, serve)).toEqual({
            type: 'image',
            url: 'https://serve.test/a',
        })
        expect(getArtifactThumbnail({ id: 'a', kind: 'image' })).toBeNull()
        expect(getArtifactThumbnail({ id: 'w', kind: 'web' }, serve)).toBeNull()
        expect(getArtifactThumbnail({ id: 'v', kind: 'video' }, serve)).toBeNull()
    })

    it('shows only media inline in the viewer; documents and pages go to a new tab', () => {
        expect(['image', 'video', 'audio'].every(kind => canShowLinkedUploadInline(upload(kind)))).toBe(true)
        expect(['pdf', 'web', 'file', 'data'].some(kind => canShowLinkedUploadInline(upload(kind)))).toBe(false)
        expect(canShowLinkedUploadInline({ kind: 'image', url: 'https://serve.test/a' })).toBe(false)
    })

    it('limits a list until it is expanded and says whether anything is hidden', () => {
        const list = [1, 2, 3, 4]
        expect(limitArtifacts(list, 3, false)).toEqual({ visible: [1, 2, 3], hasMore: true })
        expect(limitArtifacts(list, 3, true)).toEqual({ visible: list, hasMore: true })
        expect(limitArtifacts(list, 4, false)).toEqual({ visible: list, hasMore: false })
        expect(limitArtifacts(undefined, 3, false)).toEqual({ visible: [], hasMore: false })
    })
})

describe('artifacts from chats (AT-3209)', () => {
    const { countArtifactsFromChats, filterArtifactsFromChats, isArtifactFromChat } = require('./artifactPresentation')

    const fromChat = { id: 'a', parentObject: { type: 'topics', id: 'c1', projectId: 'p1' } }
    const fromTask = { id: 'b', parentObject: { type: 'tasks', id: 't1', projectId: 'p1' } }
    const upload = { id: 'c', parentObject: null }
    const linkedUpload = { id: 'd', linkedUpload: true, parentObject: { type: 'topics', id: 'c1' } }

    it('counts what an assistant made in a thread, never an upload', () => {
        expect(isArtifactFromChat(fromChat)).toBe(true)
        expect(isArtifactFromChat(fromTask)).toBe(true)
        expect(isArtifactFromChat(upload)).toBe(false)
        expect(isArtifactFromChat(linkedUpload)).toBe(false)
        expect(isArtifactFromChat({ parentObject: { type: 'topics' } })).toBe(false)
        expect(isArtifactFromChat(null)).toBe(false)
        expect(countArtifactsFromChats([fromChat, fromTask, upload, linkedUpload])).toBe(2)
    })

    it('filters only when asked', () => {
        const all = [fromChat, upload, fromTask, linkedUpload]
        expect(filterArtifactsFromChats(all, false)).toBe(all)
        expect(filterArtifactsFromChats(all, true)).toEqual([fromChat, fromTask])
    })
})
