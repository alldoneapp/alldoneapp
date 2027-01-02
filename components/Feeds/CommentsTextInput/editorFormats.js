import Quill from 'quill'

import Hashtag from './autoformat/formats/hashtag'
import CommentTagFormat from './autoformat/formats/commentTagFormat'
import Attachment from './autoformat/formats/attachment'
import CustomImageFormat from './autoformat/formats/customImageFormat'
import Mention from './autoformat/formats/mention'
import Url from './autoformat/formats/url'
import Email from './autoformat/formats/email'
import Karma from './autoformat/formats/karma'
import VideoFormat from './autoformat/formats/videoFormat'
import TaskTagFormat from './autoformat/formats/taskTagFormat'
import ArtifactEmbed from './autoformat/formats/artifactEmbed'
import MilestoneTag from './autoformat/formats/milestoneTag'
import Autoformat, { AutoformatHelperAttribute } from './autoformat/modules/autoformat'
import MarkdownTableFormat from '../../NotesView/NotesDV/EditorView/MarkdownTableFormat'
import { setEditorFormatsRegistration } from './editorFormatsRegistry'

let registered = false

/**
 * Registers the app's text formats with Quill, once. Quill keeps them globally, and every editor needs
 * them: the note editor, each comment and chat field, and the hidden editors that copy text or rewrite a
 * note. An editor built before this call drops or rejects mentions, links, attachments and so on, so
 * whatever creates an editor calls it first. A function and not an import side effect, because the
 * formats and the text fields import each other: while the modules are still loading, some formats
 * may not exist yet.
 */
export function registerEditorFormats() {
    if (registered) return
    registered = true

    const Size = Quill.import('formats/size')
    Size.whitelist = ['extra-small', 'small', 'medium', 'large']
    Quill.register(Size, true)

    const Font = Quill.import('formats/font')
    Font.whitelist = ['arial', 'comic-sans', 'courier-new', 'georgia', 'helvetica', 'lucida']
    Quill.register(Font, true)

    Quill.register({
        'modules/autoformat': Autoformat,
        'formats/hashtag': Hashtag,
        'formats/mention': Mention,
        'formats/url': Url,
        'formats/email': Email,
        'formats/commentTagFormat': CommentTagFormat,
        'formats/attachment': Attachment,
        'formats/customImageFormat': CustomImageFormat,
        'formats/videoFormat': VideoFormat,
        'formats/taskTagFormat': TaskTagFormat,
        'formats/artifactEmbed': ArtifactEmbed,
        'formats/markdownTable': MarkdownTableFormat,
        'formats/autoformat-helper': AutoformatHelperAttribute,
        'formats/karma': Karma,
        'formats/milestoneTag': MilestoneTag,
    })

    const LinkFormat = Quill.import('formats/link')
    const builtInFunc = LinkFormat.sanitize
    LinkFormat.sanitize = function customSanitizeLinkInput(linkValueInput) {
        let val = linkValueInput

        // do nothing, since this implies user's already using a custom protocol
        if (/^\w+:/.test(val));
        else if (!/^https?:/.test(val)) val = 'https://' + val

        return builtInFunc.call(this, val) // retain the built-in logic
    }
}

setEditorFormatsRegistration(registerEditorFormats)
