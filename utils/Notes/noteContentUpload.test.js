const mockCall = jest.fn()
jest.mock('../backends/firestore', () => ({ runHttpsCallableFunction: (...args) => mockCall(...args) }))

import { uploadNoteContent } from './noteContentUpload'

const save = (encodedState, onStoredContent) =>
    uploadNoteContent({ projectId: 'p', noteId: 'n', encodedState, onStoredContent })

describe('uploadNoteContent (AT-3341)', () => {
    beforeEach(() => mockCall.mockReset())

    it('sends every byte of a large document', async () => {
        mockCall.mockResolvedValue({ changed: true, missing: null })
        const bytes = Uint8Array.from({ length: 100000 }, (_, index) => index % 256)
        await expect(save(bytes)).resolves.toBe(true)
        const [name, { projectId, noteId, content }] = mockCall.mock.calls[0]
        expect([name, projectId, noteId]).toEqual(['saveNoteContent', 'p', 'n'])
        expect(Buffer.from(content, 'base64').equals(Buffer.from(bytes))).toBe(true)
    })

    it('hands over what the stored note had more, and only then', async () => {
        const onStoredContent = jest.fn()
        mockCall.mockResolvedValueOnce({ changed: false, missing: null })
        await expect(save(new Uint8Array([1]), onStoredContent)).resolves.toBe(false)
        expect(onStoredContent).not.toHaveBeenCalled()
        mockCall.mockResolvedValueOnce({ changed: true, missing: btoa('\x00\x80\xff') })
        await save(new Uint8Array([1]), onStoredContent)
        expect(Array.from(onStoredContent.mock.calls[0][0])).toEqual([0, 128, 255])
    })

    it('rejects when the content may not have been stored', async () => {
        mockCall.mockRejectedValue({ code: 'functions/deadline-exceeded' })
        await expect(save(new Uint8Array([1]))).rejects.toEqual({ code: 'functions/deadline-exceeded' })
    })
})
