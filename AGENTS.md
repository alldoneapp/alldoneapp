# Repository Guidelines

## Project Structure & Module Organization

`App.js` bootstraps the React Native client, delegating screens and shared UI to `components/`, `redux/`, `utils/`, and `Themes/`. Assets (fonts, styles, media) live in `assets/`, while Expo web entry points are in `web/` and `public/`. Firebase Cloud Functions and tooling sit inside `functions/` and `firebase_tool/`, and Jest suites mirror source folders under `__tests__/` for quick cross-referencing.

## Build, Test, and Development Commands

Use the repo-wide Node.js 22 runtime from `.nvmrc` with npm 10. Install dependencies with `nvm use && npm ci`. Start the webpack development server with `npm run dev` and create the production web bundle with `npm run build-web-webpack`. The React Native/Expo-era scripts still present in `package.json` (`start`, `web`, `android`, `ios`, `build-web`, and `start-clean`) are retired and should not be used. Apply repository formatting before commits through `npm run format-code`.

Use Node 22.23.5 or newer within Node 22, including `cloudflare/email-worker/`. For additional repo-specific development guidance, refer to `CLAUDE.md`.

## Coding Style & Naming Conventions

Prettier governs formatting (4-space indent, single quotes, trailing commas). React components and screens use PascalCase (`ProjectDetailedView.js`); hooks, helpers, and Redux modules stay camelCase (`useComments.js`, `taskActions.js`). Keep mocks and fixtures alongside their feature directories. Husky executes `pretty-quick --staged`, so ensure staged files already match Prettier output to avoid failing hooks.

## Testing Guidelines

Tests run on Jest with the React Native preset and JSDOM environment. Place suites in `__tests__/Feature/Component.test.js` or embed `.test.js` beside leaf modules when appropriate. Maintain or raise the global 10% coverage thresholds defined in `package.json`, prioritizing meaningful coverage on touched code. Execute `npm test` for the default watch run, regenerate snapshots via `npm run update-snapshots`, and capture reports with `npm run coverage` before large merges.

## Commit & Pull Request Guidelines

Commit summaries follow the repository convention of short, sentence-case statements (`Adjust workflow tool layout`). Keep logical changes isolated and include follow-up details in the body when necessary. Pull requests should describe intent, link related issues, and show UI changes with screenshots or GIFs. Note any environment variable updates or migration steps explicitly, and list the commands or devices used during verification.

## Environment & Secrets

Respect the versions pinned by `.nvmrc` and the package engines (Node 22 and npm 10), plus firebase-tools 13.29.3. Expo CLI is no longer part of the supported toolchain. Environment data resides in `.env`, `envs/`, and `env_functions*.json`; never commit real keys. Request Algolia, Firebase, and Sentry credentials from maintainers, store them using the existing naming scheme, and update the GitHub environments `staging` and `production` in tandem.

When granting a GCP IAM role for something a Cloud Function does (Cloud Tasks, Pub/Sub, etc.), grant it to the **`firebase-adminsdk-*@<project>` service account**, not the compute/runtime SA — `functions/firebaseConfig.js` initializes admin with an explicit cert credential, so all firebase-admin GCP calls run as the Admin SDK SA. See `docs/claude/functions-runtime.md` (IAM) and `docs/claude/vm.md` for the full story.
