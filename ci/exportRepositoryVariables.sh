# Export the GitHub repository variables under their own names. Source it, with
# REPOSITORY_VARIABLES set to ${{ toJSON(vars) }}:
#
#   . ci/exportRepositoryVariables.sh
#
# Only the public build configuration is exported (the names below), so a variable created in
# the repository settings cannot change PATH or NODE_OPTIONS of a job that holds secrets.
_erv_file="$(mktemp)"
node -e '
const allowed = /^(GOOGLE_FIREBASE_[A-Z_]+|GOOGLE_ANALYTICS_KEY|HOSTING_URL|CURRENT_ENVIORNMENT|MCP_BASE_URL)_(PROD|DEV)$|^(SENTRY_DSN|NOTES_COLLABORATION_SERVER)$/
const quote = value => "\u0027" + String(value).split("\u0027").join("\u0027\\\u0027\u0027") + "\u0027"
for (const [name, value] of Object.entries(JSON.parse(process.env.REPOSITORY_VARIABLES || "{}")))
    if (allowed.test(name)) console.log(`export ${name}=${quote(value)}`)
' >"$_erv_file" || {
    echo "exportRepositoryVariables: REPOSITORY_VARIABLES is not valid JSON" >&2
    exit 1
}
. "$_erv_file"
rm -f "$_erv_file"
unset _erv_file
