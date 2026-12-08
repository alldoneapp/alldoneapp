const { buildUrlRewriter, computeDocPatch } = require('./rewriteStorageBucketUrls')

describe('rewriteStorageBucketUrls', () => {
    const rewrite = buildUrlRewriter('alldonestaging.appspot.com', 'alldonestaging-media-eu')

    test('rewrites firebasestorage, storage.googleapis.com, gs:// URLs and explicit bucket fields', () => {
        const doc = {
            photoURL:
                'https://firebasestorage.googleapis.com/v0/b/alldonestaging.appspot.com/o/projectsContacts%2Fp1%2Fa.png?alt=media&token=abc',
            directUrl: 'https://storage.googleapis.com/alldonestaging.appspot.com/artifacts/a1/index.html',
            gsUri: 'gs://alldonestaging.appspot.com/attachments/file.pdf',
            storageBucket: 'alldonestaging.appspot.com',
            nested: {
                items: [
                    'https://firebasestorage.googleapis.com/v0/b/alldonestaging.appspot.com/o/x?alt=media&token=1',
                    'https://firebasestorage.googleapis.com/v0/b/notescontentdev/o/keep?alt=media&token=2',
                ],
            },
            noteText: 'plain mention of alldonestaging.appspot.com in prose stays untouched',
            unchanged: 42,
        }

        const { patch, changedFields } = computeDocPatch(doc, rewrite)
        expect(changedFields).toBe(5)
        expect(patch.photoURL).toBe(
            'https://firebasestorage.googleapis.com/v0/b/alldonestaging-media-eu/o/projectsContacts%2Fp1%2Fa.png?alt=media&token=abc'
        )
        expect(patch.directUrl).toBe('https://storage.googleapis.com/alldonestaging-media-eu/artifacts/a1/index.html')
        expect(patch.gsUri).toBe('gs://alldonestaging-media-eu/attachments/file.pdf')
        expect(patch.storageBucket).toBe('alldonestaging-media-eu')
        expect(patch.nested.items).toEqual([
            'https://firebasestorage.googleapis.com/v0/b/alldonestaging-media-eu/o/x?alt=media&token=1',
            'https://firebasestorage.googleapis.com/v0/b/notescontentdev/o/keep?alt=media&token=2',
        ])
        expect(patch.noteText).toBeUndefined()
        expect(patch.unchanged).toBeUndefined()
    })

    test('preserves non-plain Firestore objects (e.g. Timestamp-like class instances)', () => {
        class FakeTimestamp {
            constructor(seconds) {
                this.seconds = seconds
            }
        }
        const ts = new FakeTimestamp(123)
        const { patch, changedFields } = computeDocPatch({ createdAt: ts }, rewrite)
        expect(changedFields).toBe(0)
        expect(patch).toEqual({})
    })
})
