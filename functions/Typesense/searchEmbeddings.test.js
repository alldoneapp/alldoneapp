'use strict'

jest.mock('../envFunctionsHelper', () => ({ getEnvFunctions: jest.fn() }))

const { getEnvFunctions } = require('../envFunctionsHelper')
const {
    EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS,
    HYBRID_COLLECTIONS,
    isEmbeddingConfigured,
    buildEmbeddingInput,
    buildDocumentEmbeddingText,
    generateSearchEmbedding,
    generateSearchEmbeddingsBatch,
    __resetEmbeddingCachesForTests,
} = require('./searchEmbeddings')

const makeVector = (seed = 0.1) => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, idx) => seed + idx * 0.0001)

beforeEach(() => {
    jest.clearAllMocks()
    __resetEmbeddingCachesForTests()
    getEnvFunctions.mockReturnValue({ OPEN_AI_KEY: '' })
})

describe('searchEmbeddings', () => {
    it('enables hybrid embeddings for Notes, Wiki, Artifacts, Chats, Contacts and Goals (excluding dev_tasks)', () => {
        expect([...HYBRID_COLLECTIONS].sort()).toEqual([
            'dev_artifacts',
            'dev_contacts',
            'dev_goals',
            'dev_notes',
            'dev_updates',
            'dev_wiki',
        ])
        expect(HYBRID_COLLECTIONS.has('dev_tasks')).toBe(false)
        expect(EMBEDDING_DIMENSIONS).toBe(512)
        expect(EMBEDDING_MODEL).toBe('text-embedding-3-small')
    })

    it('builds normalized, bounded embedding inputs for all hybrid collections and skips dev_tasks', () => {
        expect(buildDocumentEmbeddingText('dev_notes', { title: '  Q3  Plan ', content: 'Budget\n\nnotes' })).toBe(
            'Q3 Plan\nBudget notes'
        )
        expect(
            buildDocumentEmbeddingText('dev_wiki', { title: 'Pricing', summary: 'Credit rates', content: 'Details' })
        ).toBe('Pricing\nCredit rates\nDetails')
        expect(
            buildDocumentEmbeddingText('dev_artifacts', { title: 'Deck', description: 'Q4', content: 'Revenue 2M' })
        ).toBe('Deck\nQ4\nRevenue 2M')
        expect(
            buildDocumentEmbeddingText('dev_updates', { cleanName: 'Pricing chat', cleanComments: 'Agreed on 19 EUR' })
        ).toBe('Pricing chat\nAgreed on 19 EUR')
        expect(
            buildDocumentEmbeddingText('dev_contacts', {
                displayName: 'Anna',
                role: 'Tax Advisor',
                company: 'Acme',
                cleanDescription: 'VAT specialist',
            })
        ).toBe('Anna\nTax Advisor\nAcme\nVAT specialist')
        expect(buildDocumentEmbeddingText('dev_goals', { name: 'Grow ARR', description: 'Enterprise push' })).toBe(
            'Grow ARR\nEnterprise push'
        )
        expect(buildDocumentEmbeddingText('dev_tasks', { name: 'Task 1' })).toBe('')
        expect(buildEmbeddingInput(['a'.repeat(10000)], 500)).toHaveLength(500)
    })

    it('returns null without throwing when OPEN_AI_KEY is missing or a placeholder', async () => {
        expect(isEmbeddingConfigured()).toBe(false)
        await expect(generateSearchEmbedding('Kündigungsfrist')).resolves.toBeNull()

        getEnvFunctions.mockReturnValue({ OPEN_AI_KEY: 'your_openai_key_here' })
        expect(isEmbeddingConfigured()).toBe(false)
        await expect(generateSearchEmbedding('Kündigungsfrist')).resolves.toBeNull()
    })

    it('generates and caches 512-dim query embeddings with OpenAI client', async () => {
        const vector = makeVector(0.2)
        const create = jest.fn().mockResolvedValue({ data: [{ embedding: vector }] })
        const createClient = () => ({ embeddings: { create } })

        const [first, parallel] = await Promise.all([
            generateSearchEmbedding('Kündigungsfrist', { cacheQuery: true, createClient }),
            generateSearchEmbedding('Kündigungsfrist', { cacheQuery: true, createClient }),
        ])
        const second = await generateSearchEmbedding('  kündigungsfrist  ', { cacheQuery: true, createClient })

        expect(first).toEqual(vector)
        expect(parallel).toEqual(vector)
        expect(second).toEqual(vector)
        expect(create).toHaveBeenCalledTimes(1)
        expect(create).toHaveBeenCalledWith(
            {
                model: EMBEDDING_MODEL,
                input: 'Kündigungsfrist',
                dimensions: EMBEDDING_DIMENSIONS,
            },
            { timeout: 4000 }
        )
    })

    it('swallows API errors and rejects malformed vectors safely', async () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
        const failingClient = () => ({
            embeddings: { create: jest.fn().mockRejectedValue(new Error('rate limit')) },
        })
        await expect(generateSearchEmbedding('test', { createClient: failingClient })).resolves.toBeNull()
        expect(warnSpy).toHaveBeenCalled()
        warnSpy.mockRestore()

        const badDimClient = () => ({
            embeddings: { create: jest.fn().mockResolvedValue({ data: [{ embedding: [0.1, 0.2] }] }) },
        })
        await expect(generateSearchEmbedding('test', { createClient: badDimClient })).resolves.toBeNull()
    })

    it('embeds batches while skipping blank inputs and preserving indices', async () => {
        const v0 = makeVector(0.1)
        const v2 = makeVector(0.3)
        const create = jest.fn().mockResolvedValue({
            data: [
                { index: 0, embedding: v0 },
                { index: 1, embedding: v2 },
            ],
        })
        const result = await generateSearchEmbeddingsBatch(['First note', '   ', 'Second note'], {
            createClient: () => ({ embeddings: { create } }),
        })
        expect(result).toEqual([v0, null, v2])
        expect(create).toHaveBeenCalledWith(
            {
                model: EMBEDDING_MODEL,
                input: ['First note', 'Second note'],
                dimensions: EMBEDDING_DIMENSIONS,
            },
            { timeout: 15000 }
        )
    })
})
