import React from 'react';
import './Composer.css';
import { AttachedFile } from '../../api/types';
import { netFetch } from '../../common/localNetwork';
import { formatLabel, type LabelKey } from '../../common/labels';
import { describeLabelledError } from '../../common/i18n';
import { UsageIndicator } from '../UsageIndicator/UsageIndicator';
import { CreditNotice } from '../CreditNotice/CreditNotice';
import { SkillPicker, type SkillPickerEntry } from '../SkillPicker/SkillPicker';
import { SkillChip } from '../SkillPicker/SkillChip';
import { useStableId } from '../../common/useStableId';
import {
    filterSkills,
    groupSkills,
    skillPrompt,
    slashTokenAt,
    typedSkill,
    withoutSkillPrefix,
    type ChatSkill,
} from '../../common/skills';
import {
    resolveStorageUploadUrl,
    parseUploadedFileResponse,
    uploadableType,
    UPLOAD_ACCEPT,
} from '../../common/attachmentUtils';
import { useChatActions, useChatFormat, useChatRuntime, useChatState, useIcons } from '../../store/hooks';

const { useState, useRef, useEffect, useLayoutEffect, useCallback, useImperativeHandle, useMemo } = React;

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
    const canManageSkills = useChatState(s => s.canManageSkills);
    const creditNoticeId = useStableId('cb-credit-notice');
    const skillPickerId = useStableId('cb-skill-picker');
    const actions = useChatActions();
    const { registerComposer } = useChatRuntime();
    const format = useChatFormat();
    const { labels } = format;
    const icons = useIcons();

    const disabled = disabledProp ?? (isBusy || hasPendingQuestions);
    const placeholder = placeholderProp
        ?? (hasPendingQuestions ? labels.questionnairePlaceholder : labels.composerPlaceholder);

    const compact = composerConfig.density === 'compact'
        || (composerConfig.density === 'auto' && hasMessages);
    const compactRef = useRef(compact);
    compactRef.current = compact;
    // Whether a compact composer has given its text the full width. See adjustHeight.
    const [multiline, setMultiline] = useState(false);

    const [input, setInput] = useState('');
    // The skill chosen for the next message (since 5.1), shown as a chip; the
    // text in the box is then its arguments.
    const [chosenSkill, setChosenSkill] = useState<ChatSkill | null>(null);
    // Where the caret is, for the `/` token it may be in.
    const [caret, setCaret] = useState(0);
    // The `/` token the user closed the picker on with Escape (or by leaving
    // the box): it stays closed until the token changes.
    const [dismissedToken, setDismissedToken] = useState<string | null>(null);
    const [activeSkillIndex, setActiveSkillIndex] = useState(0);
    // A caret to restore once the text set with it has rendered.
    const pendingCaretRef = useRef<number | null>(null);
    const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
    const attachedFilesRef = useRef<AttachedFile[]>(attachedFiles);
    attachedFilesRef.current = attachedFiles;

    const [uploadingCount, setUploadingCount] = useState(0);
    const [uploadError, setUploadError] = useState<UploadError | null>(null);
    const [isDragging, setIsDragging] = useState(false);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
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
    }, []);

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
    // A chosen skill is a message on its own: `/name`, with no arguments.
    const canSend = (hasText || hasFiles || Boolean(chosenSkill)) && !disabled && !isUploading && !outOfCredits;

    // --- The skill picker (since 5.1) ---
    // Open while the caret is in a `/` token at the start of the text, no skill
    // is chosen yet, and the user has not closed it on this token.
    const slashToken = canPickSkills && !chosenSkill && !disabled ? slashTokenAt(input, caret) : null;
    const slashQuery = slashToken?.query ?? null;
    const tokenText = slashToken ? input.slice(0, slashToken.end) : null;
    const pickerOpen = slashToken !== null && tokenText !== dismissedToken;

    const skillEntries = useMemo<SkillPickerEntry[]>(() => {
        if (!pickerOpen || slashQuery === null) return [];
        const { mine, system } = groupSkills(filterSkills(skills, slashQuery));
        const entries: SkillPickerEntry[] = [...mine, ...system].map(skill => ({ kind: 'skill' as const, skill }));
        if (skillsStatus === 'failed' && skills.length === 0) entries.push({ kind: 'retry' });
        if (canManageSkills) entries.push({ kind: 'manage' });
        return entries;
    }, [pickerOpen, slashQuery, skills, skillsStatus, canManageSkills]);
    const activeIndex = Math.min(activeSkillIndex, Math.max(skillEntries.length - 1, 0));
    const skillOptionId = useCallback((index: number) => `${skillPickerId}-option-${index}`, [skillPickerId]);
    // Whether the arrows moved since the query changed: Enter on a query that
    // matches no skill sends the message, unless the user moved to an action.
    const skillNavigatedRef = useRef(false);

    useEffect(() => {
        setActiveSkillIndex(0);
        skillNavigatedRef.current = false;
    }, [slashQuery]);

    // The skills are read again each time the picker opens: the user may have
    // added or switched one off in the host's settings since.
    const wasPickerOpenRef = useRef(false);
    useEffect(() => {
        if (pickerOpen && !wasPickerOpenRef.current) void actions.refreshSkills();
        wasPickerOpenRef.current = pickerOpen;
    }, [pickerOpen, actions]);

    /** Put the caret where `pendingCaretRef` says, once the text set with it has rendered. */
    const applyPendingCaret = useCallback(() => {
        const position = pendingCaretRef.current;
        const textarea = textareaRef.current;
        if (position === null || !textarea) return;
        pendingCaretRef.current = null;
        textarea.focus();
        textarea.setSelectionRange(position, position);
        setCaret(position);
    }, []);

    useLayoutEffect(() => {
        applyPendingCaret();
    }, [input, chosenSkill, applyPendingCaret]);

    const setTextWithCaret = useCallback((text: string, position: number) => {
        pendingCaretRef.current = position;
        // The same text renders nothing new for the effect above to act on,
        // so the caret moves now.
        if (text === input) applyPendingCaret();
        else setInput(text);
    }, [input, applyPendingCaret]);

    /** The skill becomes a chip; what was typed after its `/` token stays as its arguments. */
    const chooseSkill = useCallback((skill: ChatSkill) => {
        const args = slashToken ? input.slice(slashToken.end).trimStart() : input;
        setChosenSkill(skill);
        setDismissedToken(null);
        setTextWithCaret(args, 0);
    }, [slashToken, input, setTextWithCaret]);

    const activateSkillEntry = useCallback((index: number) => {
        const entry = skillEntries[index];
        if (!entry) return;
        if (entry.kind === 'skill') {
            chooseSkill(entry.skill);
        } else if (entry.kind === 'retry') {
            void actions.refreshSkills();
        } else {
            setDismissedToken(tokenText);
            actions.manageSkills();
        }
    }, [skillEntries, chooseSkill, actions, tokenText]);

    /** The `/` button: a `/` at the start of the text, the caret after it, and the picker opens. */
    const openSkillPicker = useCallback(() => {
        if (chosenSkill) return;
        setDismissedToken(null);
        if (input.startsWith('/')) {
            const space = input.search(/\s/);
            setTextWithCaret(input, space === -1 ? input.length : space);
            return;
        }
        setTextWithCaret(input ? `/ ${input}` : '/', 1);
    }, [chosenSkill, input, setTextWithCaret]);

    const removeChosenSkill = useCallback(() => {
        setChosenSkill(null);
        textareaRef.current?.focus();
    }, []);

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
        // A chosen skill, or a typed `/name` that names one of the user's
        // skills: sent as `invoked_skill`, with the text starting `/name`.
        // A typed `/name` that names none goes as it is.
        const typed = !chosenSkill && canPickSkills ? typedSkill(input.trim(), skills) : null;
        const skill = chosenSkill ?? typed;
        const textToSend = skill
            ? skillPrompt(skill.name, chosenSkill ? input : withoutSkillPrefix(input.trim(), skill.name))
            : input.trim();
        const filesToSend = attachedFiles.length > 0 ? [...attachedFiles] : undefined;
        setInput('');
        setChosenSkill(null);
        setDismissedToken(null);
        setAttachedFiles([]);
        setUploadError(null);

        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
        }

        void actions.sendMessage(textToSend, filesToSend, skill ? { invokedSkill: skill.name } : undefined);
    };

    /** The picker's keys, while it is open; whether the key was the picker's. */
    const handlePickerKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
        if (!pickerOpen || e.nativeEvent.isComposing) return false;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (skillEntries.length === 0) return false;
            e.preventDefault();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            skillNavigatedRef.current = true;
            setActiveSkillIndex((activeIndex + step + skillEntries.length) % skillEntries.length);
            return true;
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
            const offersSkill = skillEntries.some(entry => entry.kind === 'skill');
            if (skillEntries.length === 0 || (!offersSkill && !skillNavigatedRef.current)) return false;
            e.preventDefault();
            activateSkillEntry(activeIndex);
            return true;
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setDismissedToken(tokenText);
            return true;
        }
        return false;
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (handlePickerKey(e)) return;
        // Backspace at the very start takes the chosen skill off, as it would
        // delete a character before the text.
        if (chosenSkill && e.key === 'Backspace'
            && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
            e.preventDefault();
            setChosenSkill(null);
            return;
        }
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
                {pickerOpen && slashToken && (
                    <SkillPicker
                        id={skillPickerId}
                        entries={skillEntries}
                        activeIndex={activeIndex}
                        query={slashToken.query}
                        status={skillsStatus}
                        hasSkills={skills.length > 0}
                        optionId={skillOptionId}
                        onActivate={activateSkillEntry}
                        onHover={setActiveSkillIndex}
                    />
                )}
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
                                    <span className="cb-bidi" dir="auto">{uploadErrorText(uploadError)}</span>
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

                    {chosenSkill && (
                        <div className="cb-composer-skill">
                            <SkillChip name={chosenSkill.name} onRemove={removeChosenSkill} />
                        </div>
                    )}

                    <textarea
                        ref={textareaRef}
                        className="cb-composer-textarea"
                        // Its own direction, from what is typed: an English
                        // question in a right-to-left page starts at the left.
                        // Empty, it is the chat's — the placeholder's too.
                        dir="auto"
                        value={input}
                        onChange={(e) => {
                            setInput(e.target.value);
                            setCaret(e.target.selectionStart ?? e.target.value.length);
                        }}
                        onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
                        onKeyDown={handleKeyDown}
                        // Leaving the box closes the picker; a press on one
                        // of its rows does not leave it.
                        onBlur={() => {
                            if (pickerOpen) setDismissedToken(tokenText);
                        }}
                        placeholder={placeholder}
                        aria-label={placeholder}
                        // The picker's list and its active row, while it is
                        // open: focus stays here, as in a combobox.
                        aria-autocomplete={canPickSkills ? 'list' : undefined}
                        aria-controls={pickerOpen ? skillPickerId : undefined}
                        aria-activedescendant={pickerOpen && skillEntries.length > 0 ? skillOptionId(activeIndex) : undefined}
                        disabled={disabled}
                        rows={1}
                    />

                    <div className="cb-composer-actions">
                        <div className="cb-actions-left">
                            {composerConfig.attachments && (
                                <>
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        multiple
                                        onChange={(e) => e.target.files && handleFileSelect(e.target.files)}
                                        accept={UPLOAD_ACCEPT}
                                        style={{ display: 'none' }}
                                        disabled={disabled || isUploading}
                                    />
                                    <button
                                        type="button"
                                        className="cb-action-btn cb-plus-btn"
                                        onClick={() => fileInputRef.current?.click()}
                                        disabled={disabled || isUploading || !storageApiUrl}
                                        title={storageApiUrl ? labels.addAttachment : labels.attachmentsUnavailable}
                                        aria-label={labels.addAttachment}
                                    >
                                        {icons.attach}
                                    </button>
                                </>
                            )}
                            {canPickSkills && (
                                <button
                                    type="button"
                                    className={`cb-action-btn cb-skills-btn${pickerOpen ? ' active-state' : ''}`}
                                    onClick={openSkillPicker}
                                    disabled={disabled || Boolean(chosenSkill)}
                                    title={labels.skillPicker}
                                    aria-label={labels.skillPicker}
                                    aria-expanded={pickerOpen}
                                    aria-controls={pickerOpen ? skillPickerId : undefined}
                                >
                                    {icons.skills}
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
