import type * as React from 'react';
import { DEFAULT_LABELS, type ChatLabels, type LabelKey } from './labels';

/**
 * One tool's whole frontend contract, keyed by slug in ``ChatApp``'s ``tools``
 * prop.
 *
 * A tool call has two ends and a host application can only sit on one of them,
 * decided by the tool's ``quota.tools.dispatch_mode`` — so which handler field
 * an entry carries is what says where that entry lives:
 *
 * | | {@link ClientToolConfig} (`run`) | {@link ServerToolConfig} (`preview`) |
 * |---|---|---|
 * | `quota.tools.dispatch_mode` | `client` | `kafka` / `inline` |
 * | SSE event | `client_tool_call` | `tool_result` |
 * | Receives | the agent's ``tool_input`` | the worker's ``tool_output`` |
 * | Return value | posted back to resume the suspended job | ignored |
 * | Runs on arrival | always — the job is waiting | unless ``autoRun: false`` |
 *
 * The two are **not** interchangeable, and an entry may carry only one of them:
 * a ``kafka``/``inline`` tool emits no ``client_tool_call``, so a ``run``
 * registered for one would never fire, and a ``client`` tool's ``tool_output``
 * is only the ``{ status: 'previewed' }`` ack its own handler produced. Before
 * these were one type that mistake compiled and failed silently; now it does
 * not compile.
 */
export type ToolConfig = ClientToolConfig | ServerToolConfig;

/**
 * A tool that executes in this browser — ``dispatch_mode = 'client'``, or
 * defined inline here via {@link ClientToolConfig.definition}.
 */
export interface ClientToolConfig extends ToolPresentation {
    /**
     * Called when the agent invokes this tool. ``input`` is the raw
     * ``tool_input`` object from the ``client_tool_call`` SSE event.
     *
     * The agent's call suspends the job and the client awaits this before
     * resuming it:
     *  - Return ``undefined`` (or nothing) for a fire-and-forget side effect
     *    (e.g. opening a preview modal). The job is acked immediately with a
     *    ``{ status: 'previewed' }`` placeholder.
     *  - Return a value — or a Promise that resolves once the user has acted
     *    (e.g. submitted a form) — to send that value back to the agent as the
     *    tool result.
     *
     * Always fired on arrival: the run is suspended awaiting the return value,
     * which is why there is no ``autoRun`` on this side of the union. In one
     * tab only, the one that sent the turn: a tab that follows it
     * (``GatewayStreamClient.followStream``) shows the call and runs nothing.
     */
    run: (input: any, context: ToolCallContext) => any | Promise<any>;
    /**
     * Optional inline tool definition, so no backend tool row is required —
     * the agent can call the tool purely on the strength of this schema. Omit
     * it for tools already registered in the backend (``run`` still fires on
     * ``client_tool_call``).
     *
     * It rides on every job as a ``client_tools`` entry, with or without an
     * agent, as the Claude API takes tools (platform ADR-024 §7). With
     * {@link ClientToolDefinition.defer_loading} the model finds it with the
     * platform's ``tool_search`` when it needs it; without, it is offered from
     * the run's first step. (Until 5.0 a central-mode chat sent none and the
     * platform asked this browser for them, the host catalogue; ADR-024
     * removed it.)
     */
    definition?: ClientToolDefinition;
    preview?: never;
    autoRun?: never;
}

/**
 * A tool that executes server-side — ``dispatch_mode`` of ``kafka`` or
 * ``inline``. The host application sees only its output.
 */
