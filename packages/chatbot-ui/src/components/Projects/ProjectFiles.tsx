import React from 'react';
import type { ConversationFile } from '../../api/types';
import { StorageRequestError, type StorageClient } from '../../api/StorageClient';
import { UPLOAD_ACCEPT } from '../../common/attachmentUtils';
import { formatPlural } from '../../common/labels';
import { MAX_PROJECT_FILES } from '../../common/projects';
import { toUpload, uploadProblemText, type UploadProblem } from '../../common/uploads';
import { useStableId } from '../../common/useStableId';
import { useChatFormat } from '../../store/hooks';
import {
    DownloadButton,
    FilePreview,
    FileRow,
    FilesSkeleton,
    RemoveButton,
    baseDetails,
    fileTitle,
    rowErrorText,
    type RowErrorKey,
} from '../Files/FilesShared';

const { useCallback, useEffect, useRef, useState } = React;

const HTTP_CONFLICT = 409;

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; files: ConversationFile[] };

/** Why the storage API did not take a file: a project that is full, or its own words. */
function problemOf(error: unknown): UploadProblem {
    if (!(error instanceof StorageRequestError)) return { key: 'uploadFailed' };
    if (error.status === HTTP_CONFLICT) return { key: 'projectFilesFull', values: { limit: MAX_PROJECT_FILES } };
    return error.status > 0 ? { text: error.message } : { key: error.labelKey, values: error.labelValues };
}

/** The files every chat in the project can open: added, looked at and removed. */
export const ProjectFiles: React.FC<{ projectId: string; storage: StorageClient }> = ({ projectId, storage }) => {
    const format = useChatFormat();
    const { labels } = format;
    const headingId = useStableId('cb-project-files');
    const inputRef = useRef<HTMLInputElement>(null);
    const [load, setLoad] = useState<Load>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const [uploading, setUploading] = useState(0);
    const [problem, setProblem] = useState<UploadProblem | null>(null);
    const [preview, setPreview] = useState<ConversationFile | null>(null);
    const [rowErrors, setRowErrors] = useState<Record<string, RowErrorKey | null>>({});
    const [removeFailed, setRemoveFailed] = useState<string | null>(null);
    const closePreview = useCallback(() => setPreview(null), []);

    useEffect(() => {
        let isCurrent = true;
        setLoad({ status: 'loading' });
        storage.listProjectFiles(projectId).then(
            files => { if (isCurrent) setLoad({ status: 'ready', files }); },
            () => { if (isCurrent) setLoad({ status: 'failed' }); }
        );
        return () => {
            isCurrent = false;
        };
    }, [storage, projectId, attempt]);

    const change = (next: (files: ConversationFile[]) => ConversationFile[]) =>
        setLoad(before => (before.status === 'ready' ? { status: 'ready', files: next(before.files) } : before));

    // One after another, so the files keep their order and a full project stops the rest.
    const add = async (picked: File[]) => {
        setProblem(null);
        setUploading(picked.length);
        for (const each of picked) {
            const upload = toUpload(each);
            if ('problem' in upload) {
                setProblem(upload.problem);
            } else {
                try {
                    const file = await storage.addProjectFile(projectId, upload.file);
                    change(files => [file, ...files]);
                } catch (error) {
                    setProblem(problemOf(error));
                    if (error instanceof StorageRequestError && error.status === HTTP_CONFLICT) break;
                }
            }
            setUploading(left => left - 1);
        }
        setUploading(0);
    };

    const remove = (file: ConversationFile) => {
        setRemoveFailed(null);
        storage.removeProjectFile(projectId, file.attachment_uuid).then(
            () => change(files => files.filter(each => each.attachment_uuid !== file.attachment_uuid)),
            () => setRemoveFailed(file.attachment_uuid)
        );
    };

    return (
        <section className="cb-project-section" aria-labelledby={headingId}>
            <div className="cb-project-section-head">
                <h3 id={headingId}>{labels.projectFiles}</h3>
                <button
                    type="button"
                    className="cb-files-text-btn"
                    disabled={uploading > 0}
                    onClick={() => inputRef.current?.click()}
                >
                    {labels.projectAddFiles}
                </button>
                <input
                    ref={inputRef}
                    type="file"
                    hidden
                    multiple
                    accept={UPLOAD_ACCEPT}
                    onChange={event => {
                        void add(Array.from(event.target.files ?? []));
                        // The same file may be picked again after a failure.
                        event.target.value = '';
                    }}
                />
            </div>
            <p className="cb-project-hint" aria-live="polite">
                {uploading > 0
                    ? formatPlural(labels.uploadingFiles, uploading, { count: format.number(uploading) }, format.locale)
                    : labels.projectFilesHint}
            </p>
            {problem && <p className="cb-project-error" role="alert">{uploadProblemText(problem, format)}</p>}
            {load.status === 'loading' && <FilesSkeleton variant="rows" count={2} />}
            {load.status === 'failed' && (
                <div className="cb-files-state" role="alert">
                    <p>{labels.projectFilesLoadFailed}</p>
                    <button type="button" className="cb-files-text-btn" onClick={() => setAttempt(count => count + 1)}>
                        {labels.retry}
                    </button>
                </div>
            )}
            {load.status === 'ready' && load.files.length > 0 && (
                <ul className="cb-files-list">
                    {load.files.map(file => (
                        <FileRow
                            key={file.attachment_uuid}
                            file={file}
                            mark={null}
                            details={baseDetails(file, format)}
                            onPreview={setPreview}
                            error={removeFailed === file.attachment_uuid
                                ? labels.projectRemoveFileFailed
                                : rowErrorText(labels, rowErrors[file.attachment_uuid])}
                            actions={(
                                <>
                                    <DownloadButton
                                        file={file}
                                        onDownload={target => storage.downloadFile(target)}
                                        onError={key => setRowErrors(before => ({ ...before, [file.attachment_uuid]: key }))}
                                    />
                                    <RemoveButton
                                        label={labels.projectRemoveFile}
                                        confirmLabel={labels.confirmProjectRemoveFile}
                                        item={fileTitle(file)}
                                        onRemove={() => remove(file)}
                                    />
                                </>
                            )}
                        />
                    ))}
                </ul>
            )}
            <FilePreview file={preview} onClose={closePreview} />
        </section>
    );
};
