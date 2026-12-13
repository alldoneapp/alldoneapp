/**
 * App service worker (OFFLINE_SUPPORT_PLAN.md Stage 2). Compiled by workbox's
 * InjectManifest in webpack.config.js (production builds only — dev copies the
 * no-op service-worker.dev.js instead) and emitted as /service-worker.js, the
 * same URL the pre-workbox SW used, so existing registrations pick it up as a
 * normal SW update.
 *
 * What changed vs. the old web/service-worker.js (v1.9):
 * - The old SW deleted EVERY cache on activate and never wrote one, so its
 *   fetch fallback (`catch(() => caches.match(request))`) could not ever hit —
 *   offline was a guaranteed blank page. This SW precaches the app shell
 *   (hashed JS/CSS chunks, index.html, fonts, manifest/icons) and lets workbox
 *   clean up only *outdated* precache entries on update.
 * - Cross-origin API traffic (Firestore, googleapis, giphy, …) needed an
 *   explicit exclusion list before, because the old SW intercepted everything.
 *   Workbox only intercepts registered routes, and none below match
 *   cross-origin requests — the SDKs own their transports untouched.
 */
import { clientsClaim } from 'workbox-core'
import { precacheAndRoute, cleanupOutdatedCaches, matchPrecache } from 'workbox-precaching'
import { registerRoute, NavigationRoute } from 'workbox-routing'
import { NetworkFirst, CacheFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'

// A new version WAITS while a page of the previous one is open (2026-12-13). It used to
// take over at once, which made "serve the shell from the precache" impossible: the
// running page would lose the precached chunks it still loads lazily. Now:
// - With no page open (the phone discarded it, all tabs closed) the browser activates
//   the waiting worker on its own, so the next cold start boots the new release
//   instantly from the precache.
// - A deliberate reload (version refresher, daily reload, forced reload) first asks the
//   waiting worker to take over (`SKIP_WAITING`, utils/serviceWorkerActivation.js) and
//   then reloads into it.
// - Once, when the active worker is a pre-2026-12-13 one (it never sends SKIP_WAITING
//   because its pages do not know the message), take over as before. The marker cache is
//   named under `workbox-precache` so `deleteCache()` in utils/Observers.js keeps it, and
//   without the registration scope in its name so workbox's cleanup ignores it.
const DEFERRED_ACTIVATION_MARKER = 'workbox-precache-alldone-deferred-activation-v1'

self.addEventListener('install', event => {
    event.waitUntil(
        caches.has(DEFERRED_ACTIVATION_MARKER).then(knowsDeferredActivation => {
            if (!knowsDeferredActivation) return self.skipWaiting()
            return undefined
        })
    )
})

self.addEventListener('activate', event => {
    event.waitUntil(caches.open(DEFERRED_ACTIVATION_MARKER))
})

self.addEventListener('message', event => {
    if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})

clientsClaim()

// Same-origin navigations the SW must never answer for. These endpoints reply
// with redirects (OAuth handshakes); intercepting a top-level navigation turns
// the 302 into an opaque-redirect response and breaks the flow — the same
// lesson the old SW's exclusion list carried for the MCP OAuth endpoints.
const NAVIGATION_DENYLIST = [
    /^\/__\/auth\//,
    /\/googleOAuthCallback/,
    /\/microsoftOAuthCallback/,
    /\/mcpServer/,
    /\/mcpOAuthCallback/,
    /\/mcpClientOAuthCallback/,
    /\/\.well-known\/oauth/,
    // AT-3161: agent docs and the public booking API/MCP endpoint are not the app shell; never
    // cache them as navigations or fall back to index.html for them.
    /^\/api\/booking\//,
    /^\/meet\/[^/]+\/llms\.txt$/,
    // Every other hosting rewrite to a function (firebase.json): the MCP OAuth endpoints and
    // the menubar/roadmap APIs. The precache-first shell below would otherwise answer a
    // top-level navigation to them with index.html.
    /^\/authorize(?:[/?]|$)/,
    /^\/token(?:[/?]|$)/,
    /^\/register(?:[/?]|$)/,
    /^\/api\//,
]

// Navigations are answered from the precache first (2026-12-13): the precached index.html
// belongs to exactly the chunks this worker precached, so the app boots without waiting
// for the network, on a bad mobile connection too. It used to be network-first with a 5s
// timeout, which made every cold start wait for hosting. Newer releases arrive as a new
// worker (the browser checks on navigation; the page asks again on resume) and take over
// on the next start, see the activation notes above. Without a precached shell (first
// install, an evicted cache) the network answers, falling back to the last good copy.
// Registered BEFORE precacheAndRoute: workbox matches routes in registration order, and
// the precache route would otherwise serve '/' cache-first via its directoryIndex handling.
const navigationStrategy = new NetworkFirst({
    cacheName: 'app-navigations',
    networkTimeoutSeconds: 5,
    // A service-worker "network" request can otherwise be satisfied by Chrome's HTTP cache.
    // That made NetworkFirst return an old index.html even after a deploy, despite Firebase's
    // no-cache header. Hashed assets remain cache-first below; only the tiny navigation document
    // must actually revalidate against hosting.
    fetchOptions: { cache: 'no-store' },
})

registerRoute(
    new NavigationRoute(
        async options => {
            const precachedShell = await matchPrecache('/index.html')
            if (precachedShell) return precachedShell
            return navigationStrategy.handle(options)
        },
        { denylist: NAVIGATION_DENYLIST }
    )
)

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

// Same-origin static assets deliberately left out of the precache (web/images
// alone is 3.3 MB) get cached on first use instead. Video stays excluded: the
// browser fetches .mp4 with Range requests, which a cached full-body response
// breaks (the same Safari issue the old SW excluded .mp4 for).
registerRoute(
    ({ url, request }) =>
        url.origin === self.location.origin &&
        request.destination !== 'video' &&
        !/\.(?:mp4|webm|mov)$/.test(url.pathname) &&
        (url.pathname.startsWith('/static/') ||
            url.pathname.startsWith('/images/') ||
            url.pathname.startsWith('/icons/') ||
            url.pathname.startsWith('/fonts/')),
    new CacheFirst({
        cacheName: 'app-static-runtime',
        plugins: [new ExpirationPlugin({ maxEntries: 200, purgeOnQuotaError: true })],
    })
)