export interface ServerToolConfig extends ToolPresentation {
    /**
     * Called with the tool's output. Read-only: the job never suspends for a
     * preview, so nothing is waiting on what this returns.
     *
     * Fired when the ``tool_result`` event arrives, in the tab that sent the
     * turn (unless {@link ServerToolConfig.autoRun} is ``false``), and again
     * whenever the user clicks the step's action, including after a
     * conversation reload.
     *
     * A JSON-string ``tool_output`` — what a ``BaseTool.execute`` returns —
     * is parsed before the handler sees it; anything unparseable is passed
     * through verbatim.
     */
    preview: (output: any, context: ResultPreviewContext) => void | Promise<void>;
    /**
     * Fire {@link ServerToolConfig.preview} the moment the result arrives.
     * Default ``true``.
     *
     * Set ``false`` to make the preview click-only, which is the right choice
     * for a result that is only meaningful complete, or for a handler that
     * navigates or mutates rather than just displaying. Note that the once-per-
     * step guard against a *resume* replaying old results cannot survive a page
     * reload — the host application's panels are gone by then too — so this is
     * the only way to stop a previewer re-firing when a finished conversation
     * is re-opened.
     *
     * Absent from {@link ClientToolConfig} on purpose: a client tool's run is
     * suspended awaiting its return value and must fire.
     */
    autoRun?: boolean;
    run?: never;
    definition?: never;
}

/**
 * How a tool's completed step presents its action control — shared by both
 * kinds of tool.
 *
 * Having a handler is what makes an action *possible*; this is what decides
 * whether it is *offered*. The two are separate on purpose: a tool like
 * `read_page_context` returns data to the agent and has nothing a user would
 * re-open, while `generate_checklist` produces something they will want to look
 * at again — but both need a handler to work at all.
 */
export interface ToolPresentation {
    /**
     * Human-readable display name for this tool. Shown in step badges,
     * sub-agent summaries, and group headers in place of the tool slug key —
     * live and in a reloaded conversation, since the name is worked out when a
     * row is drawn. The library does not translate it: pass it in the user's
     * language (and a new `tools` map when the language changes).
     */
    name?: string;
    /** Alias for {@link name}. */
    displayName?: string;
    /**
     * Offer the action control on this tool's completed step. Default `true`.
     * Set `false` for tools whose result is not worth re-opening.
     */
    show?: boolean;
    /** Override the button text. Ignored when {@link render} is given. */
    label?: string;
    /**
     * Render your own control in place of the built-in button. Return `null` to
     * render nothing — though `show: false` says that more directly.
     */
    render?: (props: ToolActionRenderProps) => React.ReactNode;
    /**
     * Where the control appears. Default `'step'`.
     *
     * The default puts it on the step, which is right for a tool the user
     * watched run. It is wrong in two situations, and each has a value here:
     *
     * - `'turn'` — the control moves to a row at the end of the assistant's
     *   message, **outside** any collapsed block it was nested in. A tool called
     *   by a sub-agent renders inside that sub-agent's block, which is collapsed
     *   by default; a button in there is a button nobody clicks. Hoisting is not
     *   a styling preference, it is the difference between reachable and not.
     * - `'turn-end'` — same place, but it waits until the whole turn has
     *   finished. For a result that is only meaningful complete: offering "open
     *   the report" while the agent is still adding to it invites the user to
     *   look at half of it.
     *
     * Declared here, per tool, rather than inferred from context, because only
     * the host application knows whether a given tool's output is worth
     * interrupting the reader for.
     *
     * Governs the *button* only. To stop a preview opening itself mid-turn, pair
     * this with {@link ServerToolConfig.autoRun}.
     */
    placement?: ToolActionPlacement;
}

/** Where a tool's action control is offered. See {@link ToolPresentation.placement}. */
export type ToolActionPlacement = 'step' | 'turn' | 'turn-end';

/** What a custom action control is handed to render itself. */
export interface ToolActionRenderProps {
    /** Fire the registered handler with the payload it expects. */
    onAction: () => void;
    /**
     * The payload `onAction` will pass — the tool's arguments for a client
     * tool, its output for a server tool. Given so a custom control can label
     * itself from the data ("Open 5S Audit Scorecard") rather than only from
     * the tool slug.
     */
    payload: any;
    /**
     * What the call returned, parsed — a client tool's `run` result, a server
     * tool's output — or `undefined` before there is one. A control for an
     * action that has already happened reads it to offer the outcome rather
     * than the action: "Open the imported checklist", not a second import.
     */
    result?: any;
    toolName: string;
    /** The resolved label, whether the default or one set on the config. */
    label: string;
}

