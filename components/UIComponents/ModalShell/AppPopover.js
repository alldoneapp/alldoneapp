import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Popover from 'react-tiny-popover'

import BottomSheet from './BottomSheet'
import { ModalShellContext } from './ModalShellContext'
import useModalSizing from '../../../hooks/useModalSizing'
import { StatusColumnSlotsContext } from '../../TopBar/StatusColumn/DetailViewStatusColumn'

const SHEET_CONTENT_INFO = { position: 'bottom', align: 'center' }

/**
 * AppPopover owns the content tree; this host only chooses where its stable
 * portal container is attached. Changing hosts therefore moves DOM instead of
 * asking React to unmount one form and mount another one at the breakpoint.
 */
function PreservedContentHost({ contentNode, onPresenceChange, onInlinePresenceChange }) {
    const hostRef = useRef(null)

    useLayoutEffect(() => {
        const host = hostRef.current
        // react-test-renderer does not create DOM nodes for host refs. Leave the
        // content in AppPopover's tree in that renderer instead of creating a
        // ReactDOM portal into a container it cannot manage.
        if (!host || typeof host.appendChild !== 'function' || !contentNode) {
            onInlinePresenceChange(1)
            return () => onInlinePresenceChange(-1)
        }

        host.appendChild(contentNode)
        onPresenceChange(1)
        return () => {
            onPresenceChange(-1)
            // During a responsive handoff the new host may already own the
            // node. The retiring host must not detach it again.
            if (contentNode.parentNode === host) host.removeChild(contentNode)
        }
    }, [contentNode, onInlinePresenceChange, onPresenceChange])

    return <div ref={hostRef} style={{ display: 'contents' }} />
}

// The sheet's veil behind a popover in dark mode (Karsten, 2026-12-14: "Auch im Popup-Fall ohne
// Bottom Sheet im Dark Mode die Bottom-Sheet-Farben übernehmen"). A popup that would be a sheet on a
// phone (`useSheet`) gets this class beside the library's own on its container, and
// web-bundler/index.html draws the veil as a spread shadow of that container: a shadow takes no
// clicks, so a click beside the card still reaches the page and closes the popover as before. Light
// mode keeps popovers without a veil.
export const POPOVER_CONTAINER_CLASS = 'react-tiny-popover-container'
export const POPOVER_SCRIM_CLASS = 'ad-popover-scrim'

/**
 * Drop-in replacement for a direct react-tiny-popover usage
 * (MODAL_IMPROVEMENT_PLAN.md, Phase 2): below MODAL_SHEET_BREAKPOINT the
 * content renders as a BottomSheet; everywhere else the vendored Popover is
 * used untouched, with every prop passed through. Migrating a popup =
 * swapping the <Popover> tag for <AppPopover> in its trigger wrapper.
 *
 * In sheet mode `position`, `align`, `padding` and `contentLocation` are
 * meaningless and ignored; `onClickOutside` doubles as the sheet's close
 * request (backdrop tap / Escape / drag affordance).
 */
