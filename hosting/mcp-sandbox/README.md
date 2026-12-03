# MCP Apps sandbox proxy

The static site that MCP Apps views (Judy and every other server's `ui://` view) run in, on an
origin that is never the app's (MCP Apps SEP-1865, "Sandbox proxy"; AT-3209). The app frames
`index.html`; `proxy.js` takes the view's HTML from the app, renders it in a nested frame under the
view's own CSP and relays JSON-RPC between the two. It holds no code of the app and no token: every
server call still goes from the app through `mcpAppSecondGen`. Design and rules:
`docs/claude/assistant-models-and-tools.md` (MCP Apps) and `docs/claude/security.md`.

The app uses it only when `MCP_SANDBOX_SETTINGS[project].enabled` is true
(`components/ChatsView/ChatDV/EditorView/mcpAppSandbox.js`). Until then production and staging keep
the app's own `srcdoc` frame. Never connect a domain under alldone.app to this site: a subdomain of
the app could set cookies for it. Never add these files or headers to the root `firebase.json`.

`firebase.json` has two targets with the same files and headers; they differ only in
`frame-ancestors` (who may frame the proxy):

| Target                | Site                         | Project          | Framed by                                                                                                                                                        |
| --------------------- | ---------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mcp-sandbox`         | `alldone-mcp-sandbox`        | `alldonealeph`   | `https://my.alldone.app`, `https://anna.alldone.app`, `https://alldonealeph.web.app`, `https://alldonealeph.firebaseapp.com`                                     |
| `mcp-sandbox-staging` | `alldonestaging-mcp-sandbox` | `alldonestaging` | `https://alldonestaging.web.app`, `https://alldonestaging.firebaseapp.com`, `https://mystaging.alldone.app`, `https://localhost:19006`, `http://localhost:19006` |

The custom domains are those the app's hosting sites serve (Firebase Hosting API, 3 Dec 2026). The
local app runs as `alldonestaging` (`.env`), so since staging uses the proxy (3 Dec 2026) local MCP
views do too: over HTTPS (`npm run dev`) and over plain HTTP (the in-app browser's launch config),
hence both localhost entries. The proxy holds no token and no app code, so a local parent gains
nothing it could not build itself.

The same list is `appOrigins` in `MCP_SANDBOX_SETTINGS` (`mcpAppSandbox.test.js` fails when they
differ). The app uses the proxy only on those origins; anywhere else the view keeps the app's own
srcdoc frame instead of a frame the site would refuse. That is where the iOS shell stays
(`capacitor://localhost`): WKWebView with a `capacitor://` parent in `frame-ancestors` has not been
tried. A new app domain goes into both lists, then this site is deployed again.

**State (3 Dec 2026):** both sites exist and serve the proxy; the app uses it on staging and on
production.

## Shared origin: one Firebase Hosting site per project (can be done now)

Every server's views run on `https://alldone-mcp-sandbox.web.app`, each in its own opaque origin (no
storage, nothing shared between servers). `web.app` is on the Public Suffix List, so the site is a
site of its own, apart from the app and from every other web.app site. No custom domain and no DNS
records are needed.

1. Create the sites (site ids are global; if one is taken, pick another and change it in
   `.firebaserc` here and in `MCP_SANDBOX_SETTINGS`; `mcpAppSandbox.test.js` checks they agree):

    ```
    firebase hosting:sites:create alldonestaging-mcp-sandbox --project alldonestaging
    firebase hosting:sites:create alldone-mcp-sandbox --project alldonealeph
    ```

2. Bind the targets. `.firebaserc` in this folder already holds the result; these commands
   reproduce it (firebase-tools reads `.firebaserc` next to the `firebase.json` it uses, so run them
   here):

    ```
    cd hosting/mcp-sandbox
    firebase target:apply hosting mcp-sandbox-staging alldonestaging-mcp-sandbox --project alldonestaging
    firebase target:apply hosting mcp-sandbox alldone-mcp-sandbox --project alldonealeph
    ```

3. Deploy by hand (not part of CI; the files rarely change):

    ```
    cd hosting/mcp-sandbox
    firebase deploy --only hosting:mcp-sandbox-staging --project alldonestaging
    firebase deploy --only hosting:mcp-sandbox --project alldonealeph
    ```

4. Check the headers: `curl -sI https://alldone-mcp-sandbox.web.app/` must show the
   `Content-Security-Policy` with `frame-ancestors https://my.alldone.app …` and no
   `X-Frame-Options`.

5. Try it on staging in one browser before switching it on for everybody: in the staging app's
   console `localStorage['alldone.mcpSandbox'] = JSON.stringify({ enabled: true })`, reload, open a
   Judy view. Its frame must load from `alldonestaging-mcp-sandbox.web.app`. Production ignores this
   override.

6. Switch it on: `enabled: true` for `alldonestaging` in `MCP_SANDBOX_SETTINGS`, then for
   `alldonealeph`, through the normal pipeline. The site must serve before the change reaches the
   app.

## Per-server origins (needs a domain and a wildcard host; not possible on Firebase Hosting)

Each server's views run on `https://{hash}.<sandbox domain>`, `{hash}` being the first 32 hex
characters of the SHA-256 of the server URL's origin (`mcpSandboxOriginHash` in
`functions/MCP/mcpAppViews.js`; `https://alldone.team/mcp` → hash of `https://alldone.team`). The view
then keeps storage of its own, apart from every other server, and has a stable origin a server can
allowlist (OAuth callbacks, CORS); a server's `_meta.ui.domain` is honoured only when it names exactly
its own host. Firebase Hosting has no wildcard custom domains, so this needs:

1. A registrable domain used for nothing else (not a subdomain of alldone.app or of any domain
   that serves anything else), e.g. `<sandbox domain>`.
2. Its listing in the private section of the Public Suffix List (a pull request to
   github.com/publicsuffix/list with a `_psl` TXT record on the domain; it takes weeks). Without it
   all `{hash}` hosts are one site: views of different servers could share cookies through
   `Domain=<sandbox domain>` and share a renderer process. Do not switch per-server mode on before
   the listing has reached the browsers.
3. A wildcard host serving the same three files with the same headers as the `mcp-sandbox` target,
   for example a Cloudflare zone for the domain with a Worker with static assets (this `public`
   folder plus a `_headers` file carrying the headers from `firebase.json`), the route
   `*.<sandbox domain>/*`, and a proxied wildcard DNS record `*` (Cloudflare's universal certificate
   covers `*.<sandbox domain>`). A Google Cloud HTTPS load balancer with a backend bucket, a
   Certificate Manager wildcard certificate (DNS authorization) and an `A *` record to its address
   works too.
4. `perServerOrigin: 'https://{hash}.<sandbox domain>'` in `MCP_SANDBOX_SETTINGS.alldonealeph` (and a
   staging domain for `alldonestaging`).

The proxy grants a view its own origin (`allow-same-origin` on the nested frame) only on a host that
starts with a 32-hex label, so the shared site above can never hand one out.

## Tests

`components/ChatsView/ChatDV/EditorView/mcpAppSandbox.test.js` (CSP parity with the app,
sandbox flags, relay rules, headers) and `browser-tests/mcp-sandbox/run.js` (real Chromium: the view
runs on the sandbox origin, cannot reach the app's or another server's storage, foreign messages are
ignored, `frame-ancestors` holds).
