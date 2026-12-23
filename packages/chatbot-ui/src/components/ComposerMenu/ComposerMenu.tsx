import React from 'react';
import '../Menu/Menu.css';
import './ComposerMenu.css';
import { readDirection } from '../../common/direction';
import { focusablesIn } from '../../common/focusTrap';
import { menuBounds } from '../../common/menuRoom';
import { useStableId } from '../../common/useStableId';
import { useChatActions, useChatState, useIcons, useLabels } from '../../store/hooks';
import { McpServerList } from './McpServerList';

const { useEffect, useLayoutEffect, useRef, useState } = React;

export interface ComposerMenuProps {
    disabled: boolean;
    /** "Add files or photos", or `null` where the host takes no attachments. */
    files: { onAdd: () => void; disabled: boolean; title?: string } | null;
    /** Opens the skill picker at the caret; `null` without a `skills` adapter. */
    onOpenSkills: (() => void) | null;
}

/**
 * Where the list of MCP servers is: beside the menu, or — in a chat too narrow
 * for both, such as the floating card — in the menu's place, with a way back.
 */
type ListPlacement = 'beside' | 'inside';

/** The list's width, the gap before it and the one under the panels (ComposerMenu.css). */
const LIST_WIDTH_PX = 264;
const LIST_GAP_PX = 4;
const PANELS_GAP_PX = 12;

/**
 * How long the pointer rests on another row before the list beside closes: a
 * pointer on its way to the list may cross one.
 */
const LEAVE_DELAY_MS = 150;

/** What opens the skills from the message itself, shown beside them as a shortcut is. */
const SKILLS_KEY = '/';

/** Focuses a panel's first control, or the panel itself while it has none. */
function focusFirst(panel: HTMLElement | null): void {
    if (panel) (focusablesIn(panel)[0] ?? panel).focus();
}

/**
 * The composer's `+` when the host lists skills or MCP servers (since 5.1):
 * add files, the skills — also a typed `/` — and the MCP servers with their
 * switches.
 *
 * Focus moves through it: the arrows go up and down a panel, Enter or the
 * arrow towards the list opens it, the arrow back and Escape leave it, and
 * Escape in the menu closes it with focus back on the button. A press outside,
 * or Tab past its last row, closes it.
 */
