import React from 'react';
import './CallFiles.css';
import type { ConversationFile } from '../../api/types';
import { useChatFormat, useLabels, useStorageClient } from '../../store/hooks';
import {
    DownloadButton,
    FilePreview,
    FileRow,
    ROW_KIND_LABEL,
    actionOnItem,
    fileTitle,
    rowErrorText,
    rowKindOf,
    useStoredImage,
    type RowErrorKey,
} from '../Files/FilesShared';

const { useCallback, useRef, useState } = React;

/**
 * The chat hears of a file a moment before the platform has recorded it, and
 * until then its download is a 404: asked again after each of these waits,
 * 15 s in all.
 */
export const RECORDING_RETRIES_MS: readonly number[] = [500, 1000, 2000, 4000, 8000];

/** One image as itself, opening in the viewer. */
const CallImage: React.FC<{ file: ConversationFile; onOpen: (file: ConversationFile) => void }> = ({ file, onOpen }) => {
    const labels = useLabels();
    const holderRef = useRef<HTMLButtonElement>(null);
    const image = useStoredImage(holderRef, file.download_url, RECORDING_RETRIES_MS);
    const state = image.url ? 'is-ready' : image.failed ? 'is-failed' : 'is-loading';
    return (
        <button
            ref={holderRef}
            type="button"
            className={`cb-call-image ${state}`}
            onClick={() => onOpen(file)}
            title={actionOnItem(labels, labels.previewFile, fileTitle(file))}
            aria-busy={state === 'is-loading' || undefined}
        >
            {image.url && <img src={image.url} alt={fileTitle(file)} decoding="async" onError={image.onError} />}
            {image.failed && labels.imageUnavailable}
        </button>
    );
};

/**
 * The files a turn's calls made or show the user (`common/callFiles.ts`), drawn
 * under those calls by their type: an image as itself, any other file as its row
 * in the files panel. Either opens in the viewer, which downloads it. A type that
 * should look otherwise is drawn otherwise here; no tool changes for it.
 */
export const CallFiles: React.FC<{ files: ConversationFile[] }> = ({ files }) => {
    const storage = useStorageClient();
    const format = useChatFormat();
    const { labels } = format;
    const [preview, setPreview] = useState<ConversationFile | null>(null);
    const [rowErrors, setRowErrors] = useState<Record<string, RowErrorKey | null>>({});
    const closePreview = useCallback(() => setPreview(null), []);
    const images = files.filter(file => rowKindOf(file) === 'image');
    const others = files.filter(file => rowKindOf(file) !== 'image');

    return (
        <div className="cb-call-files">
            {images.length > 0 && (
                <div className={`cb-call-images${images.length > 1 ? ' is-several' : ''}`}>
                    {images.map(file => <CallImage key={file.attachment_uuid} file={file} onOpen={setPreview} />)}
                </div>
            )}
            {others.length > 0 && (
                <ul className="cb-files-list">
                    {others.map(file => (
                        <FileRow
                            key={file.attachment_uuid}
                            file={file}
                            mark={null}
                            details={[
                                labels[ROW_KIND_LABEL[rowKindOf(file)]],
                                file.size_bytes > 0 ? format.fileSize(file.size_bytes) : '',
                            ]}
                            onPreview={setPreview}
                            error={rowErrorText(labels, rowErrors[file.attachment_uuid])}
                            actions={storage && (
                                <DownloadButton
                                    file={file}
                                    onDownload={target => storage.downloadFile(target)}
                                    onError={labelKey => setRowErrors(previous => ({ ...previous, [file.attachment_uuid]: labelKey }))}
                                />
                            )}
                        />
                    ))}
                </ul>
            )}
            <FilePreview file={preview} onClose={closePreview} />
        </div>
    );
};
