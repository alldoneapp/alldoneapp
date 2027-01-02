/** @jest-environment node */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawnSync } = require('child_process')
const { ASSET_READERS, selectDeployment, makePlan } = require('../ci/selectFunctionsDeployment')
const { validatePlan } = require('../ci/functionsDeploymentPlan')
const {
    DEPLOY_BATCH_SIZE,
    REDEPLOY_BATCH_SIZE,
    QUOTA_RETRIES,
    QUOTA_RETRY_DELAY_MS,
    deploymentFilters,
    run,
} = require('../ci/runFunctionsDeployment')
const { assertCompletedDeployment, findMissingFunctions } = require('../ci/assertFirebaseFunctionsDeployed')

const tree = files => ({ files: new Set(Object.keys(files)), read: file => files[file] ?? null })
const fixture = {
    'functions/index.js': `
const shared = require('./shared')
function helper() { return shared.value }
exports.alpha = () => helper()
exports.beta = () => require('./beta').run()
exports.gamma = () => 'unchanged'
`,
    'functions/shared.js': "module.exports = require('../utils/common')",
    'utils/common.js': 'exports.value = 1',
    'functions/beta.js': "module.exports = require('./shared')",
    'firebase.json': '{"functions":{"runtime":"nodejs22"},"hosting":{}}',
}
const select = (changes, base = fixture) => {
    const next = { ...base, ...changes }
    Object.keys(next).forEach(file => {
        if (next[file] === null) delete next[file]
    })
    return selectDeployment({ before: tree(base), after: tree(next), changed: Object.keys(changes) })
}

