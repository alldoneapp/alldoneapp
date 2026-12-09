// The task chat of the harness task: a request, a progress note and the VM's open question
// (assistantRun.status 'awaiting_user'), as vmJobRunner writes it. Synthetic content only.
const now = Date.now()
const MESSAGES = [
    {
        id: 'c1',
        creatorId: 'user-1',
        commentText: 'Bitte die Aktionen der Taskkarte kompakter machen.',
        lastChangeDate: now - 40 * 60000,
        created: now - 40 * 60000,
    },
    {
        id: 'c2',
        creatorId: 'cto',
        fromAssistant: true,
        commentText: 'Ich starte die Umsetzung in der VM und melde mich bei Rückfragen.',
        lastChangeDate: now - 30 * 60000,
        created: now - 30 * 60000,
    },
    {
        id: 'c3',
        creatorId: 'cto',
        fromAssistant: true,
        isLoading: true,
        commentText: '💬 Claude needs your input before continuing.',
        lastChangeDate: now - 60000,
        created: now - 60000,
        assistantRun: {
            kind: 'vm_job',
            runId: 'run-1',
            requestUserId: 'user-1',
            status: 'awaiting_user',
            interaction: {
                requestId: 'req-1',
                kind: 'clarification',
                questions: [
                    {
                        id: 'q1',
                        header: 'Layout',
                        question: 'Sollen „Verschieben“ und „Erledigt“ bei genug Platz nebeneinander stehen?',
                        options: [
                            { label: 'Ja, nebeneinander', description: 'Untereinander nur, wenn der Platz fehlt.' },
                            { label: 'Nein, immer untereinander' },
                        ],
                    },
                ],
            },
        },
    },
]

export default (_withLoading, _a, projectId, objectId) =>
    Object.assign(projectId === 'proj-1' && objectId === 'task-1' ? [...MESSAGES] : [], { loaded: true })
