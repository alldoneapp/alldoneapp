// AT-3244: the structured "answer in this task chat" marker of Anna's notices.

const { buildNoticeReplyTarget, replyTargetFields } = require('./noticeReplyTarget')

describe('buildNoticeReplyTarget', () => {
    it('names a task chat with the reason and, for a VM, the kind of request', () => {
        expect(
            buildNoticeReplyTarget({
                projectId: 'p1',
                objectId: 't1',
                reason: 'vm_input',
                interactionKind: 'plan_review',
                requestId: 'r1',
            })
        ).toEqual({
            projectId: 'p1',
            objectType: 'tasks',
            objectId: 't1',
            reason: 'vm_input',
            interactionKind: 'plan_review',
            requestId: 'r1',
        })
    })

    it('marks nothing that is not a task, has an invalid id or an unknown reason', () => {
        expect(
            buildNoticeReplyTarget({ projectId: 'p1', objectType: 'topics', objectId: 't1', reason: 'vm_input' })
        ).toBe(null)
        expect(buildNoticeReplyTarget({ projectId: 'p/1', objectId: 't1', reason: 'vm_input' })).toBe(null)
        expect(buildNoticeReplyTarget({ projectId: 'p1', objectId: '', reason: 'vm_input' })).toBe(null)
        expect(buildNoticeReplyTarget({ projectId: 'p1', objectId: 't1', reason: 'approve' })).toBe(null)
    })

    it('wraps it as the options of createInitialStatusMessage', () => {
        expect(replyTargetFields({ projectId: 'p1', objectId: 't1', reason: 'workflow_review' })).toEqual({
            replyTarget: { projectId: 'p1', objectType: 'tasks', objectId: 't1', reason: 'workflow_review' },
        })
        expect(replyTargetFields({ projectId: 'p1', objectId: 't1', reason: 'nope' })).toBeUndefined()
    })
})