describe('function dependency selection', () => {
    it('ignores comment and formatting changes inside runtime modules', () => {
        expect(select({ 'functions/beta.js': '// no runtime change\n' + fixture['functions/beta.js'] }).mode).toBe(
            'none'
        )
    })
    it('does not redeploy Functions for unrelated test-job edits', () => {
        const workflow = '.github/workflows/ci.yml'
        const setup = '.github/actions/setup/action.yml'
        const base = {
            ...fixture,
            [workflow]:
                'jobs:\n  test-web:\n    steps:\n      - run: npm test\n' +
                '  deploy-functions:\n    steps:\n      - uses: actions/checkout@v7\n      - run: deploy\n',
            [setup]: 'runs:\n  steps:\n    - uses: actions/cache@v6\n    - run: npm install firebase-tools@1\n',
        }
        const after = (file, from, to) => {
            expect(base[file]).toContain(from)
            return select({ [file]: base[file].replace(from, to) }, base).mode
        }
        expect(after(workflow, 'npm test', 'npm test --changed')).toBe('none')
        expect(after(workflow, 'checkout@v7', 'checkout@v8')).toBe('none')
        expect(after(workflow, 'run: deploy', 'run: deploy --other')).toBe('full')
        expect(after(setup, 'firebase-tools@1', 'firebase-tools@2')).toBe('full')
        expect(select({ '.gitlab-ci.yml': null }, { ...base, '.gitlab-ci.yml': 'stages: []' }).mode).toBe('none')
    })
    it('finds the job and the setup action of this repository', () => {
        const repository = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
        const workflow = '.github/workflows/ci.yml'
        const setup = '.github/actions/setup/action.yml'
        const base = { ...fixture, [workflow]: repository(workflow), [setup]: repository(setup) }
        const mode = (file, from, to) => select({ [file]: base[file].replaceAll(from, to) }, base).mode
        expect(mode(workflow, 'runFunctionsDeployment.js', 'other.js')).toBe('full')
        expect(mode(setup, 'firebase-tools@13.29.3', 'firebase-tools@14.0.0')).toBe('full')
        expect(mode(workflow, 'npm run test:firestore-rules', 'true')).toBe('none')
    })
    it('keeps prompt edits separate from shared writing tool policy', () => {
        const base = {
            ...fixture,
            'functions/shared.js': "const tools = require('./writingTools'); exports.value = tools.value",
            'functions/writingTools.js': 'exports.value = 1',
            'functions/writer.js': "module.exports = require('./writingPrompt')",
            'functions/writingPrompt.js': "module.exports = 'Write a draft'",
            'functions/index.js': fixture['functions/index.js'] + "\nexports.writer = () => require('./writer')",
        }
        expect(select({ 'functions/writingPrompt.js': "module.exports = 'Write from context'" }, base).names).toEqual([
            'writer',
        ])
        expect(select({ 'functions/writingTools.js': 'exports.value = 2' }, base).names).toEqual(['alpha', 'beta'])
    })
    it('selects only callers of a changed module, including transitive callers outside functions', () => {
        expect(select({ 'functions/beta.js': 'exports.run = () => 2' }).names).toEqual(['beta'])
        expect(select({ 'utils/common.js': 'exports.value = 2' }).names).toEqual(['alpha', 'beta'])
    })
    it('selects changed export bodies and shared entrypoint helpers independently', () => {
        expect(
            select({ 'functions/index.js': fixture['functions/index.js'].replace("'unchanged'", "'changed'") }).names
        ).toEqual(['gamma'])
        expect(
            select({ 'functions/index.js': fixture['functions/index.js'].replace('shared.value', 'shared.value + 1') })
                .names
        ).toEqual(['alpha'])
    })
    it('ignores formatting, comments, unreferenced tests and documentation', () => {
        expect(select({ 'functions/index.js': '// comment\n' + fixture['functions/index.js'] }).mode).toBe('none')
        expect(
            select({
                'functions/foo.test.js': 'test()',
                'functions/README.md': '# Docs',
                'components/View.js': 'new UI',
            }).mode
        ).toBe('none')
    })
    it('does not ignore a test-named file actually imported by production', () => {
        const base = {
            ...fixture,
            'functions/shared.js': "module.exports = require('./data.test')",
            'functions/data.test.js': 'exports.value = 1',
        }
        expect(select({ 'functions/data.test.js': 'exports.value = 2' }, base).names).toEqual(['alpha', 'beta'])
    })
    describe('files that no import leads to', () => {
        it('still redeploys everything for a runtime file nobody is known to own', () => {
            expect(select({ 'functions/EmailTemplates/Base.html': '<p>new</p>' }).mode).toBe('full')
        })
        it('treats the shared doubles in functions/Tests as test code, unless a function imports one', () => {
            expect(select({ 'functions/Tests/fakeFirestore.js': 'module.exports = {}' }).mode).toBe('none')
            const base = {
                ...fixture,
                'functions/shared.js': "module.exports = require('./Tests/double')",
                'functions/Tests/double.js': 'exports.value = 1',
            }
            expect(select({ 'functions/Tests/double.js': 'exports.value = 2' }, base).names).toEqual(['alpha', 'beta'])
        })
        it('skips a directory that firebase.json keeps out of the uploaded source', () => {
            const ignoring = patterns => ({
                ...fixture,
                'firebase.json': JSON.stringify({ functions: { runtime: 'nodejs22', ignore: patterns } }),
            })
            const base = ignoring(['node_modules', 'e2b-template/**', '**/*-key.json'])
            expect(select({ 'functions/e2b-template/build.ts': 'export {}' }, base).mode).toBe('none')
            expect(select({ 'functions/other-template/build.ts': 'export {}' }, base).mode).toBe('full')
            // Only the literal `dir/**` form is trusted, and the shared deployment files win over it.
            expect(select({ 'functions/keys/prod-key.json': '{}' }, base).mode).toBe('full')
            expect(
                select({ 'functions/service_accounts/setup_functions.sh': 'echo' }, ignoring(['service_accounts/**']))
                    .mode
            ).toBe('full')
        })
        it('maps a file read from disk to the functions that load its reader', () => {
            const bridge = 'functions/Assistant/vm-agent-bridge/claude-agent-sdk.mjs'
            const base = {
                ...fixture,
                'functions/index.js':
                    fixture['functions/index.js'] + "\nexports.vm = () => require('./Assistant/vmJobRunner')",
                'functions/Assistant/vmJobRunner.js':
                    "exports.bridge = () => require('fs').readFileSync(__dirname + '/vm-agent-bridge/a.mjs')",
                [bridge]: 'export const version = 1',
            }
            const plan = select({ [bridge]: 'export const version = 2' }, base)
            expect(plan.names).toEqual(['vm'])
            expect(plan.reasons.vm).toEqual([bridge])
            // No function loads the reader: nobody can vouch for the directory.
            expect(select({ [bridge]: 'export const version = 2' }).mode).toBe('full')
        })
        it('only names readers that exist and mention the directory they read', () => {
            const root = path.join(__dirname, '..')
            for (const [directory, reader] of ASSET_READERS) {
                expect(fs.statSync(path.join(root, directory)).isDirectory()).toBe(true)
                expect(fs.readFileSync(path.join(root, reader), 'utf8')).toContain(`'${path.basename(directory)}'`)
            }
        })
    })
    it('follows static dynamic imports, re-exports, directory imports and cycles', () => {
        const base = {
            ...fixture,
            'functions/shared.js': "export { value } from './lib'; export * from './cycle'",
            'functions/lib/index.js': "export const value = import('../payload.json')",
            'functions/cycle.js': "require('./shared')",
            'functions/payload.json': '{"value":1}',
        }
        expect(select({ 'functions/payload.json': '{"value":2}' }, base).names).toEqual(['alpha', 'beta'])
    })
    it('traces TypeScript and JSX shared imports without forcing unrelated frontend changes to deploy', () => {
        const base = {
            ...fixture,
            'utils/common.js': "export * from './typed'",
            'utils/typed.ts': 'export const value: number = 1',
        }
        expect(select({ 'utils/typed.ts': 'export const value: number = 2' }, base).names).toEqual(['alpha', 'beta'])
        expect(select({ 'components/Unrelated.tsx': 'export const View = () => <div />' }, base).mode).toBe('none')
    })
    it('includes dependency removals and changed import edges', () => {
        expect(select({ 'functions/beta.js': 'exports.run = () => 4', 'functions/shared.js': null }).names).toEqual([
            'alpha',
            'beta',
        ])
    })
    it('selects new exports and fully reconciles removed or renamed exports', () => {
        expect(
            select({ 'functions/index.js': fixture['functions/index.js'] + '\nexports.delta = () => 1' }).names
        ).toEqual(['delta'])
        expect(
            select({ 'functions/index.js': fixture['functions/index.js'].replace('exports.gamma', 'exports.renamed') })
                .mode
        ).toBe('full')
    })
    it('includes shared initialization and its ordering in every export', () => {
        const base = {
            ...fixture,
            'functions/index.js': 'const setup = initialize(1);\nfirst();\nsecond();\n' + fixture['functions/index.js'],
        }
        expect(
            select({ 'functions/index.js': base['functions/index.js'].replace('initialize(1)', 'initialize(2)') }, base)
                .names
        ).toEqual(['alpha', 'beta', 'gamma'])
        expect(
            select(
                {
                    'functions/index.js': base['functions/index.js'].replace(
                        'first();\nsecond();',
                        'second();\nfirst();'
                    ),
                },
                base
            ).names
        ).toEqual(['alpha', 'beta', 'gamma'])
    })
    it('deploys uncertain dynamic dependencies conservatively', () => {
        const base = { ...fixture, 'functions/beta.js': 'module.exports = require(process.env.MODULE)' }
        expect(select({ 'utils/newDynamic.js': 'module.exports = 1' }, base).names).toEqual(['beta'])
        expect(select({ 'functions/shared.js': 'exports.value = 2' }, base).names).toEqual(['alpha', 'beta'])
    })
    it.each([
        'functions/package-lock.json',
        'functions/package.json',
        'functions/firebaseConfig.js',
        'functions/unmapped.js',
        'functions/template.html',
        'functions/assistant-prompt.md',
    ])('selects all functions for an unbounded runtime change: %s', file => {
        expect(select({ [file]: '{}' }).mode).toBe('full')
    })
    it('distinguishes Functions configuration from Hosting-only changes', () => {
        expect(
            select({ 'firebase.json': '{"functions":{"runtime":"nodejs22"},"hosting":{"public":"new"}}' }).mode
        ).toBe('none')
        expect(select({ 'firebase.json': '{"functions":{"runtime":"nodejs24"}}' }).mode).toBe('full')
    })
    it('never uses an unknown deployment baseline to skip functions', () => {
        expect(selectDeployment({ before: null, after: tree(fixture), changed: [] }).mode).toBe('full')
        expect(selectDeployment({ before: tree(fixture), after: tree(fixture), changed: [], force: true }).mode).toBe(
            'full'
        )
    })
    it('fails closed on unsupported export forms', () => {
        expect(() => select({ 'functions/index.js': 'exports[process.env.NAME] = () => 1' })).toThrow(
            'Dynamic function export'
        )
        expect(() =>
            select({
                'functions/index.js': fixture['functions/index.js'] + '\nObject.assign(exports, { delta: () => 1 })',
            })
        ).toThrow('Unsupported function export reference')
    })
})

