import React from 'react';
import './MarkdownTable.css';
import { copyText } from '../../common/clipboard';
import type { TextDirection } from '../../common/direction';
import { useStableId } from '../../common/useStableId';
import { useIcons, useLabels } from '../../store/hooks';
import { BlockMenu, type BlockMenuItem } from '../MarkdownBlock/BlockMenu';
import { BlockDialog } from '../MarkdownBlock/MarkdownBlock';

const { useCallback, useLayoutEffect, useRef, useState } = React;

/** The transcript's scrolling box (MainChat), which a table at its widest fills. */
const TRANSCRIPT = '.cb-scroll-view';

/** Kept free on either side of a table at its widest. */
const EDGE_GAP_PX = 16;

/** Less than this to gain, and "Maximize width" would seem to do nothing. */
const MIN_GAIN_PX = 24;

/** What a table can grow by on each side of its column. */
interface Room {
    left: number;
    right: number;
}

const NO_ROOM: Room = { left: 0, right: 0 };

/** The room between a table's column and the transcript's edges; none outside a transcript. */
function roomBeside(table: HTMLElement | null): Room {
    const transcript = table?.closest<HTMLElement>(TRANSCRIPT);
    const column = table?.parentElement;
    if (!transcript || !column) return NO_ROOM;
    const outer = transcript.getBoundingClientRect();
    const inner = column.getBoundingClientRect();
    const style = window.getComputedStyle(column);
    // `clientLeft` and `clientWidth` leave the scrollbar out, on whichever side it is.
    const start = outer.left + transcript.clientLeft + EDGE_GAP_PX;
    const end = outer.left + transcript.clientLeft + transcript.clientWidth - EDGE_GAP_PX;
    return {
        left: Math.max(0, Math.round(inner.left + (parseFloat(style.paddingLeft) || 0) - start)),
        right: Math.max(0, Math.round(end - (inner.right - (parseFloat(style.paddingRight) || 0)))),
    };
}

/** {@link roomBeside} kept current while the table is at its widest: a window, a panel or a sidebar may change size. */
function useRoomBeside(ref: React.RefObject<HTMLElement>, active: boolean): Room {
    const [room, setRoom] = useState<Room>(NO_ROOM);
    useLayoutEffect(() => {
        if (!active) return undefined;
        const measure = () => setRoom(previous => {
            const next = roomBeside(ref.current);
            return next.left === previous.left && next.right === previous.right ? previous : next;
        });
        measure();
        const transcript = ref.current?.closest(TRANSCRIPT);
        if (!transcript || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(transcript);
        return () => observer.disconnect();
    }, [active, ref]);
    return active ? room : NO_ROOM;
}

export interface MarkdownTableProps {
    /** The table's direction, by its words. */
    dir?: TextDirection;
    /** Its markdown, for "Copy as Markdown". */
    source: string;
    /** Its head and body. */
    children?: React.ReactNode;
}

/**
 * A table of an answer (5.1): in a narrow chat a table of many columns is read
 * through a slot, so it can be opened at the size of the screen, take the
 * transcript's whole width where it stands, or be copied as markdown.
 *
 * Its buttons are over its header's end, shown with the pointer on the table
 * or the keyboard in them, and always where nothing hovers. The header's last
 * cell leaves them their room (MarkdownTable.css).
 */
export const MarkdownTable: React.FC<MarkdownTableProps> = ({ dir, source, children }) => {
    const labels = useLabels();
    const icons = useIcons();
    const frameRef = useRef<HTMLDivElement>(null);
    const expandRef = useRef<HTMLButtonElement>(null);
    const [isExpanded, setExpanded] = useState(false);
    const [isWide, setWide] = useState(false);
    const room = useRoomBeside(frameRef, isWide);
    const close = useCallback(() => setExpanded(false), []);

    const copyItem: BlockMenuItem = {
        id: 'copy',
        label: labels.tableCopyMarkdown,
        icon: icons.copy,
        doneLabel: labels.copied,
        onSelect: () => copyText(source),
    };
    const items = (): BlockMenuItem[] => {
        const { left, right } = roomBeside(frameRef.current);
        if (!isWide && left + right < MIN_GAIN_PX) return [copyItem];
        return [copyItem, {
            id: 'width',
            label: isWide ? labels.tableRestoreWidth : labels.tableMaximizeWidth,
            icon: isWide ? icons.restoreWidth : icons.maximizeWidth,
            onSelect: () => setWide(!isWide),
        }];
    };

    return (
        <div
            className={`cb-md-table${isWide ? ' is-wide' : ''}`}
            ref={frameRef}
            dir={dir}
            style={isWide ? { marginLeft: -room.left, marginRight: -room.right } : undefined}
        >
            <div className="cb-md-table-scroll">
                <table dir={dir}>{children}</table>
            </div>
            <div className="cb-md-table-tools">
                <button
                    ref={expandRef}
                    type="button"
                    className="cb-md-block-btn"
                    onClick={() => setExpanded(true)}
                    aria-label={labels.blockExpand}
                    title={labels.blockExpand}
                >
                    {icons.expand}
                </button>
                <BlockMenu items={items} />
            </div>
            {isExpanded && (
                <BlockDialog label={labels.table} onClose={close} returnFocusTo={expandRef}>
                    <ExpandedTable dir={dir} copyItem={copyItem} onClose={close}>{children}</ExpandedTable>
                </BlockDialog>
            )}
        </div>
    );
};

/** The table at the size of the screen, its header row in view as it scrolls. */
const ExpandedTable: React.FC<{
    dir?: TextDirection;
    copyItem: BlockMenuItem;
    onClose: () => void;
    children?: React.ReactNode;
}> = ({ dir, copyItem, onClose, children }) => {
    const labels = useLabels();
    const icons = useIcons();
    const titleId = useStableId('cb-md-table-title');
    return (
        <figure className="cb-md-block is-expanded" aria-labelledby={titleId}>
            <div className="cb-md-block-header">
                <div id={titleId} className="cb-md-block-title">{labels.table}</div>
                <div className="cb-md-block-toolbar">
                    <BlockMenu items={() => [copyItem]} />
                    <button
                        type="button"
                        className="cb-md-block-btn cb-md-block-close"
                        onClick={onClose}
                        aria-label={labels.blockClose}
                        title={labels.blockClose}
                    >
                        {icons.close}
                    </button>
                </div>
            </div>
            <div className="cb-md-block-body cb-md-table-full cb-markdown-content" dir={dir}>
                <table dir={dir}>{children}</table>
            </div>
        </figure>
    );
};
