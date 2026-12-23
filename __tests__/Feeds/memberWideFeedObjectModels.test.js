import { generateProjectObjectModel } from '../../utils/backends/Projects/projectUpdates'
import { generateUserObjectModel } from '../../utils/backends/Users/userUpdates'
import { buildObjectAccessProjection } from '../../functions/shared/objectAccessProjection'

jest.mock('../../utils/backends/firestore', () => ({}))

// readerIds is projected from isPublicFor; a model without it can be read by nobody, so its Updates
// entries are counted on the bell but never shown.
describe('browser-written project and user feed objects', () => {
    it.each([
        ['project', () => generateProjectObjectModel(1, { name: 'Privat', color: '#fff' })],
        ['user', () => generateUserObjectModel(1, 'user-1', 'assistant-1')],
    ])('a %s object is readable by the project members', (_, build) => {
        expect(buildObjectAccessProjection(build(), ['user-1']).readerIds).toContain('user-1')
    })
})
