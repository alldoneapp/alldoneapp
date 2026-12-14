jest.mock('firebase-admin', () => ({
    app: jest.fn(),
}))

const admin = require('firebase-admin')
const {
    assertAllowedStorageMediaUrl,
    fetchStorageMedia,
    getAllowedMediaBuckets,
    isAllowedStorageMediaUrl,
} = require('./storageMediaUrl')

describe('storageMediaUrl', () => {
    const originalEnv = {
        GCLOUD_PROJECT: process.env.GCLOUD_PROJECT,
        GCP_PROJECT: process.env.GCP_PROJECT,
        GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT,
        FIREBASE_CONFIG: process.env.FIREBASE_CONFIG,
    }

    afterEach(() => {
        jest.clearAllMocks()
        for (const [key, value] of Object.entries(originalEnv)) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    })

    test('allows admin.app().options.storageBucket even when FIREBASE_CONFIG specifies the default appspot bucket', () => {
        process.env.GCLOUD_PROJECT = 'alldonealeph'
        process.env.FIREBASE_CONFIG = JSON.stringify({
            projectId: 'alldonealeph',
            storageBucket: 'alldonealeph.appspot.com',
        })
        admin.app.mockReturnValue({ options: { storageBucket: 'alldoneprod-media-eu' } })

        const buckets = getAllowedMediaBuckets()
        expect(buckets.has('alldoneprod-media-eu')).toBe(true)
        expect(buckets.has('alldonealeph.appspot.com')).toBe(true)
        expect(buckets.has('alldonealeph.firebasestorage.app')).toBe(true)
        expect(buckets.has('alldonestaging-media-eu')).toBe(false)

        expect(
            isAllowedStorageMediaUrl(
                'https://firebasestorage.googleapis.com/v0/b/alldoneprod-media-eu/o/notesAttachments%2F10122026%2Fabc%2FCoffee.pdf?alt=media&token=tok'
            )
        ).toBe(true)
    })

    test('allows custom admin bucket for arbitrary projects when FIREBASE_CONFIG also sets storageBucket', () => {
        process.env.GCLOUD_PROJECT = 'demo-project'
        process.env.FIREBASE_CONFIG = JSON.stringify({
            projectId: 'demo-project',
            storageBucket: 'demo-project.appspot.com',
        })
        admin.app.mockReturnValue({ options: { storageBucket: 'demo-custom-media-eu' } })

        expect(
            isAllowedStorageMediaUrl(
                'https://firebasestorage.googleapis.com/v0/b/demo-custom-media-eu/o/notesAttachments%2Fa.pdf?alt=media&token=t'
            )
        ).toBe(true)
        expect(
            isAllowedStorageMediaUrl(
                'https://firebasestorage.googleapis.com/v0/b/demo-project.appspot.com/o/notesAttachments%2Fa.pdf?alt=media&token=t'
            )
        ).toBe(true)
        expect(
            isAllowedStorageMediaUrl(
                'https://firebasestorage.googleapis.com/v0/b/other-project-media-eu/o/notesAttachments%2Fa.pdf?alt=media&token=t'
            )
        ).toBe(false)
    })

    test('allows the project EU media bucket on production and staging without allowing cross-environment buckets', () => {
        admin.app.mockImplementation(() => {
            throw new Error('no app')
        })

        const prodBuckets = getAllowedMediaBuckets({ projectId: 'alldonealeph', configuredBuckets: [] })
        expect(prodBuckets.has('alldoneprod-media-eu')).toBe(true)
        expect(prodBuckets.has('alldonestaging-media-eu')).toBe(false)

        const stagingBuckets = getAllowedMediaBuckets({ projectId: 'alldonestaging', configuredBuckets: [] })
        expect(stagingBuckets.has('alldonestaging-media-eu')).toBe(true)
        expect(stagingBuckets.has('alldoneprod-media-eu')).toBe(false)
    })

    test('still rejects non-Alldone hosts, cross-project buckets, and redirects', async () => {
        process.env.GCLOUD_PROJECT = 'alldonealeph'
        process.env.FIREBASE_CONFIG = JSON.stringify({
            projectId: 'alldonealeph',
            storageBucket: 'alldonealeph.appspot.com',
        })
        admin.app.mockReturnValue({ options: { storageBucket: 'alldoneprod-media-eu' } })

        const fetchImpl = jest.fn().mockResolvedValue({ ok: true })

        for (const badUrl of [
            'http://169.254.169.254/computeMetadata/v1/',
            'https://evil.example.com/invoice.pdf',
            'https://firebasestorage.googleapis.com/v0/b/alldonestaging-media-eu/o/notesAttachments%2Fa.pdf?alt=media',
            'https://storage.googleapis.com/other-bucket/invoice.pdf',
        ]) {
            expect(() => assertAllowedStorageMediaUrl(badUrl)).toThrow('not stored in Alldone')
            await expect(fetchStorageMedia(badUrl, { fetchImpl })).rejects.toThrow('not stored in Alldone')
        }
        expect(fetchImpl).not.toHaveBeenCalled()

        const prodUrl =
            'https://firebasestorage.googleapis.com/v0/b/alldoneprod-media-eu/o/notesAttachments%2F10122026%2Fabc%2FCoffee.pdf?alt=media&token=tok'
        await fetchStorageMedia(prodUrl, { fetchImpl })
        expect(fetchImpl).toHaveBeenCalledWith(prodUrl, expect.objectContaining({ method: 'GET', redirect: 'error' }))
    })

    test('fetches a link into the retired bucket from the bucket its object moved to (AT-3231)', async () => {
        process.env.GCLOUD_PROJECT = 'alldonealeph'
        admin.app.mockReturnValue({ options: { storageBucket: 'alldoneprod-media-eu' } })
        const fetchImpl = jest.fn().mockResolvedValue({ ok: true })

        await fetchStorageMedia(
            'https://firebasestorage.googleapis.com/v0/b/alldonealeph.appspot.com/o/feedAttachments%2Fd%2Fid%2Fa.pdf?alt=media&token=tok',
            { fetchImpl }
        )
        expect(fetchImpl).toHaveBeenCalledWith(
            'https://firebasestorage.googleapis.com/v0/b/alldoneprod-media-eu/o/feedAttachments%2Fd%2Fid%2Fa.pdf?alt=media&token=tok',
            expect.objectContaining({ method: 'GET', redirect: 'error' })
        )
    })
})
