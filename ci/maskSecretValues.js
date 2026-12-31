#!/usr/bin/env node
/*
 * Hide the single values inside a JSON secret from the job log.
 *
 *   node ci/maskSecretValues.js <ENV_NAME> [<ENV_NAME>...]
 *
 * The repository is public and so are its logs. GitHub hides a secret only where the complete
 * value is printed; a key taken out of the functions env blob or a service account file would
 * appear in clear text. `::add-mask::` registers each of them on its own, for the rest of the
 * job. The runner consumes these lines, so they do not show the values themselves.
 *
 * Values that are public anyway (the repository variables) stay readable, and so do short ones:
 * masking "true" would garble every log line. In a service account file only the key is secret.
 */
const MIN_LENGTH = 8

function secretValues(raw, publicValues = new Set()) {
    let parsed
    try {
        parsed = JSON.parse(raw)
    } catch {
        // Never echo the parser message: it quotes the input. The deploy checks the format.
        parsed = raw
    }
    const values = new Set()
    const add = value => {
        // Keys are stored with escaped line breaks but may be printed with real ones, and the
        // log is masked line by line.
        for (const line of [value, ...value.split(/\\n|\r?\n/)]) {
            const text = line.trim()
            if (text.length >= MIN_LENGTH && !/^-----[A-Z ]+-----$/.test(text) && !publicValues.has(text))
                values.add(text)
        }
    }
    const visit = value => {
        if (typeof value === 'string') add(value)
        else if (value && typeof value === 'object') Object.values(value).forEach(visit)
    }
    if (parsed && parsed.type === 'service_account') visit([parsed.private_key, parsed.private_key_id])
    else visit(parsed)
    return [...values]
}

// The runner's own escaping for command data.
const escapeData = value => value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')

if (require.main === module) {
    const publicValues = new Set(Object.values(JSON.parse(process.env.REPOSITORY_VARIABLES || '{}')))
    for (const name of process.argv.slice(2)) {
        const values = secretValues(process.env[name] || '', publicValues)
        for (const value of values) console.log(`::add-mask::${escapeData(value)}`)
        console.log(`maskSecretValues: ${values.length} value(s) of ${name} are hidden in this log`)
    }
}

module.exports = { secretValues }
