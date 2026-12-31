#!/usr/bin/env node
/*
 * Copy the CI variables the GitHub workflow reads from GitLab to GitHub. Used once, at the
 * cutover (docs/github-cutover.md); delete it with the rest of the GitLab pipeline.
 *
 *   node ci/transferVariablesToGithub.js            show what would be copied, by name
 *   node ci/transferVariablesToGithub.js --apply    copy it
 *
 * Needs `glab` and `gh` signed in, `gh` with an account that administers the repository. Values
 * go from one process to the other through stdin and are never printed or written to disk.
 * Secrets live in the GitHub environments `production` and `staging`, which must exist first,
 * with their branch restriction.
 *
 * The repository is public, and its logs show the repository variables. VARIABLES may only list
 * what the shipped web app shows anyway.
 */
const { execFileSync } = require('child_process')

const GITLAB_PROJECT = 'alldonegmbh%2Falldone'
const GITHUB_REPO = 'alldoneapp/alldoneapp'

const PER_ENVIRONMENT = [
    'GOOGLE_FIREBASE_WEB_CLIENT_ID',
    'GOOGLE_FIREBASE_WEB_API_KEY',
    'GOOGLE_FIREBASE_WEB_AUTH_DOMAIN',
    'GOOGLE_FIREBASE_WEB_DATABASE_URL',
    'GOOGLE_FIREBASE_WEB_PROJECT_ID',
    'GOOGLE_FIREBASE_STORAGE_BUCKET',
    'GOOGLE_FIREBASE_WEB_MESSAGING_SENDER_ID',
    'GOOGLE_FIREBASE_WEB_APP_ID',
    'GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET',
    'HOSTING_URL',
    'CURRENT_ENVIORNMENT',
    'NEW_APP_VERSION_FUNCTION',
]

// Readable in the shipped web app, or a plain address: repository variables.
const VARIABLES = {
    ...Object.fromEntries(
        PER_ENVIRONMENT.flatMap(name => ['PROD', 'DEV'].map(suffix => [`${name}_${suffix}`, `${name}_${suffix}`]))
    ),
    GOOGLE_ANALYTICS_KEY_PROD: 'GOOGLE_ANALYTICS_KEY_PROD',
    SENTRY_DSN: 'SENTRY_DSN',
    NOTES_COLLABORATION_SERVER: 'NOTES_COLLABORATION_SERVER',
}

// GitHub name -> GitLab name, per GitHub environment.
const SECRETS = {
    production: {
        FIREBASE_DEPLOY_SA: 'FIREBASE_DEPLOY_SA_PROD',
        RUNNER_DEPLOY_SA: 'GOOGLE_SERVICE_ACCOUNT_MASTER',
        GOOGLE_FUNCTIONS_ENV: 'GOOGLE_FUNCTIONS_ENV_PROD',
        DEPLOY_MARKER_SIGNING_KEY: 'DEPLOY_MARKER_SIGNING_KEY',
    },
    staging: {
        FIREBASE_DEPLOY_SA: 'FIREBASE_DEPLOY_SA_STAGING',
        RUNNER_DEPLOY_SA: 'GOOGLE_SERVICE_ACCOUNT_DEVELOP',
        GOOGLE_FUNCTIONS_ENV: 'GOOGLE_FUNCTIONS_ENV_DEV',
    },
}

// JSON goes over on one line. GitHub also hides every single line of a secret, and a formatted
// key file has the line `{`: from then on each brace in the log would read `***`.
function oneLine(value) {
    try {
        return JSON.stringify(JSON.parse(value))
    } catch {
        return value
    }
}

function readGitlab() {
    const values = new Map()
    for (let page = 1; ; page++) {
        const batch = JSON.parse(
            execFileSync('glab', ['api', `projects/${GITLAB_PROJECT}/variables?per_page=100&page=${page}`], {
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'inherit'],
            })
        )
        for (const { key, value } of batch) values.set(key, value)
        if (batch.length < 100) return values
    }
}

function main() {
    const apply = process.argv.includes('--apply')
    const gitlab = readGitlab()
    const copies = [
        ...Object.entries(VARIABLES).map(([name, source]) => ({ name, source, args: ['variable', 'set', name] })),
        ...Object.entries(SECRETS).flatMap(([environment, names]) =>
            Object.entries(names).map(([name, source]) => ({
                name: `${environment}/${name}`,
                source,
                args: ['secret', 'set', name, '--env', environment],
            }))
        ),
    ]
    const missing = copies.filter(({ source }) => !gitlab.get(source))
    if (missing.length) {
        console.error(`Missing or empty in GitLab: ${missing.map(({ source }) => source).join(', ')}`)
        process.exitCode = 1
        return
    }
    for (const { name, source, args } of copies) {
        console.log(`${apply ? 'copy' : 'would copy'} ${args[0].padEnd(8)} ${source} -> ${name}`)
        if (apply)
            execFileSync('gh', [...args, '--repo', GITHUB_REPO], {
                input: args[0] === 'secret' ? oneLine(gitlab.get(source)) : gitlab.get(source),
                stdio: ['pipe', 'ignore', 'inherit'],
            })
    }
    if (!apply) console.log(`\n${copies.length} values. Nothing was changed; run again with --apply to copy them.`)
}

if (require.main === module) main()

module.exports = { VARIABLES, SECRETS, oneLine }
