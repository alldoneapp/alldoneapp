#!/bin/sh
#
# Run a guard as a GitHub Actions step and publish its answer as the output `proceed`.
#
#   sh ci/githubStep.sh <command> [args...]
#
# The deploy guards answer with an exit code (see ci/deployScope.sh and ci/assertNewestCommit.sh):
#
#   0    go on                                   -> proceed=true
#   75   superseded by a newer commit            -> proceed=false, shown as a warning
#   76   this target already runs this content   -> proceed=false, shown as a notice
#
# GitLab reads 75 through `allow_failure: exit_codes`. GitHub has no such setting: a step either
# passes or fails, so the later steps of the job check `steps.<id>.outputs.proceed` instead. Any
# other status is a real failure and fails the step.

set -eu

: "${GITHUB_OUTPUT:?ci/githubStep.sh only runs inside GitHub Actions}"
[ "$#" -gt 0 ] || {
    echo "usage: sh ci/githubStep.sh <command> [args...]" >&2
    exit 2
}

status=0
"$@" || status=$?

case "$status" in
    0) echo "proceed=true" >>"$GITHUB_OUTPUT" ;;
    75)
        echo "proceed=false" >>"$GITHUB_OUTPUT"
        echo "::warning title=Superseded::A newer commit is on the branch; its run deploys this change."
        ;;
    76)
        echo "proceed=false" >>"$GITHUB_OUTPUT"
        echo "::notice title=Nothing to do::Nothing changed for this target since its last deploy."
        ;;
    *) exit "$status" ;;
esac
