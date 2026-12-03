import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'

import { MAX_LIVE_ARTIFACT_PREVIEWS, resetArtifactPreviewsForTests } from './chatArtifactPreviews'
import { resetPinnedVersionReadsForTests } from './ChatUiArtifactCard'

// Artifacts in chats (AT-3209): the ObjectCard with objectType 'artifact' that the server attaches
// when an assistant creates or changes an artifact, drawn through the real ChatUiCard.

let mockArtifacts = {}
let mockWatchers = []
const mockGetArtifactData = jest.fn()
const mockGetArtifactVersion = jest.fn()
const mockPreview = jest.fn()
const mockProcessUrl = jest.fn()

jest.mock('../../../../../utils/backends/Artifacts/artifactsFirestore', () => ({
    watchArtifact: (projectId, artifactId, onChange) => {
        const watcher = { projectId, artifactId, onChange, unsubscribe: jest.fn() }
        mockWatchers.push(watcher)
        onChange(mockArtifacts[artifactId] === undefined ? null : mockArtifacts[artifactId])
        return watcher.unsubscribe
    },
    getArtifactData: (...args) => mockGetArtifactData(...args),
    getArtifactVersion: (...args) => mockGetArtifactVersion(...args),
    getArtifactPublicUrl: artifact =>
        artifact?.publicLink?.token ? `https://artifacts.alldone.app/${artifact.publicLink.token}/` : null,
    getArtifactUrl: (projectId, artifact) =>
        `https://europe-west1-alldonealeph.cloudfunctions.net/serveArtifact/a/${projectId}/${artifact.id}/${artifact.serveSecret}/${artifact.entryPath}`,
}))
jest.mock('../../../../ArtifactsView/ArtifactPreview', () => ({
    __esModule: true,
    default: props => {
        mockPreview(props)
        return <div data-testid="artifact-preview-probe" />
    },
}))
jest.mock('../../../../../URLSystem/URLTrigger', () => ({
    __esModule: true,
    default: { processUrl: (...args) => mockProcessUrl(...args) },
}))
jest.mock('../../../../../utils/NavigationService', () => ({ __esModule: true, default: { nav: true } }))
jest.mock('../../../../../utils/LinkingHelper', () => ({
    getAppLinkOrigin: () => 'https://my.alldone.app',
    getDvMainTabLink: (projectId, objectId, objectType) => `/projects/${projectId}/${objectType}/${objectId}/main`,
}))
jest.mock('../../../../../i18n/TranslationService', () => ({
    translate: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
}))
jest.mock('../../../../Icon', () => () => null)

const ChatUiCard = require('./ChatUiCard').default

// The first test renders the card cold: every module the card requires lazily is transformed then,
// inside that test's budget. With a cold cache that alone is ~4 s locally, and CI (4 shards in
// parallel) took it past jest's default 5 s on 2026-12-03 (pipelines 3150690480 and 3150690506),
// while every later test takes milliseconds. The budget covers the cold load, not slow assertions.
jest.setTimeout(30000)

const CATALOG = 'https://alldone.app/a2ui/catalogs/chat/v1'
const artifactCard = ({
    artifactId = 'A1',
    versionId = 'v1',
    createdAt = 1,
    surfaceId = `tool_${artifactId}`,
} = {}) => ({
    version: 1,
    catalogId: CATALOG,
    fallbackText: 'Sales dashboard: https://my.alldone.app/projects/p1/artifacts/A1',
    toolCallId: surfaceId,
    createdAt,
    source: { tool: 'create_artifact', toolCallId: surfaceId },
    surface: {
        version: '1.0',
        createSurface: {
            surfaceId,
            catalogId: CATALOG,
            components: [
                {
                    id: 'root',
                    component: 'ObjectCard',
                    objectType: 'artifact',
                    objectId: artifactId,
                    projectId: 'p1',
                    ...(versionId ? { versionId } : {}),
                },
            ],
        },
    },
})