describe('backend runtime branches', () => {
    const backend = "require('./backend')"
    const browser = "import('../components/dateFormat')"
    const guarded = source => ({
        ...fixture,
        'functions/shared.js': source,
        'functions/backend.js': "module.exports = require('../utils/common')",
        'components/dateFormat.js': "export { value } from '../utils/dateTimeFormats'",
        'utils/dateTimeFormats.js': "export const value = 'hh:mm a'",
    })
    const guard = `typeof require !== 'undefined'`
    const source = `exports.value = async () => { if (${guard}) return ${backend}; else return ${browser} }`

    it('skips frontend-only changes behind the TaskService/NoteService browser fallback', () => {
        expect(
            select(
                {
                    'components/dateFormat.js': "export { value } from '../utils/dateTimeFormats' // updated UI",
                    'utils/dateTimeFormats.js': "export const value = 'HH:mm'",
                },
                guarded(source)
            )
        ).toMatchObject({ mode: 'none', names: [] })
    })

    it('still selects every transitive caller of shared code used by the backend branch', () => {
        expect(select({ 'utils/common.js': 'exports.value = 2' }, guarded(source)).names).toEqual(['alpha', 'beta'])
    })

    it('keeps a real backend import even when another caller imports that file only in the browser', () => {
        const base = {
            ...guarded(source),
            'functions/index.js': fixture['functions/index.js'].replace(
                "exports.gamma = () => 'unchanged'",
                "exports.gamma = () => require('../components/dateFormat').value"
            ),
        }
        expect(select({ 'utils/dateTimeFormats.js': 'export const value = 2' }, base).names).toEqual(['gamma'])
    })

    it.each([
        `if (typeof require === 'undefined') return ${browser}; else return ${backend}`,
        `if ('undefined' == typeof require) return ${browser}; else return ${backend}`,
        `if (typeof require != 'undefined') return ${backend}; else return ${browser}`,
        `return typeof require === 'function' ? ${backend} : ${browser}`,
        `return !(${guard}) ? ${browser} : ${backend}`,
        `return (${guard}) && ${backend}`,
        `return !(${guard}) && ${browser}`,
        `return (${guard}) || ${browser}`,
        `if (${guard} && process.env.FEATURE) return ${backend}; else if (!(${guard})) return ${browser}`,
    ])('respects conditional and short-circuit guards: %s', body => {
        expect(
            select(
                { 'utils/dateTimeFormats.js': 'export const value = 2' },
                guarded(`exports.value = () => { ${body} }`)
            ).mode
        ).toBe('none')
    })

    it('does not mark a dynamic import in an unreachable browser branch as uncertain', () => {
        const base = guarded(
            `exports.value = () => { if (${guard}) return ${backend}; else return import(browserPath) }`
        )
        expect(select({ 'components/Unrelated.js': 'new UI' }, base).mode).toBe('none')
        expect(select({ 'utils/common.js': 'exports.value = 2' }, base).names).toEqual(['alpha', 'beta'])
    })

    it('also excludes entrypoint bindings referenced only in unreachable branches', () => {
        const base = {
            ...guarded(source),
            'functions/index.js': `
const frontend = require('../components/dateFormat')
const backend = require('./backend')
exports.alpha = () => typeof require !== 'undefined' ? backend.value : frontend.value
exports.beta = () => 'unchanged'
`,
        }
        expect(select({ 'utils/dateTimeFormats.js': 'export const value = 2' }, base).mode).toBe('none')
        expect(select({ 'utils/common.js': 'exports.value = 2' }, base).names).toEqual(['alpha'])
    })

    it.each([
        `exports.value = require => { if (${guard}) return ${backend}; else return ${browser} }`,
        `const require = customLoader; ${source}`,
        `require = customLoader; ${source}`,
        `({ require } = customLoaders); ${source}`,
        `for (require of customLoaders) {} ${source}`,
        `eval(runtimeSetup); ${source}`,
        `exports.value = () => process.env.RUNTIME === 'backend' ? ${backend} : ${browser}`,
    ])('keeps both branches when the runtime guard is not provable: %s', code => {
        expect(select({ 'utils/dateTimeFormats.js': 'export const value = 2' }, guarded(code)).names).toEqual([
            'alpha',
            'beta',
        ])
    })

    it.each([
        { file: 'functions/shared.mjs', source },
        { file: 'functions/shared.js', source: source + '\nexport const marker = true' },
        { file: 'functions/shared.js', source, manifest: { type: 'module' } },
    ])('does not assume a CommonJS require in ES modules: %s', ({ file, source, manifest }) => {
        const base = guarded(source)
        delete base['functions/shared.js']
        base[file] = source
        base['functions/index.js'] = `exports.alpha = () => import('./${path.basename(file)}')`
        if (manifest) base['functions/package.json'] = JSON.stringify(manifest)
        expect(select({ 'utils/dateTimeFormats.js': 'export const value = 2' }, base).names).toEqual(['alpha'])
    })

    it('honors an explicit .cjs module inside a package using ES modules', () => {
        const base = {
            ...guarded(source),
            'functions/index.js': "exports.alpha = () => import('./shared.cjs')",
            'functions/shared.cjs': source,
            'functions/package.json': '{"type":"module"}',
        }
        expect(select({ 'utils/dateTimeFormats.js': 'export const value = 2' }, base).mode).toBe('none')
        expect(select({ 'utils/common.js': 'exports.value = 2' }, base).names).toEqual(['alpha'])
    })

    it('tracks package formats for shared backend dependencies without including browser-only packages', () => {
        const base = {
            ...guarded(source),
            'utils/package.json': '{"type":"commonjs"}',
            'components/package.json': '{"type":"module"}',
        }
        expect(select({ 'utils/package.json': '{"type":"module"}' }, base).names).toEqual(['alpha', 'beta'])
        expect(select({ 'components/package.json': '{"type":"commonjs"}' }, base).mode).toBe('none')
    })
})

