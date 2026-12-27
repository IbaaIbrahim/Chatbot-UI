import React from 'react';
import './ThinkingIndicator.css';
import { useLabels } from '../../store/hooks';

export interface ThinkingIndicatorProps {
    className?: string;
    size?: number;
    color?: string;
    /** Shown beside the mark. Not read out: it may change every few seconds. Since 5.2. */
    text?: string;
}

export const ThinkingIndicator: React.FC<ThinkingIndicatorProps> = ({
    className = '',
    size = 20,
    color,
    text,
}) => {
    const labels = useLabels();
    return (
        <div className={`cb-thinking-container ${className}`} role="status" aria-label={labels.thinking}>
            <div
                className="cb-claude-indicator"
                style={{
                    width: size,
                    height: size,
                    ...(color ? { ['--cb-thinking-indicator-color' as any]: color } : {}),
                }}
            >
                <div className="cb-claude-blob" />
            </div>
            {text && (
                // Keyed by its text, so each new phrase fades in.
                <span key={text} className="cb-thinking-words cb-bidi" dir="auto" aria-hidden="true">{text}</span>
            )}
        </div>
    );
};