const dashboard = (extra = {}) => ({
    id: 'A1',
    title: 'Sales dashboard',
    kind: 'web',
    entryPath: 'app/index.html',
    currentVersionId: 'v1',
    serveSecret: 'secret',
    ...extra,
})

const flush = () => act(async () => {})

async function show(cards) {
    const view = render(
        <>
            {[].concat(cards).map(ui => (
                <ChatUiCard
                    key={ui.surface.createSurface.surfaceId}
                    ui={ui}
                    projectId="p1"
                    objectType="topics"
                    objectId="chat1"
                    assistantId="anna"
                />
            ))}
        </>
    )
    await flush()
    return view
}

const lastPreview = () => mockPreview.mock.calls[mockPreview.mock.calls.length - 1][0]

beforeEach(() => {
    resetArtifactPreviewsForTests()
    resetPinnedVersionReadsForTests()
    mockArtifacts = { A1: dashboard() }
    mockWatchers = []
    mockPreview.mockClear()
    mockProcessUrl.mockClear()
    mockGetArtifactData.mockReset()
    mockGetArtifactData.mockImplementation(async (projectId, artifactId) => mockArtifacts[artifactId] || null)
    mockGetArtifactVersion.mockReset()
    mockGetArtifactVersion.mockImplementation(async (projectId, artifactId, versionId) => ({
        id: versionId,
        versionNumber: Number(versionId.replace(/\D/g, '')) || 1,
        entryPath: `${versionId}/index.html`,
    }))
})

