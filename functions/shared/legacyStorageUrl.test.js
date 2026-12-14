const {
    getCurrentBucketForLegacyBucket,
    resolveLegacyStorageUrl,
    resolveLegacyStorageUrlsInText,
} = require('./legacyStorageUrl')

// A real pre-migration link shape: decomposed umlaut (macOS NFD) and a download token.
const OLD_PDF =
    'https://firebasestorage.googleapis.com/v0/b/alldonealeph.appspot.com/o/notesAttachments%2F04122026%2F-P81WnvfTAuobUDzRAmu%2FWohnungsgeberbesta%CC%88tigung.pdf?alt=media&token=fee3eee5-6f60-4b06-b1fb-8cc85328c109'
const NEW_PDF =
    'https://firebasestorage.googleapis.com/v0/b/alldoneprod-media-eu/o/notesAttachments%2F04122026%2F-P81WnvfTAuobUDzRAmu%2FWohnungsgeberbesta%CC%88tigung.pdf?alt=media&token=fee3eee5-6f60-4b06-b1fb-8cc85328c109'

describe('resolveLegacyStorageUrl (AT-3231)', () => {
    it('moves a Firebase download URL of the deleted bucket to the EU bucket, path and token untouched', () => {
        expect(resolveLegacyStorageUrl(OLD_PDF)).toBe(NEW_PDF)
    })

    it('moves a public GCS URL (contact photos) as well', () => {
        expect(
            resolveLegacyStorageUrl('https://storage.googleapis.com/alldonealeph.appspot.com/projectsContacts/p/c.jpg')
        ).toBe('https://storage.googleapis.com/alldoneprod-media-eu/projectsContacts/p/c.jpg')
    })

    it('matches the bucket and host case-insensitively', () => {
        expect(
            resolveLegacyStorageUrl(
                'https://FirebaseStorage.googleapis.com/v0/b/AllDoneAleph.appspot.com/o/x?alt=media'
            )
        ).toBe('https://FirebaseStorage.googleapis.com/v0/b/alldoneprod-media-eu/o/x?alt=media')
    })

    it('leaves current-bucket, staging, other-host and look-alike links alone', () => {
        const unchanged = [
            NEW_PDF,
            'https://firebasestorage.googleapis.com/v0/b/alldonestaging.appspot.com/o/x?alt=media&token=t',
            'https://firebasestorage.googleapis.com/v0/b/alldonealeph.appspot.com.evil.example/o/x',
            'https://evil.example/v0/b/alldonealeph.appspot.com/o/x',
            'https://example.com/?u=https://firebasestorage.googleapis.com/v0/b/alldonealeph.appspot.com/o/x',
            'http://firebasestorage.googleapis.com/v0/b/alldonealeph.appspot.com/o/x',
            'javascript:alert(1)',
            '',
        ]
        for (const url of unchanged) expect(resolveLegacyStorageUrl(url)).toBe(url)
    })

    it('passes non-strings through', () => {
        expect(resolveLegacyStorageUrl(undefined)).toBeUndefined()
        expect(resolveLegacyStorageUrl(null)).toBeNull()
        expect(resolveLegacyStorageUrl(42)).toBe(42)
    })

    it('keeps leading whitespace as stored', () => {
        expect(resolveLegacyStorageUrl(`  ${OLD_PDF}`)).toBe(`  ${NEW_PDF}`)
    })
})

describe('resolveLegacyStorageUrlsInText (AT-3231)', () => {
    it('resolves every legacy link inside a text and nothing else', () => {
        const text = `see ${OLD_PDF} and https://storage.googleapis.com/alldonealeph.appspot.com/a.png, not https://example.com/alldonealeph.appspot.com/x`
        expect(resolveLegacyStorageUrlsInText(text)).toBe(
            `see ${NEW_PDF} and https://storage.googleapis.com/alldoneprod-media-eu/a.png, not https://example.com/alldonealeph.appspot.com/x`
        )
    })

    it('passes empty and non-string values through', () => {
        expect(resolveLegacyStorageUrlsInText('')).toBe('')
        expect(resolveLegacyStorageUrlsInText(null)).toBeNull()
    })
})

describe('getCurrentBucketForLegacyBucket', () => {
    it('knows only the retired production bucket', () => {
        expect(getCurrentBucketForLegacyBucket('alldonealeph.appspot.com')).toBe('alldoneprod-media-eu')
        expect(getCurrentBucketForLegacyBucket('alldoneprod-media-eu')).toBeNull()
        expect(getCurrentBucketForLegacyBucket(undefined)).toBeNull()
    })
})
