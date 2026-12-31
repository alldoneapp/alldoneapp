#!/bin/sh
#
# Inject one environment's public web configuration into the checkout before a build.
#
#   sh ci/replace-envs.sh [production|staging]     (default: production)
#
# The CI variables are named <NAME>_PROD / <NAME>_DEV; `env_value` picks the suffix. All of
# them end up readable in the shipped bundle, so none is a secret.
#
# ALLOW_EMPTY_ENVS=1 builds without them, for a compile check that is never deployed. A
# deployable build refuses to run with one missing: an empty value compiles cleanly and ships
# an app that cannot reach its Firebase project.
set -e

TARGET_ENV="${1:-production}"
case "$TARGET_ENV" in
    production) SUFFIX="PROD" ;;
    staging) SUFFIX="DEV" ;;
    *)
        echo "usage: sh ci/replace-envs.sh [production|staging]" >&2
        exit 2
        ;;
esac

env_value() {
    eval "printf '%s' \"\${$1_${SUFFIX}:-}\""
}

if [ "${ALLOW_EMPTY_ENVS:-}" != "1" ]; then
    missing=""
    for name in GOOGLE_FIREBASE_WEB_CLIENT_ID GOOGLE_FIREBASE_WEB_API_KEY GOOGLE_FIREBASE_WEB_AUTH_DOMAIN \
        GOOGLE_FIREBASE_WEB_DATABASE_URL GOOGLE_FIREBASE_WEB_PROJECT_ID GOOGLE_FIREBASE_STORAGE_BUCKET \
        GOOGLE_FIREBASE_WEB_MESSAGING_SENDER_ID GOOGLE_FIREBASE_WEB_APP_ID HOSTING_URL \
        CURRENT_ENVIORNMENT GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET; do
        [ -n "$(env_value "$name")" ] || missing="$missing ${name}_${SUFFIX}"
    done
    [ -n "${SENTRY_DSN:-}" ] || missing="$missing SENTRY_DSN"
    [ -n "${NOTES_COLLABORATION_SERVER:-}" ] || missing="$missing NOTES_COLLABORATION_SERVER"
    if [ -n "$missing" ]; then
        echo "ERROR: these CI variables are not set for a $TARGET_ENV build:$missing" >&2
        exit 1
    fi
fi

# `sed -i` differs between GNU (CI) and BSD (macOS).
edit() {
    file="$1"
    shift
    edited="$(mktemp)"
    sed "$@" "$file" >"$edited"
    cat "$edited" >"$file"
    rm -f "$edited"
}

echo "Starting environment variable replacement ($TARGET_ENV)..."
echo "Current working directory: $(pwd)"
echo "Checking if files exist before replacement:"
ls -la utils/backends/firestore.js utils/analytics/analyticsConfig.js apis/google/apisConfig.js web/firebase-messaging-sw.js functions/MCP/config/environments.js || true

# Staging and compile checks keep analytics off, as in the source.
if [ "$TARGET_ENV" = "production" ] && [ "${ALLOW_EMPTY_ENVS:-}" != "1" ]; then
    if [ "$GOOGLE_ANALYTICS_KEY_PROD" != "G-HR3PWMHKQQ" ]; then
        echo "GOOGLE_ANALYTICS_KEY_PROD must be G-HR3PWMHKQQ"
        exit 1
    fi

    printf 'export const ANALYTICS_ENABLED = true\nexport const GOOGLE_ANALYTICS_KEY = "%s"\n' \
        "$GOOGLE_ANALYTICS_KEY_PROD" > temp_analytics_envs.txt

    edit utils/analytics/analyticsConfig.js '/\/\/ BEGIN-ANALYTICS-ENVS/,/\/\/ END-ANALYTICS-ENVS/{
        /\/\/ BEGIN-ANALYTICS-ENVS/r temp_analytics_envs.txt
        /\/\/ END-ANALYTICS-ENVS/!d
    }'
fi

