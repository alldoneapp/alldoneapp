#!/bin/sh
# Picks the FALLBACK native Firebase config (ios/App/App/GoogleService-Info.plist).
#
# Since 2026-12-14 the shell no longer depends on this script: both configs ship in the app
# (firebase/GoogleService-Info.{staging,production}.plist), Info.plist registers both Google
# sign-in URL schemes, and AppDelegate picks at launch the config whose sender id the web bundle
# carries (ios/App/App/FirebaseEnvironment.swift). The file written here applies only when no web
# bundle can be read. Staging is the committed default.
#
# The WEB bundle decides the backend: a local `npm run build-web-webpack` uses the root .env
# (staging); a production shell build needs the CI-built production bundle (see README).
set -e
cd "$(dirname "$0")"

ENV="$1"
case "$ENV" in
    staging | production) ;;
    *)
        echo "usage: ./set-env.sh staging|production" >&2
        exit 1
        ;;
esac

cp "firebase/GoogleService-Info.$ENV.plist" ios/App/App/GoogleService-Info.plist

echo "Fallback native Firebase config: firebase/GoogleService-Info.$ENV.plist -> ios/App/App/GoogleService-Info.plist"
echo "(the shell picks the config that matches its web bundle at launch)"
