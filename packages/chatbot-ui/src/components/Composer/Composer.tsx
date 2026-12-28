import React from 'react';
import './Composer.css';
import { AttachedFile } from '../../api/types';
import { netFetch } from '../../common/localNetwork';
import { formatLabel, type LabelKey } from '../../common/labels';
import { describeLabelledError } from '../../common/i18n';
import { UsageIndicator } from '../UsageIndicator/UsageIndicator';
import { CreditNotice } from '../CreditNotice/CreditNotice';
import { ChatPicker } from '../ChatPicker/ChatPicker';
import { ComposerMenu } from '../ComposerMenu/ComposerMenu';
import { SkillPicker } from '../SkillPicker/SkillPicker';
import { ComposerHighlights } from './ComposerHighlights';
import { useChatPicker } from './useChatPicker';
import { useSkillPicker } from './useSkillPicker';
import { useStableId } from '../../common/useStableId';
import { estimateDirection } from '../../common/direction';
import type { TextEdit } from '../../common/typedToken';
import {
    resolveStorageUploadUrl,
    parseUploadedFileResponse,
    uploadableType,
    UPLOAD_ACCEPT,
} from '../../common/attachmentUtils';
import { useChatActions, useChatFormat, useChatRuntime, useChatState, useIcons } from '../../store/hooks';

const { useState, useRef, useEffect, useLayoutEffect, useCallback, useImperativeHandle } = React;

export interface ComposerHandle {
    focus: () => void;
    /** Replace the text in the input. */
    setText: (text: string) => void;
    directToolCall?: (toolSlug: string, toolInput: any) => Promise<any>;
    getAttachedFiles: () => AttachedFile[];
    clearAttachedFiles: () => void;
}

/**
 * Per-instance overrides only. Everything shared — whether a turn is running,
 * the tools, which controls exist — comes from the provider, so two composers
 * on one page agree about all of it.
 */
export interface ComposerProps {
    /** Overrides the chat's own busy state, for a host with work of its own in flight. */
    disabled?: boolean;
    /** Overrides `labels.composerPlaceholder` for this composer only. */
    placeholder?: string;
    /**
     * @deprecated No effect since 4.6: the tools menu went with the platform's
     * `GET /v1/user/tools/enablable`. Accepted so a host passing it still builds.
     */
    toolMenuPlacement?: 'above' | 'center';
    className?: string;
}

const MAX_FILE_SIZE = 25 * 1024 * 1024;

/**
 * The chip's icon. Not `AttachmentViewer`'s `getFileIcon`: importing that
 * module loads react-pdf, which needs `DOMMatrix`, and the composer's tests
 * render it in a jsdom that has none.
 */
const getFileIcon = (contentType?: string | null): string => {
    if (!contentType) return '\u{1F4CE}';
    if (contentType.startsWith('image/')) return '\u{1F5BC}\u{FE0F}';
    if (contentType === 'application/pdf') return '\u{1F4C4}';
    if (contentType.includes('spreadsheetml') || contentType === 'application/vnd.ms-excel') return '\u{1F4CA}';
    if (contentType.startsWith('text/')) return '\u{1F4DD}';
    return '\u{1F4CE}';
};
const MAX_TEXTAREA_HEIGHT_PX = 180;

/**
 * Why an upload did not happen: a label and its values — written when the
 * notice renders, so it follows the chat's language — or the storage API's
 * own reason, as it gave it.
 */
type UploadError =
    | { key: LabelKey; values?: Record<string, string | number> }
    | { text: string };

/**
 * The usage ring, subscribed on its own: the summary is rebuilt as the turn
 * streams, and only this needs to redraw when it is.
 */
const ComposerUsage: React.FC = () => {
    const usage = useChatState(s => s.usageSummary);
    const details = useChatState(s => s.config.composer.usageDetails);
    return usage ? <UsageIndicator summary={usage} details={details} /> : null;
};

