import React, { useCallback, useState } from 'react'
import { View } from 'react-native'

/**
 * AT-3132: on mobile sizes the "All projects" line (`AllProjectsLine`) centres its title block on the
 * FULL header, like the section card and the assistant header below it, not on the room left beside
 * the actions on the right.
 *
 * The actions stay in the row (so they keep their place, their tap targets and the rule that the
 * title gives way to them, AT-2263); an invisible spacer of the same measured width on the left
 * mirrors them. The title area between the two is then symmetric, so centring inside it centres
 * on the whole line, and a long name truncates inside it instead of running under the menu.
 *
 * Mobile sizes only (`smallScreenNavigation`, utils/responsiveLayout.js), and not where the line shows
 * the meeting time (AT-3136). A project's line (`ProjectHeader`) is never centred (AT-3436): the
 * spacer took the room its name needed.
 */

// Width of the actions cluster on the right, mirrored by the spacer on the left. Rounded up so a
// sub-pixel width never leaves the title one pixel off-centre, and only stored when it changes.
export const useMirroredActionsWidth = () => {
    const [width, setWidth] = useState(0)
    const onLayout = useCallback(({ nativeEvent }) => {
        const next = Math.max(0, Math.ceil(nativeEvent?.layout?.width || 0))
        setWidth(previous => (previous === next ? previous : next))
    }, [])
    return [width, onLayout]
}

export function MirroredActionsSpacer({ width, testID }) {
    return <View testID={testID} pointerEvents="none" style={{ width, flexShrink: 0 }} />
}
