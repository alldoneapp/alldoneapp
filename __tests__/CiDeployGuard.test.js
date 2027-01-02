const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO_ROOT = path.join(__dirname, '..')
const GUARD_SCRIPT = path.join(REPO_ROOT, 'ci', 'assertNewestCommit.sh')
const SUPERSEDED_EXIT_CODE = 75

const runGuard = (env, { fakeGitSha, fakeGitFails } = {}) => {
    const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-bin-'))
    if (fakeGitSha || fakeGitFails) {
        // `git ls-remote origin refs/heads/<branch>` is the guard's primary probe.
        const script = fakeGitFails
            ? '#!/bin/sh\nexit 128\n'
            : `#!/bin/sh\nif [ "$1" = "ls-remote" ]; then echo "${fakeGitSha}\trefs/heads/master"; fi\n`
        fs.writeFileSync(path.join(binDir, 'git'), script)
        fs.chmodSync(path.join(binDir, 'git'), 0o755)
    }

    try {
        const stdout = execFileSync('sh', [GUARD_SCRIPT, 'test-job'], {
            encoding: 'utf8',
            env: { PATH: `${binDir}:${process.env.PATH}`, ...env },
        })
        return { code: 0, stdout }
    } catch (error) {
        return { code: error.status, stdout: String(error.stdout || '') + String(error.stderr || '') }
    } finally {
        fs.rmSync(binDir, { recursive: true, force: true })
    }
}

const NEWEST = 'a'.repeat(40)
const OLDER = 'b'.repeat(40)

// No API fallback configured, so the fake git is the only probe the guard can use.
const baseEnv = { CI_COMMIT_BRANCH: 'master', CI_COMMIT_SHA: OLDER }

describe('ci/assertNewestCommit.sh', () => {
    it('allows the deploy when the commit is the branch tip', () => {
        const result = runGuard({ ...baseEnv, CI_COMMIT_SHA: NEWEST }, { fakeGitSha: NEWEST })

        expect(result.code).toBe(0)
        expect(result.stdout).toContain('current tip')
    })

    it('reports superseded with exit 75 when the branch has moved on', () => {
        const result = runGuard(baseEnv, { fakeGitSha: NEWEST })

        expect(result.code).toBe(SUPERSEDED_EXIT_CODE)
        expect(result.stdout).toContain('SUPERSEDED')
    })

    // Fail closed: a skipped deploy is fixed with a retry, an out-of-order one reverts production.
    it('fails hard when the branch tip cannot be determined', () => {
        const result = runGuard(baseEnv, { fakeGitFails: true })

        expect(result.code).toBe(1)
        expect(result.stdout).toContain('Refusing to deploy')
    })

    it('fails hard outside a branch pipeline instead of assuming it is current', () => {
        const result = runGuard({ CI_COMMIT_SHA: OLDER }, { fakeGitSha: NEWEST })

        expect(result.code).toBe(1)
    })

    it('lets an operator force a deliberate rollback through', () => {
        const result = runGuard({ ...baseEnv, ALLOW_STALE_DEPLOY: '1' }, { fakeGitSha: NEWEST })

        expect(result.code).toBe(0)
        expect(result.stdout).toContain('on purpose')
    })
})