/** Which call a handler is being invoked for. */
export interface ToolCallContext {
    /** The slug of the tool being called. */
    tool_slug: string;
    /** The step this call belongs to — stable across a reload. */
    step_uuid: string;
    /** The job that made the call, when the caller knows it. */
    job_uuid?: string;
}

/** Where a server tool's output came from, for handlers that care. */
export interface ResultPreviewContext extends ToolCallContext {
    /** Always ``'completed'`` today; failures are not previewed. */
    status: string;
}

/**
 * A dynamic ("bring-your-own") client tool definition. The agent sees these
 * like any other tool; there is no backend registration. The registration key
 * (slug) becomes the tool ``name``.
 *
 * Every definition rides on each job as one of its ``client_tools``, with or
 * without an agent (platform ADR-024 §7; see {@link ClientToolConfig.definition}).
 * The platform refuses the job if one is malformed, if its description is over
 * 8 192 characters, or if all of them together are over 100 000 bytes.
 */
export interface ClientToolDefinition {
    /** Optional display name for the tool. */
    name?: string;
    /** Alias for {@link name}. */
    displayName?: string;
    /** What the tool does — shown to the model to decide when to call it. */
    description: string;
    /** JSON Schema for the tool arguments. Must be ``{ "type": "object", ... }``. */
    input_schema: Record<string, any>;
    /**
     * Ask the user to approve each call before ``run`` fires (ADR-006).
     *
     * The orchestrator holds the call, emits an ``approval_request`` event, and
     * only dispatches it once the user has agreed — so ``run`` never sees a call
     * the user refused, and needs no confirmation of its own.
     *
     * This is how an app gates a tool it declared itself. A **backend-registered**
     * tool is gated by its execution profile instead, per tenant, in the Admin
     * Dashboard; setting it here would have nothing to resolve against, because
     * an app-supplied tool has no ``quota.tools`` row and no policy.
     *
     * Turn it on for anything that spends money, reaches a system outside the
     * platform, or changes what the user is looking at.
     */
    requires_approval?: boolean;
    /**
     * Let a **delegated sub-agent** call this tool too (ADR-008).
     *
     * A sub-agent is its own job, and the tools on this request reach only the
     * agent the user is talking to unless they are marked here. Share a tool a
     * worker needs to check its own result (a validator, a lookup) so it can
     * fix its work before handing it up. Leave it off for anything that shows
     * the user something or acts for them: that is the parent's job, and an
     * agent offered a tool will use it.
     *
     * The browser runs a sub-agent's call exactly like its parent's. A handoff
     * sub-agent takes the turn over and receives every tool regardless.
     */
    share_with_sub_agents?: boolean;
    /**
     * Keep the tool out of the model's context until it needs it (platform
     * ADR-024 §6), as the Claude API's ``defer_loading`` does: the model sees
     * its name, finds it with the platform's ``tool_search`` (by its name,
     * description and arguments, in any language), and can then call it. Use
     * it for every tool a turn seldom needs, so a chat with many tools pays
     * for their schemas only when one is used. Left out, the tool is offered
     * from the run's first step.
     *
     * (Deprecated in 4.x, when a central-mode chat sent no definitions; it
     * means this again since 5.0.)
     */
    defer_loading?: boolean;
}

/**
 * Which end of the call an entry handles.
 *
 * Written as a ``typeof`` check rather than ``'run' in config``: the opposite
 * variant declares the key as ``?: never``, so ``in`` keeps both members of the
 * union in its true branch and narrows nothing. Every call site goes through
 * these two functions for that reason — inlining the ``in`` test compiles and
 * then leaves the handler possibly-undefined.
 */
