import React from 'react'
import { View } from 'react-native'

import AssistantLine from './AssistantLine'
import { useAllProjectsAssistantLine } from './useAllProjectsAssistantLine'
import useAssistantLineHidden from './useAssistantLineHidden'

/**
 * AT-2430 — the assistant line on the home / start page ("All projects" and MyDay).
 *
 * It behaves exactly as before — the default assistant, answering out of the global
 * conversation — but now carries the same assistant switch (the name in the header) the in-project line has. Picking
 * anybody else moves the user to that assistant's project with it active, which is why this
 * wrapper exists at all: six screens render the home line, and the switch has to behave
 * identically on every one of them.
 */
export default function AllProjectsAssistantLine(props) {
    const hidden = useAssistantLineHidden()
    // Hidden, there is no switch to fill, so the assistants of all projects are not loaded for it.
    const assistantSwitch = useAllProjectsAssistantLine({ enabled: !hidden })

    // The All projects line leaves half of its 16px gap to the line below it.
    if (hidden) return <View style={{ height: 8 }} />
    return <AssistantLine useAssistantProjectContext={false} assistantSwitch={assistantSwitch} {...props} />
}