export const Composer = React.forwardRef<ComposerHandle, ComposerProps>(({
    disabled: disabledProp,
    placeholder: placeholderProp,
    className = '',
}, ref) => {
    const storageApiUrl = useChatState(s => s.storageApiUrl);
    const accessToken = useChatState(s => s.accessToken);
    const registeredTools = useChatState(s => s.registeredTools);
    const isBusy = useChatState(s => s.isThinking || s.isResuming);
    const isStopping = useChatState(s => s.isStopping);
    const canStop = useChatState(s => s.canStop);
    const hasPendingQuestions = useChatState(s => s.pendingQuestions !== null);
    const composerConfig = useChatState(s => s.config.composer);
    const hasMessages = useChatState(s => s.messages.length > 0);
    // A request sent now would not be admitted: the notice above says why.
    const outOfCredits = useChatState(s => s.config.composer.creditAlerts && s.credits?.can_run === false);
    const canPickSkills = useChatState(s => s.canPickSkills);
    const skills = useChatState(s => s.skills);
    const skillsStatus = useChatState(s => s.skillsStatus);
    const canSwitchMcpServers = useChatState(s => s.canSwitchMcpServers);
    const creditNoticeId = useStableId('cb-credit-notice');
    const pickerId = useStableId('cb-composer-picker');
    const actions = useChatActions();
    const { registerComposer } = useChatRuntime();
    const format = useChatFormat();
    const { labels } = format;
    const icons = useIcons();

    const disabled = disabledProp ?? (isBusy || hasPendingQuestions);
    // The next message can be written while a turn runs, and sent once it is over: the
    // platform starts turns too, and one of those must not take the box from the user.
    const canType = !(disabledProp ?? hasPendingQuestions);
    const placeholder = placeholderProp
        ?? (hasPendingQuestions ? labels.questionnairePlaceholder : labels.composerPlaceholder);

    const compact = composerConfig.density === 'compact'
        || (composerConfig.density === 'auto' && hasMessages);
    const compactRef = useRef(compact);
    compactRef.current = compact;
    // Whether a compact composer has given its text the full width. See adjustHeight.
    const [multiline, setMultiline] = useState(false);

    const [input, setInput] = useState('');
    // A caret to restore once the text set with it has rendered.
    const pendingCaretRef = useRef<number | null>(null);
    const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
    const attachedFilesRef = useRef<AttachedFile[]>(attachedFiles);
    attachedFilesRef.current = attachedFiles;

    const [uploadingCount, setUploadingCount] = useState(0);
    const [uploadError, setUploadError] = useState<UploadError | null>(null);
    const [isDragging, setIsDragging] = useState(false);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const highlightsRef = useRef<HTMLDivElement>(null);
    const tokenRef = useRef<HTMLSpanElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const dragCounterRef = useRef(0);

    const directToolCall = useCallback(async (toolSlug: string, toolInput: any): Promise<any> => {
        const registeredTool = registeredTools[toolSlug];
        if (registeredTool && 'run' in registeredTool && registeredTool.run) {
            return registeredTool.run(toolInput, { tool_slug: toolSlug, step_uuid: '' });
        }
        throw new Error(`No direct tool handler available for '${toolSlug}'`);
    }, [registeredTools]);

    useImperativeHandle(ref, () => ({
        focus: () => textareaRef.current?.focus(),
        setText: setInput,
        directToolCall,
        getAttachedFiles: () => attachedFilesRef.current,
        clearAttachedFiles: () => setAttachedFiles([]),
    }));

    // So `useChatActions().focusComposer()` / `setComposerText()` reach this
    // composer from anywhere in the host.
    useEffect(() => registerComposer({
        focus: () => textareaRef.current?.focus(),
        setText: setInput,
    }), [registerComposer]);

    // Cleanup object URLs on unmount
    useEffect(() => {
        return () => {
            attachedFilesRef.current.forEach(f => {
                if (f.localBlobUrl) {
                    try {
                        URL.revokeObjectURL(f.localBlobUrl);
                    } catch {
                        // Already revoked.
                    }
                }
            });
        };
    }, []);

    /**
     * Lay the text behind the field exactly under the field's own: the same
     * width, which a scrollbar takes from (at the left, right to left), and
     * scrolled as far.
     */
    const alignHighlights = useCallback(() => {
        const textarea = textareaRef.current;
        const highlights = highlightsRef.current;
        if (!textarea || !highlights) return;
        highlights.style.left = `${textarea.clientLeft}px`;
        highlights.style.right = `${textarea.offsetWidth - textarea.clientLeft - textarea.clientWidth}px`;
        highlights.scrollTop = textarea.scrollTop;
    }, []);

    /**
     * Fit the box to its text.
     *
     * An empty box keeps its natural one-row height rather than being measured:
     * the measurement includes the placeholder, and a composer laid out narrow
     * for a moment — mid-move into a host's fullscreen page — wrapped it into a
     * box several rows tall that stayed that way until the user typed.
     *
     * A compact composer keeps its text beside the buttons until the text needs
     * a second line, then gives it the full width — and keeps it there until the
     * box is emptied. Returning to one row as soon as the text fit again would
     * re-wrap it at the narrower width and flip the layout straight back, so a
     * line ending near the edge would make the box flicker on every keystroke.
     */
    const adjustHeight = useCallback(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;
        textarea.style.height = 'auto';
        if (!textarea.value) {
            textarea.style.height = '';
            setMultiline(false);
            return;
        }
        if (compactRef.current
            && (textarea.value.includes('\n') || textarea.scrollHeight > textarea.clientHeight + 1)) {
            setMultiline(true);
        }
        textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`;
        alignHighlights();
    }, [alignHighlights]);

    // Before paint, so a keystroke never shows a box of the previous height, and
    // again when the layout changes under the text.
    useLayoutEffect(() => {
        adjustHeight();
    }, [input, compact, multiline, adjustHeight]);

    // The same text wraps to a different height at a different width — a mode
    // switch, a sidebar opening — so the box is re-fitted whenever its width changes.
    useEffect(() => {
        const textarea = textareaRef.current;
        if (!textarea || typeof ResizeObserver === 'undefined') return undefined;
        let fittedWidth = textarea.clientWidth;
        const observer = new ResizeObserver(() => {
            if (textarea.clientWidth === fittedWidth) return;
            fittedWidth = textarea.clientWidth;
            adjustHeight();
        });
        observer.observe(textarea);
        return () => observer.disconnect();
    }, [adjustHeight]);

    const isUploading = uploadingCount > 0;
    const hasText = Boolean(input.trim());
    const hasFiles = attachedFiles.length > 0;
    const canSend = (hasText || hasFiles) && !disabled && !isUploading && !outOfCredits;

    /** Put the caret where `pendingCaretRef` says, once the text set with it has rendered. */
    const applyPendingCaret = useCallback(() => {
        const position = pendingCaretRef.current;
        const textarea = textareaRef.current;
        if (position === null || !textarea) return;
        pendingCaretRef.current = null;
        textarea.focus();
        textarea.setSelectionRange(position, position);
    }, []);

    useLayoutEffect(() => {
        applyPendingCaret();
    }, [input, applyPendingCaret]);

    const applyEdit = useCallback(({ text, caret }: TextEdit) => {
        pendingCaretRef.current = caret;
        // The same text renders nothing new for the effect above to act on,
        // so the caret moves now.
        if (text === input) applyPendingCaret();
        else setInput(text);
    }, [input, applyPendingCaret]);

    // The `@` at the start of a word, its menu, and the chats the message names (since 6.0).
    const chatPicker = useChatPicker({ text: input, enabled: composerConfig.mentions && canType, applyEdit });
    // The `/` typed anywhere in the text, its menu, and the skill the message
    // runs (since 5.1): the text itself says which, as `/name`.
    const skillPicker = useSkillPicker({
        text: input, enabled: canPickSkills && canType, except: chatPicker.marks, applyEdit,
    });
    // The caret is at the end of one sign's token at most, so one menu is open at most.
    const pickerToken = skillPicker.token ?? chatPicker.token;
    const activeOption = skillPicker.token ? skillPicker.activeIndex : chatPicker.activeIndex;
    const hasOptions = skillPicker.token ? skillPicker.entries.length > 0 : chatPicker.token !== null;
    const optionId = (index: number) => `${pickerId}-option-${index}`;
    const openSkillPicker = () => skillPicker.openAt(textareaRef.current?.selectionEnd ?? input.length);

    const uploadFile = useCallback(async (picked: File): Promise<AttachedFile | null> => {
        const type = uploadableType(picked);
        if (!type) {
            setUploadError({ key: 'unsupportedFileType', values: { type: picked.type || picked.name } });
            return null;
        }
        // Sent under the type it was accepted as: a .docx the browser left
        // untyped reaches the storage API as Word, not octet-stream.
        const file = type === picked.type
            ? picked
            : new File([picked], picked.name, { type, lastModified: picked.lastModified });

        if (file.size > MAX_FILE_SIZE) {
            setUploadError({ key: 'fileTooLarge', values: { size: file.size, max: MAX_FILE_SIZE } });
            return null;
        }

        if (!storageApiUrl) {
            setUploadError({ key: 'uploadNeedsStorageUrl' });
            return null;
        }
        if (!accessToken) {
            setUploadError({ key: 'uploadNeedsToken' });
            return null;
        }

        setUploadingCount(prev => prev + 1);
        setUploadError(null);

        try {
            const formData = new FormData();
            formData.append('file', file);

            const response = await netFetch(resolveStorageUploadUrl(storageApiUrl), {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                },
                body: formData,
            });

            if (!response.ok) {
                const errData = await response.json().catch(() => ({}));
                const reason = errData.detail || errData.message;
                // The storage API's reason as it gave it; without one, the label.
                setUploadError(typeof reason === 'string' && reason.trim()
                    ? { text: reason }
                    : { key: 'uploadFailedStatus', values: { status: response.status } });
                return null;
            }

            const parsed = parseUploadedFileResponse(await response.json(), file);

            // Generate a local blob URL for immediate local preview
            let localBlobUrl: string | undefined;
            try {
                localBlobUrl = URL.createObjectURL(file);
            } catch {
                localBlobUrl = undefined;
            }

            return {
                file_id: parsed.file_id,
                filename: parsed.filename,
                content_type: parsed.content_type,
                size_bytes: parsed.size_bytes,
                url: parsed.url,
                localBlobUrl,
            };
        } catch (err: any) {
            console.error('[chatbot-ui] uploading a file failed', err);
            const key = (err as { labelKey?: LabelKey } | null)?.labelKey;
            setUploadError(key ? { key } : { key: 'uploadFailed' });
            return null;
        } finally {
            setUploadingCount(prev => Math.max(0, prev - 1));
        }
    }, [storageApiUrl, accessToken]);

    const handleFileSelect = useCallback(async (files: FileList | File[]) => {
        for (const file of Array.from(files)) {
            const uploaded = await uploadFile(file);
            if (uploaded) {
                setAttachedFiles(prev => [...prev, uploaded]);
            }
        }
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    }, [uploadFile]);

    const removeFile = useCallback((fileId: string) => {
        setAttachedFiles(prev => {
            const file = prev.find(f => f.file_id === fileId);
            if (file?.localBlobUrl) {
                try {
                    URL.revokeObjectURL(file.localBlobUrl);
                } catch {
                    // Already revoked.
                }
            }
            return prev.filter(f => f.file_id !== fileId);
        });
    }, []);

    const handleSend = () => {
        if (!canSend) return;
        // As written: a chosen skill is the `/name` in the text, and goes
        // beside it as `invoked_skill`. A `/name` that names none is text.
        // A chosen chat is the `@title` in the text, and goes as a link to it.
        const textToSend = chatPicker.linked(input.trim());
        const skill = skillPicker.invokedSkill;
        const filesToSend = attachedFiles.length > 0 ? [...attachedFiles] : undefined;
        setInput('');
        skillPicker.reset();
        chatPicker.reset();
        setAttachedFiles([]);
        setUploadError(null);

        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
        }

        void actions.sendMessage(textToSend, filesToSend, skill ? { invokedSkill: skill.name } : undefined);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (skillPicker.onKey(e) || chatPicker.onKey(e)) return;
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const handleDragEnter = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current += 1;
        if (e.dataTransfer?.types?.includes('Files')) {
            setIsDragging(true);
        }
    }, []);

    const handleDragLeave = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current -= 1;
        if (dragCounterRef.current === 0) {
            setIsDragging(false);
        }
    }, []);

    const handleDragOver = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
    }, []);

    const handleDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        dragCounterRef.current = 0;

        if (composerConfig.attachments && e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
            handleFileSelect(e.dataTransfer.files);
        }
    }, [composerConfig.attachments, handleFileSelect]);

    /** The notice's text, in the language in force now. */
    const uploadErrorText = (error: UploadError): string => {
        if ('text' in error) return error.text;
        if (error.key === 'fileTooLarge') {
            return formatLabel(labels.fileTooLarge, {
                size: format.fileSize(Number(error.values?.size ?? 0)),
                max: format.fileSize(Number(error.values?.max ?? 0)),
            });
        }
        return describeLabelledError({ labelKey: error.key, labelValues: error.values }, labels, format.locale)
            ?? labels.uploadFailed;
    };

    const showMic = composerConfig.mic && Boolean(composerConfig.onVoiceInput);
    const showFooter = composerConfig.disclaimer || composerConfig.usage;
    const hasNotices = hasFiles || isUploading || Boolean(uploadError);
    // Its own direction, from the words typed: an English question in a
    // right-to-left page starts at the left. With none yet it is the chat's —
    // the placeholder's too.
    const direction = estimateDirection(input);
    const chooseFiles = () => fileInputRef.current?.click();
    const cannotAttach = disabled || isUploading || !storageApiUrl;

    const composerClasses = [
        'cb-composer',
        compact ? 'cb-composer--compact' : null,
        compact && multiline ? 'cb-composer--multiline' : null,
        isDragging ? 'cb-dragging' : null,
        className || null,
    ].filter(Boolean).join(' ');

    return (
        <div
            className={composerClasses}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
        >
            {isDragging && composerConfig.attachments && (
                <div className="cb-drag-overlay">
                    <div className="cb-drag-message">
                        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                            <polyline points="17 8 12 3 7 8" />
                            <line x1="12" y1="3" x2="12" y2="15" />
                        </svg>
                        <span>{labels.dropFiles}</span>
                    </div>
                </div>
            )}

            <CreditNotice id={creditNoticeId} />

            <div className="cb-composer-input-wrapper">
                <div className="cb-composer-upper">
                    {hasNotices && (
                        <div className="cb-composer-notices">
                            {hasFiles && (
                                <div className="cb-attached-files-list">
                                    {attachedFiles.map(f => (
                                        <div key={f.file_id} className="cb-attached-file-chip">
                                            <span className="cb-chip-icon">{getFileIcon(f.content_type)}</span>
                                            <span className="cb-chip-name cb-bidi" dir="auto">{f.filename}</span>
                                            <span className="cb-chip-size">{format.fileSize(f.size_bytes)}</span>
                                            <button
                                                type="button"
                                                className="cb-chip-remove"
                                                onClick={() => removeFile(f.file_id)}
                                                title={labels.removeAttachment}
                                                aria-label={labels.removeAttachment}
                                            >
                                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
                                                    <line x1="18" y1="6" x2="6" y2="18" />
                                                    <line x1="6" y1="6" x2="18" y2="18" />
                                                </svg>
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {isUploading && (
                                <div className="cb-upload-progress-bar">
                                    <div className="cb-upload-progress-text">
                                        <span className="cb-upload-spinner-inline" />
                                        {format.plural(labels.uploadingFiles, uploadingCount)}
                                    </div>
                                </div>
                            )}

                            {uploadError && (
                                <div className="cb-upload-error">
                                    <span className="cb-bidi" dir={estimateDirection(uploadErrorText(uploadError))}>{uploadErrorText(uploadError)}</span>
                                    <button
                                        type="button"
                                        className="cb-error-dismiss"
                                        onClick={() => setUploadError(null)}
                                        aria-label={labels.close}
                                    >
                                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
                                            <line x1="18" y1="6" x2="6" y2="18" />
                                            <line x1="6" y1="6" x2="18" y2="18" />
                                        </svg>
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    <div className="cb-composer-text">
                        <ComposerHighlights
                            ref={highlightsRef}
                            text={input}
                            marks={[...skillPicker.marks, ...chatPicker.marks]}
                            token={pickerToken}
                            tokenRef={tokenRef}
                            hint={labels.typeToFilter}
                            dir={direction}
                        />
                        <textarea
                            ref={textareaRef}
                            className="cb-composer-textarea"
                            dir={direction}
                            value={input}
                            onChange={(e) => {
                                setInput(e.target.value);
                                skillPicker.onType(e.target.value, e.target.selectionEnd);
                                chatPicker.onType(e.target.value, e.target.selectionEnd);
                            }}
                            onSelect={(e) => {
                                skillPicker.onCaret(e.currentTarget.selectionEnd);
                                chatPicker.onCaret(e.currentTarget.selectionEnd);
                            }}
                            onScroll={alignHighlights}
                            onKeyDown={handleKeyDown}
                            // Leaving the box closes the picker; a press on one
                            // of its rows does not leave it.
                            onBlur={() => {
                                skillPicker.close();
                                chatPicker.close();
                            }}
                            placeholder={placeholder}
                            aria-label={placeholder}
                            // The picker's list and its active row, while it is
                            // open: focus stays here, as in a combobox.
                            aria-autocomplete={canPickSkills || composerConfig.mentions ? 'list' : undefined}
                            aria-controls={pickerToken ? pickerId : undefined}
                            aria-activedescendant={hasOptions ? optionId(activeOption) : undefined}
                            disabled={!canType}
                            rows={1}
                        />
                    </div>

                    <div className="cb-composer-actions">
                        <div className="cb-actions-left">
                            {composerConfig.attachments && (
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    multiple
                                    onChange={(e) => e.target.files && handleFileSelect(e.target.files)}
                                    accept={UPLOAD_ACCEPT}
                                    style={{ display: 'none' }}
                                    disabled={disabled || isUploading}
                                />
                            )}
                            {canPickSkills || canSwitchMcpServers ? (
                                <ComposerMenu
                                    disabled={disabled}
                                    files={composerConfig.attachments ? {
                                        onAdd: chooseFiles,
                                        disabled: cannotAttach,
                                        title: storageApiUrl ? undefined : labels.attachmentsUnavailable,
                                    } : null}
                                    onOpenSkills={canPickSkills ? openSkillPicker : null}
                                />
                            ) : composerConfig.attachments && (
                                <button
                                    type="button"
                                    className="cb-action-btn cb-plus-btn"
                                    onClick={chooseFiles}
                                    disabled={cannotAttach}
                                    title={storageApiUrl ? labels.addAttachment : labels.attachmentsUnavailable}
                                    aria-label={labels.addAttachment}
                                >
                                    {icons.attach}
                                </button>
                            )}
                        </div>

                        <div className="cb-actions-right">
                            {showMic && (
                                <button
                                    type="button"
                                    className="cb-action-btn cb-mic-btn"
                                    title={labels.voiceInput}
                                    aria-label={labels.voiceInput}
                                    onClick={composerConfig.onVoiceInput}
                                >
                                    {icons.mic}
                                </button>
                            )}

                            {canStop && isBusy ? (
                                <button
                                    type="button"
                                    className="cb-send-btn cb-stop-btn active"
                                    onClick={() => void actions.stopTurn()}
                                    disabled={isStopping}
                                    title={isStopping ? labels.stopping : labels.stop}
                                    aria-label={isStopping ? labels.stopping : labels.stop}
                                >
                                    {icons.stop}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className={`cb-send-btn ${canSend ? 'active' : ''}`}
                                    onClick={handleSend}
                                    disabled={!canSend}
                                    title={isUploading ? labels.waitingForUploads : labels.send}
                                    aria-label={labels.send}
                                    aria-describedby={outOfCredits ? creditNoticeId : undefined}
                                >
                                    {icons.send}
                                </button>
                            )}
                        </div>
                    </div>
                </div>
                {skillPicker.token && (
                    <SkillPicker
                        id={pickerId}
                        anchorRef={tokenRef}
                        entries={skillPicker.entries}
                        activeIndex={skillPicker.activeIndex}
                        query={skillPicker.token.query}
                        status={skillsStatus}
                        hasSkills={skills.length > 0}
                        optionId={optionId}
                        onActivate={skillPicker.activate}
                        onHover={skillPicker.setActiveIndex}
                    />
                )}
                {chatPicker.token && (
                    <ChatPicker
                        id={pickerId}
                        anchorRef={tokenRef}
                        chats={chatPicker.chats}
                        activeIndex={chatPicker.activeIndex}
                        optionId={optionId}
                        onActivate={chatPicker.activate}
                        onHover={chatPicker.setActiveIndex}
                    />
                )}
            </div>

            {showFooter && (
                <div className="cb-composer-footer">
                    {composerConfig.disclaimer && <span className="cb-composer-footer-note">{labels.disclaimer}</span>}
                    {composerConfig.usage && <ComposerUsage />}
                </div>
            )}
        </div>
    );
});

Composer.displayName = 'Composer';

export const ChatComposer = Composer;