describe('an artifact card in a chat answer', () => {
    test('previews exactly the version its call wrote, read with the viewer’s own access, at 320px', async () => {
        await show(artifactCard())

        expect(mockWatchers.map(watcher => [watcher.projectId, watcher.artifactId])).toEqual([['p1', 'A1']])
        expect(mockGetArtifactVersion).toHaveBeenCalledWith('p1', 'A1', 'v1')
        expect(screen.getByText('Sales dashboard')).toBeTruthy()
        expect(screen.getByText('Artifact version:{"number":1}')).toBeTruthy()
        expect(lastPreview()).toEqual(
            expect.objectContaining({
                projectId: 'p1',
                versionId: 'v1',
                height: 320,
                autoHeight: false,
                artifact: expect.objectContaining({ id: 'A1', entryPath: 'v1/index.html' }),
            })
        )
        expect(screen.queryByTestId('chat-ui-artifact-changed')).toBeNull()
    })

    test('links to the artifact in the app, never to its serve address', async () => {
        const { container } = await show(artifactCard())

        const open = container.querySelector('a[data-testid="chat-ui-artifact-open"]')
        expect(open.getAttribute('href')).toBe('https://my.alldone.app/projects/p1/artifacts/A1')
        // Full screen is a button, not a link: its address may carry the serve secret.
        expect(container.querySelector('a[data-testid="chat-ui-artifact-new-tab"]')).toBeNull()
        expect(screen.getByTestId('chat-ui-artifact-new-tab')).toBeTruthy()
        expect(container.innerHTML).not.toMatch(/secret|\/a\/p1/)
    })

    test('full screen opens the artifact on its own origin, as the artifact view does, so a PWA hands it to the browser', async () => {
        const open = jest.spyOn(window, 'open').mockImplementation(() => null)
        try {
            await show(artifactCard())
            fireEvent.click(screen.getByTestId('chat-ui-artifact-new-tab'))
            // No public link: serveArtifact's own address, the current version.
            expect(open).toHaveBeenLastCalledWith(
                'https://europe-west1-alldonealeph.cloudfunctions.net/serveArtifact/a/p1/A1/secret/app/index.html',
                '_blank',
                'noopener,noreferrer'
            )

            mockArtifacts.A1 = dashboard({ publicLink: { token: 'tok1' } })
            act(() => mockWatchers[0].onChange(mockArtifacts.A1))
            fireEvent.click(screen.getByTestId('chat-ui-artifact-new-tab'))
            expect(open).toHaveBeenLastCalledWith(
                'https://artifacts.alldone.app/tok1/',
                '_blank',
                'noopener,noreferrer'
            )
            // Never the app's own address, which an installed app keeps in its window.
            expect(open.mock.calls.every(([url]) => !url.startsWith('https://my.alldone.app'))).toBe(true)
        } finally {
            open.mockRestore()
        }
    })

    test('Open goes through the app router, a modified click is left to the browser', async () => {
        const { container } = await show(artifactCard())
        const open = container.querySelector('a[data-testid="chat-ui-artifact-open"]')

        expect(fireEvent.click(open, { button: 0 })).toBe(false)
        expect(mockProcessUrl).toHaveBeenCalledWith({ nav: true }, '/projects/p1/artifacts/A1')

        mockProcessUrl.mockClear()
        expect(fireEvent.click(open, { button: 0, metaKey: true })).toBe(true)
        expect(mockProcessUrl).not.toHaveBeenCalled()
    })

    test('inside Anna’s shell the shell takes the click first and the card does not navigate itself', async () => {
        // What AnnaShell's interceptLink does with an in-app link: present it in the pane.
        const present = jest.fn()
        const intercept = event => {
            const anchor = event.target.closest('a[href]')
            if (!anchor || anchor.hasAttribute('data-anna-open-in-app')) return
            event.preventDefault()
            event.stopPropagation()
            present(new URL(anchor.href).pathname)
        }
        const { container } = render(
            <div onClickCapture={intercept}>
                <ChatUiCard ui={artifactCard()} projectId="p1" objectType="topics" objectId="chat1" />
            </div>
        )
        await flush()

        fireEvent.click(container.querySelector('a[data-testid="chat-ui-artifact-open"]'), { button: 0 })
        expect(present).toHaveBeenCalledWith('/projects/p1/artifacts/A1')
        expect(mockProcessUrl).not.toHaveBeenCalled()
    })

    test('says when the artifact has changed since, and opens the current one', async () => {
        mockArtifacts.A1 = dashboard({ currentVersionId: 'v3' })
        const { container } = await show(artifactCard())

        expect(screen.getByTestId('chat-ui-artifact-changed')).toBeTruthy()
        // Still the version the answer talked about.
        expect(lastPreview().versionId).toBe('v1')
        fireEvent.click(container.querySelector('a[data-testid="chat-ui-artifact-open-latest"]'), { button: 0 })
        expect(mockProcessUrl).toHaveBeenCalledWith({ nav: true }, '/projects/p1/artifacts/A1')
    })

    test('a live card notices when the artifact moves on while it is shown', async () => {
        await show(artifactCard())
        expect(screen.queryByTestId('chat-ui-artifact-changed')).toBeNull()

        await act(async () => mockWatchers[0].onChange(dashboard({ currentVersionId: 'v2', title: 'Sales v2' })))
        expect(screen.getByTestId('chat-ui-artifact-changed')).toBeTruthy()
        expect(screen.getByText('Sales v2')).toBeTruthy()
        expect(lastPreview().versionId).toBe('v1')
    })

    test('a reader who may not read the artifact sees that it is not available, and no preview', async () => {
        mockArtifacts = {}
        await show(artifactCard())

        expect(screen.getByText('Artifact not available')).toBeTruthy()
        expect(mockPreview).not.toHaveBeenCalled()
        expect(mockGetArtifactVersion).not.toHaveBeenCalled()
    })

    test('a pinned version that cannot be read falls back to the current one', async () => {
        mockArtifacts.A1 = dashboard({ currentVersionId: 'v2' })
        mockGetArtifactVersion.mockImplementation(async () => null)
        await show(artifactCard())

        expect(lastPreview()).toEqual(
            expect.objectContaining({
                versionId: null,
                artifact: expect.objectContaining({ entryPath: 'app/index.html' }),
            })
        )
    })

    test('expands in place to a taller preview that takes the page’s own height', async () => {
        await show(artifactCard())
        await act(async () => fireEvent.click(screen.getByTestId('chat-ui-artifact-expand')))

        expect(lastPreview()).toEqual(expect.objectContaining({ height: 640, autoHeight: true, versionId: 'v1' }))
    })

    test('ignores ids that are not one path segment', async () => {
        const card = artifactCard()
        card.surface.createSurface.components[0].objectId = '../users/u1'
        const { container } = await show(card)
        expect(mockWatchers).toHaveLength(0)
        expect(container.querySelector('a')).toBeNull()
    })
})

