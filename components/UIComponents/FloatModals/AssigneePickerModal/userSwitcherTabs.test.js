import { OTHER_CONTACTS_TAB, PROJECT_MEMBERS_TAB, partitionSwitcherUsers, sortPickerUsers } from './userSwitcherTabs'

const ids = list => list.map(user => user.uid)

describe('AT-3190 partitionSwitcherUsers', () => {
    const karsten = { uid: 'u-karsten', displayName: 'Karsten Wysk' }
    const adrian = { uid: 'u-adrian', displayName: 'Adrián Martínez' }
    const workstream = { uid: 'ws@abc', displayName: 'Backend' }
    const assistant = { uid: 'a-cto', displayName: 'Alldone CTO', temperature: 'NORMAL' }
    const contactAnja = { uid: 'c-anja', displayName: 'Anja Karadi' }
    // A contact that carries a member's identity: it belongs to Project members only.
    const contactDuplicateOfAdrian = { uid: 'u-adrian', displayName: 'Adrián (contact)' }
    // Same display name as a member, different identity: a different person, stays in the list.
    const contactNamesake = { uid: 'c-adrian-perez', displayName: 'Adrián Martínez' }

    it('puts project entries in Project members and the rest in Other contacts', () => {
        const tabs = partitionSwitcherUsers({
            members: [karsten, adrian, workstream, assistant],
            contacts: [contactAnja],
            selectedUserId: 'u-karsten',
        })
        expect(ids(tabs[PROJECT_MEMBERS_TAB])).toEqual(['u-karsten', 'u-adrian', 'a-cto', 'ws@abc'])
        expect(ids(tabs[OTHER_CONTACTS_TAB])).toEqual(['c-anja'])
    })

    it('dedupes by uid, not by display name', () => {
        const tabs = partitionSwitcherUsers({
            members: [karsten, adrian, adrian],
            contacts: [contactDuplicateOfAdrian, contactNamesake, contactAnja, contactAnja],
            selectedUserId: 'u-karsten',
        })
        expect(ids(tabs[PROJECT_MEMBERS_TAB])).toEqual(['u-karsten', 'u-adrian'])
        expect(ids(tabs[OTHER_CONTACTS_TAB])).toEqual(['c-adrian-perez', 'c-anja'])
        const all = [...tabs[PROJECT_MEMBERS_TAB], ...tabs[OTHER_CONTACTS_TAB]]
        expect(new Set(ids(all)).size).toBe(all.length)
    })

    it('never adds anyone: every output entry comes from the inputs', () => {
        const members = [karsten, adrian]
        const contacts = [contactAnja]
        const tabs = partitionSwitcherUsers({ members, contacts })
        ;[...tabs[PROJECT_MEMBERS_TAB], ...tabs[OTHER_CONTACTS_TAB]].forEach(user => {
            expect([...members, ...contacts]).toContain(user)
        })
    })

    it('lifts the selected user to the top of whichever tab holds it', () => {
        const tabs = partitionSwitcherUsers({
            members: [karsten, adrian],
            contacts: [contactAnja, contactNamesake],
            selectedUserId: 'c-anja',
        })
        expect(ids(tabs[PROJECT_MEMBERS_TAB])).toEqual(['u-adrian', 'u-karsten'])
        expect(ids(tabs[OTHER_CONTACTS_TAB])).toEqual(['c-anja', 'c-adrian-perez'])
    })

    it('handles missing lists', () => {
        const tabs = partitionSwitcherUsers({})
        expect(tabs[PROJECT_MEMBERS_TAB]).toEqual([])
        expect(tabs[OTHER_CONTACTS_TAB]).toEqual([])
    })
})

describe('sortPickerUsers', () => {
    it('keeps the picker order: case-insensitive by name, selected first', () => {
        const list = [
            { uid: 'b', displayName: 'bea' },
            { uid: 'a', displayName: 'Anna' },
            { uid: 'c', displayName: 'Carl' },
        ]
        expect(ids(sortPickerUsers(list))).toEqual(['a', 'b', 'c'])
        expect(ids(sortPickerUsers(list, 'c'))).toEqual(['c', 'a', 'b'])
    })
})
