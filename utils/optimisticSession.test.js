import {
    beginOptimisticSession,
    confirmOptimisticSession,
    decideOptimisticAuthOutcome,
    getOptimisticBootUser,
    getOptimisticSession,
    getPendingOptimisticUid,
    OPTIMISTIC_BOOT_REJECTED_KEY,
    readPersistedAuthUser,
    rejectOptimisticSession,
    resetOptimisticSessionForTests,
    subscribeOptimisticSession,
    whenOptimisticSessionSettled,
} from './optimisticSession'

const API_KEY = 'test-api-key'
const KEY = `firebase:authUser:${API_KEY}:[DEFAULT]`

const createStorage = (initial = {}) => {
    const values = new Map(Object.entries(initial))
    return {
        getItem: key => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
    }
}

// A minimal IndexedDB: enough for open / upgradeneeded / readonly get.
const createFakeIndexedDB = (databases = {}) => {
    const created = []
    const later = fn => setTimeout(fn, 0)
    return {
        created,
        open: name => {
            const request = {}
            later(() => {
                const stores = databases[name]
                if (!stores) {
                    let aborted = false
                    request.transaction = { abort: () => (aborted = true) }
                    request.onupgradeneeded && request.onupgradeneeded()
                    if (aborted) return request.onerror && request.onerror()
                    created.push(name)
                    databases[name] = {}
                }
                const db = {
                    objectStoreNames: { contains: store => !!databases[name][store] },
                    close: () => {},
                    transaction: store => ({
                        objectStore: () => ({
                            get: key => {
                                const read = {}
                                later(() => {
                                    read.result = databases[name][store][key]
                                    read.onsuccess && read.onsuccess()
                                })
                                return read
                            },
                        }),
                    }),
                }
                request.result = db
                request.onsuccess && request.onsuccess()
            })
            return request
        },
    }
}

const authDb = value =>
    createFakeIndexedDB({ firebaseLocalStorageDb: { firebaseLocalStorage: { [KEY]: { fbase_key: KEY, value } } } })

beforeEach(() => {
    resetOptimisticSessionForTests()
})

describe('readPersistedAuthUser', () => {
    it('reads the user Firebase Auth persisted in its own IndexedDB store', async () => {
        const indexedDBObject = authDb({
            uid: 'user-1',
            email: 'a@example.com',
            isAnonymous: false,
            stsTokenManager: {},
        })
        await expect(readPersistedAuthUser({ apiKey: API_KEY, indexedDBObject })).resolves.toEqual({
            uid: 'user-1',
            email: 'a@example.com',
            displayName: null,
            isAnonymous: false,
        })
    })

    it('falls back to the localStorage copy Auth keeps without IndexedDB', async () => {
        const localStorageObject = createStorage({ [KEY]: JSON.stringify({ uid: 'user-2', isAnonymous: false }) })
        await expect(
            readPersistedAuthUser({ apiKey: API_KEY, indexedDBObject: undefined, localStorageObject })
        ).resolves.toMatchObject({ uid: 'user-2' })
    })

    it('never creates Auth database when it does not exist', async () => {
        const indexedDBObject = createFakeIndexedDB()
        await expect(
            readPersistedAuthUser({ apiKey: API_KEY, indexedDBObject, localStorageObject: createStorage() })
        ).resolves.toBeNull()
        expect(indexedDBObject.created).toEqual([])
    })
})

