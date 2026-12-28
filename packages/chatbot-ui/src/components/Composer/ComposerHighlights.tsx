import React from 'react';
import type { TextRange, TypedToken } from '../../common/typedToken';

export interface ComposerHighlightsProps {
    text: string;
    /** What to mark: the skill the message will run, and the chats it names. */
    marks: readonly TextRange[];
    /** The `/` or `@` being typed, while its menu is open. */
    token: TypedToken | null;
    /** Set on the token's own letters: what the menu opens at. */
    tokenRef: React.RefObject<HTMLSpanElement>;
    /** Shown after a sign with nothing after it yet. */
    hint: string;
    dir: 'ltr' | 'rtl' | undefined;
}

/** Keeps a last empty line's height, which a text ending in a newline loses outside a text field. */
const ZERO_WIDTH_SPACE = '\u200b';

/**
 * The composer's text again, unseen, behind its text field (since 5.1): a
 * text field draws plain text alone, so the mark behind a chosen skill or chat,
 * the hint after a `/` or `@` and the place its menu opens at are drawn here. It is the
 * same text in the same type at the same width (Composer.css), so each letter
 * sits under the field's own.
 */
export const ComposerHighlights = React.forwardRef<HTMLDivElement, ComposerHighlightsProps>(({
    text,
    marks,
    token,
    tokenRef,
    hint,
    dir,
}, ref) => {
    // Cut wherever a mark or the token starts or ends; the same letters
    // otherwise, so the lines break where the field's do.
    const cuts = new Set([0, text.length]);
    marks.forEach(({ start, end }) => cuts.add(start).add(end));
    if (token) cuts.add(token.start).add(token.end);
    const edges = [...cuts].sort((left, right) => left - right);

    const restOfLine = token ? /^[^\n]*/.exec(text.slice(token.end))?.[0] ?? '' : '';
    const showHint = token !== null && token.query === '' && restOfLine.trim() === '';

    return (
        <div ref={ref} className="cb-composer-highlights" dir={dir} aria-hidden>
            {edges.slice(0, -1).map((start, index) => {
                const end = edges[index + 1];
                const marked = marks.some(mark => mark.start <= start && end <= mark.end);
                return (
                    <span
                        key={start}
                        ref={token?.start === start ? tokenRef : undefined}
                        className={marked ? 'cb-skill-mention' : undefined}
                    >
                        {text.slice(start, end)}
                        {showHint && token.start === start && <span className="cb-composer-hint">{hint}</span>}
                    </span>
                );
            })}
            {ZERO_WIDTH_SPACE}
        </div>
    );
});

ComposerHighlights.displayName = 'ComposerHighlights';
