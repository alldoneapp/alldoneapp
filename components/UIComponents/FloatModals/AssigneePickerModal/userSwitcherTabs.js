import { sortBy } from 'lodash'

// AT-3190: the "Switch user" popup splits its list into two tabs. The tab indexes match the
// Goal assignees popup's TabsHeader so the shared header renders them unchanged.
export const PROJECT_MEMBERS_TAB = 0
export const OTHER_CONTACTS_TAB = 1

const uniqueByUid = list => {
    const seen = new Set()
    const result = []
    list.forEach(item => {
        if (!item || !item.uid || seen.has(item.uid)) return
        seen.add(item.uid)
        result.push(item)
    })
    return result
}

// Same order the single list always used: alphabetical, with the selected user on top.
export const sortPickerUsers = (list, selectedUserId) => {
    const sorted = sortBy(list, [item => (item.displayName || '').toLowerCase()])
    const selected = sorted.find(user => user.uid === selectedUserId)
    return selected ? [selected, ...sorted.filter(user => user.uid !== selectedUserId)] : sorted
}

/**
 * Splits the already-eligible picker entries into the two switcher tabs. It only regroups: it
 * never adds anyone and drops nothing but duplicates.
 *
 * - `members`: project members of the active project plus the other project-scoped entries the
 *   switcher already offered (workstreams, assistants, "All goals").
 * - `contacts`: the project's contacts.
 *
 * Identity is the `uid` (the key selection, hover and switching already use), never the display
 * name: two people called the same stay apart, and an entry present in both inputs appears only
 * in Project members.
 */
export const partitionSwitcherUsers = ({ members = [], contacts = [], selectedUserId }) => {
    const uniqueMembers = uniqueByUid(members)
    const memberIds = new Set(uniqueMembers.map(user => user.uid))
    const otherContacts = uniqueByUid(contacts).filter(contact => !memberIds.has(contact.uid))

    return {
        [PROJECT_MEMBERS_TAB]: sortPickerUsers(uniqueMembers, selectedUserId),
        [OTHER_CONTACTS_TAB]: sortPickerUsers(otherContacts, selectedUserId),
    }
}
