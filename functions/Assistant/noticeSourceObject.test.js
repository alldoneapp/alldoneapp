// AT-3395: the structured "this notice is about" reference of Anna's notices.

const { sourceObjectFields } = require('./noticeSourceObject')

describe('sourceObjectFields', () => {
    it('names the object, a task unless said otherwise', () => {
        expect(sourceObjectFields({ projectId: 'p1', objectId: 't1' })).toEqual({
            sourceObject: { projectId: 'p1', objectType: 'tasks', objectId: 't1' },
        })
        expect(sourceObjectFields({ projectId: 'p1', objectType: 'topics', objectId: 'c1' })).toEqual({
            sourceObject: { projectId: 'p1', objectType: 'topics', objectId: 'c1' },
        })
    })

    it('stores nothing for an object that is not fully known', () => {
        expect(sourceObjectFields({ projectId: '', objectId: 't1' })).toBeUndefined()
        expect(sourceObjectFields({ projectId: 'p1' })).toBeUndefined()
        expect(sourceObjectFields({ projectId: 'p/1', objectId: 't1' })).toBeUndefined()
        expect(sourceObjectFields()).toBeUndefined()
    })
})
