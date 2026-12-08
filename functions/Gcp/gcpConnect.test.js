const mockAuthorize = jest.fn()
const mockJwtInstances = []

jest.mock('google-auth-library', () => ({
    JWT: jest.fn().mockImplementation(opts => {
        mockJwtInstances.push(opts)
        return { authorize: mockAuthorize }
    }),
}))

const mockDocGet = jest.fn()
const mockDocSet = jest.fn()
const mockDocDelete = jest.fn()

jest.mock('firebase-admin', () => ({
    firestore: jest.fn(() => ({
        doc: jest.fn(() => ({
            get: mockDocGet,
            set: mockDocSet,
            delete: mockDocDelete,
        })),
    })),
}))

const {
    GCP_READONLY_SCOPES,
    mintGcpAccessToken,
    probeBigQueryRead,
    probeMonitoringRead,
    connectGcpProject,
} = require('./gcpConnect')

describe('gcpConnect', () => {
    const sampleSa = {
        type: 'service_account',
        project_id: 'alldonealeph',
        client_email: 'vm-reader@alldonealeph.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n',
        private_key_id: 'abcdef123456',
    }

    let originalFetch

    beforeEach(() => {
        jest.clearAllMocks()
        mockJwtInstances.length = 0
        originalFetch = global.fetch
        global.fetch = jest.fn()
        mockAuthorize.mockResolvedValue({
            access_token: 'tok-123',
            expiry_date: Date.now() + 3600 * 1000,
        })
        mockDocGet.mockResolvedValue({
            exists: true,
            data: () => ({ userIds: ['user-1'] }),
        })
        mockDocSet.mockResolvedValue()
    })

    afterEach(() => {
        global.fetch = originalFetch
    })

    test('GCP_READONLY_SCOPES includes Firestore, Logging, BigQuery read-only, and Monitoring read-only', () => {
        expect(GCP_READONLY_SCOPES).toEqual([
            'https://www.googleapis.com/auth/datastore',
            'https://www.googleapis.com/auth/logging.read',
            'https://www.googleapis.com/auth/bigquery.readonly',
            'https://www.googleapis.com/auth/monitoring.read',
        ])
    })

    test('mintGcpAccessToken requests GCP_READONLY_SCOPES by default', async () => {
        const result = await mintGcpAccessToken(sampleSa)
        expect(result.accessToken).toBe('tok-123')
        expect(mockJwtInstances).toHaveLength(1)
        expect(mockJwtInstances[0]).toMatchObject({
            email: sampleSa.client_email,
            key: sampleSa.private_key,
            scopes: GCP_READONLY_SCOPES,
        })
    })

    test('probeBigQueryRead queries BigQuery datasets list endpoint', async () => {
        global.fetch.mockResolvedValueOnce({ ok: true })
        await expect(probeBigQueryRead('alldonealeph', 'tok-123')).resolves.toBe(true)
        expect(global.fetch).toHaveBeenCalledWith(
            'https://bigquery.googleapis.com/bigquery/v2/projects/alldonealeph/datasets?maxResults=1',
            {
                method: 'GET',
                headers: { Authorization: 'Bearer tok-123' },
            }
        )
    })

    test('probeMonitoringRead queries Cloud Monitoring metricDescriptors endpoint', async () => {
        global.fetch.mockResolvedValueOnce({ ok: true })
        await expect(probeMonitoringRead('alldonealeph', 'tok-123')).resolves.toBe(true)
        expect(global.fetch).toHaveBeenCalledWith(
            'https://monitoring.googleapis.com/v3/projects/alldonealeph/metricDescriptors?pageSize=1',
            {
                method: 'GET',
                headers: { Authorization: 'Bearer tok-123' },
            }
        )
    })

    test('connectGcpProject detects all four read capabilities when probes succeed', async () => {
        global.fetch.mockImplementation(async url => {
            if (url.includes('firestore.googleapis.com')) return { ok: true }
            if (url.includes('logging.googleapis.com')) return { ok: true }
            if (url.includes('bigquery.googleapis.com')) return { ok: true }
            if (url.includes('monitoring.googleapis.com')) return { ok: true }
            return { ok: false }
        })

        const result = await connectGcpProject({
            userId: 'user-1',
            projectId: 'proj-1',
            serviceAccountKey: JSON.stringify(sampleSa),
        })

        expect(result).toEqual({
            success: true,
            gcpProjectId: 'alldonealeph',
            clientEmail: sampleSa.client_email,
            capabilities: ['firestore.read', 'logging.read', 'bigquery.read', 'monitoring.read'],
        })
    })

    test('connectGcpProject succeeds when only BigQuery and Monitoring probes succeed', async () => {
        global.fetch.mockImplementation(async url => ({
            ok: url.includes('bigquery.googleapis.com') || url.includes('monitoring.googleapis.com'),
        }))

        const result = await connectGcpProject({
            userId: 'user-1',
            projectId: 'proj-1',
            serviceAccountKey: JSON.stringify(sampleSa),
        })

        expect(result.capabilities).toEqual(['bigquery.read', 'monitoring.read'])
    })

    test('connectGcpProject rejects a service account with none of the supported read capabilities', async () => {
        global.fetch.mockResolvedValue({ ok: false })

        await expect(
            connectGcpProject({
                userId: 'user-1',
                projectId: 'proj-1',
                serviceAccountKey: JSON.stringify(sampleSa),
            })
        ).rejects.toThrow(/Firestore, Cloud Logging, BigQuery, or Cloud Monitoring/)
    })
})
