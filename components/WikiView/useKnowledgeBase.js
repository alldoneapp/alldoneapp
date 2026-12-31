import { useEffect, useState } from 'react'
import moment from 'moment'

import {
    getKnowledgePagesAmount,
    watchKnowledgeBase,
    watchKnowledgeNewsItems,
    watchKnowledgePages,
    watchKnowledgeRuns,
    watchRecentKnowledgePages,
} from '../../utils/backends/KnowledgeBase/knowledgeBaseFirestore'
import { getDateFormat, getTimeFormat } from '../UIComponents/FloatModals/DateFormatPickerModal'

// `undefined` while the first snapshot is pending, `null` when the project has no wiki document.
export function useKnowledgeBaseDoc(projectId) {
    const [knowledgeBase, setKnowledgeBase] = useState(undefined)

    useEffect(() => {
        setKnowledgeBase(undefined)
        if (!projectId) return undefined
        return watchKnowledgeBase(projectId, setKnowledgeBase, () => setKnowledgeBase(null))
    }, [projectId])

    return knowledgeBase
}

export function useKnowledgePages(projectId) {
    const [state, setState] = useState({ pages: [], pendingRebuilds: 0, loaded: false })

    useEffect(() => {
        setState({ pages: [], pendingRebuilds: 0, loaded: false })
        if (!projectId) return undefined
        return watchKnowledgePages(
            projectId,
            (pages, { pendingRebuilds }) => setState({ pages, pendingRebuilds, loaded: true }),
            () => setState(current => ({ ...current, loaded: true }))
        )
    }, [projectId])

    return state
}

// The project's newest pages (AT-3121, All projects wiki); `loaded` once the first snapshot is in.
export function useRecentKnowledgePages(projectId, limit) {
    const [state, setState] = useState({ pages: [], loaded: false })

    useEffect(() => {
        setState({ pages: [], loaded: false })
        if (!projectId) return undefined
        return watchRecentKnowledgePages(
            projectId,
            limit,
            (pages, amount) => setState({ pages, amount, loaded: true }),
            () => setState(current => ({ ...current, loaded: true }))
        )
    }, [projectId, limit])

    return state
}

// How many pages the project's wiki has. `knownAmount` is set when the newest pages above are all of
// them; only a longer wiki asks the server, once, without loading its pages.
export function useKnowledgePagesAmount(projectId, knownAmount, loaded) {
    const [counted, setCounted] = useState(null)
    const needsCount = loaded && knownAmount === undefined

    useEffect(() => {
        if (!needsCount) return undefined
        let cancelled = false
        getKnowledgePagesAmount(projectId)
            .then(amount => {
                if (!cancelled) setCounted({ projectId, amount })
            })
            .catch(error => {
                if (error.code !== 'offline') console.warn('Could not count the wiki pages of a project', error)
            })
        return () => {
            cancelled = true
        }
    }, [projectId, needsCount])

    if (!needsCount) return knownAmount
    return counted?.projectId === projectId ? counted.amount : undefined
}

export function useKnowledgeRuns(projectId) {
    const [runs, setRuns] = useState([])

    useEffect(() => {
        setRuns([])
        if (!projectId) return undefined
        return watchKnowledgeRuns(projectId, setRuns)
    }, [projectId])

    return runs
}

// The news screening's entries (AT-3126); only watched while the news page is open.
export function useKnowledgeNewsItems(projectId, enabled = true) {
    const [items, setItems] = useState([])

    useEffect(() => {
        setItems([])
        if (!projectId || !enabled) return undefined
        return watchKnowledgeNewsItems(projectId, setItems)
    }, [projectId, enabled])

    return items
}

export function isKnowledgeBaseRunning(knowledgeBase, now = Date.now()) {
    return !!knowledgeBase?.leaseOwner && Number(knowledgeBase.leaseExpiresAt) > now
}

export function formatWikiDate(timestamp) {
    if (!Number.isFinite(Number(timestamp)) || !timestamp) return ''
    return moment(Number(timestamp)).format(`${getDateFormat()} ${getTimeFormat()}`)
}