describe('selection across commits and failed deployments', () => {
    it('catches a superseded backend commit from the deployment marker, ignoring dirty worktree edits', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'function-history-'))
        const git = (...args) =>
            execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
        const write = (file, value) => {
            fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
            fs.writeFileSync(path.join(root, file), value)
        }
        const commit = () => {
            git('add', '.')
            git(
                '-c',
                'user.name=Fixture',
                '-c',
                'user.email=fixture@example.test',
                '-c',
                'core.hooksPath=/dev/null',
                'commit',
                '-qm',
                'Fixture'
            )
            return git('rev-parse', 'HEAD')
        }
        try {
            git('init', '-q')
            Object.entries(fixture).forEach(([file, value]) => write(file, value))
            const base = commit()
            write('functions/beta.js', 'exports.run = () => 3')
            commit() // Never successfully deployed.
            write('components/View.js', 'UI change')
            const head = commit()
            write('functions/shared.js', 'uncommitted change')
            expect(makePlan(root, base, head)).toMatchObject({ mode: 'partial', names: ['beta'], base, head })
            expect(makePlan(root, '', head).mode).toBe('full')
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    })
})

describe('serialized deployment marker refresh', () => {
    it('repairs partial deployments even when the next commit reverts to the last successful source', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'function-markers-'))
        const root = path.join(dir, 'work')
        const remote = path.join(dir, 'remote.git')
        fs.mkdirSync(root)
        const git = (...args) =>
            execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
        const write = (file, value) => {
            fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
            fs.writeFileSync(path.join(root, file), value)
        }
        const commit = () => {
            git('add', 'functions', 'utils', 'firebase.json')
            git(
                '-c',
                'user.name=Fixture',
                '-c',
                'user.email=fixture@example.test',
                '-c',
                'core.hooksPath=/dev/null',
                'commit',
                '-qm',
                'Fixture'
            )
            return git('rev-parse', 'HEAD')
        }
        try {
            git('init', '-q')
            git('init', '--bare', '-q', remote)
            git('remote', 'add', 'origin', remote)
            Object.entries(fixture).forEach(([file, value]) => write(file, value))
            const baseline = commit()
            write('functions/beta.js', 'exports.run = () => 3')
            const attempt = commit()
            write('functions/beta.js', fixture['functions/beta.js'])
            const head = commit()
            // Production markers are only believed when a default-branch pipeline signed
            // them (ci/deployScope.sh, NV-01), so write them the way CI does.
            const signingEnv = {
                ...process.env,
                CI_PROJECT_DIR: root,
                CI_DEFAULT_BRANCH: 'master',
                CI_COMMIT_BRANCH: 'master',
                CI_COMMIT_REF_PROTECTED: 'true',
                CI_JOB_TOKEN: 'job-token',
                DEPLOY_MARKER_SIGNING_KEY: 'fixture-signing-key',
                DEPLOY_MARKER_PUSH_URL: remote,
            }
            const mark = (target, sha) => {
                const result = spawnSync('sh', [path.resolve(__dirname, '../ci/deployScope.sh'), 'record', target], {
                    encoding: 'utf8',
                    env: { ...signingEnv, CI_COMMIT_SHA: sha },
                })
                expect(result.stdout).toContain('now points at')
            }
            mark('functions-production', baseline)
            mark('functions-production-attempt', attempt)
            expect(makePlan(root, baseline, head).mode).toBe('none')
            const refresh = () =>
                spawnSync(
                    'sh',
                    [path.resolve(__dirname, '../ci/deployScope.sh'), 'functions-plan', 'functions-production'],
                    {
                        encoding: 'utf8',
                        env: { ...signingEnv, CI_COMMIT_SHA: head, FUNCTIONS_DEPLOY_ALL: '0' },
                    }
                )
            const first = refresh()
            expect(first.status).toBe(0)
            expect(JSON.parse(fs.readFileSync(path.join(root, 'functions-deploy-scope.json'))).mode).toBe('full')
            // If the preceding job completed after pipeline scope was computed,
            // re-reading its successful marker also picks up a necessary rollback.
            mark('functions-production', attempt)
            expect(refresh().status).toBe(0)
            expect(JSON.parse(fs.readFileSync(path.join(root, 'functions-deploy-scope.json'))).names).toEqual(['beta'])
            mark('functions-production', head)
            mark('functions-production-attempt', head)
            expect(refresh().status).toBe(76)
            // A replayed older pair (marker = attempt = baseline) has the same trees as head,
            // but the range shows beta.js changing and changing back, and the live version
            // may be the intermediate one, so beta is redeployed rather than skipped.
            mark('functions-production', baseline)
            mark('functions-production-attempt', baseline)
            expect(refresh().status).toBe(0)
            expect(JSON.parse(fs.readFileSync(path.join(root, 'functions-deploy-scope.json'))).names).toEqual(['beta'])
            // Unsigned (lightweight) production markers are ignored: everything is reconciled.
            git(
                'push',
                '--force',
                '-q',
                'origin',
                `${head}:refs/tags/deployed/functions-production`,
                `${head}:refs/tags/deployed/functions-production-attempt`
            )
            expect(refresh().status).toBe(0)
            expect(JSON.parse(fs.readFileSync(path.join(root, 'functions-deploy-scope.json'))).mode).toBe('full')
            // No credentials means no safe attempt marker: fail before any Firebase call.
            const begin = spawnSync(
                'sh',
                [path.resolve(__dirname, '../ci/deployScope.sh'), 'functions-begin', 'functions-production'],
                {
                    encoding: 'utf8',
                    env: {
                        ...process.env,
                        CI_PROJECT_DIR: root,
                        CI_COMMIT_SHA: head,
                        CI_JOB_TOKEN: '',
                        DEPLOY_MARKER_TOKEN: '',
                    },
                }
            )
            expect(begin.status).toBe(1)
            expect(begin.stdout).toContain('Cannot record Functions attempt')
        } finally {
            fs.rmSync(dir, { recursive: true, force: true })
        }
    })
})

