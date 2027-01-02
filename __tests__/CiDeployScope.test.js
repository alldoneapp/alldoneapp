const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO_ROOT = path.join(__dirname, '..')
const SCOPE_SCRIPT = path.join(REPO_ROOT, 'ci', 'deployScope.sh')

const NOT_NEEDED_EXIT_CODE = 76

describe('the Firestore rules target', () => {
    it('is reported on by the scope computation, so it can be skipped as a no-op', () => {
        // Absent from TARGETS, `compute` writes no entry and `require` fails safe to
        // deploying on EVERY master push - correct, but it republishes the rules endlessly.
        const source = fs.readFileSync(SCOPE_SCRIPT, 'utf8')
        const targetsLine = source.split('\n').find(l => l.startsWith('TARGETS='))
        expect(targetsLine).toContain('firestore-rules-production')
    })

    it('watches the rules file itself', () => {
        const paths = fs.readFileSync(
            path.join(REPO_ROOT, 'ci', 'deploy-scope', 'firestore-rules-production.paths'),
            'utf8'
        )
        const compiled = paths
            .split('\n')
            .map(l => l.replace(/#.*/, '').trim())
            .filter(Boolean)

        expect(compiled.some(p => new RegExp(p).test('firestore.rules'))).toBe(true)
        // A rules deploy that matched app source would republish on every unrelated push.
        expect(compiled.some(p => new RegExp(p).test('components/Foo.js'))).toBe(false)
    })
})

describe('the path lists', () => {
    it.each(['web-production', 'functions-production', 'runner-production', 'firestore-rules-production'])(
        '%s.paths has no blank or comment-only pattern',
        target => {
            // A blank line in a `grep -f` pattern file matches EVERY path, which would mark
            // every deploy as needed - the failure would look like "it just always deploys".
            const raw = fs.readFileSync(path.join(REPO_ROOT, 'ci', 'deploy-scope', `${target}.paths`), 'utf8')
            const compiled = raw
                .split('\n')
                .map(l => l.replace(/#.*/, '').trim())
                .filter(Boolean)
            expect(compiled.length).toBeGreaterThan(0)
            compiled.forEach(pattern => expect(pattern).not.toBe(''))
        }
    )
})

describe('deployScope.sh require', () => {
    const runRequire = (target, scopeContents) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-'))
        const scopeFile = path.join(dir, 'deploy-scope.env')
        if (scopeContents !== null) fs.writeFileSync(scopeFile, scopeContents)

        try {
            execFileSync('sh', [SCOPE_SCRIPT, 'require', target], {
                encoding: 'utf8',
                env: {
                    PATH: process.env.PATH,
                    CI_PROJECT_DIR: REPO_ROOT,
                    DEPLOY_SCOPE_FILE: scopeFile,
                },
            })
            return 0
        } catch (error) {
            return error.status
        } finally {
            fs.rmSync(dir, { recursive: true, force: true })
        }
    }

    it('proceeds when the target is flagged for deploy', () => {
        expect(runRequire('web-production', 'DEPLOY_WEB_PRODUCTION=1\n')).toBe(0)
    })

    it('skips with 76 when the target is already up to date', () => {
        expect(runRequire('web-production', 'DEPLOY_WEB_PRODUCTION=0\n')).toBe(NOT_NEEDED_EXIT_CODE)
    })

    it('reads the entry for its own target only', () => {
        const scope = 'DEPLOY_WEB_PRODUCTION=0\nDEPLOY_FUNCTIONS_PRODUCTION=1\n'
        expect(runRequire('functions-production', scope)).toBe(0)
        expect(runRequire('web-production', scope)).toBe(NOT_NEEDED_EXIT_CODE)
    })

    it('fails safe toward deploying when the scope artifact is missing', () => {
        // Never skip on missing information: a redundant deploy is visible and cheap, a
        // silently skipped one ships nothing.
        expect(runRequire('web-production', null)).toBe(0)
    })

    it('fails safe toward deploying when the target has no entry', () => {
        expect(runRequire('runner-production', 'DEPLOY_WEB_PRODUCTION=1\n')).toBe(0)
    })
})

describe('deploy marker credentials', () => {
    const source = fs.readFileSync(SCOPE_SCRIPT, 'utf8')

    it('supports the short-lived same-project CI job token', () => {
        expect(source).toContain('marker_push_user="gitlab-ci-token"')
        expect(source).toContain('MARKER_PUSH_TOKEN="$CI_JOB_TOKEN"')
    })

    it('retains the explicit project access token as a fallback', () => {
        expect(source).toContain('MARKER_PUSH_TOKEN="$DEPLOY_MARKER_TOKEN"')
    })

    it.each([true, false])('records an annotated full-suite timestamp only for the current commit: %s', current => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'full-test-record-'))
        const argsFile = path.join(dir, 'git-args')
        const fakeGit = path.join(dir, 'git')
        const head = 'a'.repeat(40)
        fs.writeFileSync(
            fakeGit,
            `#!/bin/sh\nprintf '%s\\n' "$*" >> "$GIT_ARGS_FILE"\ncase "$*" in\n  *ls-remote*) printf '%s\\trefs/heads/master\\n' '${current ? head : 'b'.repeat(40)}' ;;\nesac\n`
        )
        fs.chmodSync(fakeGit, 0o755)
        try {
            execFileSync('sh', [SCOPE_SCRIPT, 'record', 'web-full-tests'], {
                encoding: 'utf8',
                env: {
                    PATH: `${dir}:${process.env.PATH}`,
                    GIT_ARGS_FILE: argsFile,
                    CI_PROJECT_DIR: REPO_ROOT,
                    CI_SERVER_HOST: 'gitlab.example.com',
                    CI_PROJECT_PATH: 'group/project',
                    CI_COMMIT_SHA: head,
                    CI_DEFAULT_BRANCH: 'master',
                    CI_COMMIT_BRANCH: 'master',
                    CI_COMMIT_REF_PROTECTED: 'true',
                    CI_JOB_TOKEN: 'job-token-secret',
                    DEPLOY_MARKER_SIGNING_KEY: 'signing-key-secret',
                },
            })
            const args = fs.readFileSync(argsFile, 'utf8')
            expect(args).not.toContain('signing-key-secret')
            if (current) {
                expect(args).toContain('tag --force --annotate')
                expect(args).toContain('deployed/web-full-tests')
                expect(args).toContain('refs/tags/deployed/web-full-tests:refs/tags/deployed/web-full-tests')
            } else {
                expect(args).not.toContain('tag --force')
                expect(args).not.toContain('push --force')
            }
            expect(args).not.toContain('job-token-secret')
        } finally {
            fs.rmSync(dir, { recursive: true, force: true })
        }
    })

    it('pushes with a same-project job token without putting the token in git arguments', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-record-'))
        const argsFile = path.join(dir, 'git-args')
        const fakeGit = path.join(dir, 'git')
        fs.writeFileSync(fakeGit, '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$GIT_ARGS_FILE"\n')
        fs.chmodSync(fakeGit, 0o755)

        try {
            const stdout = execFileSync('sh', [SCOPE_SCRIPT, 'record', 'web-production'], {
                encoding: 'utf8',
                env: {
                    PATH: `${dir}:${process.env.PATH}`,
                    GIT_ARGS_FILE: argsFile,
                    CI_PROJECT_DIR: REPO_ROOT,
                    CI_SERVER_HOST: 'gitlab.example.com',
                    CI_PROJECT_PATH: 'group/project',
                    CI_COMMIT_SHA: 'a'.repeat(40),
                    CI_DEFAULT_BRANCH: 'master',
                    CI_COMMIT_BRANCH: 'master',
                    CI_COMMIT_REF_PROTECTED: 'true',
                    CI_JOB_TOKEN: 'job-token-secret',
                    DEPLOY_MARKER_SIGNING_KEY: 'signing-key-secret',
                },
            })
            const args = fs.readFileSync(argsFile, 'utf8')
            expect(stdout).toContain('marker refs/tags/deployed/web-production now points')
            expect(args).toContain('username=gitlab-ci-token')
            expect(args).toContain('password=${MARKER_PUSH_TOKEN}')
            expect(args).not.toContain('job-token-secret')
            expect(args).not.toContain('signing-key-secret')
        } finally {
            fs.rmSync(dir, { recursive: true, force: true })
        }
    })
})
