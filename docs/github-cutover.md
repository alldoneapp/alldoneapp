# Moving from GitLab to GitHub

One-time plan. Delete this file, `ci/transferVariablesToGithub.js`, `ci/github-push.sh`,
`.gitlab-ci.yml`, the `ci/Dockerfile_*` images and the `Ci*` tests that read `.gitlab-ci.yml` once
GitHub has deployed for a few weeks.

**One repository remains: `alldoneapp/alldoneapp`, public.** It is a mirror today and becomes the
place of work. `gitlab.com/alldonegmbh/alldone` and the private `github.com/kwkrass/alldone` are
archived. Both hold the history before 2025-08-28, which was withheld on purpose. **Never make
them public, and never push a branch from one of their checkouts to the public repository**: a
branch takes its whole history along. Work crosses over as a patch file only.

The pipeline is `.github/workflows/ci.yml`. Until `DEPLOYS_ENABLED` is `true` it only checks.
**GitLab and GitHub must never deploy at the same time**: a Functions deploy removes every
function its commit does not know.

## Good to know

- The public repository has the same files as GitLab, but its own commits: the mirror replayed them.
  The two share no history, so branches cannot be merged across.
- Its history was scanned on 2026-12-31 (5,255 commits, against the real CI variables and local
  keys, and for common key formats): no secret in it. The recent GitLab job logs print only values
  that are in the shipped web app.
- Everything there is public the moment it is pushed: unfinished branches, pull request texts, job
  logs and artifacts. Prepare a security fix in a private fork of a GitHub security advisory; no
  checks run there, so test it locally.

## Before the day

- **An owner login.** `alldoneapp` is a personal account, and only that account can create
  environments and rulesets. Sign in once with `gh auth login`, then `gh auth switch`. Add the
  accounts that work on the code as collaborators.
- The branch with the workflow stays unmerged in GitLab. Its mirror job pushes `master` to
  GitHub, and a token without the `workflow` permission may not push workflow files.
- Merge or close open merge requests. They do not move.

## The day

1. **Stop GitLab.** Wait until the last `master` pipeline is through, `mirror:github` included.
   Then turn CI/CD off (Settings > General > Visibility) and **revoke the mirror's GitHub token**
   (`GITHUB_TOKEN_ALLDONEAPP`): the mirror force-pushes when it is unsure, and that would
   overwrite the new home. Both commands must print the same id:

    ```bash
    git fetch origin master && git rev-parse "origin/master^{tree}"
    git fetch https://github.com/alldoneapp/alldoneapp.git master && git rev-parse "FETCH_HEAD^{tree}"
    ```

2. **Rename the branch** on GitHub: `master` to `main` (Settings > General > Default branch).
   Create `develop` from it.
3. **Protect `main` and `develop`** with a ruleset: no force push, no deletion. This is required,
   not cosmetic: a deploy marker is only recorded on a protected branch. Leave the tags
   `deployed/*` unprotected, the pipeline moves them.
4. **Create the environments** `production` (deployment branch `main` only) and `staging`
   (`develop` only). The branch restriction is what keeps feature branches away from the secrets.
5. **Turn on the public repository's safety nets** (Settings > Advanced Security): secret scanning,
   push protection and private vulnerability reporting.
6. **Copy variables and secrets.** Look at the list first, then run it with `--apply`:
   `node ci/transferVariablesToGithub.js`
   GitLab answers `403` to this while CI/CD is off (step 1). First set the CI/CD configuration
   file (Settings > CI/CD > General pipelines) to a path that does not exist, such as
   `.gitlab-ci-off.yml`, so that no push can start a pipeline. Then turn CI/CD on, copy, and turn
   it off again.
7. **Bring the pipeline over** as a patch. The files are the same on both sides, so it applies as
   it is once `master` is merged into the branch. In the old checkout:

    ```bash
    git diff --binary origin/master ai/github-actions-main > ~/github-pipeline.patch
    ```

    In a fresh clone of the public repository:

    ```bash
    git switch -c github-pipeline origin/main
    git apply --index ~/github-pipeline.patch
    git commit -m "ci: move to GitHub Actions with main as production branch"
    git push -u origin github-pipeline
    ```

    Merge it into `main` by pull request. The run checks and builds, and deploys nothing.

8. **Staging first.** Set the repository variable `DEPLOYS_ENABLED` to `true`, then fast-forward
   `develop` to `main` and push it; before that, `develop` has no workflow file. Look at
   https://alldonestaging.web.app. From here on, every push to `main` deploys production.
9. **Production.** Start the CI workflow on `main` by hand. The first run ships everything once,
   because GitHub has no deploy markers yet; expect a full Functions deploy.
10. **Reconnect the tools**: the repository in the Alldone project (base branch `main`), its GitHub
    access for VM runs, and every checkout. Clone again, do not change the
    remote of an old checkout (see the top), and copy `.env`, `envs/` and `functions/service_accounts/*.json` over. An
    unfinished branch moves as a patch, like the pipeline in step 7.
11. **Archive** `kwkrass/alldone` and the GitLab project. Archived repositories stay readable.

## Going back

Set `DEPLOYS_ENABLED` to `false` and wait for running deploys. Then put the current files on
GitLab's `master` as one commit, and turn CI/CD on again there:

```bash
git fetch https://github.com/alldoneapp/alldoneapp.git main
git push origin "$(git commit-tree 'FETCH_HEAD^{tree}' -p origin/master -m 'Take over the state from GitHub')":refs/heads/master
```

Run this in an old checkout, where `origin` is GitLab. The mirror job then fails for lack of its
token, as it should; nothing waits for it.

## Left for later

- Rotate the copied keys once GitLab is switched off for good.
- Contributions from outside: checks do not run for a pull request from a fork. Whoever reviews it
  pushes its branch here after reading it. A `pull_request` trigger for forks is possible, because
  such runs get no secrets.
