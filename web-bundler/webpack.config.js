/**
 * Standalone webpack 5 pipeline for the web app (FRONTEND_MIGRATION_PLAN.md
 * Stage 0). Runs on Node 22 from this directory; the app source and its runtime
 * dependencies resolve from the parent directory's node_modules.
 *
 * Contract kept from the old pipeline:
 * - entry is the web-only AppRegistry bootstrap in entry.js
 * - output goes to <repo>/web-build, bundles under static/js/[name].[contenthash]
 * - everything in web/ (except index.html) is copied into the output root;
 *   static/ in this directory carries the assets expo used to generate
 *   (manifest.json, favicon-16/32, pwa/ startup images) and wins on conflict
 * - env injection stays OUTSIDE the bundler: CI seds the BEGIN-ENVS blocks before
 *   building (ci/replace-envs.sh); local dev reads .env via react-native-dotenv
 * - fonts are emitted as fonts/[name].ttf, media as static/media/[name].[hash]
 *
 * webpack 4 → 5 gaps this config closes explicitly:
 * - node core-module polyfills are opt-in now (resolve.fallback + ProvidePlugin);
 *   the y-webrtc/simple-peer chain needs crypto/stream/buffer/process, exactly the
 *   set node-libs-browser used to inject
 * - setImmediate is no longer shimmed; react-native-web 0.11 depends on it, so the
 *   `setimmediate` polyfill is prepended to the entry
 */
const path = require('path')
const webpack = require('webpack')
const { FIRESTORE_COMMON, RequireFirestoreWebkitReads } = require('./firestoreWebkitReads')
const HtmlWebpackPlugin = require('html-webpack-plugin')
const CopyPlugin = require('copy-webpack-plugin')
const { InjectManifest } = require('workbox-webpack-plugin')

const rootDir = path.resolve(__dirname, '..')
const outputDir = path.join(rootDir, 'web-build')
const processBrowser = require.resolve('process/browser.js')

// certs/localhost.pem is generated once, signed by the machine's mkcert development CA (see
// web-bundler/README.md). Gitignored; absent on other machines, which just falls back to
// webpack's self-signed cert.
const readLocalCert = () => {
    const fs = require('fs')
    const certDir = path.join(__dirname, 'certs')
    try {
        return {
            key: fs.readFileSync(path.join(certDir, 'localhost-key.pem')),
            cert: fs.readFileSync(path.join(certDir, 'localhost.pem')),
        }
    } catch (error) {
        return null
    }
}

