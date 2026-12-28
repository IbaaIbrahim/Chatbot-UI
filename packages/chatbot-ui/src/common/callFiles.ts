import { normalizeConversationFile, type StorageClient } from '../api/StorageClient';
import { parseToolOutput } from '../api/toolOutput';
import type { ConversationFile } from '../api/types';
import type { MessageStep } from '../components/MessageBubble/MessageBubble';
import type { ActivityItem } from './activity';

/**
 * Where a call's result names files for the user to see: the ones the call made
 * (`generate_image`'s picture), and the ones it shows them (`send_user_file`,
 * for a file of an earlier message). Any platform tool may name some: the
 * library reads the list, never the tool's name, and draws each file by its type.
 */
const FILE_LIST_KEYS = ['generated_files', 'sent_files'] as const;

/** Where a stored file is downloaded from: a turn's, and a project's. */
type FileUrls = Pick<StorageClient, 'fileDownloadUrl' | 'projectFileDownloadUrl'>;

/** The files of the calls in the item before it. `id` is that item's first step's. */
export interface CallFilesItem {
    type: 'files';
    id: string;
    files: ConversationFile[];
}

/** The files these calls name, in order. */
export function callFilesOf(steps: readonly MessageStep[], urls: FileUrls): ConversationFile[] {
    return steps.flatMap(step => (step.toolStatus === 'completed' ? filesInResult(step.toolResult, urls) : []));
}

/**
 * The items as drawn, each followed by the files its calls name. Items of their
 * own, as a section of the working is closed by default and a file for the user
 * is not part of the working. A file named twice in one answer is drawn once,
 * where it was first.
 */
export function withCallFiles(
    items: readonly ActivityItem[],
    urls: FileUrls,
): Array<ActivityItem | CallFilesItem> {
    const drawn = new Set<string>();
    return items.flatMap((item): Array<ActivityItem | CallFilesItem> => {
        const steps = item.type === 'activity' ? item.steps : [item.step];
        const files: ConversationFile[] = [];
        for (const file of callFilesOf(steps, urls)) {
            if (drawn.has(file.attachment_uuid)) continue;
            drawn.add(file.attachment_uuid);
            files.push(file);
        }
        return files.length > 0 ? [item, { type: 'files', id: steps[0].id, files }] : [item];
    });
}

function filesInResult(result: unknown, urls: FileUrls): ConversationFile[] {
    // Asked on every streamed token: a result that names no file is not parsed.
    if (typeof result === 'string' && !FILE_LIST_KEYS.some(key => result.includes(key))) return [];
    const output = parseToolOutput(result);
    return FILE_LIST_KEYS
        .flatMap(key => (Array.isArray(output?.[key]) ? output[key] : []))
        .map(entry => normalizeConversationFile(
            entry,
            (job, file) => urls.fileDownloadUrl(job, file),
            (project, file) => urls.projectFileDownloadUrl(project, file),
        ))
        .filter((file): file is ConversationFile => file !== null);
}
