import React from 'react';
import ReactMarkdown from 'react-markdown';
import type { Components, ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { BlockRenderer } from '../../common/chatbotConfig';
import { estimateDirection } from '../../common/direction';
import { formatLabel } from '../../common/labels';
import { isFenceClosed, normalizeLineEndings, rendererFor } from '../../common/markdownBlocks';
import { skillMentions } from '../../common/skills';
import { remarkTableColumns } from '../../common/tableColumns';
import { useActiveConversationId, useChatFormat, useMarkdownConfig, useOptionalChatRuntime } from '../../store/hooks';
import { MarkdownBlock } from '../MarkdownBlock/MarkdownBlock';
import { MarkdownTable } from '../MarkdownTable/MarkdownTable';

const { createContext, useCallback, useContext, useMemo, useRef } = React;

/** The little of the markdown tree {@link remarkLineBreaks} and {@link remarkSkillMention} walk. */
interface MdastNode {
    type: string;
    value?: string;
    children?: MdastNode[];
    data?: { hName: string; hProperties: Record<string, unknown> };
}

/**
 * Each newline in a text is a line break, as remark-breaks does: markdown
 * draws a single newline as a space, so three lines a user typed
 * (Shift+Enter) read as one (2026-10-29). Code keeps its own newlines — its
 * nodes are `code` and `inlineCode`, never `text`.
 */
function remarkLineBreaks() {
    const split = (node: MdastNode) => {
        if (!node.children) return;
        node.children = node.children.flatMap(child => {
            if (child.type !== 'text' || !child.value || !/[\r\n]/.test(child.value)) {
                split(child);
                return [child];
            }
            return child.value.split(/\r?\n|\r/).flatMap((line, index): MdastNode[] => (
                index === 0 ? [{ type: 'text', value: line }] : [{ type: 'break' }, { type: 'text', value: line }]
            ));
        });
    };
    return split;
}

/**
 * Marks a skill's `/name` in a text (since 5.1): the skill a user's message
 * ran, where they put it, in its own direction. Code is not marked, as in
 * {@link remarkLineBreaks}.
 */
function remarkSkillMention({ name, title }: { name: string; title: string }) {
    const mark = (node: MdastNode) => {
        if (!node.children) return;
        node.children = node.children.flatMap((child): MdastNode[] => {
            if (child.type !== 'text' || !child.value) {
                mark(child);
                return [child];
            }
            const text = child.value;
            const parts: MdastNode[] = [];
            let from = 0;
            skillMentions(text, [{ name }]).forEach(({ start, end }) => {
                if (start > from) parts.push({ type: 'text', value: text.slice(from, start) });
                parts.push({
                    type: 'skillMention',
                    data: { hName: 'span', hProperties: { className: ['cb-skill-mention'], dir: 'ltr', title } },
                    children: [{ type: 'text', value: text.slice(start, end) }],
                });
                from = end;
            });
            if (from < text.length) parts.push({ type: 'text', value: text.slice(from) });
            return parts;
        });
    };
    return mark;
}

const REMARK_PLUGINS = [remarkGfm, remarkTableColumns];
const REMARK_PLUGINS_WITH_BREAKS = [...REMARK_PLUGINS, remarkLineBreaks];

/**
 * What a `pre` needs to decide whether it is a host's block, and to draw it.
 *
 * Passed through context rather than closed over by the `components` map, and
 * this is the load-bearing decision of the whole feature. react-markdown
 * renders each element with the component the map names; a `pre` component
 * defined during render would be a new component type on every streamed token,
 * and React would unmount and remount every chart in the answer each time. The
 * map below is a module constant, so the component type never changes and the
 * values that do change reach it here.
 */
interface BlockScopeValue {
    /** The markdown being rendered — to read a fence's raw text by its offsets. */
    source: string;
    /** The text is still arriving: an unclosed fence is drawn as a skeleton. */
    streaming: boolean;
    /** The turn is still in flight — what renderers are told as `streaming`. */
    turnInFlight: boolean;
    messageId: string;
    renderers: Record<string, BlockRenderer>;
    getMessageSource: () => string;
    jobUuid: string | null;
    conversationId: string | null;
}

const BlockScope = createContext<BlockScopeValue | null>(null);

/** What `blocks={false}` draws with: no renderer, so every fence stays code. */
const NO_RENDERERS: Record<string, BlockRenderer> = Object.freeze(Object.create(null) as Record<string, BlockRenderer>);

interface HastNode {
    type?: string;
    tagName?: string;
    value?: string;
    children?: HastNode[];
    properties?: { className?: unknown };
    data?: { meta?: unknown };
    position?: { start?: { offset?: number }; end?: { offset?: number } };
}

function hastText(node: HastNode | undefined): string {
    if (!node) return '';
    if (node.type === 'text') return node.value ?? '';
    return Array.isArray(node.children) ? node.children.map(hastText).join('') : '';
}

/** `language-chart` → `chart`, as the parser marks a fence's `code` element. */
function fenceLanguage(code: HastNode): string | undefined {
    const className = code.properties?.className;
    const classes = Array.isArray(className)
        ? className
        : typeof className === 'string' ? className.split(/\s+/) : [];
    const marker = classes.find((name): name is string => typeof name === 'string' && name.startsWith('language-'));
    return marker ? marker.slice('language-'.length) : undefined;
}

/**
 * Every `pre` in the answer: a host's block when its fence's language has a
 * renderer, the ordinary code block otherwise.
 *
 * "Complete" is decided from the source text, not the parse: while text is
 * still arriving the parser treats an unclosed fence as running to the end, so
 * the fence's own closing line is the only evidence that its body is whole.
 * Once the text stops arriving a fence that never closed counts as closed —
 * the model ended its answer inside it, and the host should get the chance to
 * draw or to explain what it got.
 *
 * The renderer is looked up with `rendererFor` — the map's own, drawable
 * entries only — because the language is text from the answer: a plain
 * `renderers[language]` let ` ```constructor ` crash the transcript.
 */
const Pre = ({
    node: element,
    children,
    ...rest
}: React.ClassAttributes<HTMLPreElement> & React.HTMLAttributes<HTMLPreElement> & ExtraProps) => {
    const scope = useContext(BlockScope);
    const node = element as HastNode | undefined;
    const code = node?.children?.[0];
    const language = code?.type === 'element' && code.tagName === 'code' ? fenceLanguage(code) : undefined;
    const renderer = scope ? rendererFor(scope.renderers, language) : undefined;
    if (!scope || !code || !language || !renderer) return <pre {...rest}>{children}</pre>;

    // `\r\n` as `\n`, as `extractBlocks` reads it: the parser keeps the
    // carriage returns, and the block's `blockKey` must not depend on them.
    const body = normalizeLineEndings(hastText(code)).replace(/\n$/, '');
    const start = node?.position?.start?.offset;
    const end = node?.position?.end?.offset;
    const raw = typeof start === 'number' ? scope.source.slice(start, typeof end === 'number' ? end : undefined) : '';
    const complete = !scope.streaming || isFenceClosed(raw);
    const meta = typeof code.data?.meta === 'string' ? code.data.meta : null;

    return (
        <MarkdownBlock
            language={language}
            source={body}
            meta={meta}
            complete={complete}
            renderer={renderer}
            streaming={scope.turnInFlight}
            messageId={scope.messageId}
            jobUuid={scope.jobUuid}
            conversationId={scope.conversationId}
            getMessageSource={scope.getMessageSource}
        />
    );
};

/** The words of an element, without its code, for {@link estimateDirection}. */
function prose(node: HastNode | undefined): string {
    if (!node || node.tagName === 'code') return '';
    if (node.type === 'text') return node.value ?? '';
    return (node.children ?? []).map(prose).join(' ');
}

/** Inside a list, whose direction everything in it follows. */
const InList = createContext(false);

/**
 * A block of text in its own direction (2026-10-18; by its words since
 * 2026-12-23, `estimateDirection`), as a paragraph of a mixed document has in a
 * word processor: an English paragraph of an Arabic answer keeps its
 * punctuation where it belongs. A block with no word of its own — a cell with
 * a number — follows what it stands in. Code is not prose and keeps `ltr`
 * (MessageBubble.css).
 */
function ownDirection<Tag extends 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'td' | 'th' | 'blockquote'>(tag: Tag) {
    const Block = ({ node, ...rest }: React.ComponentPropsWithoutRef<Tag> & ExtraProps) => {
        const inList = useContext(InList);
        return React.createElement(tag, { dir: inList ? undefined : estimateDirection(prose(node as HastNode)), ...rest });
    };
    Block.displayName = `Markdown_${tag}`;
    return Block;
}

/**
 * A list in one direction, by the words of all its items (2026-12-23), and
 * everything in it with it: its markers stand on one side. Each item had its
 * own until then, and a list whose items open with a name here and an Arabic
 * word there had markers on both.
 */
function ownDirectionList<Tag extends 'ul' | 'ol'>(tag: Tag) {
    const List = ({ node, ...rest }: React.ComponentPropsWithoutRef<Tag> & ExtraProps) => {
        const nested = useContext(InList);
        const list = React.createElement(tag, { dir: nested ? undefined : estimateDirection(prose(node as HastNode)), ...rest });
        return nested ? list : <InList.Provider value>{list}</InList.Provider>;
    };
    List.displayName = `Markdown_${tag}`;
    return List;
}

/** What a line of a table inside a quote or a list opens with, before its row. */
const QUOTE_OR_INDENT = /^[\s>]+/;

/** A table in one direction, by its words, with its buttons and the markdown they copy. */
const Table = ({ node: element, children }: React.ComponentPropsWithoutRef<'table'> & ExtraProps) => {
    const scope = useContext(BlockScope);
    const inList = useContext(InList);
    const node = element as HastNode | undefined;
    const source = (scope?.source ?? '')
        .slice(node?.position?.start?.offset ?? 0, node?.position?.end?.offset)
        .split(/\r?\n/)
        .map(line => line.replace(QUOTE_OR_INDENT, ''))
        .join('\n');
    return (
        <MarkdownTable dir={inList ? undefined : estimateDirection(prose(node))} source={source}>
            {children}
        </MarkdownTable>
    );
};

/** How an agent links a session it names, and a message a chat: `[its title](#session_<its id>)` (platform ADR-026). */
const SESSION_LINK = /^#session_([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;

/** A link. One to a session opens it in the chat, and has its title's own direction (since 6.0). */
const Link = ({ node, href, children, ...rest }: React.ComponentPropsWithoutRef<'a'> & ExtraProps) => {
    const actions = useOptionalChatRuntime()?.actions;
    const sessionId = SESSION_LINK.exec(href ?? '')?.[1];
    const open = sessionId && actions
        ? (event: React.MouseEvent) => {
            event.preventDefault();
            void actions.selectConversation(sessionId);
        }
        : undefined;
    const dir = sessionId ? estimateDirection(prose(node as HastNode)) : undefined;
    return <a {...rest} href={href} onClick={open} dir={dir}>{children}</a>;
};

/** Never recreated — see {@link BlockScopeValue}. */
const COMPONENTS: Components = {
    pre: Pre,
    a: Link,
    p: ownDirection('p'),
    ul: ownDirectionList('ul'),
    ol: ownDirectionList('ol'),
    h1: ownDirection('h1'),
    h2: ownDirection('h2'),
    h3: ownDirection('h3'),
    h4: ownDirection('h4'),
    h5: ownDirection('h5'),
    h6: ownDirection('h6'),
    table: Table,
    td: ownDirection('td'),
    th: ownDirection('th'),
    blockquote: ownDirection('blockquote'),
};

export interface MarkdownContentProps {
    /** The markdown. */
    content: string;
    /**
     * This text is still arriving. An unclosed fence is drawn as a skeleton
     * until its closing line arrives; with `false` it is drawn as it is.
     */
    streaming?: boolean;
    /**
     * The turn is still in flight, which renderers are told as `streaming` (a
     * reference to one of its steps may not have a result yet). Defaults to
     * `streaming`; a text that finished while its turn goes on passes `false`
     * and `true`.
     */
    turnInFlight?: boolean;
    messageId?: string;
    /** The job that produced the message, for a block to be saved against. */
    jobUuid?: string | null;
    /** Defaults to the provider's open conversation. */
    conversationId?: string | null;
    /** All text of the message, when this is one part of it. Defaults to `content`. */
    getMessageSource?: () => string;
    /**
     * Draw the host's blocks. `false` keeps every fence as code — what a
     * user's own message shows: blocks are how the assistant presents an
     * answer, and a fence the user pasted is text they wrote. Default `true`.
     */
    blocks?: boolean;
    /**
     * Draw each newline as a line break, not a space — what a user's own
     * message shows: the lines they typed stay lines. The assistant's answers
     * keep markdown's rule, where one newline only wraps the source. Default
     * `false`. Since 4.6.
     */
    breaks?: boolean;
    /** Mark this skill's `/name` wherever the text has it: the skill a user's own message ran. Since 5.1. */
    skill?: string | null;
}

/**
 * The library's one markdown renderer: GitHub-flavoured markdown, with every
 * fence whose language the host registered (`config.markdown.blockRenderers`)
 * drawn by the host's component instead of as code.
 *
 * Every answer in the transcript goes through it, and a host can use it for
 * the same rendering elsewhere — a print view of one answer, say. It draws the
 * markdown alone; wrap it in `.cb-markdown-content` (and `dir={estimateDirection(content)}`) for the
 * transcript's typography. Outside a provider it has no renderers, so fences
 * stay code.
 */
export const MarkdownContent: React.FC<MarkdownContentProps> = ({
    content,
    streaming = false,
    turnInFlight,
    messageId = '',
    jobUuid = null,
    conversationId,
    getMessageSource,
    blocks = true,
    breaks = false,
    skill = null,
}) => {
    const { blockRenderers: configured } = useMarkdownConfig();
    const blockRenderers = blocks ? configured : NO_RENDERERS;
    const format = useChatFormat();
    // GFM footnotes: remark-rehype writes an English heading ("Footnotes")
    // and back-link names ("Back to reference 1") unless told otherwise. The
    // heading is for screen readers only, hidden by a class of the chat's own
    // rather than the host's `sr-only`, which not every host defines.
    const remarkRehypeOptions = useMemo(() => ({
        footnoteLabel: format.labels.footnotes,
        footnoteLabelProperties: { className: ['cb-visually-hidden'] },
        footnoteBackLabel: (referenceIndex: number, rereferenceIndex: number) => format.label(format.labels.footnoteBack, {
            reference: rereferenceIndex > 1
                ? `${format.number(referenceIndex + 1)}-${format.number(rereferenceIndex)}`
                : format.number(referenceIndex + 1),
        }),
    }), [format]);
    const activeConversationId = useActiveConversationId();
    const remarkPlugins = useMemo((): React.ComponentProps<typeof ReactMarkdown>['remarkPlugins'] => {
        const plugins = breaks ? REMARK_PLUGINS_WITH_BREAKS : REMARK_PLUGINS;
        if (!skill) return plugins;
        const title = formatLabel(format.labels.chosenSkill, { name: skill });
        return [...plugins, [remarkSkillMention, { name: skill, title }]];
    }, [breaks, skill, format]);

    // A stable reader of the latest content, so a block (memoised on its
    // props) is not re-rendered just because the text after it grew.
    const contentRef = useRef(content);
    contentRef.current = content;
    const readOwnContent = useCallback(() => contentRef.current, []);
    const readSource = getMessageSource ?? readOwnContent;

    const resolvedConversationId = conversationId !== undefined ? conversationId : activeConversationId;
    const inFlight = turnInFlight ?? streaming;

    const scope = useMemo<BlockScopeValue>(() => ({
        source: content,
        streaming,
        turnInFlight: inFlight,
        messageId,
        renderers: blockRenderers,
        getMessageSource: readSource,
        jobUuid,
        conversationId: resolvedConversationId,
    }), [content, streaming, inFlight, messageId, blockRenderers, readSource, jobUuid, resolvedConversationId]);

    return (
        <BlockScope.Provider value={scope}>
            <ReactMarkdown
                remarkPlugins={remarkPlugins}
                remarkRehypeOptions={remarkRehypeOptions}
                components={COMPONENTS}
            >
                {content}
            </ReactMarkdown>
        </BlockScope.Provider>
    );
};