export const isClientTool = (config: ToolConfig): config is ClientToolConfig =>
    typeof (config as ClientToolConfig).run === 'function';

/** See {@link isClientTool}. */
export const isServerTool = (config: ToolConfig): config is ServerToolConfig =>
    typeof (config as ServerToolConfig).preview === 'function';

/**
 * The platform's tools, by slug, and the label that names each — matching the
 * ``quota.tools`` seeds in the backend services. Labels, so a host translates
 * them like every other text (`config.translations`); the library's English
 * for each is {@link DEFAULT_TOOL_NAMES}. A host names its own tools — and
 * may rename one of these — with its `tools` entry's `displayName`, which
 * wins over these.
 */
export const TOOL_NAME_LABELS: Readonly<Record<string, LabelKey>> = Object.freeze({
    context_retrieve: 'toolNameContextRetrieve',
    context_upsert: 'toolNameContextUpsert',
    context_upsert_user: 'toolNameContextUpsertUser',
    context_upsert_tenant: 'toolNameContextUpsertTenant',
    context_upsert_partner: 'toolNameContextUpsertPartner',
    web_search: 'toolNameWebSearch',
    search_web: 'toolNameWebSearch',
    fetch_web_page: 'toolNameFetchWebPage',
    generate_checklist: 'toolNameGenerateChecklist',
    read_page_context: 'toolNameReadPageContext',
    capture_page_screenshot: 'toolNameCapturePageScreenshot',
    navigate_app_route: 'toolNameNavigateAppRoute',
    generate_image: 'toolNameGenerateImage',
    get_file_description: 'toolNameGetFileDescription',
    analyze_file: 'toolNameAnalyzeFile',
    file_analyzer: 'toolNameAnalyzeFile',
    ask_user_questions: 'toolNameAskUserQuestions',
    generate_structured_output: 'toolNameGenerateStructuredOutput',
    structured_output: 'toolNameStructuredOutput',
    enhance_texts: 'toolNameEnhanceTexts',
    text_enhancer: 'toolNameTextEnhancer',
    translate_texts: 'toolNameTranslateTexts',
    translator: 'toolNameTranslator',
    preview_property_agent_result: 'toolNamePreviewPropertyAgentResult',
    properties_get_persona: 'toolNamePropertiesGetPersona',
    find_on_page: 'toolNameFindOnPage',
    read_page_diagnostics: 'toolNameReadPageDiagnostics',
    validate_checklist: 'toolNameValidateChecklist',
    // Kept for transcripts from before 4.0, when the host offered this client
    // tool; nothing calls it any more.
    switch_agent: 'toolNameSwitchAgent',
    checklist_read: 'toolNameChecklistRead',
    checklist_apply_suggestions: 'toolNameChecklistApplySuggestions',
    read_translation_context: 'toolNameReadTranslationContext',
    propose_translations: 'toolNameProposeTranslations',
    show_step_output: 'toolNameShowStepOutput',
    find_conversation_artifacts: 'toolNameFindConversationArtifacts',
    get_step_details: 'toolNameGetStepDetails',
    send_user_file: 'toolNameSendUserFile',
    // The platform's meta-tools. A step of one renders as what it did —
    // "Loaded skill · …" — unless the host names the tool itself; see
    // common/metaTools.ts. These names are what the generic row falls back to.
    // ``tool_search`` and ``load_skill`` are the platform's since ADR-024, and
    // ``read_file`` since ADR-025; the other three are kept for transcripts from
    // before them.
    tool_search: 'toolNameSearchTools',
    search_tools: 'toolNameSearchTools',
    load_tool: 'toolNameLoadTool',
    search_skills: 'toolNameSearchSkills',
    load_skill: 'toolNameLoadSkill',
    read_file: 'toolNameReadFile',
} satisfies Record<string, LabelKey>);