export const ComposerMenu: React.FC<ComposerMenuProps> = ({ disabled, files, onOpenSkills }) => {
    const canSwitchMcpServers = useChatState(s => s.canSwitchMcpServers);
    const actions = useChatActions();
    const labels = useLabels();
    const icons = useIcons();
    const listId = useStableId('cb-mcp-servers');

    const [isOpen, setIsOpen] = useState(false);
    const [list, setList] = useState<ListPlacement | null>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const panelsRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const listItemRef = useRef<HTMLButtonElement>(null);
    // Where focus goes once the panels it names are drawn.
    const focusNextRef = useRef<'menu' | 'list' | 'list-item' | null>(null);
    // The list about to close, the pointer being on another row.
    const leaveTimerRef = useRef<number | null>(null);

    // A turn that starts takes the composer, and the menu with it.
    const open = isOpen && !disabled;

    useEffect(() => {
        if (disabled) {
            setIsOpen(false);
            setList(null);
        }
    }, [disabled]);

    // Read again each time the menu opens: the user may have switched one in
    // the host's settings since.
    useEffect(() => {
        if (open) void actions.refreshMcpServers();
    }, [open, actions]);

    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!open || !root || !panelsRef.current) return;
        const room = root.getBoundingClientRect().top - PANELS_GAP_PX - menuBounds(root).top;
        panelsRef.current.style.setProperty('--cb-composer-menu-room', `${Math.max(room, 0)}px`);
    }, [open]);

    useEffect(() => {
        const next = focusNextRef.current;
        focusNextRef.current = null;
        if (!open || !next) return;
        if (next === 'list-item') listItemRef.current?.focus();
        else focusFirst(next === 'list' ? listRef.current : menuRef.current);
    }, [open, list]);

    const closeMenu = () => {
        setIsOpen(false);
        setList(null);
    };

    const stayOnList = () => {
        if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current);
        leaveTimerRef.current = null;
    };
    useEffect(() => stayOnList, [open, list]);

    useEffect(() => {
        if (!open) return undefined;
        const handlePress = (event: MouseEvent) => {
            if (rootRef.current?.contains(event.target as Node)) return;
            setIsOpen(false);
            setList(null);
        };
        document.addEventListener('mousedown', handlePress);
        return () => document.removeEventListener('mousedown', handlePress);
    }, [open]);

    const listPlacement = (): ListPlacement => {
        const menu = menuRef.current;
        if (!menu) return 'inside';
        const box = menu.getBoundingClientRect();
        const bounds = menuBounds(menu);
        const room = readDirection(menu) === 'rtl' ? box.left - bounds.left : bounds.right - box.right;
        return room >= LIST_WIDTH_PX + LIST_GAP_PX ? 'beside' : 'inside';
    };

    const openList = () => {
        if (list) {
            focusFirst(listRef.current);
            return;
        }
        focusNextRef.current = 'list';
        setList(listPlacement());
    };

    /**
     * The pointer over the menu's rows opens the list and closes it again, as
     * a menu's submenu does — beside the menu only: in its place there is no
     * other row to go to.
     */
    const handlePointer = (event: React.MouseEvent) => {
        const row = (event.target as HTMLElement).closest<HTMLElement>('[role="menuitem"]');
        if (!row) return;
        if (row === listItemRef.current) {
            stayOnList();
            if (!list && listPlacement() === 'beside') setList('beside');
        } else if (list === 'beside' && leaveTimerRef.current === null) {
            leaveTimerRef.current = window.setTimeout(() => {
                // Focus goes with the pointer, or it would be lost with the list.
                if (listRef.current?.contains(document.activeElement)) row.focus();
                setList(null);
            }, LEAVE_DELAY_MS);
        }
    };

    const closeList = () => {
        focusNextRef.current = 'list-item';
        setList(null);
    };

    const handleKeyDown = (event: React.KeyboardEvent) => {
        const target = event.target as HTMLElement;
        const inList = Boolean(listRef.current?.contains(target));
        const isTyping = target instanceof HTMLInputElement;
        const panel = inList ? listRef.current : menuRef.current;
        const isRtl = panel !== null && readDirection(panel) === 'rtl';
        const handled = () => {
            event.preventDefault();
            event.stopPropagation();
        };

        if (event.key === 'Escape') {
            handled();
            if (inList) {
                closeList();
            } else {
                closeMenu();
                buttonRef.current?.focus();
            }
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            handled();
            // The arrows leave the list's own row, and the list with it.
            if (!inList) setList(null);
            const rows = panel ? focusablesIn(panel) : [];
            const at = rows.indexOf(target);
            const step = event.key === 'ArrowDown' ? 1 : -1;
            rows[at === -1 ? 0 : (at + step + rows.length) % rows.length]?.focus();
        } else if (event.key === (isRtl ? 'ArrowLeft' : 'ArrowRight') && target === listItemRef.current) {
            handled();
            openList();
        } else if (event.key === (isRtl ? 'ArrowRight' : 'ArrowLeft') && inList && !isTyping) {
            handled();
            closeList();
        }
    };

    const run = (action: () => void) => () => {
        closeMenu();
        action();
    };

    return (
        <div
            ref={rootRef}
            className="cb-composer-menu"
            onBlur={event => {
                // Tab went past the menu. A press on something that takes no
                // focus is the press handler's.
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) closeMenu();
            }}
        >
            <button
                ref={buttonRef}
                type="button"
                className={`cb-action-btn cb-plus-btn${open ? ' active-state' : ''}`}
                onClick={() => {
                    if (open) {
                        closeMenu();
                    } else {
                        focusNextRef.current = 'menu';
                        setIsOpen(true);
                    }
                }}
                disabled={disabled}
                title={labels.composerMenu}
                aria-label={labels.composerMenu}
                aria-haspopup="menu"
                aria-expanded={open}
            >
                {icons.attach}
            </button>

            {open && (
                <div ref={panelsRef} className="cb-composer-menu-panels" onKeyDown={handleKeyDown}>
                    {list !== 'inside' && (
                        <div
                            ref={menuRef}
                            className="cb-menu"
                            role="menu"
                            aria-label={labels.composerMenu}
                            tabIndex={-1}
                            onMouseOver={handlePointer}
                        >
                            {files && (
                                <button
                                    type="button"
                                    role="menuitem"
                                    className="cb-menu-item"
                                    onClick={run(files.onAdd)}
                                    disabled={files.disabled}
                                    title={files.title}
                                >
                                    <span className="cb-menu-item-icon" aria-hidden>{icons.addFiles}</span>
                                    <span className="cb-menu-item-label">{labels.addFiles}</span>
                                </button>
                            )}
                            {onOpenSkills && (
                                <button
                                    type="button"
                                    role="menuitem"
                                    className="cb-menu-item"
                                    onClick={run(onOpenSkills)}
                                >
                                    <span className="cb-menu-item-icon" aria-hidden>{icons.skills}</span>
                                    <span className="cb-menu-item-label">{labels.skillPicker}</span>
                                    <span className="cb-menu-item-hint" aria-hidden>{SKILLS_KEY}</span>
                                </button>
                            )}
                            {canSwitchMcpServers && (
                                <button
                                    ref={listItemRef}
                                    type="button"
                                    role="menuitem"
                                    className={`cb-menu-item${list ? ' is-active' : ''}`}
                                    onClick={openList}
                                    aria-haspopup="dialog"
                                    aria-expanded={list !== null}
                                    aria-controls={list ? listId : undefined}
                                >
                                    <span className="cb-menu-item-icon" aria-hidden>{icons.mcpServers}</span>
                                    <span className="cb-menu-item-label">{labels.mcpServers}</span>
                                    <span className="cb-menu-item-icon is-trailing is-directional" aria-hidden>{icons.submenu}</span>
                                </button>
                            )}
                        </div>
                    )}
                    {list && (
                        <div
                            ref={listRef}
                            id={listId}
                            className="cb-menu cb-mcp-server-list"
                            role="dialog"
                            aria-label={labels.mcpServers}
                            tabIndex={-1}
                            onMouseEnter={stayOnList}
                        >
                            {list === 'inside' && (
                                <button type="button" className="cb-menu-item cb-menu-back" onClick={closeList}>
                                    <span className="cb-menu-item-icon is-directional" aria-hidden>{icons.back}</span>
                                    <span className="cb-menu-item-label">{labels.mcpServers}</span>
                                </button>
                            )}
                            <McpServerList onLeave={closeMenu} />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
