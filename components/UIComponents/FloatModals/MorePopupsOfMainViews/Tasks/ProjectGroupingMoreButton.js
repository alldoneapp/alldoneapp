import React, { useRef } from 'react'

import MoreButtonWrapper from '../Common/MoreButtonWrapper'
import ProjectGroupingModalItems from './ProjectGroupingModalItems'

/**
 * AT-3439: the ⋯ of the All projects line on the Workflow and Done boards. The other items of
 * TaskHeaderMoreButton act on open tasks, so here the menu holds the grouping only.
 */
export default function ProjectGroupingMoreButton(props) {
    const modalRef = useRef()

    return (
        <MoreButtonWrapper ref={modalRef} {...props}>
            <ProjectGroupingModalItems onPress={() => modalRef.current?.close()} />
        </MoreButtonWrapper>
    )
}