/**
 * The platform's tool names in the library's English, by slug: the English of
 * {@link TOOL_NAME_LABELS}. Kept for hosts that read it; the chat itself
 * names a tool through the labels, in the chat's language, and no longer
 * reads this map — name a tool with its `tools` entry's `displayName`, or
 * translate its label.
 */
export const DEFAULT_TOOL_NAMES: Record<string, string> = Object.fromEntries(
    Object.entries(TOOL_NAME_LABELS).map(([slug, key]) => [slug, DEFAULT_LABELS[key] as string]),
);

/**
 * Convert a snake_case or kebab-case tool slug into Title Case words.
 * Example: ``custom_data_fetch`` -> ``Custom Data Fetch``
 */
export const formatToolSlug = (slug: string): string => {
    if (!slug) return '';
    return slug
        .split(/[_-]+/)
        .filter(Boolean)
        .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ');
};

/**
 * Whether the host named this tool itself — a `name` or `displayName` on its
 * entry or on the entry's `definition`. A meta-tool step keeps the host's name
 * in the generic row rather than the built-in summary: a host that renamed it
 * meant that name to be read.
 */
export const hasHostDisplayName = (slug: string, tools?: Record<string, ToolConfig>): boolean => {
    const config = tools?.[slug];
    return Boolean(
        config?.name || config?.displayName || config?.definition?.name || config?.definition?.displayName
    );
};

/** How {@link resolveToolDisplayName} names what the host has not. */
export interface ToolNameOptions {
    /** The labels in force (`useLabels()`): the platform's tools are named in them. Default: the library's English. */
    labels?: Pick<ChatLabels, 'toolName'> & Partial<Record<LabelKey, unknown>>;
    /** The platform's own name for the tool (an event's `tool_name`): used for a slug no label names. */
    rawName?: string | null;
    /** What a call with neither a name nor a slug is called. Default: `labels.toolName`. */
    fallback?: string;
}

/**
 * The name a tool is shown by, worked out when it is drawn — so it follows
 * the host's `tools` and the chat's language, live and in a reloaded
 * conversation alike.
 *
 * Precedence:
 * 1. The host's ``name`` or ``displayName`` on the tool's entry, or on its definition.
 * 2. The platform tool's label ({@link TOOL_NAME_LABELS}) in `labels` — `web_search` → "Web search", or its translation.
 * 3. `rawName`, the platform's own name for it.
 * 4. A name already in words (spaces, no underscores) as it is.
 * 5. The slug in Title Case words (``my_custom_tool`` → ``My Custom Tool``).
 *
 * The third argument may still be a plain fallback text, as before 4.2.
 */
export const resolveToolDisplayName = (
    slugOrName: string,
    tools?: Record<string, ToolConfig>,
    options: string | ToolNameOptions = {},
): string => {
    const { labels = DEFAULT_LABELS, rawName, fallback } = typeof options === 'string' ? { fallback: options } : options;
    const raw = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : undefined;
    const key = slugOrName || raw;
    if (!key) return fallback ?? labels.toolName ?? DEFAULT_LABELS.toolName;
    const config = tools?.[key] ?? (raw ? tools?.[raw] : undefined);
    if (config?.name) return config.name;
    if (config?.displayName) return config.displayName;
    if (config?.definition?.name) return config.definition.name;
    if (config?.definition?.displayName) return config.definition.displayName;
    const labelKey = Object.prototype.hasOwnProperty.call(TOOL_NAME_LABELS, key) ? TOOL_NAME_LABELS[key] : undefined;
    if (labelKey) {
        const named = (labels as Record<string, unknown>)[labelKey];
        return typeof named === 'string' && named.trim() ? named : DEFAULT_LABELS[labelKey] as string;
    }
    if (raw && raw !== key) return raw;
    // A name already in words, not a slug: as it is.
    if (key.includes(' ') && !key.includes('_')) return key;
    return formatToolSlug(key);
};
