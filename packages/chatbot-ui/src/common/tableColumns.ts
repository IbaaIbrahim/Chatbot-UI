/**
 * How narrow each column of an answer's table may get, from what is in it
 * (2026-12-23).
 *
 * A browser squeezes a table to its box before it lets it scroll, each column
 * down to its longest word. In a narrow chat the columns of short words have
 * nothing to give, so the one with sentences took the whole of it and ran a
 * word to a line. CSS cannot say "at least as wide as its text, up to a
 * readable line", so each cell is told its column's part, which
 * MessageBubble.css applies: a column of short texts does not wrap, and so is
 * as wide as they are; one of sentences has a least width in characters. The
 * table then scrolls, on its own, once these no longer fit. Counted, not
 * measured: it holds as rows stream in, and at every width of the chat.
 */

/** The little of the markdown tree the plugin reads and marks. */
interface MdastNode {
    type: string;
    value?: string;
    children?: MdastNode[];
    data?: { hName?: string; hProperties?: Record<string, unknown> };
}

/** A line this long reads well, and leaves a narrow chat room for another column. */
const READABLE_MIN_CH = 18;

/** The most it keeps for itself: a whole line of it is in view beside the first column, which stays, in a 400px chat. */
const LONG_TEXT_MIN_CH = 22;

/** About how many lines a long cell may take before its column is widened for it. */
const LINES_BEFORE_WIDENING = 6;

/** What a cell is told of its column, whose longest cell has `characters`: custom properties, for its `style`. */
export function columnStyle(characters: number): string {
    if (characters < READABLE_MIN_CH) return '--cb-column-wrap: nowrap';
    const width = Math.min(Math.max(Math.ceil(characters / LINES_BEFORE_WIDENING), READABLE_MIN_CH), LONG_TEXT_MIN_CH);
    return `--cb-column-min: ${width}ch`;
}

/** The text of a cell, as shown. */
function textOf(node: MdastNode): string {
    return node.value ?? (node.children ?? []).map(textOf).join('');
}

/** Tells every cell of every table its column's part. */
export function remarkTableColumns() {
    const mark = (node: MdastNode) => {
        if (node.type !== 'table') {
            node.children?.forEach(mark);
            return;
        }
        const rows = (node.children ?? []).map(row => row.children ?? []);
        const longest: number[] = [];
        rows.forEach(cells => cells.forEach((cell, column) => {
            longest[column] = Math.max(longest[column] ?? 0, Array.from(textOf(cell).trim()).length);
        }));
        rows.forEach(cells => cells.forEach((cell, column) => {
            cell.data = {
                ...cell.data,
                hProperties: { ...cell.data?.hProperties, style: columnStyle(longest[column]) },
            };
        }));
    };
    return mark;
}
