#!/bin/sh
#
# Say which parts of the repository a push changed, as GitHub Actions outputs.
#
#   sh ci/changedAreas.sh      writes web=, rules= and runner= (true|false) to $GITHUB_OUTPUT
#
#   main             always everything. What production still needs is decided against the
#                    deploy markers (ci/deployScope.sh), not against this push.
#   develop          the range of this push.
#   other branches   the complete branch, compared with its fork point.
#
# The path lists are the ones the deploy markers use. Whatever cannot be compared counts as
# changed: a redundant job is cheap, a missing one hides a broken change.

set -eu

: "${GITHUB_OUTPUT:?ci/changedAreas.sh only runs inside GitHub Actions}"
cd "$(dirname "$0")/.."

everything() {
    echo "changed areas: all ($1)"
    for area in web rules runner; do echo "${area}=true" >>"$GITHUB_OUTPUT"; done
    exit 0
}

branch="${CI_COMMIT_BRANCH:-}"
default="${CI_DEFAULT_BRANCH:-main}"

if [ "$branch" = "main" ] || [ "$branch" = "$default" ]; then
    everything "default branch"
elif [ "$branch" = "develop" ]; then
    base="${CI_COMMIT_BEFORE_SHA:-}"
    case "$base" in
        '' | 0000000000000000000000000000000000000000) everything "no previous commit" ;;
    esac
    git cat-file -e "${base}^{commit}" 2>/dev/null ||
        git fetch --quiet --no-tags --depth=1 origin "$base" 2>/dev/null ||
        everything "the previous commit is not available"
else
    sh ci/ensureMergeBase.sh "$default" || everything "no comparison with $default"
    base="$(git merge-base "origin/$default" HEAD)"
fi

changed="$(mktemp)"
git diff --name-only --no-renames "$base" HEAD >"$changed" || everything "the diff failed"
echo "changed areas: $(wc -l <"$changed" | tr -d ' ') file(s) since $base"

area() {
    patterns="$(mktemp)"
    # A blank line in a grep pattern file matches every path.
    sed -e 's/#.*//' -e 's/[[:space:]]*$//' -e '/^$/d' "ci/deploy-scope/$2.paths" >"$patterns"
    if grep -q -E -f "$patterns" "$changed"; then result=true; else result=false; fi
    rm -f "$patterns"
    echo "  $1: $result"
    echo "$1=$result" >>"$GITHUB_OUTPUT"
}

area web web-production
area rules firestore-tests
area runner runner-production
rm -f "$changed"