export default function AppPopover({
    content,
    children,
    isOpen,
    onClickOutside,
    modalId,
    useSheet = true,
    getViewport,
    ...popoverProps
}) {
    const { isSheet: sheetSized } = useModalSizing()
    const isSheet = useSheet && sheetSized
    const contentNodeRef = useRef(null)
    const [contentHostCount, setContentHostCount] = useState(0)
    const [contentRenderer, setContentRenderer] = useState(null)
    // The sheet's status-column slots (iPhone Duo: its × and primary action stand in the column,
    // SheetStatusColumn). Null for a popover, so content never reaches a detail view's column.
    const [sheetColumnSlots, setSheetColumnSlots] = useState(null)
    const [sheetContentMaxHeight, setSheetContentMaxHeight] = useState(null)
    const [sheetWidth, setSheetWidth] = useState(null)
    const sheetContextValue = useMemo(
        () => ({ presentation: 'sheet', contentMaxHeight: sheetContentMaxHeight, sheetWidth }),
        [sheetContentMaxHeight, sheetWidth]
    )

    useLayoutEffect(() => {
        // AT-2660: after the last close animation retires its host, opening
        // again must wait for the new host to attach the portal container.
        // A BottomSheet mounts that host asynchronously; retaining 'portal'
        // here mounted editors into detached DOM on the second open, where
        // CustomTextInput3's document lookup crashed. Keep the renderer while
        // open or animating out so responsive handoffs preserve the draft.
        if (!isOpen && contentHostCount === 0 && contentRenderer !== null) setContentRenderer(null)
    }, [isOpen, contentHostCount, contentRenderer])

    if (!contentNodeRef.current && typeof document !== 'undefined') {
        contentNodeRef.current = document.createElement('div')
        contentNodeRef.current.style.display = 'contents'
    }

    const onPresenceChange = useCallback(delta => {
        if (delta > 0) setContentRenderer('portal')
        setContentHostCount(count => Math.max(0, count + delta))
    }, [])
    const onInlinePresenceChange = useCallback(delta => {
        if (delta > 0) setContentRenderer(current => current || 'inline')
        setContentHostCount(count => Math.max(0, count + delta))
    }, [])

    const fallbackPosition = Array.isArray(popoverProps.position)
        ? popoverProps.position[0]
        : popoverProps.position || 'top'
    const contentInfo = isSheet
        ? SHEET_CONTENT_INFO
        : { position: fallbackPosition, align: popoverProps.align || 'center' }
    // Keep content through each shell's close animation. While open, isOpen
    // bridges the short interval in which one host has retired and the other
    // has not mounted yet.
    const shouldRenderContent = !!content && (!!isOpen || contentHostCount > 0)
    const renderedContent = shouldRenderContent
        ? typeof content === 'function'
            ? content(contentInfo)
            : content
        : null
    const contextValue = isSheet ? sheetContextValue : null
    const wrapContent = node => (
        <ModalShellContext.Provider value={contextValue}>
            <StatusColumnSlotsContext.Provider value={isSheet ? sheetColumnSlots : null}>
                {node}
            </StatusColumnSlotsContext.Provider>
        </ModalShellContext.Provider>
    )

    // Keep both the trigger and popup content under stable React ancestors
    // across the breakpoint. Only the content's DOM container moves between
    // the desktop popover portal and the mobile bottom-sheet portal.
    return (
        <>
            <Popover
                {...popoverProps}
                containerClassName={
                    popoverProps.containerClassName ||
                    (useSheet ? `${POPOVER_CONTAINER_CLASS} ${POPOVER_SCRIM_CLASS}` : POPOVER_CONTAINER_CLASS)
                }
                viewport={getViewport ? getViewport() : popoverProps.viewport}
                content={
                    isSheet ? null : (
                        <PreservedContentHost
                            contentNode={contentNodeRef.current}
                            onInlinePresenceChange={onInlinePresenceChange}
                            onPresenceChange={onPresenceChange}
                        />
                    )
                }
                isOpen={!isSheet && isOpen}
                onClickOutside={onClickOutside}
            >
                {children}
            </Popover>
            {/* Legacy content={null} dialogs position their own card. Never
                cover that card with an empty mobile sheet and backdrop. */}
            {isSheet && !!content && (
                <BottomSheet
                    isOpen={!!isOpen}
                    onRequestClose={onClickOutside}
                    modalId={modalId}
                    onStatusColumnSlots={setSheetColumnSlots}
                    onContentMaxHeight={setSheetContentMaxHeight}
                    onSheetWidth={setSheetWidth}
                >
                    <PreservedContentHost
                        contentNode={contentNodeRef.current}
                        onInlinePresenceChange={onInlinePresenceChange}
                        onPresenceChange={onPresenceChange}
                    />
                </BottomSheet>
            )}
            {shouldRenderContent &&
                contentNodeRef.current &&
                (contentRenderer === 'portal'
                    ? createPortal(wrapContent(renderedContent), contentNodeRef.current)
                    : contentRenderer === 'inline'
                      ? wrapContent(renderedContent)
                      : null)}
        </>
    )
}
