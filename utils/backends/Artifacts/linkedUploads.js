import {
    UPLOAD_SOURCES,
    getUploadSourcePath,
    mergeLinkedUploads,
    sourceTitle,
} from '../../../functions/Artifacts/linkedUploadsModel'

// Linked uploads are found by the server (functions/Artifacts/linkedUploadsIndex.js, AT-2860); the
// browser only asks for them. It used to assemble them from live listeners on every source
// collection and every conversation of the project, which flooded the Firestore client.
export { UPLOAD_SOURCES, getUploadSourcePath, mergeLinkedUploads, sourceTitle }
