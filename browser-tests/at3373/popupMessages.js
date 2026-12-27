const now = Date.now()
const MESSAGES = ['Kannst du die Zahlen für Q4 ergänzen?', 'Erledigt, Version 2 enthält das vierte Quartal.'].map(
    (commentText, index) => ({
        id: `c${index}`,
        creatorId: index ? 'cto' : 'user-1',
        fromAssistant: !!index,
        commentText,
        created: now - (5 - index) * 60000,
        lastChangeDate: now - (5 - index) * 60000,
    })
)
export default () => Object.assign([...MESSAGES], { loaded: true })
