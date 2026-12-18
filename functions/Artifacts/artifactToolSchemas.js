'use strict'

// The assistant's artifact tools: names, the one Tools Access key and the OpenAI schemas. Kept free
// of dependencies so the schema list (`Assistant/toolSchemas.js`), the execution gate
// (`assistantHelper.isToolAllowedForExecution`) and the executor all read the same names.
//
// One Tools Access key (`artifacts`) fans out to four tool names, like `browser_automation`: an
// assistant that can create an artifact but not read it back cannot iterate on one, and iterating
// is the point.

const ARTIFACT_TOOL_KEY = 'artifacts'

const ARTIFACT_TOOL_NAMES = ['get_artifacts', 'read_artifact', 'create_artifact', 'update_artifact']

const ARTIFACT_TOOL_NAME_SET = new Set(ARTIFACT_TOOL_NAMES)

// Deleting is not part of the `artifacts` family: it is its own Tools Access key and is off unless
// an owner switches it on, because it cannot be undone.
const DELETE_ARTIFACT_TOOL_NAME = 'delete_artifact'

function isArtifactToolName(toolName) {
    return ARTIFACT_TOOL_NAME_SET.has(toolName)
}

const fileListSchema = {
    type: 'array',
    description:
        'Text files, each with a relative path and its full content. Links between files are relative ' +
        '(e.g. index.html loads "style.css" or "data/sales.json").',
    items: {
        type: 'object',
        properties: {
            path: {
                type: 'string',
                description: 'Relative file path, e.g. "index.html", "style.css" or "data/sales.json".',
            },
            content: { type: 'string', description: 'The complete content of the file as text.' },
        },
        required: ['path', 'content'],
    },
}

const liveDataSchema = {
    type: 'boolean',
    description:
        'Optional. True lets an HTML page read live project data when it is viewed inside Alldone, with the ' +
        "viewer's own permissions and only items the whole project can see. Load the helper with " +
        '<script src="_alldone/bridge.js"></script>, then await alldone.project(), alldone.members(), ' +
        "alldone.goals() or alldone.tasks({ status: 'open' | 'done', limit, sinceDays }). Tasks have id, title, " +
        'done, created, completed, dueDate, estimation, assigneeId and goalId (dates in ms). Such a page cannot ' +
        'make network requests: fetch, forms and images from other sites are blocked, and scripts load only ' +
        'from the page itself, cdnjs.cloudflare.com, cdn.jsdelivr.net or unpkg.com. Outside Alldone ' +
        'alldone.available is false; show a short note then. Only the owner of an artifact can switch this.',
}

const projectIdSchema = {
    type: 'string',
    description: 'Optional project ID. Defaults to the current project.',
}

