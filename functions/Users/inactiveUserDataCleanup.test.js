const {
    DAY_MS,
    INACTIVITY_PURGE_DAYS,
    INACTIVITY_WARNING_LEAD_DAYS,
    PROJECT_DATA_ROOTS_EXCLUDING_INVOICES,
    buildInactivityWarningEmail,
    classifyInactiveUsersAndProjects,
    resolveLastActiveMs,
} = require('./inactiveUserDataCleanup')

describe('inactiveUserDataCleanup', () => {
    const NOW = Date.UTC(2026, 11, 8, 3, 0, 0)

    test('never includes invoiceData in purged project roots (GoBD tax retention)', () => {
        expect(PROJECT_DATA_ROOTS_EXCLUDING_INVOICES).not.toContain('invoiceData')
        expect(PROJECT_DATA_ROOTS_EXCLUDING_INVOICES).toContain('items')
        expect(PROJECT_DATA_ROOTS_EXCLUDING_INVOICES).toContain('oldFeeds')
    })

    test('resolveLastActiveMs takes the newest of Firestore and Auth timestamps', () => {
        const fsTime = NOW - 400 * DAY_MS
        const authRefresh = new Date(NOW - 10 * DAY_MS).toISOString()
        expect(
            resolveLastActiveMs(
                { lastLogin: fsTime },
                {
                    metadata: {
                        lastSignInTime: new Date(NOW - 200 * DAY_MS).toISOString(),
                        lastRefreshTime: authRefresh,
                    },
                }
            )
        ).toBe(NOW - 10 * DAY_MS)
    })

    test('warns at 335 days, enforces full 30-day wait before purging, and resets warning if user returns', () => {
        const users = [
            // Active user (10 days ago)
            { uid: 'u_active', email: 'a@example.com', lastLogin: NOW - 10 * DAY_MS },
            // Inactive 340 days, not yet warned -> warn now
            {
                uid: 'u_warn',
                email: 'w@example.com',
                displayName: 'Wally',
                language: 'de',
                lastLogin: NOW - 340 * DAY_MS,
            },
            // Inactive 380 days, warned 15 days ago -> MUST NOT purge yet (< 30d notice)
            {
                uid: 'u_warned_recent',
                email: 'r@example.com',
                lastLogin: NOW - 380 * DAY_MS,
                inactivityWarningSentAt: NOW - 15 * DAY_MS,
            },
            // Inactive 400 days, warned 31 days ago -> eligible for full_reset purge
            {
                uid: 'u_purge',
                email: 'p@example.com',
                lastLogin: NOW - 400 * DAY_MS,
                inactivityWarningSentAt: NOW - 31 * DAY_MS,
            },
            // Warned 20 days ago, then logged in 5 days ago -> reset warning, do not purge
            {
                uid: 'u_returned',
                email: 'ret@example.com',
                lastLogin: NOW - 5 * DAY_MS,
                inactivityWarningSentAt: NOW - 20 * DAY_MS,
            },
            // Inactive 500 days but Premium -> strictly protected
            {
                uid: 'u_premium',
                email: 'prem@example.com',
                lastLogin: NOW - 500 * DAY_MS,
                premium: { status: 'premium' },
            },
            // Inactive 500 days but Admin -> strictly protected
            { uid: 'u_admin', email: 'admin@example.com', lastLogin: NOW - 500 * DAY_MS },
            // Inactive 400 days, warned 35 days ago, member of BOTH an active shared project AND a personal inactive project
            {
                uid: 'u_shared',
                email: 'shared@example.com',
                lastLogin: NOW - 400 * DAY_MS,
                inactivityWarningSentAt: NOW - 35 * DAY_MS,
            },
        ]

        const projects = [
            { id: 'p_active', userIds: ['u_active', 'u_shared'] },
            { id: 'p_shared_personal', userIds: ['u_shared'] },
            { id: 'p_purge_only', userIds: ['u_purge'] },
            { id: 'p_warn_only', userIds: ['u_warn'] },
            { id: 'p_template', userIds: ['u_purge'], isTemplate: true },
            { id: 'p_empty', userIds: [] },
        ]

        const authUsersById = new Map([
            ['u_purge', { uid: 'u_purge', email: 'p@example.com', providerData: [{ providerId: 'google.com' }] }],
            [
                'anon_old',
                {
                    uid: 'anon_old',
                    email: undefined,
                    providerData: [],
                    metadata: { lastSignInTime: new Date(NOW - 400 * DAY_MS).toISOString() },
                },
            ],
            [
                'anon_recent',
                {
                    uid: 'anon_recent',
                    email: undefined,
                    providerData: [],
                    metadata: { lastSignInTime: new Date(NOW - 20 * DAY_MS).toISOString() },
                },
            ],
            [
                'real_no_doc',
                {
                    uid: 'real_no_doc',
                    email: 'keepme@example.com',
                    providerData: [{ providerId: 'password' }],
                    metadata: { lastSignInTime: new Date(NOW - 500 * DAY_MS).toISOString() },
                },
            ],
        ])

        const plan = classifyInactiveUsersAndProjects({
            users,
            authUsersById,
            projects,
            administratorId: 'u_admin',
            activeSubscriberIds: new Set(),
            now: NOW,
            purgeDays: INACTIVITY_PURGE_DAYS,
            warningLeadDays: INACTIVITY_WARNING_LEAD_DAYS,
            requireWarning: true,
        })

        // Warning reset
        expect(plan.usersToResetWarning.map(u => u.uid)).toEqual(['u_returned'])

        // Warned now
        expect(plan.usersToWarn.map(u => u.uid)).toEqual(['u_warn'])

        // Purged now: u_purge (full_reset, even though it was in p_template -> detached from p_template)
        // and u_shared (prune_inactive_projects_only because u_shared is in active collaborative p_active!)
        const purgeByUid = Object.fromEntries(plan.usersToPurge.map(u => [u.uid, u]))
        expect(Object.keys(purgeByUid).sort()).toEqual(['u_purge', 'u_shared'])
        expect(purgeByUid.u_purge.mode).toBe('full_reset')
        expect(purgeByUid.u_purge.detachFromKeptGuideProjectIds).toEqual(['p_template'])
        expect(purgeByUid.u_shared.mode).toBe('prune_inactive_projects_only')
        expect(purgeByUid.u_shared.deletableProjectIds).toEqual(['p_shared_personal'])
        expect(purgeByUid.u_purge.deletableProjectIds).toEqual(['p_purge_only'])

        // Protected users NEVER warned or purged
        expect(plan.usersToWarn.find(u => u.uid === 'u_premium' || u.uid === 'u_admin')).toBeUndefined()
        expect(plan.usersToPurge.find(u => u.uid === 'u_premium' || u.uid === 'u_admin')).toBeUndefined()
        expect(plan.usersToPurge.find(u => u.uid === 'u_warned_recent')).toBeUndefined()

        // Ready-to-delete projects: p_purge_only, p_shared_personal, p_empty (NOT p_active, p_template, or p_warn_only!)
        expect(plan.readyToDeleteProjectIds.sort()).toEqual(['p_empty', 'p_purge_only', 'p_shared_personal'])
        expect(plan.keptProjectIds.has('p_active')).toBe(true)
        expect(plan.keptProjectIds.has('p_template')).toBe(true)

        // Only stale anonymous Auth account deleted; real Auth accounts NEVER in staleAnonAuthUids
        expect(plan.staleAnonAuthUids).toEqual(['anon_old'])
    })

    test('one-time mode (requireWarning: false) marks inactive users with no kept projects for full_reset', () => {
        const plan = classifyInactiveUsersAndProjects({
            users: [
                { uid: 'u1', email: 'u1@example.com', lastLogin: NOW - 400 * DAY_MS },
                { uid: 'u2', email: 'u2@example.com', lastLogin: NOW - 5 * DAY_MS },
            ],
            projects: [
                { id: 'p1', userIds: ['u1'] },
                { id: 'p2', userIds: ['u2'] },
            ],
            now: NOW,
            requireWarning: false,
        })

        expect(plan.usersToWarn).toEqual([])
        expect(plan.usersToPurge).toHaveLength(1)
        expect(plan.usersToPurge[0]).toMatchObject({
            uid: 'u1',
            mode: 'full_reset',
            deletableProjectIds: ['p1'],
        })
        expect(plan.readyToDeleteProjectIds).toEqual(['p1'])
    })

    test('renders localized warning emails in en, de, and es with escaped display names', () => {
        const purgeDateMs = NOW + 30 * DAY_MS
        const de = buildInactivityWarningEmail({
            displayName: 'Karsten <Test>',
            language: 'de',
            appUrl: 'https://my.alldone.app/',
            purgeDateMs,
        })
        expect(de.language).toBe('de')
        expect(de.subject).toContain('30 Tagen')
        expect(de.htmlContent).toContain('Karsten &lt;Test&gt;')
        expect(de.htmlContent).toContain('https://my.alldone.app')
        expect(de.htmlContent).toContain('https://alldone.app/impressum')

        const es = buildInactivityWarningEmail({ displayName: 'Ana', language: 'es', purgeDateMs })
        expect(es.language).toBe('es')
        expect(es.subject).toContain('30 días')

        const en = buildInactivityWarningEmail({ displayName: '', language: '', purgeDateMs })
        expect(en.language).toBe('en')
        expect(en.subject).toContain('30 days')
    })

    test('always protects reserved system projects such as globalProject even with empty userIds', () => {
        const plan = classifyInactiveUsersAndProjects({
            users: [{ uid: 'u1', email: 'u1@example.com', lastLogin: NOW - 400 * DAY_MS }],
            projects: [
                { id: 'globalProject', userIds: [] },
                { id: 'p_empty', userIds: [] },
            ],
            now: NOW,
            requireWarning: false,
        })

        expect(plan.keptProjectIds.has('globalProject')).toBe(true)
        expect(plan.readyToDeleteProjectIds).toEqual(['p_empty'])
    })
})
