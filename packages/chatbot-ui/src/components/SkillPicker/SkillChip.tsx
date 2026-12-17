import React from 'react';
import './SkillPicker.css';
import { formatLabel } from '../../common/labels';
import { useIcons, useLabels } from '../../store/hooks';

export interface SkillChipProps {
    /** The skill's name as invoked: `build-checklist`, or `<server>:<skill>`. */
    name: string;
    /** Takes the skill off the message: the composer's chip has it, a sent message's has not. */
    onRemove?: () => void;
}

/** A chosen skill (since 5.1): in the composer before the text, and on the message it was sent with. */
export const SkillChip: React.FC<SkillChipProps> = ({ name, onRemove }) => {
    const labels = useLabels();
    const icons = useIcons();
    return (
        <span className="cb-skill-chip" title={formatLabel(labels.chosenSkill, { name })}>
            {icons.skills}
            <span className="cb-skill-chip-name cb-bidi" dir="auto">{`/${name}`}</span>
            {onRemove && (
                <button
                    type="button"
                    className="cb-skill-chip-remove"
                    onClick={onRemove}
                    aria-label={labels.removeSkill}
                    title={labels.removeSkill}
                >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                </button>
            )}
        </span>
    );
};