describe('function deployment execution and completion', () => {
    // Two full batches and a rest, whatever the batch size is.
    const B = DEPLOY_BATCH_SIZE
    const names = Array.from({ length: B * 2 + 3 }, (_, i) => `fn${i}`)
    const plan = { version: 1, mode: 'partial', head: 'abc', names }
    it('batches explicit function names, one batch per Firebase command', () => {
        const filters = deploymentFilters(plan)
        expect(filters.map(filter => filter.split(',').length)).toEqual([B, B, 3])
        expect(filters.join(',').split(',')).toEqual(names.map(name => `functions:${name}`))
        expect(deploymentFilters({ ...plan, mode: 'full' })).toEqual(['functions'])
    })
    it('keeps a batch under the write quota while the assistant core still fits in two commands', () => {
        // Cloud Run functions allows 60 write calls per minute per region and does not raise it.
        // One command costs about 140 seconds however many functions it names, so the 89 that
        // every assistant-core change selects took 9 commands (21 minutes) at 10 per batch.
        expect(B).toBeLessThan(60)
        const core = Array.from({ length: 89 }, (_, i) => `core${i}`)
        expect(deploymentFilters({ ...plan, names: core })).toHaveLength(2)
    })
    it('rejects stale, unknown, empty and duplicated selections', () => {
        expect(() => validatePlan(plan, names, 'another')).toThrow('another commit')
        expect(() => validatePlan({ ...plan, names: ['unknown'] }, names, 'abc')).toThrow('unknown')
        expect(() => validatePlan({ ...plan, names: [] }, names, 'abc')).toThrow('Empty')
        expect(() => validatePlan({ ...plan, names: ['fn1', 'fn1'] }, names, 'abc')).toThrow('duplicate')
        expect(() => deploymentFilters({ ...plan, mode: 'none', names: [] })).toThrow('No Functions selected')
    })
    const withRoot = async (fn, writePlan = plan) => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'function-run-'))
        try {
            fs.mkdirSync(path.join(root, 'functions'))
            fs.writeFileSync(
                path.join(root, 'functions/index.js'),
                names.map(name => `exports.${name} = () => {}`).join('\n')
            )
            if (writePlan) fs.writeFileSync(path.join(root, 'functions-deploy-scope.json'), JSON.stringify(writePlan))
            return await fn(root)
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    }
    const done = list => list.map(name => `functions[${name}(europe-west1)] Successful update operation.`).join('\n')
    const filterOf = call => call[0][2]

    it('stops at a failed batch and stamps runtime-only changes into uploaded source', async () => {
        await withRoot(async root => {
            const exec = jest
                .fn()
                .mockResolvedValueOnce({ status: 0, output: done(names.slice(0, B)) })
                .mockResolvedValueOnce({ status: 17, output: 'failed' })
            await expect(run({ root, head: 'abc', args: ['--non-interactive'], exec })).resolves.toBe(17)
            expect(exec).toHaveBeenCalledTimes(2)
            expect(exec.mock.calls[0][0]).toContain('--non-interactive')
            expect(JSON.parse(fs.readFileSync(path.join(root, 'functions/ci-deployment.json'), 'utf8'))).toEqual({
                head: 'abc',
                names,
            })
            fs.unlinkSync(path.join(root, 'functions-deploy-scope.json'))
            const fallbackExec = jest.fn().mockResolvedValue({ status: 0, output: done(names) })
            await expect(run({ root, head: 'def', args: [], exec: fallbackExec })).resolves.toBe(0)
            expect(fallbackExec.mock.calls[0][0]).toEqual(['deploy', '--only', 'functions'])
            expect(fallbackExec).toHaveBeenCalledTimes(1)
        })
    })

    describe('a batch stopped by a Google API quota is retried after the quota minute (2026-11-11)', () => {
        const quotaFailure = {
            status: 1,
            output: "Error: Request to https://firestore.googleapis.com/v1/projects/alldonealeph/databases/(default) had HTTP Error: 429, Quota exceeded for quota metric 'Database operation requests'",
        }
        const quiet = async fn => {
            const log = jest.spyOn(console, 'log').mockImplementation(() => {})
            try {
                return await fn()
            } finally {
                log.mockRestore()
            }
        }

        it('waits and reruns the same batch, then carries on with the rest', async () => {
            await withRoot(async root => {
                const exec = jest
                    .fn()
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(0, B)) })
                    .mockResolvedValueOnce(quotaFailure)
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(B, B * 2)) })
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(B * 2)) })
                const wait = jest.fn().mockResolvedValue()
                await quiet(() => expect(run({ root, head: 'abc', args: [], exec, wait })).resolves.toBe(0))
                const filters = deploymentFilters(plan)
                expect(exec.mock.calls.map(filterOf)).toEqual([filters[0], filters[1], filters[1], filters[2]])
                expect(wait).toHaveBeenCalledTimes(1)
                expect(wait).toHaveBeenCalledWith(QUOTA_RETRY_DELAY_MS)
            })
        })

        it('gives up after the allowed retries and reports the failure', async () => {
            await withRoot(async root => {
                const exec = jest
                    .fn()
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(0, B)) })
                    .mockResolvedValue(quotaFailure)
                const wait = jest.fn().mockResolvedValue()
                await quiet(() => expect(run({ root, head: 'abc', args: [], exec, wait })).resolves.toBe(1))
                expect(exec).toHaveBeenCalledTimes(2 + QUOTA_RETRIES)
                expect(wait).toHaveBeenCalledTimes(QUOTA_RETRIES)
            })
        })

        it('does not retry a failure that is not a quota error', async () => {
            await withRoot(async root => {
                const exec = jest.fn().mockResolvedValueOnce({ status: 2, output: 'Error: Build failed' })
                const wait = jest.fn().mockResolvedValue()
                await expect(run({ root, head: 'abc', args: [], exec, wait })).resolves.toBe(2)
                expect(exec).toHaveBeenCalledTimes(1)
                expect(wait).not.toHaveBeenCalled()
            })
        })
    })

    describe('one automatic redeploy of functions Firebase left without a result', () => {
        it('redeploys a group a full deploy lost with exit 0 by name, once (2026-11-09)', async () => {
            const full = { version: 1, mode: 'full', head: 'abc', names }
            await withRoot(async root => {
                const lost = names.slice(-5)
                const exec = jest
                    .fn()
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(0, -5)) })
                    .mockResolvedValueOnce({ status: 0, output: done(lost) + '\nDeploy complete!' })
                const log = jest.spyOn(console, 'log').mockImplementation(() => {})
                try {
                    await expect(run({ root, head: 'abc', args: [], exec })).resolves.toBe(0)
                } finally {
                    log.mockRestore()
                }
                expect(exec.mock.calls.map(filterOf)).toEqual([
                    'functions',
                    lost.map(name => `functions:${name}`).join(','),
                ])
            }, full)
        })

        it('reruns only the missing functions, not their whole batches', async () => {
            await withRoot(async root => {
                const exec = jest
                    .fn()
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(0, B)) })
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(B, B * 2 - 3)) })
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(B * 2)) })
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(B * 2 - 3, B * 2)) })
                const log = jest.spyOn(console, 'log').mockImplementation(() => {})
                try {
                    await expect(run({ root, head: 'abc', args: [], exec })).resolves.toBe(0)
                } finally {
                    log.mockRestore()
                }
                expect(exec).toHaveBeenCalledTimes(4)
                expect(filterOf(exec.mock.calls[3])).toBe(
                    names
                        .slice(B * 2 - 3, B * 2)
                        .map(name => `functions:${name}`)
                        .join(',')
                )
            })
        })

        it('does not redeploy when every function reported a result, skipped ones included', async () => {
            await withRoot(async root => {
                const output =
                    done(names.slice(0, -1)) +
                    `\nfunctions[${names[names.length - 1]}(europe-west1)] Skipped (No changes detected)`
                const exec = jest.fn().mockResolvedValue({ status: 0, output })
                await expect(run({ root, head: 'abc', args: [], exec })).resolves.toBe(0)
                expect(exec).toHaveBeenCalledTimes(3)
            })
        })

        it('redeploys only once and reports a failed redeploy', async () => {
            const full = { version: 1, mode: 'full', head: 'abc', names }
            await withRoot(async root => {
                const exec = jest
                    .fn()
                    .mockResolvedValueOnce({ status: 0, output: done(names.slice(0, 5)) })
                    .mockResolvedValueOnce({ status: 2, output: 'There was an error deploying functions' })
                const log = jest.spyOn(console, 'log').mockImplementation(() => {})
                try {
                    await expect(run({ root, head: 'abc', args: [], exec })).resolves.toBe(2)
                } finally {
                    log.mockRestore()
                }
                expect(exec).toHaveBeenCalledTimes(2)
            }, full)
        })

        describe('a large loss (2026-11-11: 187 of 303 after Cloud Functions mutation 429s)', () => {
            const many = Array.from({ length: REDEPLOY_BATCH_SIZE * 2 + 5 }, (_, i) => `big${i}`)
            const full = { version: 1, mode: 'full', head: 'abc', names: many }
            const withManyRoot = async fn => {
                const root = fs.mkdtempSync(path.join(os.tmpdir(), 'function-run-'))
                try {
                    fs.mkdirSync(path.join(root, 'functions'))
                    fs.writeFileSync(
                        path.join(root, 'functions/index.js'),
                        many.map(name => `exports.${name} = () => {}`).join('\n')
                    )
                    fs.writeFileSync(path.join(root, 'functions-deploy-scope.json'), JSON.stringify(full))
                    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
                    try {
                        return await fn(root)
                    } finally {
                        log.mockRestore()
                    }
                } finally {
                    fs.rmSync(root, { recursive: true, force: true })
                }
            }
            const quotaWarning =
                "⚠  functions: Request to https://cloudfunctions.googleapis.com/v2/... had HTTP Error: 429, Quota exceeded for quota metric 'Per project mutation requests'"
            const namesOf = call =>
                filterOf(call)
                    .replace(/functions:/g, '')
                    .split(',')

            it('redeploys every missing function by name in small batches', async () => {
                await withManyRoot(async root => {
                    const exec = jest
                        .fn()
                        .mockResolvedValueOnce({ status: 0, output: '' })
                        .mockImplementation(async ([, , filter]) => ({
                            status: 0,
                            output: done(filter.replace(/functions:/g, '').split(',')),
                        }))
                    const wait = jest.fn().mockResolvedValue()
                    await expect(run({ root, head: 'abc', args: [], exec, wait })).resolves.toBe(0)
                    const redeploys = exec.mock.calls.slice(1)
                    expect(redeploys.map(call => namesOf(call).length)).toEqual([
                        REDEPLOY_BATCH_SIZE,
                        REDEPLOY_BATCH_SIZE,
                        5,
                    ])
                    expect(redeploys.flatMap(namesOf)).toEqual(many)
                    expect(wait).not.toHaveBeenCalled()
                })
            })

            it('waits out the quota minute after a redeploy batch that met a 429', async () => {
                await withManyRoot(async root => {
                    const exec = jest
                        .fn()
                        .mockResolvedValueOnce({ status: 0, output: quotaWarning })
                        .mockImplementation(async ([, , filter]) => ({
                            status: 0,
                            output: `${quotaWarning}\n${done(filter.replace(/functions:/g, '').split(','))}`,
                        }))
                    const wait = jest.fn().mockResolvedValue()
                    await expect(run({ root, head: 'abc', args: [], exec, wait })).resolves.toBe(0)
                    expect(exec).toHaveBeenCalledTimes(4)
                    // Between the three redeploy batches, not after the last one.
                    expect(wait).toHaveBeenCalledTimes(2)
                    expect(wait).toHaveBeenCalledWith(QUOTA_RETRY_DELAY_MS)
                })
            })
        })
    })

    it('requires completion only for selected functions while retaining the full inventory guard', () => {
        const source = 'exports.alpha = () => 1\nexports.beta = () => 2'
        const log = 'functions[alpha(europe-west1)] Successful update operation.\nDeploy complete!'
        expect(() => assertCompletedDeployment(source, log, ['alpha'])).not.toThrow()
        expect(() => assertCompletedDeployment(source, log, ['alpha', 'beta'])).toThrow('beta')
        expect(findMissingFunctions(source, [{ id: 'alpha' }])).toEqual(['beta'])
    })
})