# Replace environment variables in firestore.js (use const for local scope)
cat > temp_firestore_envs.txt << EOF
const GOOGLE_FIREBASE_WEB_CLIENT_ID = "$(env_value GOOGLE_FIREBASE_WEB_CLIENT_ID)"
const GOOGLE_FIREBASE_WEB_API_KEY = "$(env_value GOOGLE_FIREBASE_WEB_API_KEY)"
const GOOGLE_FIREBASE_WEB_AUTH_DOMAIN = "$(env_value GOOGLE_FIREBASE_WEB_AUTH_DOMAIN)"
const GOOGLE_FIREBASE_WEB_DATABASE_URL = "$(env_value GOOGLE_FIREBASE_WEB_DATABASE_URL)"
const GOOGLE_FIREBASE_WEB_PROJECT_ID = "$(env_value GOOGLE_FIREBASE_WEB_PROJECT_ID)"
const GOOGLE_FIREBASE_STORAGE_BUCKET = "$(env_value GOOGLE_FIREBASE_STORAGE_BUCKET)"
const GOOGLE_FIREBASE_WEB_MESSAGING_SENDER_ID = "$(env_value GOOGLE_FIREBASE_WEB_MESSAGING_SENDER_ID)"
const GOOGLE_FIREBASE_WEB_APP_ID = "$(env_value GOOGLE_FIREBASE_WEB_APP_ID)"
const SENTRY_DSN = "$SENTRY_DSN"
const HOSTING_URL = "$(env_value HOSTING_URL)"
const CURRENT_ENVIORNMENT = "$(env_value CURRENT_ENVIORNMENT)"
const NOTES_COLLABORATION_SERVER = "$NOTES_COLLABORATION_SERVER"
const GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET = "$(env_value GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET)"
EOF

echo "Before replacement - checking firestore.js:"
grep -A 5 -B 5 "BEGIN-ENVS" utils/backends/firestore.js || true
# Replace everything between // BEGIN-ENVS and // END-ENVS with our constants
edit utils/backends/firestore.js '/\/\/ BEGIN-ENVS/,/\/\/ END-ENVS/{
    /\/\/ BEGIN-ENVS/r temp_firestore_envs.txt
    /\/\/ END-ENVS/!d
}'
echo "After replacement - checking firestore.js:"
grep -A 10 -B 5 "NOTES_COLLABORATION_SERVER" utils/backends/firestore.js || true
echo "Checking if getNotesCollaborationServerData function still exists:"
grep -A 3 -B 1 "getNotesCollaborationServerData" utils/backends/firestore.js || true

# Replace environment variables in apisConfig.js (use const for local scope)
cat > temp_apis_envs.txt << EOF
const GOOGLE_FIREBASE_WEB_CLIENT_ID = "$(env_value GOOGLE_FIREBASE_WEB_CLIENT_ID)"
const GOOGLE_FIREBASE_WEB_API_KEY = "$(env_value GOOGLE_FIREBASE_WEB_API_KEY)"
EOF

# Replace everything between // BEGIN-ENVS and // END-ENVS with our constants
edit apis/google/apisConfig.js '/\/\/ BEGIN-ENVS/,/\/\/ END-ENVS/{
    /\/\/ BEGIN-ENVS/r temp_apis_envs.txt
    /\/\/ END-ENVS/!d
}'

sh "$(dirname "$0")/replaceMcpEnvs.sh" "$TARGET_ENV"

# Replace placeholders in firebase-messaging-sw.js
edit web/firebase-messaging-sw.js "s|__FIREBASE_API_KEY__|$(env_value GOOGLE_FIREBASE_WEB_API_KEY)|g"
edit web/firebase-messaging-sw.js "s|__FIREBASE_AUTH_DOMAIN__|$(env_value GOOGLE_FIREBASE_WEB_AUTH_DOMAIN)|g"
edit web/firebase-messaging-sw.js "s|__FIREBASE_DATABASE_URL__|$(env_value GOOGLE_FIREBASE_WEB_DATABASE_URL)|g"
edit web/firebase-messaging-sw.js "s|__FIREBASE_PROJECT_ID__|$(env_value GOOGLE_FIREBASE_WEB_PROJECT_ID)|g"
edit web/firebase-messaging-sw.js "s|__FIREBASE_STORAGE_BUCKET__|$(env_value GOOGLE_FIREBASE_STORAGE_BUCKET)|g"
edit web/firebase-messaging-sw.js "s|__FIREBASE_MESSAGING_SENDER_ID__|$(env_value GOOGLE_FIREBASE_WEB_MESSAGING_SENDER_ID)|g"
edit web/firebase-messaging-sw.js "s|__FIREBASE_APP_ID__|$(env_value GOOGLE_FIREBASE_WEB_APP_ID)|g"

echo "Checking final replacement result:"
echo "NOTES_COLLABORATION_SERVER value should be: $NOTES_COLLABORATION_SERVER"
grep -n "NOTES_COLLABORATION_SERVER" utils/backends/firestore.js || true

echo "Checking MCP config replacement:"
grep -n "GOOGLE_FIREBASE_WEB_API_KEY" functions/MCP/config/environments.js || true

# Clean up temporary files
rm -f temp_firestore_envs.txt temp_analytics_envs.txt temp_apis_envs.txt

echo "Environment variable replacement completed"
