import React, { forwardRef } from 'react'
import Swipeable from 'react-native-gesture-handler/Swipeable'
import { useSelector } from 'react-redux'

/**
 * The swipe area of a task row, off while any editor is open. It subscribes to that itself: in
 * `TaskPresentation` the same selector rendered every row of the board completely whenever an editor opened
 * or closed (AT-3457). Here the row's content stays the same element, so React leaves it alone.
 */
function RowSwipeable({ enabled, ...props }, ref) {
    const activeEditMode = useSelector(state => state.activeEditMode)
    return <Swipeable ref={ref} {...props} enabled={enabled && !activeEditMode} />
}

export default forwardRef(RowSwipeable)
