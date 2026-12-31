#!/bin/sh
#
# Inject the public Firebase configuration into functions/MCP/config/environments.js.
#
#   sh ci/replaceMcpEnvs.sh production|staging
#
# The web build (through ci/replace-envs.sh), the Functions deploy and the VM runner image
# all ship this file, so they share one replacement.
set -e

case "${1:-}" in
    production) SUFFIX="PROD" ;;
    staging) SUFFIX="DEV" ;;
    *)
        echo "usage: sh ci/replaceMcpEnvs.sh production|staging" >&2
        exit 2
        ;;
esac

env_value() {
    eval "printf '%s' \"\${$1_${SUFFIX}:-}\""
}

if [ "${ALLOW_EMPTY_ENVS:-}" != "1" ] && [ -z "$(env_value GOOGLE_FIREBASE_WEB_PROJECT_ID)" ]; then
    echo "ERROR: GOOGLE_FIREBASE_WEB_PROJECT_ID_${SUFFIX} is not set." >&2
    exit 1
fi

target="$(dirname "$0")/../functions/MCP/config/environments.js"
values="$(mktemp)"
cat >"$values" <<EOF
const GOOGLE_FIREBASE_WEB_API_KEY = "$(env_value GOOGLE_FIREBASE_WEB_API_KEY)"
const GOOGLE_FIREBASE_WEB_AUTH_DOMAIN = "$(env_value GOOGLE_FIREBASE_WEB_AUTH_DOMAIN)"
const GOOGLE_FIREBASE_WEB_PROJECT_ID = "$(env_value GOOGLE_FIREBASE_WEB_PROJECT_ID)"
const GOOGLE_FIREBASE_STORAGE_BUCKET = "$(env_value GOOGLE_FIREBASE_STORAGE_BUCKET)"
const GOOGLE_FIREBASE_WEB_MESSAGING_SENDER_ID = "$(env_value GOOGLE_FIREBASE_WEB_MESSAGING_SENDER_ID)"
const GOOGLE_FIREBASE_WEB_APP_ID = "$(env_value GOOGLE_FIREBASE_WEB_APP_ID)"
const GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET = "$(env_value GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET)"
const MCP_BASE_URL = "$(env_value MCP_BASE_URL)"
EOF

# Through a copy, because `sed -i` differs between GNU (CI) and BSD (macOS).
edited="$(mktemp)"
sed '/\/\/ BEGIN-ENVS/,/\/\/ END-ENVS/{
    /\/\/ BEGIN-ENVS/r '"$values"'
    /\/\/ END-ENVS/!d
}' "$target" >"$edited"
cat "$edited" >"$target"
rm -f "$values" "$edited"
grep -q 'const GOOGLE_FIREBASE_WEB_PROJECT_ID = "' "$target" || {
    echo "ERROR: the BEGIN-ENVS block of $target was not replaced." >&2
    exit 1
}
echo "Injected the $1 configuration into functions/MCP/config/environments.js."
