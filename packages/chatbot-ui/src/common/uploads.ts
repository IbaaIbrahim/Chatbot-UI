/**
 * A file the user picks, for a message or for a project: whether it may be uploaded, as
 * what, and the words for why not.
 */
import type { ChatFormat } from './i18n';
import { describeLabelledError } from './i18n';
import { formatLabel, type LabelKey } from './labels';
import { uploadableType } from './attachmentUtils';

/** The largest file the storage API takes (`MAX_FILE_SIZE_BYTES` in its `attachments/rules.py`). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Why an upload did not happen: a label and its values — written when the
 * notice renders, so it follows the chat's language — or the storage API's
 * own reason, as it gave it.
 */
export type UploadProblem =
    | { key: LabelKey; values?: Record<string, string | number> }
    | { text: string };

/** The file as it is uploaded, or why it may not be. */
export function toUpload(picked: File): { file: File } | { problem: UploadProblem } {
    const type = uploadableType(picked);
    if (!type) return { problem: { key: 'unsupportedFileType', values: { type: picked.type || picked.name } } };
    if (picked.size > MAX_UPLOAD_BYTES) {
        return { problem: { key: 'fileTooLarge', values: { size: picked.size, max: MAX_UPLOAD_BYTES } } };
    }
    // Sent under the type it was accepted as: a .docx the browser left
    // untyped reaches the storage API as Word, not octet-stream.
    return {
        file: type === picked.type
            ? picked
            : new File([picked], picked.name, { type, lastModified: picked.lastModified }),
    };
}

/** The problem in the language in force now. */
export function uploadProblemText(problem: UploadProblem, format: ChatFormat): string {
    if ('text' in problem) return problem.text;
    const { labels } = format;
    if (problem.key === 'fileTooLarge') {
        return formatLabel(labels.fileTooLarge, {
            size: format.fileSize(Number(problem.values?.size ?? 0)),
            max: format.fileSize(Number(problem.values?.max ?? 0)),
        });
    }
    return describeLabelledError({ labelKey: problem.key, labelValues: problem.values }, labels, format.locale)
        ?? labels.uploadFailed;
}
