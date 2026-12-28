import { useMemo } from 'react'

import { chatOf } from './fixtures'

export default function useGetChats(projectId) {
    return useMemo(() => ({ 20261224: [chatOf(projectId)] }), [projectId])
}
