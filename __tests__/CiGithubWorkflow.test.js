const { execFileSync, spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const yaml = require('js-yaml')

const REPO_ROOT = path.join(__dirname, '..')
const SOURCE = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8')
const WORKFLOW = yaml.load(SOURCE)
const SETUP = yaml.load(fs.readFileSync(path.join(REPO_ROOT, '.github/actions/setup/action.yml'), 'utf8'))
const JOBS = WORKFLOW.jobs

const DEPLOY_JOBS = ['deploy-functions', 'deploy-web', 'deploy-runner', 'deploy-firestore-rules']
const condition = name => String(JOBS[name].if)
const needs = name => [].concat(JOBS[name].needs || [])
const commands = name => JOBS[name].steps.map(step => step.run || '')
const stepIndex = (name, pattern) => commands(name).findIndex(run => pattern.test(run))

describe('what may deploy', () => {
    it('hands out an environment only behind the DEPLOYS_ENABLED switch', () => {
        const environment = JOBS.changes.outputs.environment
        expect(environment).toMatch(/^\$\{\{ vars\.DEPLOYS_ENABLED == 'true' && \(/)
        expect(environment).toContain("github.ref == 'refs/heads/main' && 'production'")
        expect(environment).toContain("github.ref == 'refs/heads/develop' && 'staging'")
    })

    it('lets no job reach an environment or a secret without that answer', () => {
        for (const [name, job] of Object.entries(JOBS)) {
            const usesSecrets = JSON.stringify(job).includes('secrets.')
            if (!job.environment && !usesSecrets) continue
            expect([name, Boolean(job.environment)]).toEqual([name, true])
            expect(needs(name)).toContain('changes')
            expect(condition(name)).toMatch(/needs\.changes\.outputs\.environment (!= ''|== 'production')/)
        }
    })

    it('runs for branches, never for tags or pull requests', () => {
        const on = WORKFLOW.on || WORKFLOW[true]
        expect(on.push).toEqual({ branches: ['**'] })
        expect(on.pull_request).toBeUndefined()
        expect(on.pull_request_target).toBeUndefined()
    })

    it('hangs every job off `changes`, also the ones that replace the success() check', () => {
        for (const name of Object.keys(JOBS).filter(job => job !== 'changes')) {
            expect(needs(name)).toContain('changes')
            // `!cancelled()` replaces the implicit success() check, so the job must ask itself.
            if (condition(name).includes('cancelled()'))
                expect(condition(name)).toMatch(/needs\.changes\.(outputs\.\w+ (==|!=) '|result == 'success')/)
        }
    })
})

describe('the repository and its logs are public', () => {
    const JSON_SECRETS = ['GOOGLE_FUNCTIONS_ENV', 'FIREBASE_DEPLOY_SA', 'RUNNER_DEPLOY_SA']
    const secretsOf = value => [...JSON.stringify(value).matchAll(/secrets\.(\w+)/g)].map(match => match[1])

    it('starts only for a push here or by hand, never for a pull request', () => {
        expect(Object.keys(WORKFLOW.on || WORKFLOW[true]).sort()).toEqual(['push', 'workflow_dispatch'])
    })

    it('masks the values inside a JSON secret before any other step can print them', () => {
        const users = Object.keys(JOBS).filter(name => secretsOf(JOBS[name]).some(key => JSON_SECRETS.includes(key)))
        expect(users).toEqual(expect.arrayContaining([...DEPLOY_JOBS, 'update-version', 'check-firestore-indexes']))
        for (const name of users) {
            const { steps } = JOBS[name]
            const used = [...new Set(secretsOf(steps))].filter(key => JSON_SECRETS.includes(key))
            expect(steps[0].uses).toMatch(/^actions\/checkout@/)
            expect(steps[1].run).toMatch(/^node ci\/maskSecretValues\.js /)
            expect(steps[1].run.split(' ').slice(2).sort()).toEqual(used.sort())
            for (const key of used) expect(steps[1].env[key]).toBe(`\${{ secrets.${key} }}`)
            // A secret for the whole job would reach every step, the masking one included.
            expect(secretsOf(JOBS[name].env || {}).filter(key => JSON_SECRETS.includes(key))).toEqual([])
        }
    })

    it('uploads only the built web app and the deploy scope', () => {
        const uploads = Object.values(JOBS)
            .flatMap(job => job.steps)
            .filter(step => /upload-artifact/.test(step.uses || ''))
        expect(uploads.map(step => step.with.name).sort()).toEqual(['deploy-scope', 'web-build'])
        expect(uploads.map(step => step.with.path).join(' ')).not.toMatch(/env_functions|\.log|service_account/)
    })

    it('exports no variable that sounds like a secret, because the logs show variables', () => {
        const script = fs.readFileSync(path.join(REPO_ROOT, 'ci/exportRepositoryVariables.sh'), 'utf8')
        const allowed = new RegExp(script.match(/const allowed = \/(.+)\/\n/)[1])
        expect('HOSTING_URL_PROD').toMatch(allowed)
        for (const name of [...JSON_SECRETS, 'DEPLOY_MARKER_SIGNING_KEY', 'API_TOKEN', 'PATH'])
            for (const suffix of ['', '_PROD', '_DEV']) expect(name + suffix).not.toMatch(allowed)
    })

    describe('maskSecretValues', () => {
        const { secretValues } = require('../ci/maskSecretValues')

        it('finds nested values and skips public and short ones', () => {
            const raw = JSON.stringify({ A: 'secret-one', B: { C: ['secret-two'] }, D: 'true', E: 'public-id' })
            expect(secretValues(raw, new Set(['public-id'])).sort()).toEqual(['secret-one', 'secret-two'])
        })
        it('hides a key with escaped and with real line breaks, but not its frame', () => {
            const key = '-----BEGIN PRIVATE KEY-----\nAAAABBBBCCCC\nDDDDEEEEFFFF\n-----END PRIVATE KEY-----\n'
            for (const stored of [key, key.replace(/\n/g, '\\n')]) {
                const values = secretValues(JSON.stringify({ KEY: stored }))
                expect(values).toEqual(expect.arrayContaining(['AAAABBBBCCCC', 'DDDDEEEEFFFF']))
                expect(values).not.toContain('-----BEGIN PRIVATE KEY-----')
            }
        })
        it('hides only the key of a service account file', () => {
            const account = { type: 'service_account', project_id: 'my-project', private_key_id: 'abcdef123456' }
            expect(secretValues(JSON.stringify(account))).toEqual(['abcdef123456'])
        })
        it('never quotes a value it cannot parse, and hides it as a whole', () => {
            expect(secretValues('{broken-secret')).toEqual(['{broken-secret'])
        })
        it('prints masking commands only', () => {
            const result = spawnSync('node', ['ci/maskSecretValues.js', 'BLOB'], {
                cwd: REPO_ROOT,
                encoding: 'utf8',
                env: { PATH: process.env.PATH, BLOB: '{"A":"50%-secret"}', REPOSITORY_VARIABLES: '{}' },
            })
            expect(result.stdout.trim().split('\n')).toEqual([
                '::add-mask::50%25-secret',
                'maskSecretValues: 1 value(s) of BLOB are hidden in this log',
            ])
        })
    })
})

describe('deploy guards', () => {
    // A new deploy job has to be added to DEPLOY_JOBS, and then every check below applies to it.
    it('knows every job that deploys', () => {
        const deploys = Object.keys(JOBS).filter(name =>
            /firebase deploy|runFunctionsDeployment\.js|deploy\.sh/.test(commands(name).join('\n'))
        )
        expect(deploys.sort()).toEqual([...DEPLOY_JOBS].sort())
    })

    it('never lets a failing job or step pass', () => {
        expect(SOURCE).not.toContain('continue-on-error')
        expect(SOURCE).not.toContain('--passWithNoTests')
    })

    it.each(DEPLOY_JOBS)('%s serializes without cancelling a running or a waiting deploy', name => {
        expect(JOBS[name].concurrency['cancel-in-progress']).toBe(false)
        expect(JOBS[name].concurrency.queue).toBe('max')
    })

    it.each(DEPLOY_JOBS)('%s checks for a newer commit directly before it deploys', name => {
        const deploy = stepIndex(name, /firebase deploy|runFunctionsDeployment\.js|bash deploy\.sh/)
        const guard = JOBS[name].steps[deploy - 1]
        expect(deploy).toBeGreaterThan(0)
        expect(guard.run).toContain('ci/githubStep.sh sh ci/assertNewestCommit.sh')
        expect(JOBS[name].steps[deploy].if).toContain(`steps.${guard.id}.outputs.proceed == 'true'`)
    })

    it.each([
        ['deploy-functions', 'functions-$TARGET'],
        ['deploy-web', 'web-production'],
        ['deploy-runner', 'runner-production'],
        ['deploy-firestore-rules', 'firestore-rules-production'],
    ])('%s asks the marker first and records it after the deploy', (name, target) => {
        const script = commands(name).join('\n')
        const asked = Math.max(
            script.indexOf(`deployScope.sh require ${target}`),
            script.indexOf(`deployScope.sh functions-plan "${target}"`)
        )
        const deployed = script.search(/firebase deploy|runFunctionsDeployment\.js|bash deploy\.sh/)
        const recorded = Math.max(
            script.lastIndexOf(`deployScope.sh record ${target}`),
            script.lastIndexOf(`ci/deployScope.sh" record "${target}"`)
        )
        expect(asked).toBeGreaterThanOrEqual(0)
        expect(deployed).toBeGreaterThan(asked)
        expect(recorded).toBeGreaterThan(deployed)
    })

    it('gives write access only to the jobs that move a marker', () => {
        expect(WORKFLOW.permissions).toEqual({ contents: 'read' })
        const writers = Object.keys(JOBS).filter(name => JOBS[name].permissions)
        expect(writers.sort()).toEqual([...DEPLOY_JOBS].sort())
    })

    it('stops superseded checks but never a run that may deploy', () => {
        expect(WORKFLOW.concurrency.group).toContain(
            "(github.ref == 'refs/heads/main' || github.ref == 'refs/heads/develop') && github.run_id"
        )
    })
})

describe('what a deploy waits for', () => {
    it.each([
        ['test-web', 'sh ci/deployScope.sh require web-production'],
        ['build-web', 'sh ci/deployScope.sh require web-production'],
        ['test-firestore-rules', 'sh ci/deployScope.sh require firestore-tests'],
        ['test-functions', 'node ci/runFunctionsTests.js $BRANCH_ARGS --check-scope'],
    ])('%s is scoped by what shipped, like the deploy it blocks', (name, question) => {
        expect(commands(name)).toContain(`sh ci/githubStep.sh ${question}`)
    })

    const waitsFor = (name, jobs) => {
        for (const job of jobs) {
            expect(needs(name)).toContain(job)
            expect(condition(name)).toContain(`needs.${job}.result == 'success'`)
        }
    }
    it('ships Functions after their tests and the web tests', () => {
        waitsFor('deploy-functions', ['deploy-scope', 'test-functions', 'test-web'])
    })
    it('ships the web app after its tests, its build and the Functions', () => {
        waitsFor('deploy-web', ['deploy-scope', 'test-web', 'build-web', 'deploy-functions'])
    })
    it('publishes the Firestore rules after the emulator suite', () => {
        waitsFor('deploy-firestore-rules', ['deploy-scope', 'test-firestore-rules', 'test-web', 'build-web'])
    })
    it('announces a version only after a web deploy that happened', () => {
        waitsFor('update-version', ['deploy-web'])
        expect(condition('update-version')).toContain("needs.deploy-web.outputs.deployed == 'true'")
    })
    it('never touches the Firestore indexes', () => {
        const rules = commands('deploy-firestore-rules').join('\n')
        expect(rules).toContain('--only firestore:rules ')
        expect(rules).not.toContain('--force')
        expect(SOURCE).not.toMatch(/firebase deploy[^\n]*firestore:indexes/)
    })
})

describe('the toolchain matches the repository', () => {
    it('pins the firebase CLI', () => {
        const install = SETUP.runs.steps.map(step => step.run || '').join('\n')
        expect(install).toContain('firebase-tools@13.29.3')
        expect(SETUP.runs.steps.find(step => /setup-node/.test(step.uses || '')).with['node-version-file']).toBe(
            '.nvmrc'
        )
    })
    it('reruns the rules suite when its toolchain changes', () => {
        const paths = fs.readFileSync(path.join(REPO_ROOT, 'ci/deploy-scope/firestore-tests.paths'), 'utf8')
        expect(paths.split('\n')).toContain('^\\.github/actions/setup/')
    })
    // A missing part would leave its suites out without any job turning red.
    it.each(['test-web', 'test-web-branch'])('runs every part that %s announces', name => {
        const { strategy, env } = JOBS[name]
        expect(strategy.matrix.part).toEqual(Array.from({ length: env.CI_NODE_TOTAL }, (_, index) => index + 1))
        expect(strategy['fail-fast']).toBe(false)
        expect(env.CI_NODE_INDEX).toBe('${{ matrix.part }}')
        expect(commands(name).join('\n')).toContain('node ci/runWebTests.js')
    })
})

describe('helper scripts', () => {
    let dir
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'github-ci-'))
    })
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

    const run = (command, env = {}) => {
        const output = path.join(dir, 'output')
        fs.writeFileSync(output, '')
        const result = spawnSync('sh', ['-c', command], {
            cwd: REPO_ROOT,
            encoding: 'utf8',
            env: { PATH: process.env.PATH, HOME: dir, GITHUB_OUTPUT: output, ...env },
        })
        return { ...result, output: fs.readFileSync(output, 'utf8').trim() }
    }

    it.each([
        [0, 0, 'proceed=true'],
        [75, 0, 'proceed=false'],
        [76, 0, 'proceed=false'],
        [1, 1, ''],
        [2, 2, ''],
    ])('githubStep turns exit %i into status %i and "%s"', (code, status, output) => {
        const result = run(`sh ci/githubStep.sh sh -c 'exit ${code}'`)
        expect(result.status).toBe(status)
        expect(result.output).toBe(output)
    })

    it('exports only the known build variables, quoted', () => {
        const value = `a'b $(echo no) "c"`
        const result = run(
            '. ci/exportRepositoryVariables.sh; printf "%s|%s" "$HOSTING_URL_PROD" "${NODE_OPTIONS:-unset}"',
            {
                REPOSITORY_VARIABLES: JSON.stringify({ HOSTING_URL_PROD: value, NODE_OPTIONS: '--require evil' }),
            }
        )
        expect(result.stdout).toBe(`${value}|unset`)
    })

    it('refuses a deployable build with a missing variable', () => {
        const result = run('sh ci/replace-envs.sh staging')
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('GOOGLE_FIREBASE_WEB_PROJECT_ID_DEV')
    })

    it.each([
        ['main', 'alldonealeph'],
        ['master', 'alldonealeph'],
        ['develop', 'alldonestaging'],
        ['ai/main', 'alldonestaging'],
    ])('a Functions deploy from %s targets %s', (branch, project) => {
        fs.copyFileSync(
            path.join(REPO_ROOT, 'functions/service_accounts/setup_functions.sh'),
            path.join(dir, 'setup.sh')
        )
        execFileSync('bash', ['setup.sh'], {
            cwd: dir,
            env: { PATH: process.env.PATH, CI_COMMIT_REF_NAME: branch },
            stdio: 'ignore',
        })
        expect(fs.readFileSync(path.join(dir, 'tmp_project_name'), 'utf8').trim()).toBe(project)
    })

    describe('changedAreas', () => {
        const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' })
        const commit = file => {
            fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
            fs.writeFileSync(path.join(dir, file), String(Math.random()))
            git('add', '-A')
            git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', file)
            return git('rev-parse', 'HEAD').trim()
        }
        const areas = env => {
            const output = path.join(dir, '.git', 'output')
            fs.writeFileSync(output, '')
            execFileSync('sh', ['ci/changedAreas.sh'], {
                cwd: dir,
                stdio: 'pipe',
                env: { PATH: process.env.PATH, HOME: dir, GITHUB_OUTPUT: output, CI_DEFAULT_BRANCH: 'main', ...env },
            })
            return fs.readFileSync(output, 'utf8').trim().split('\n')
        }
        beforeEach(() => {
            fs.mkdirSync(path.join(dir, 'ci'))
            for (const file of ['changedAreas.sh', 'ensureMergeBase.sh', 'deploy-scope'])
                fs.cpSync(path.join(REPO_ROOT, 'ci', file), path.join(dir, 'ci', file), { recursive: true })
            git('init', '-q', '-b', 'main')
        })

        it('reports only what the push changed on develop', () => {
            const before = commit('README.md')
            commit('firestore.rules')
            expect(areas({ CI_COMMIT_BRANCH: 'develop', CI_COMMIT_BEFORE_SHA: before })).toEqual(
                expect.arrayContaining(['rules=true', 'runner=false'])
            )
        })
        it('reports everything on main and when there is nothing to compare with', () => {
            commit('README.md')
            const all = ['web=true', 'rules=true', 'runner=true']
            expect(areas({ CI_COMMIT_BRANCH: 'main' })).toEqual(all)
            expect(areas({ CI_COMMIT_BRANCH: 'develop', CI_COMMIT_BEFORE_SHA: '0'.repeat(40) })).toEqual(all)
        })
    })
})
