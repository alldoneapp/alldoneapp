if ('serviceWorker' in navigator) {
    // The page boots from the service worker's precached shell (web-bundler/service-worker.js),
    // so a release deployed since the last start is not running yet. It used to be fetched here,
    // compared by main bundle hash and applied with a second page load right after boot. Now the
    // page only asks for the new worker: it installs in the background, waits while this page is
    // open and serves the next start, or takes over on a deliberate reload
    // (utils/serviceWorkerActivation.js). The browser runs the same check on navigation; asking
    // again here covers browsers that skip it within their own throttle window.
    window.addEventListener('load', function () {
        return navigator.serviceWorker
            .getRegistration()
            .then(function (registration) {
                if (registration) {
                    return registration.update().catch(function () {
                        // Offline and privacy-restricted browsers keep the cached shell.
                    })
                }
                return navigator.serviceWorker.register('/service-worker.js', { scope: '/' })
            })
            .catch(function (err) {
                // This file is copied as-is, so it has no __DEV__ flag for gated diagnostics.
                console.log('ServiceWorker registration failed: ', err)
            })
    })
}