const ARTIFACT_TOOL_SCHEMAS = {
    get_artifacts: {
        type: 'function',
        function: {
            name: 'get_artifacts',
            description:
                "Lists the project's artifacts (dashboards, HTML pages, reports, documents and files the project " +
                'produced) as well as linked uploads from tasks, notes and chats shown in the Artifacts tab, newest ' +
                'edit first. Use it to find an artifact or linked upload before reading or updating it. Linked ' +
                'uploads carry `linkedUpload: true` and `linkedSources`; they can be read with read_artifact but ' +
                'not edited with update_artifact.',
            parameters: {
                type: 'object',
                properties: {
                    projectId: projectIdSchema,
                    query: {
                        type: 'string',
                        description:
                            'Optional text to match against artifact titles, descriptions and linked upload source titles.',
                    },
                    limit: {
                        type: 'number',
                        description: 'Maximum number of artifacts to return (default 30, max 100).',
                    },
                    includeLinkedUploads: {
                        type: 'boolean',
                        description:
                            'Optional. Defaults to true so uploaded files from tasks, notes and chats are included. Set false for editable project artifacts only.',
                    },
                },
                required: [],
            },
        },
    },

    read_artifact: {
        type: 'function',
        function: {
            name: 'read_artifact',
            description:
                "Reads or searches an artifact or linked upload: its metadata, file list and content (the artifact's " +
                'entry file unless `path` is given). Supports text files (HTML, Markdown, JSON, CSV, SVG, code; resume ' +
                'long files with `offset` from `next.offset`), PDF and Office documents (DOCX, PPTX, XLSX; read pages ' +
                'or sections with `mode`, `page`, `endPage`, `offset`), and raster images (PNG, JPEG, WebP, GIF, ' +
                'returned visually). Pass `query` to search keywords inside a long text, PDF or Office file and get ' +
                'ranked matching passages with page numbers or character offsets. Read an artifact before updating it ' +
                'so edits are made against its current content.',
            parameters: {
                type: 'object',
                properties: {
                    artifactId: {
                        type: 'string',
                        description:
                            'The artifact ID (or linked upload ID starting with "upload:") from get_artifacts.',
                    },
                    projectId: projectIdSchema,
                    path: { type: 'string', description: 'Optional file path inside the artifact.' },
                    versionNumber: {
                        type: 'number',
                        description: 'Optional earlier version to read. Defaults to the current version.',
                    },
                    query: {
                        type: 'string',
                        description:
                            'Optional keyword or phrase to search inside this text, PDF or Office file. Returns ranked matching passages with page numbers or character offsets; resume more matches with `offset` from `next.offset`.',
                    },
                    offset: {
                        type: 'integer',
                        minimum: 0,
                        description:
                            'Optional offset (starting at 0): character offset to resume reading a long text file or a long PDF/document page, or match offset from `next.offset` when `query` is set.',
                    },
                    mode: {
                        type: 'string',
                        enum: ['text', 'overview', 'image'],
                        description:
                            'Optional for PDF and Office documents: "text" (default) reads consecutive pages or sections, "overview" returns short excerpts across all pages, "image" renders one PDF page visually for scans, charts or layout.',
                    },
                    page: {
                        type: 'integer',
                        minimum: 1,
                        description:
                            'Optional first PDF page or document section to read (starting at 1), or the PDF page to render when mode is "image".',
                    },
                    endPage: {
                        type: 'integer',
                        minimum: 1,
                        description:
                            'Optional last PDF page or document section inclusive. Defaults to the end of the document.',
                    },
                },
                required: ['artifactId'],
            },
        },
    },

    create_artifact: {
        type: 'function',
        function: {
            name: 'create_artifact',
            description:
                'Creates an artifact in the project: a dashboard, an HTML page or report, a Markdown document, an ' +
                'SVG, CSV or JSON file. Use it when the user asks for something to look at, open or share rather ' +
                'than a chat answer. An HTML artifact is rendered live: write a complete page and put its data ' +
                'into the page or into files next to it. It runs sandboxed, without cookies, storage or access to ' +
                'Alldone; scripts from public CDNs work. For a dashboard of project tasks or goals that should stay ' +
                'current and show every viewer their own correct numbers, set liveData and read the data at view ' +
                'time instead of writing it into the page. ' +
                'Everybody who can see the artifact can see everything in it. The result includes the artifact URL; ' +
                'give that exact URL to the user. To change an artifact later use update_artifact instead of ' +
                'creating another one.',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'Short title shown in the artifacts list.' },
                    description: { type: 'string', description: 'Optional one or two sentences about the artifact.' },
                    files: fileListSchema,
                    isPrivate: {
                        type: 'boolean',
                        description:
                            'Optional. True makes the artifact visible to the requesting user only. An artifact ' +
                            'created from a private thread is always private.',
                    },
                    liveData: liveDataSchema,
                    projectId: projectIdSchema,
                },
                required: ['title', 'files'],
            },
        },
    },

    update_artifact: {
        type: 'function',
        function: {
            name: 'update_artifact',
            description:
                'Writes a new version of an existing artifact. Send only what changes: `edits` replace exact text ' +
                'in existing files (each `find` must occur exactly once), `files` add or fully replace files, and ' +
                '`removePaths` delete files; every other file is kept. Earlier versions stay restorable. Read the ' +
                'artifact first. Without a new version it can also change the title and description, restore an ' +
                'earlier version (`restoreVersion`), change who sees it (`isPrivate`, owner only), switch its ' +
                'public link (`publicLink`) and add a visible comment to its thread (`comment`).',
            parameters: {
                type: 'object',
                properties: {
                    artifactId: { type: 'string', description: 'The artifact ID.' },
                    projectId: projectIdSchema,
                    edits: {
                        type: 'array',
                        description: 'Exact text replacements in existing text files.',
                        items: {
                            type: 'object',
                            properties: {
                                path: { type: 'string', description: 'File path inside the artifact.' },
                                find: {
                                    type: 'string',
                                    description: 'Exact current text to replace; include enough context to be unique.',
                                },
                                replace: { type: 'string', description: 'The new text.' },
                            },
                            required: ['path', 'find', 'replace'],
                        },
                    },
                    files: fileListSchema,
                    removePaths: {
                        type: 'array',
                        description: 'Paths of files to delete from the artifact.',
                        items: { type: 'string' },
                    },
                    title: { type: 'string', description: 'Optional new title.' },
                    description: { type: 'string', description: 'Optional new description.' },
                    changeSummary: {
                        type: 'string',
                        description: 'One short sentence on what changed, shown in the version history.',
                    },
                    liveData: liveDataSchema,
                    restoreVersion: {
                        type: 'number',
                        description:
                            'Optional earlier version number (from read_artifact) to make current again. Cannot be ' +
                            'combined with edits, files or removePaths. The versions in between stay restorable.',
                    },
                    isPrivate: {
                        type: 'boolean',
                        description:
                            'Optional. True makes the artifact visible to its owner only (this also ends its public ' +
                            'link); false shares it with the project. Only the owner can change this.',
                    },
                    publicLink: {
                        type: 'string',
                        enum: ['on', 'off', 'new'],
                        description:
                            'Optional. "off" ends the public link (anyone with it can no longer open the artifact), ' +
                            '"on" creates one, "new" replaces it with a new address. Only for an artifact visible to ' +
                            'the project. Switching it on publishes the artifact to anyone with the link: do it only ' +
                            'when the user asked for it.',
                    },
                    comment: {
                        type: 'string',
                        maxLength: 5000,
                        description:
                            "Optional complete comment to add to the artifact's thread. Can be sent without any other field.",
                    },
                },
                required: ['artifactId'],
            },
        },
    },

    delete_artifact: {
        type: 'function',
        function: {
            name: DELETE_ARTIFACT_TOOL_NAME,
            description:
                'Permanently deletes an artifact with all its versions, its thread and its public link, as deleting ' +
                'it in the app does. There is no undo. Only delete when the user asked for it or confirmed it; to ' +
                'go back to an earlier state use update_artifact with restoreVersion instead.',
            parameters: {
                type: 'object',
                properties: {
                    artifactId: { type: 'string', description: 'The artifact ID from get_artifacts.' },
                    projectId: projectIdSchema,
                },
                required: ['artifactId'],
            },
        },
    },
}

module.exports = {
    ARTIFACT_TOOL_KEY,
    ARTIFACT_TOOL_NAMES,
    DELETE_ARTIFACT_TOOL_NAME,
    ARTIFACT_TOOL_SCHEMAS,
    isArtifactToolName,
}
