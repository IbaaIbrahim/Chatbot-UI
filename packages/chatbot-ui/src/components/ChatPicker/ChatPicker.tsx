import React from 'react';
import './ChatPicker.css';
import type { ChatMention } from '../../common/chatMentions';
import { estimateDirection } from '../../common/direction';
import { useIcons, useLabels } from '../../store/hooks';
import { PickerOption, PickerPanel } from '../PickerPanel/PickerPanel';

export interface ChatPickerProps {
    /** The listbox's id: the composer's text field names it in `aria-controls`. */
    id: string;
    /** The `@` being typed, which the menu opens at. */
    anchorRef: React.RefObject<HTMLElement>;
    chats: readonly ChatMention[];
    activeIndex: number;
    /** The id of the row at `index`: the text field's `aria-activedescendant`. */
    optionId: (index: number) => string;
    onActivate: (index: number) => void;
    onHover: (index: number) => void;
}

/** The composer's `@` menu (since 6.0): the user's other chats, one line each (`PickerPanel` places it). */
export const ChatPicker: React.FC<ChatPickerProps> = ({
    id, anchorRef, chats, activeIndex, optionId, onActivate, onHover,
}) => {
    const labels = useLabels();
    const icons = useIcons();
    return (
        <PickerPanel id={id} anchorRef={anchorRef} label={labels.sidebarTitle} activeIndex={activeIndex}>
            {chats.map((chat, index) => (
                <PickerOption
                    key={chat.id}
                    index={index}
                    activeIndex={activeIndex}
                    optionId={optionId}
                    onActivate={onActivate}
                    onHover={onHover}
                    title={chat.title}
                >
                    <span className="cb-menu-item-icon" aria-hidden>{icons.conversation}</span>
                    <span className="cb-chat-option-title cb-bidi" dir={estimateDirection(chat.title)}>{chat.title}</span>
                </PickerOption>
            ))}
        </PickerPanel>
    );
};