describe('artifact previews in a long chat', () => {
    test(`only the newest ${MAX_LIVE_ARTIFACT_PREVIEWS} keep a live preview; older ones are a row with Show preview`, async () => {
        const ids = ['A1', 'A2', 'A3', 'A4']
        ids.forEach(id => (mockArtifacts[id] = dashboard({ id, title: `Artifact ${id}`, currentVersionId: 'v1' })))
        await show(ids.map((artifactId, index) => artifactCard({ artifactId, createdAt: index + 1 })))

        // The oldest card is a row and reads its artifact once; the three newest watch theirs.
        expect(screen.getAllByTestId('chat-ui-artifact-row')).toHaveLength(1)
        expect(mockWatchers.map(watcher => watcher.artifactId).sort()).toEqual(['A2', 'A3', 'A4'])
        expect(mockGetArtifactData).toHaveBeenCalledWith('p1', 'A1')
        expect(screen.getByText('Artifact A1')).toBeTruthy()
        expect(screen.getAllByTestId('artifact-preview-probe')).toHaveLength(3)

        await act(async () => fireEvent.click(screen.getByTestId('chat-ui-artifact-show-preview')))
        expect(screen.queryAllByTestId('chat-ui-artifact-row')).toHaveLength(0)
        expect(screen.getAllByTestId('artifact-preview-probe')).toHaveLength(4)
    })

    test('a newer card pushes the oldest live one back to a row and stops its listener', async () => {
        const ids = ['A1', 'A2', 'A3', 'A4']
        ids.forEach(id => (mockArtifacts[id] = dashboard({ id, title: `Artifact ${id}` })))
        const cards = ids.map((artifactId, index) => artifactCard({ artifactId, createdAt: index + 1 }))
        const view = await show(cards.slice(0, 3))
        expect(screen.queryAllByTestId('chat-ui-artifact-row')).toHaveLength(0)
        const firstWatcher = mockWatchers.find(watcher => watcher.artifactId === 'A1')

        view.rerender(
            <>
                {cards.map(ui => (
                    <ChatUiCard
                        key={ui.surface.createSurface.surfaceId}
                        ui={ui}
                        projectId="p1"
                        objectType="topics"
                        objectId="chat1"
                    />
                ))}
            </>
        )
        await flush()

        expect(screen.getAllByTestId('chat-ui-artifact-row')).toHaveLength(1)
        expect(firstWatcher.unsubscribe).toHaveBeenCalled()
    })

    test('mounts the frame only once the card comes near the screen', async () => {
        const observers = []
        const original = global.IntersectionObserver
        global.IntersectionObserver = class {
            constructor(callback, options) {
                this.callback = callback
                this.options = options
                this.targets = []
                observers.push(this)
            }
            observe(target) {
                this.targets.push(target)
            }
            disconnect() {
                this.disconnected = true
            }
        }
        try {
            await show(artifactCard())
            expect(screen.getByTestId('chat-ui-artifact-placeholder')).toBeTruthy()
            expect(mockPreview).not.toHaveBeenCalled()
            expect(observers).toHaveLength(1)
            expect(observers[0].targets[0].getAttribute('data-testid')).toBe('chat-ui-artifact-preview')

            await act(async () => observers[0].callback([{ isIntersecting: true }]))
            expect(screen.getByTestId('artifact-preview-probe')).toBeTruthy()
            expect(observers[0].disconnected).toBe(true)
        } finally {
            global.IntersectionObserver = original
        }
    })
})
