/**
 * A sign typed in the composer that opens a menu — `/` for a skill, `@` for another
 * chat — with what follows it. Pure and free of I/O.
 */

/** Part of a text, from `start` up to `end`. */
export interface TextRange {
    start: number;
    end: number;
}

/** The token being typed: from its sign to the caret. What is after the caret is not part of it. */
export interface TypedToken extends TextRange {
    /** What follows the sign, up to the caret. */
    query: string;
}

/** A text, and where the caret goes in it. */
export interface TextEdit {
    text: string;
    caret: number;
}

/**
 * The token of `sign` the caret is at the end of, or `null`. The sign must open the
 * text or follow whitespace, so one inside a word is text: `and/or`, `sam@example.com`.
 */
export function tokenAt(text: string, caret: number, sign: string): TypedToken | null {
    let start = caret;
    while (start > 0 && !/\s/.test(text.charAt(start - 1))) start -= 1;
    if (start === caret || text.charAt(start) !== sign) return null;
    return { query: text.slice(start + sign.length, caret), start, end: caret };
}