const localCert = readLocalCert()
// The root `npm run dev` and its web-webpack aliases opt in via DEV_HTTPS=1. Calling the
// low-level script from this directory directly keeps the plain-http fallback available.
const useHttps = process.env.DEV_HTTPS === '1'
module.exports = (env, argv) => {
    const mode = argv.mode || 'production'
    const isProd = mode === 'production'

    /**
     * Which files babel-loader must process:
     * - all app source (anything under the repo that is not in node_modules)
     * - the react-native family of packages, which ships untranspiled
     *   Flow + JSX + class properties
     * react-native-web 0.11 is included too — its dist still carries Flow
     * annotations (e.g. `class TextInput extends Component<*>`).
     */
    const transpiledNodeModules = /node_modules[\\/](react-native|@react-native|@sentry)/
    const babelInclude = file => {
        if (!file.includes('node_modules')) {
            return file.startsWith(rootDir)
        }
        return transpiledNodeModules.test(file)
    }

    const plugins = [
        new RequireFirestoreWebkitReads(),
        new webpack.DefinePlugin({
            __DEV__: JSON.stringify(!isProd),
            'process.env.NODE_ENV': JSON.stringify(mode),
        }),
        new webpack.ProvidePlugin({
            process: processBrowser,
            Buffer: ['buffer', 'Buffer'],
        }),
        // moment's loader does `require('./locale/' + name)`, which made webpack put all ~137
        // locales (about 1.5 MB of the 13 MB boot bundle) into the vendor chunk that every phone
        // parses and keeps in memory. The app ships en (built in), de and es only
        // (i18n/localizedMoment.js), so only those two locale files may enter the bundle.
        new webpack.ContextReplacementPlugin(/moment[/\\]locale$/, /^\.\/(de|es)(\.js)?$/),
        new HtmlWebpackPlugin({
            template: path.join(__dirname, 'index.html'),
            inject: 'body',
            // Match the old pipeline exactly: synchronous scripts at the end of
            // <body>. With `defer` (the html-webpack-plugin default) Chrome was
            // observed skipping execution of some of the deferred chunks in this
            // template's legacy pre-<head> markup — bundles downloaded but never
            // ran, leaving #root empty with zero console errors.
            scriptLoading: 'blocking',
            minify: isProd
                ? {
                      collapseWhitespace: true,
                      removeComments: true,
                      removeRedundantAttributes: true,
                      removeScriptTypeAttributes: true,
                      removeStyleLinkTypeAttributes: true,
                      useShortDoctype: true,
                      minifyCSS: true,
                      minifyJS: true,
                  }
                : false,
        }),
        new CopyPlugin({
            patterns: [
                {
                    from: path.join(rootDir, 'web'),
                    to: outputDir,
                    globOptions: { ignore: ['**/index.html'] },
                },
                {
                    from: path.join(__dirname, 'static'),
                    to: outputDir,
                    force: true,
                },
                // Dev builds get a no-op SW at the same URL so the registration in
                // web/service-worker-handler.js keeps working without precaching
                // HMR chunks; production gets the workbox SW from InjectManifest.
                ...(isProd
                    ? []
                    : [
                          {
                              from: path.join(__dirname, 'service-worker.dev.js'),
                              to: path.join(outputDir, 'service-worker.js'),
                          },
                      ]),
            ],
        }),
    ]

    if (isProd) {
        // Offline app shell (OFFLINE_SUPPORT_PLAN.md Stage 2): compiles
        // service-worker.js in this directory (workbox imports resolve from this
        // package's node_modules) and injects the precache manifest of every
        // emitted asset — hashed JS/CSS chunks, index.html, fonts, manifest,
        // icons. Exclusions keep the precache lean and correct:
        // - source maps (users don't need them offline)
        // - firebase-messaging-sw.js (a service worker itself; the browser must
        //   always fetch it fresh, and its env placeholders are sed-injected)
        // - web/images (3.3 MB of illustrations — runtime-cached on use instead)
        // - audio/video (Range requests break against cached full bodies)
        plugins.push(
            new InjectManifest({
                swSrc: path.join(__dirname, 'service-worker.js'),
                swDest: 'service-worker.js',
                exclude: [
                    /\.map$/,
                    /^firebase-messaging-sw\.js$/,
                    /^images\//,
                    /^serve\.json$/,
                    /\.(?:mp4|webm|mov|mp3|wav|m4a|aac|oga|flac)$/,
                ],
                // The main app chunk is well above workbox's 2 MB default.
                maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
            })
        )
    }

    if (process.env.ANALYZE_BUNDLE) {
        const { BundleAnalyzerPlugin } = require('webpack-bundle-analyzer')
        plugins.push(new BundleAnalyzerPlugin())
    }

    return {
        mode,
        context: rootDir,
        entry: [path.join(__dirname, 'entry.js')],
        output: {
            path: outputDir,
            publicPath: '/',
            filename: 'static/js/[name].[contenthash].js',
            chunkFilename: 'static/js/[name].[contenthash].chunk.js',
            assetModuleFilename: 'static/media/[name].[hash:8][ext]',
            clean: true,
        },
        devtool: isProd ? 'source-map' : 'eval-cheap-module-source-map',
        resolve: {
            // CI symlinks the checkout's node_modules to /app/node_modules (baked
            // into the image). With webpack's default symlinks:true, modules resolve
            // to their REAL path under /app, so relative imports from patched
            // replacement modules back into app source break there while working
            // locally. The old pipeline also disabled symlink resolution.
            symlinks: false,
            extensions: ['.web.js', '.web.jsx', '.js', '.jsx', '.web.ts', '.web.tsx', '.ts', '.tsx', '.json'],
            // Keep webpack's default nearest-first node_modules walk. Putting the
            // root node_modules FIRST here (as an absolute path) breaks packages
            // that rely on their own nested copies — e.g. every @firebase/* package
            // nests tslib 2.3.1 while the hoisted root tslib is 1.11.1 (no
            // __spreadArray), which made the deferred Firebase load throw at runtime.
            // App source lives under the repo root, so the upward walk reaches the
            // root node_modules (also through CI's symlink) without special-casing.
            modules: ['node_modules'],
            // Dependencies that explicitly import `process/browser.js` resolve
            // from the app root, while the shim belongs to this standalone
            // bundler package. Point both request forms at that exact file.
            alias: {
                // react-native-web, with `Image` resolving links into the Storage bucket the EU
                // migration retired (AT-3231). The shim itself imports 'react-native-web'.
                'react-native$': path.join(rootDir, 'utils/WebShims/reactNative.js'),
                'process/browser$': processBrowser,
                'process/browser.js$': processBrowser,
                // The app's Babel config compiles `import` to `require`, which makes webpack pick
                // three's `require` export: a deprecated CJS shim that calls Node's
                // `process.emitWarning` and throws in the browser. Point it at the ES module build.
                three$: path.join(rootDir, 'node_modules/three/build/three.module.js'),
            },
            fallback: {
                assert: require.resolve('assert/'),
                buffer: require.resolve('buffer/'),
                crypto: require.resolve('crypto-browserify'),
                events: require.resolve('events/'),
                os: require.resolve('os-browserify/browser'),
                path: require.resolve('path-browserify'),
                process: processBrowser,
                stream: require.resolve('stream-browserify'),
                url: require.resolve('url/'),
                util: require.resolve('util/'),
                vm: require.resolve('vm-browserify'),
                fs: false,
                child_process: false,
                net: false,
                tls: false,
            },
        },
        module: {
            rules: [
                // Some ESM packages import without file extensions; don't enforce
                // the spec-strict resolution webpack 5 applies to .mjs/ESM contexts.
                {
                    test: /\.m?js$/,
                    resolve: { fullySpecified: false },
                },
                // WebKit reads Firestore's cache very slowly otherwise (AT-3460).
                {
                    test: FIRESTORE_COMMON,
                    use: [require.resolve('./firestoreWebkitReads.js')],
                },
                {
                    test: /\.(js|jsx|ts|tsx)$/,
                    include: babelInclude,
                    use: {
                        loader: require.resolve('babel-loader'),
                        options: {
                            configFile: path.join(__dirname, 'babel.config.js'),
                            babelrc: false,
                            cacheDirectory: true,
                            cacheCompression: false,
                            compact: isProd,
                        },
                    },
                },
                {
                    test: /\.css$/,
                    use: [require.resolve('style-loader'), require.resolve('css-loader')],
                },
                {
                    test: /\.(ttf|otf|woff2?|eot)$/,
                    type: 'asset/resource',
                    generator: {
                        filename: 'fonts/[name][ext]',
                    },
                },
                {
                    test: /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/,
                    type: 'asset',
                    parser: {
                        dataUrlCondition: { maxSize: 1000 },
                    },
                },
                {
                    test: /\.(mp4|webm|mov|mp3|wav|m4a|aac|oga|flac)$/,
                    type: 'asset/resource',
                },
            ],
        },
        optimization: {
            minimize: isProd,
            splitChunks: { chunks: 'all' },
            runtimeChunk: true,
        },
        performance: { hints: false },
        plugins,
        devServer: {
            port: 19006,
            // Auth's handler and helper iframe must share the app's origin:
            // cross-origin sessionStorage loses the result after a redirect.
            // Include token/API paths so no Auth request reaches staging.
            proxy: [
                {
                    context: ['/emulator/functions'],
                    target: 'http://127.0.0.1:5001',
                    pathRewrite: { '^/emulator/functions': '' },
                    changeOrigin: true,
                },
                {
                    context: ['/emulator/auth', '/identitytoolkit.googleapis.com', '/securetoken.googleapis.com'],
                    target: 'http://127.0.0.1:9099',
                    changeOrigin: true,
                },
            ],
            historyApiFallback: {
                rewrites: [
                    {
                        from: /^\/(emulator\/(auth|functions)|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com)\//,
                        to: ctx => ctx.parsedUrl.pathname,
                    },
                ],
            },
            hot: true,
            // Chunk filenames are content-hashed, so a browser-cached index.html from an
            // earlier dev session requests chunks that no longer exist (404 + the SPA
            // fallback's text/html MIME refusal on load).
            headers: { 'Cache-Control': 'no-store' },
            ...(useHttps
                ? {
                      // Keep trusted HTTPS for local secure-context browser APIs.
                      server: localCert
                          ? { type: 'https', options: { key: localCert.key, cert: localCert.cert } }
                          : 'https',
                  }
                : {}),
            static: [
                { directory: path.join(rootDir, 'web'), publicPath: '/' },
                { directory: path.join(__dirname, 'static'), publicPath: '/' },
            ],
            client: { overlay: { errors: true, warnings: false } },
        },
        // Stats kept quiet but real errors visible.
        stats: 'errors-warnings',
    }
}
