import { createContext } from 'react'

// Anna's chat shows the MCP Apps views that want room (e.g. Judy) in the shell's right pane:
// `{ open(view, options), selectedViewId, hostedViewIds }`. Views that fit show inline under the
// answer (McpAppViews, mcpAppPlacement.js); outside the assistant shell the embed window takes the
// pane's place.
export default createContext(null)