describe('getOptimisticBootUser', () => {
    const authUser = uid => () =>
        Promise.resolve(uid ? { uid, email: null, displayName: null, isAnonymous: false } : null)

    it('boots optimistically when the cached user and the persisted Auth user agree', async () => {
        const user = await getOptimisticBootUser({
            apiKey: API_KEY,
            readAuthUser: authUser('user-1'),
            getCachedUser: () => ({ uid: 'user-1' }),
            storage: createStorage(),
        })
        expect(user).toMatchObject({ uid: 'user-1', isAnonymous: false })
    })

    it.each([
        ['no cached user', null, 'user-1'],
        ['no persisted Auth user', { uid: 'user-1' }, null],
        ['a different account', { uid: 'user-1' }, 'user-2'],
    ])('does not boot optimistically with %s', async (_case, cachedUser, authUid) => {
        const user = await getOptimisticBootUser({
            apiKey: API_KEY,
            readAuthUser: authUser(authUid),
            getCachedUser: () => cachedUser,
            storage: createStorage(),
        })
        expect(user).toBeNull()
    })

    it('respects the per-device kill switch', async () => {
        const user = await getOptimisticBootUser({
            apiKey: API_KEY,
            readAuthUser: authUser('user-1'),
            getCachedUser: () => ({ uid: 'user-1' }),
            storage: createStorage(),
            localStorageObject: createStorage({ 'alldone.optimisticBoot': 'off' }),
        })
        expect(user).toBeNull()
    })

    it('does not boot an anonymous Auth user optimistically', async () => {
        const user = await getOptimisticBootUser({
            apiKey: API_KEY,
            readAuthUser: () => Promise.resolve({ uid: 'user-1', isAnonymous: true }),
            getCachedUser: () => ({ uid: 'user-1' }),
            storage: createStorage(),
        })
        expect(user).toBeNull()
    })

    it('stays off for the rest of the tab session after Auth rejected an optimistic boot', async () => {
        const storage = createStorage()
        rejectOptimisticSession(storage)
        expect(storage.getItem(OPTIMISTIC_BOOT_REJECTED_KEY)).toBe('1')
        const user = await getOptimisticBootUser({
            apiKey: API_KEY,
            readAuthUser: authUser('user-1'),
            getCachedUser: () => ({ uid: 'user-1' }),
            storage,
        })
        expect(user).toBeNull()
    })
})

describe('session state', () => {
    it('holds callables until Auth answered and notifies subscribers', async () => {
        const listener = jest.fn()
        subscribeOptimisticSession(listener)
        beginOptimisticSession('user-1')
        expect(getPendingOptimisticUid()).toBe('user-1')

        let released = false
        const waiting = whenOptimisticSessionSettled().then(() => (released = true))
        await Promise.resolve()
        expect(released).toBe(false)

        confirmOptimisticSession()
        await waiting
        expect(released).toBe(true)
        expect(getPendingOptimisticUid()).toBeNull()
        expect(getOptimisticSession().status).toBe('confirmed')
        expect(listener).toHaveBeenCalledTimes(2)
    })

    it('does not hold anything when no optimistic boot was started', async () => {
        await expect(whenOptimisticSessionSettled()).resolves.toBeUndefined()
    })
})

describe('decideOptimisticAuthOutcome', () => {
    const pending = { uid: 'user-1', status: 'pending' }
    const user = uid => ({ uid, isAnonymous: false })

    it('leaves the normal login alone when nothing optimistic is pending', () => {
        expect(decideOptimisticAuthOutcome({ session: { uid: null, status: 'none' }, firebaseUser: user('u') })).toBe(
            'normal'
        )
        expect(
            decideOptimisticAuthOutcome({ session: { uid: 'user-1', status: 'confirmed' }, firebaseUser: null })
        ).toBe('normal')
    })

    it('rejects the cached session when Auth names no account, another one or an anonymous one', () => {
        expect(decideOptimisticAuthOutcome({ session: pending, firebaseUser: null })).toBe('reject')
        expect(decideOptimisticAuthOutcome({ session: pending, firebaseUser: user('user-2') })).toBe('reject')
        expect(
            decideOptimisticAuthOutcome({ session: pending, firebaseUser: { uid: 'user-1', isAnonymous: true } })
        ).toBe('reject')
    })

    it('skips the second login while the optimistic one runs or is done', () => {
        expect(
            decideOptimisticAuthOutcome({
                session: pending,
                firebaseUser: user('user-1'),
                loginInProgressUid: 'user-1',
            })
        ).toBe('confirmed-skip')
        expect(
            decideOptimisticAuthOutcome({
                session: pending,
                firebaseUser: user('user-1'),
                loggedIn: true,
                loggedUserUid: 'user-1',
            })
        ).toBe('confirmed-skip')
    })

    it('runs the normal login when the optimistic one stepped aside or never got going', () => {
        expect(
            decideOptimisticAuthOutcome({
                session: pending,
                firebaseUser: user('user-1'),
                abandoned: true,
                loggedIn: true,
                loggedUserUid: 'user-1',
            })
        ).toBe('confirmed-login')
        expect(decideOptimisticAuthOutcome({ session: pending, firebaseUser: user('user-1') })).toBe('confirmed-login')
    })
})
