import React from 'react';
import './SkillPicker.css';
import { formatLabel } from '../../common/labels';
import { useIcons, useLabels } from '../../store/hooks';

export interface SkillChipProps {
    /** The skill's name as invoked: `build-checklist`, or `<server>:<skill>`. */
    name: string;
}

/**
 * The skill a sent message ran, above a text that does not name it (since
 * 5.1): a host may send one with `sendMessage(text, files, { invokedSkill })`.
 * One chosen in the composer is in the text itself, and is marked there.
 */
export const SkillChip: React.FC<SkillChipProps> = ({ name }) => {
    const labels = useLabels();
    const icons = useIcons();
    return (
        <span className="cb-skill-chip" title={formatLabel(labels.chosenSkill, { name })}>
            {icons.skills}
            <span className="cb-skill-chip-name cb-bidi" dir="auto">{`/${name}`}</span>
        </span>
    );
};
