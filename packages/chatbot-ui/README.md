# iocloud-chatbot-library

React chat UI for the AI-EcoSystem gateway. Streams a run over SSE, renders the
agent's steps, and lets the host application take part in tool calls.

Works with React 17, 18 and 19. State is published through an external store read
with `use-sync-external-store`, so a component re-renders when the slice it reads
changes — not on every streamed token.

- [One provider, anywhere in the app](#one-provider-anywhere-in-the-app)
- [Reading state: `useChatState`](#reading-state-usechatstate)
- [Acting: `useChatActions`](#acting-usechatactions)
- [Reacting: `useChatEvent`](#reacting-usechatevent)
- [Open and sidebar](#open-and-sidebar-own-the-state-or-let-the-chat-keep-it)
- [Provider props](#provider-props)
- [Placement: `ChatApp` and `ChatContainer`](#placement-chatapp-and-chatcontainer)
- [Configuration](#configuration)
- [Internationalisation](#internationalisation)
- [Changing the chat on one screen: `useChatOverrides`](#changing-the-chat-on-one-screen-usechatoverrides)
- [The conversation sidebar](#the-conversation-sidebar)
- [Rich blocks: charts, tables and cards in an answer](#rich-blocks-charts-tables-and-cards-in-an-answer)
- [Conversation files and artifacts](#conversation-files-and-artifacts)
- [A running turn in another tab](#a-running-turn-in-another-tab)
- [What the Gateway must serve](#what-the-gateway-must-serve)
- [Your own layout](#your-own-layout)
- [A fixed agent for one screen](#a-fixed-agent-for-one-screen)
- [Sessions: work done in another chat](#sessions-work-done-in-another-chat)
- [Meta-tool steps](#meta-tool-steps)
- [The app's tools and skills](#the-apps-tools-and-skills)
- [Choosing a skill: the `/` picker](#choosing-a-skill-the--picker)
- [Naming another chat: the `@` menu](#naming-another-chat-the--menu)
- [Projects: chats that belong together](#projects-chats-that-belong-together)
- [MCP servers: the `+` menu](#mcp-servers-the--menu)
- [The `tools` prop](#the-tools-prop)
- [Theming](#theming)
- [Developing against a linked host](#developing-against-a-linked-host)
- [Migrating from 5.2 (6.0)](#migrating-from-52-60)
- [Migrating from 5.1 (5.2)](#migrating-from-51-52)
- [Migrating from 5.0 (5.1)](#migrating-from-50-51)
- [Migrating from 4.6 (5.0)](#migrating-from-46-50)
- [Migrating from 4.5 (4.6)](#migrating-from-45-46)
- [Migrating from 4.1 (4.2)](#migrating-from-41-42)
- [Migrating from 4.0 (4.1)](#migrating-from-40-41)
- [Migrating from 3.x](#migrating-from-3x)
- [Migrating from 2.x](#migrating-from-2x)
- [Migrating from 1.x](#migrating-from-1x)

## One provider, anywhere in the app

Mount `ChatbotProvider` once, high enough that every part of the host that wants
to drive the chat is inside it. Everything below it — the chat's own widgets and
the host's components alike — reads and acts on the same chat:

```tsx
import { ChatbotProvider, ChatApp, useChatActions, useChatState } from 'iocloud-chatbot-library';

<ChatbotProvider client={client} tools={tools} config={config} open={open} onOpenChange={setOpen}>
  <MyApp />          {/* any screen can drive the chat */}
  <ChatApp mode="sidebar" theme="light" />   {/* draws it; portals are fine */}
</ChatbotProvider>

// Anywhere under the provider
function SummarizeButton() {
  const chat = useChatActions();                          // stable for the provider's lifetime
  const busy = useChatState(s => s.isThinking);          // re-renders only when this changes
  return <button disabled={busy} onClick={() => { chat.open(); void chat.sendMessage('Summarize this page'); }}>Ask AI</button>;
}
```

`ChatApp` with no provider above it creates one from its own props, which is all a
single-screen host needs. Under a provider it uses that one and ignores provider
props, with a console warning naming them.

React context follows the component tree, not the DOM, so a `ChatApp` rendered
through a portal still finds a provider mounted above the portal's owner.

| Hook | What it is for |
| --- | --- |
| `useChatState(selector, isEqual?)` | Read any slice. A component re-renders only when its slice changes. |
| `useChatActions()` | Do anything the chat can do. Every function keeps its identity and acts on the current state. |
| `useChatEvent(type, handler)` | React to a moment rather than render a state. Unsubscribes on unmount. |
| `useChatOverrides(layer)` | Change the configuration while one screen is mounted; withdrawn on unmount. |
| `useChatConfig()`, `useLabels()`, `useIcons()` | The configuration in force, with every layer applied. `useLabels`/`useIcons` also work outside a provider (they return the defaults). |
| `useAuthenticatedFetch()` | A stable function that fetches a storage-API URL with the session's token and returns a blob URL, or `null` outside a provider. |

Every hook except `useLabels`, `useIcons` and `useAuthenticatedFetch` throws when
there is no provider above it.

## Reading state: `useChatState`

```ts
const sidebarOpen = useChatState(s => s.isSidebarOpen);
const { isThinking, isStopping } = useChatState(
  s => ({ isThinking: s.isThinking, isStopping: s.isStopping }),
  shallowEqual,                       // the selector builds a new object each time
);
```

Select the smallest value you need. A selector that returns a new object on every
call re-renders on every change unless it is paired with an equality function;
`shallowEqual` (exported) covers the usual case.

| Field | What it holds |
| --- | --- |
| `client`, `storageApiUrl`, `accessToken`, `userName` | The session, as the provider was given it. |
| `config` | The configuration in force, every override layer applied. |
| `isOpen`, `isSidebarOpen` | Presence. |
| `hostHandlesOpenChange`, `canSwitchMode`, `canShare`, `canCopyConversationLink`, `canStop` | Whether the provider has `onOpenChange` / `onSwitchMode` / `onShare` / `conversationLink`, and whether the client can cancel a turn on the server. |
| `canShowCredits`, `isCreditUsageOpen` | Whether the client can read the user's own allowance, and whether the "Credit usage" dialog is open. |
| `credits`, `creditAlert` | The user's allowance as last read (`UserCredits`, or `null`), and what the composer's credit notice shows (`CreditAlert`, or `null`) — see [The credit notice](#the-credit-notice-above-the-composer). Since 4.3. |
| `storageClient` | The storage API's client for this user (`StorageClient`), built from `storageApiUrl` and `accessToken`; `null` without both. See [Conversation files and artifacts](#conversation-files-and-artifacts). |
| `isFilesPanelOpen`, `isArtifactsPanelOpen` | Whether the "Conversation files" panel is open, or the "Artifacts" view is showing in place of the chat (one at a time). |
| `artifactsOpenings` | Counts the calls to `openArtifacts()` — the view goes back to its list when "Artifacts" is chosen while it already shows. |
| `filesRevision` | Counts the files saved and artifacts deleted through the chat — a list of files reads it to know when to read again. |
| `messages` | The transcript. Changes on every streamed token — read it only where you draw it. |
| `isThinking`, `isResuming`, `isStopping` | The turn in progress. |
| `usageSummary` | The consumption figures the usage ring shows. |
| `pendingQuestions` | The questions an `ask_user_questions` call is waiting on, or `null`. |
| `staleClientCall` | The open turn waits on a client tool this page can no longer answer. |
| `sessions`, `openedSession` | What the sessions the open conversation started are doing (`ChatSession[]`, one for each call), and, when the open conversation is itself one, the chat that started it and whether the list leaves it out (`{ startedBy, hidden }`, else `null`). Since 6.0. See [Sessions](#sessions-work-done-in-another-chat). |
| `canUseProjects`, `projectsView`, `chatProject`, `movingConversation` | [Projects](#projects-chats-that-belong-together): whether the chat has them; what the "Projects" view shows in place of the chat (`{ projectId }`, the list with `null`), or `null` while the chat shows; the project the open chat is in or a new one will start in (`{ uuid, title }`); and the chat "Move to project" is open for. Since 6.0. |
| `activeConversationId` | The conversation on screen, or `null` for a new one. |
| `conversations`, `starredConversations` | Recents (the unstarred ones when starring is supported) and Starred. |
| `starringSupported` | The Gateway reports `starred_at`, so a star will persist. |
| `renamingSupported` | The client can rename conversations (`renameConversation`). |
| `isLoadingConversations`, `isLoadingMore`, `hasMore` | The list's paging. |
| `search` | `{ query, results, isSearching }` — the active search, if any. |
| `registeredTools`, `enabledToolIds`, `handledToolSlugs` | Tools: the host's handlers, the tools the next jobs offer from their first step (`enabled_tool_ids`), and the slugs the host handles. *Until 4.6 also `enablableTools`, the tools menu's list.* |
| `canPickSkills`, `skills`, `skillsStatus`, `canManageSkills` | The `/` picker (5.1): whether the provider has a `skills` adapter, the skills the user may choose as last listed (`ChatSkill[]`), where the last read stands (`'idle'`, `'loading'`, `'ready'` or `'failed'`), and whether the adapter has `onManage`. See [Choosing a skill](#choosing-a-skill-the--picker). |
| `canSwitchMcpServers`, `mcpServers`, `mcpServersStatus`, `canManageMcpServers` | The `+` menu's MCP servers (5.1), on the same terms: whether the provider has an `mcpServers` adapter, the user's servers each with `enabled` (`ChatMcpServer[]`), where the last read stands, and whether the adapter has `onManage`. See [MCP servers](#mcp-servers-the--menu). |

## Acting: `useChatActions`

The object and its functions keep their identity for the provider's lifetime, so
they are safe in dependency arrays and event handlers, and there is no stale
closure to capture: every call acts on the current state.

| Action | Does |
| --- | --- |
| `open()`, `close()`, `toggleOpen()` | Opens or closes the chat. With a controlled `open`, asks `onOpenChange` instead. |
| `openSidebar()`, `closeSidebar()`, `toggleSidebar()` | The same for the conversation sidebar. |
| `switchMode(mode)` | Calls the provider's `onSwitchMode`. |
| `share()` | Calls the provider's `onShare`. |
| `openCreditUsage()`, `closeCreditUsage()` | The "Credit usage" dialog — see [Credit usage](#credit-usage). |
| `refreshCredits()`, `dismissCreditAlert()` | Read the allowance again (resolves to it, or `null` when it cannot be read), and close the composer's credit warning until the chat is next opened — see [The credit notice](#the-credit-notice-above-the-composer). Since 4.3. |
| `openFiles()`, `closeFiles()` | The "Conversation files" panel, for the open conversation. |
| `openArtifacts()`, `closeArtifacts()` | The "Artifacts" view: everything the answers produced across conversations, saved and not saved, in the chat column in place of the transcript and the composer. |
| `saveFile(jobUuid, file, options?)` | Stores a `File` or `Blob` in the conversation against the turn `jobUuid` (a block's `jobUuid`): an export by default, an artifact with `isArtifact: true`. Resolves to the stored `ConversationFile`; rejects with the server's reason (after 3 s of retries for a turn not stored yet), or at once without a storage API. See [Saving](#saving-a-file-or-an-artifact). |
| `saveArtifact(jobUuid, file, options?)` | `saveFile` with `isArtifact: true` — listed under "Artifacts". A block's Save passes its `blockKey` prop (`options.blockKey`), which marks that block "Saved". |
| `saveGeneratedFile(attachmentUuid)` | Saves a file the application generated (an export) as an artifact: the storage API copies it. Resolves to the copy (the existing one when saved before); rejects with the server's reason (409 `NOT_GENERATED` for an upload or an artifact), or at once without a storage API. |
| `deleteArtifact(attachmentUuid)` | Deletes one of the user's artifacts; rejects when the server refuses. |
| `sendMessage(text, attachedFiles?, options?)` | Sends a message in the active conversation (a new one when none is active). With files, `text` may be empty. `options.invokedSkill` (5.1) sends the skill the user chose as the job's `invoked_skill`; name it in `text` too, as `/name` anywhere (`skillPrompt(name, args)` puts it first). |
| `stopTurn()`, `retryTurn()`, `continueTurn()` | The turn in progress or the one that failed. |
| `confirmApproval(uuid)`, `rejectApproval(uuid)` | Answers a held tool call. |
| `submitQuestionnaire(formattedAnswers)` | Answers an `ask_user_questions` call. |
| `startSession(stepUuid)`, `keepSession(conversationId)` | Starts the session an agent suggested in a step, and resolves once it is there; puts a hidden session in the chat list. Each rejects when the server refuses. Since 6.0. |
| `openProjects()`, `openProject(id)`, `closeProjects()` | The "Projects" view, in the chat column in place of the transcript and the composer: the list, or one project's page. Since 6.0. |
| `newProjectChat({ uuid, title })` | Starts a new conversation, which its first message puts in the project. Since 6.0. |
| `chooseProject(conversation)`, `closeChooseProject()` | The "Move to project" dialog for a conversation of the list. Since 6.0. |
| `moveConversation(id, projectId)` | Puts a conversation in a project, or with `null` in none; rejects when the server refuses. Since 6.0. |
| `newChat()` | Starts a new conversation (and leaves the Artifacts or the Projects view for it). |
| `selectConversation(id)` | Loads a conversation (and leaves the Artifacts or the Projects view for it); resolves to `false` if it could not. |
| `deleteConversation(id)` | Rejects when the server refuses, and then removes nothing. |
| `setConversationStarred(id, starred)` | Moves the conversation between Starred and Recents at once, and back if the server refuses. |
| `renameConversation(id, title)` | Shows the new title at once, and the old one again if the server refuses. A blank title changes nothing. |
| `searchConversations(query)` | Searches on the server; an empty query ends the search. |
| `findConversations(title)` | Resolves to the latest conversations the open one reaches (those of its project, or those in none) whose title holds the text, read from the server; the list on screen stays as it is. Since 6.0. |
| `refreshConversations()`, `loadMoreConversations()` | The list. |
| `copyConversationId()` | Copies the active conversation's id. |
| `copyConversationLink()` | Copies the provider's `conversationLink` for the active conversation; nothing without one. |
| `setEnabledToolIds(ids)` | Names the tools the next jobs offer from their first step (`enabled_tool_ids`), the full list each time. *Until 4.6 the user's switches in the tools menu, saved in `localStorage` (`chatbot-ui:enabled-tools`); nothing is saved now.* |
| `focusComposer()` | Focuses the composer, unless the user is already typing somewhere. |
| `setComposerText(text)` | Replaces the composer's text and focuses it — to prefill a prompt from a page button. Leaves the Artifacts view, which stands where the composer is. |
| `refreshSkills()`, `manageSkills()` | Reads the skills again through the `skills` adapter, resolving once the read settled — after the host's settings changed one, say — and calls the adapter's `onManage`. Since 5.1. |
| `refreshMcpServers()`, `setMcpServerEnabled(uuid, enabled)`, `manageMcpServers()` | Reads the MCP servers again through the `mcpServers` adapter; switches one (resolves once it settled, kept or put back); and calls the adapter's `onManage`. Since 5.1. |

## Reacting: `useChatEvent`

```ts
useChatEvent('sidebar.opened', () => analytics.track('chat_sidebar_opened'));
useChatEvent('message.sent', ({ text }) => console.log('sent', text));
```

The latest `handler` is always the one called, so it need not be memoised. A
handler that throws is reported and skipped; it cannot stop the action or the
other handlers.

| Event | Payload | Fires when |
| --- | --- | --- |
| `chat.opened`, `chat.closed` | — | `isOpen` changes, whoever changed it (an action or a controlled prop). |
| `sidebar.opened`, `sidebar.closed` | — | `isSidebarOpen` changes, the same way. |
| `message.sent` | `{ text, invokedSkill }` | `sendMessage` is called. `invokedSkill` is the skill the user chose, or `null` (5.1). |
| `conversation.created` | — | `newChat` is called. |
| `conversation.selected` | `{ conversationId }` | A conversation was loaded. |
| `conversation.starred` | `{ conversationId, starred }` | The server accepted a star or unstar. |
| `conversation.renamed` | `{ conversationId, title }` | The server accepted a rename. |
| `conversation.deleted` | `{ conversationId }` | The server accepted a delete. |
| `conversation.kept` | `{ conversationId }` | The server put a hidden session in the chat list. Since 6.0. |
| `conversation.moved` | `{ conversationId, projectId }` | The server put a conversation in a project, or with `null` in none. Since 6.0. |
| `chat.files.changed` | `{ change: 'saved' \| 'deleted', attachmentUuid, file, conversationId, jobUuid, blockKey, savedFromUuid }` | The server accepted a `saveFile` / `saveArtifact` / `saveGeneratedFile` (`file` is what it stored; `blockKey` names the block an artifact was saved from, `savedFromUuid` the generated file a copy was saved from) or a `deleteArtifact` (`file` is `null`). |

Use `useChatState` to render the current value of something, and `useChatEvent` to
react to the moment it happens.

### Open and sidebar: own the state or let the chat keep it

Both follow the controlled/uncontrolled convention:

- `open` / `defaultOpen` / `onOpenChange`
- `sidebarOpen` / `defaultSidebarOpen` / `onSidebarOpenChange`

Omit `open` and the chat keeps its own state. Pass it to own the state, for
example a host that persists it, or that must navigate when the chat closes.
`onOpenChange` hears every request either way, including `useChatActions().close()`
from anywhere in the app, so the host stays the single source of truth.

To run your own code *as well as* the default, listen with `onSidebarOpenChange`
or `useChatEvent('sidebar.opened', …)`. To *replace* the default, control
`sidebarOpen` yourself.

## Provider props

| Prop | Default | Meaning |
| --- | --- | --- |
| `client` | — | A `GatewayStreamClient` (or any `StreamChatClient`). |
| `streamUrl`, `streamHeaders` | — | Builds a plain `StreamClient` when no `client` is given. |
| `storageApiUrl`, `accessToken` | `''`, `null` | Attachments and authenticated images; with both, the conversation files button, the Artifacts entry and `saveFile` / `saveArtifact`. |
| `userName` | `labels.defaultUserName` (`'User'`) | Fills `{name}` in the greeting. |
| `tools` | — | See [The `tools` prop](#the-tools-prop). |
| `skills` | — | `{ list, onManage? }`: the skills the composer's `/` picker offers, listed through the host's own backend. See [Choosing a skill](#choosing-a-skill-the--picker). Since 5.1. |
| `mcpServers` | — | `{ list, setEnabled, onManage? }`: the user's MCP servers and their switches, through the host's own backend; with it the composer's `+` menu lists them. See [MCP servers](#mcp-servers-the--menu). Since 5.1. |
| `standingContext` | — | `{ list, create, update, remove }`: "Memory & instructions" through the host's own backend instead of the Gateway. See [Memory & instructions](#memory--instructions). Since 5.1. |
| `config` | — | See [Configuration](#configuration). Memoise it. |
| `open`, `defaultOpen`, `onOpenChange` | uncontrolled, `true` | Presence. |
| `sidebarOpen`, `defaultSidebarOpen`, `onSidebarOpenChange` | uncontrolled, `false` | The conversation sidebar. |
| `onSwitchMode` | — | Enables the built-in "Switch view" entry (see [Views](#views-the-switch-view-entry)). |
| `onShare` | — | Enables the header's share button. |
| `conversationLink` | — | `(conversationId) => url`: the host's URL that opens a conversation. The menu then offers "Copy conversation link" instead of "Copy conversation ID". |
| `refreshIntervalSeconds` | off | How often, in seconds and at least 2, to ask the Gateway what changed in another tab or device. See [What another tab changes later](#what-another-tab-changes-later). Since 5.2. |
| `onEvent` | — | Every raw stream event, for hosts that need more than the hooks. |
| `allowLocalNetworkAccess` | `false` | See [`LOCAL_NETWORK_ACCESS.md`](LOCAL_NETWORK_ACCESS.md). |

**Opening a conversation from a link.** Point the client at it before the
provider first sees the client — `client.setConversationId(id)` — and the
provider opens it as it reopens the conversation a tab last had. A conversation
that will not load (deleted, or someone else's link) is let go of rather than
kept: the client's conversation is also where the next message goes, so keeping
it would send that message into a thread the Gateway refuses. Once the chat is
running, `useChatActions().selectConversation(id)` does the same and resolves to
`false` when it could not.

## Placement: `ChatApp` and `ChatContainer`

Where and how the chat is drawn belongs to the rendering, not to the chat: the
same conversation can be floating on one screen and fullscreen on another.

| Prop | `ChatApp` default | `ChatContainer` default | Meaning |
| --- | --- | --- | --- |
| `mode` | `'fullscreen'` | `'floating'` | `'floating'` (corner card), `'sidebar'` (panel at the edge) or `'fullscreen'`. |
| `allowedModes` | all three | all three | The modes the built-in "Switch view" entry lists. `mode` falls back to the first when it is not among them. |
| `theme` | `'system'` | `'system'` | `'light'`, `'dark'`, or `'system'` (follows the OS). |
| `embedded` | `false` | `false` | A flex child of the host's layout rather than a fixed overlay. |
| `side` | `'end'` | `'end'` | The edge the chat attaches to, in the page's direction: `'end'` is the right in a left-to-right page and the left in a right-to-left one; `'start'` is the other. Embedded, `'start'` leads the host's row and `'end'` keeps the DOM place the host gave it (no `order`). See [Side and right-to-left pages](#side-and-right-to-left-pages). |
| `noBackground` | `false` | `false` | No frame or background, for native embedding. |
| `launcherIcon` | `config.icons.launcher` | `config.icons.launcher` | The floating button's icon — any React node. See [The floating button's icon](#the-floating-buttons-icon). |
| `welcomeIcon` | `config.icons.welcome` | — (`MainChat` takes it) | The mark above an empty conversation's greeting — any React node. See [The welcome screen's icon](#the-welcome-screens-icon). |
| `launcher` | the round button | the round button | Replaces the floating button; `null` removes it. See [No floating button](#no-floating-button). |

`ChatContainer` also takes slots: `header` (defaults to `<ChatHeader />`, `null`
removes it), `sidebar` (defaults to `<ConversationSidebar />`, `null` removes it),
`footer` (usually the composer) and `children` (the transcript, defaults to
`<MainChat />`; anything else must scroll itself).

A closed floating chat that is not embedded renders its launcher button, which
reopens it. In fullscreen on a screen at least 960px wide the sidebar is a column
beside the transcript; everywhere else it is an overlay that closes on Escape and
after a pick.

### Side and right-to-left pages

`side` (4.2) names an edge in the page's own direction, never a physical one:

| `side` | Left-to-right page | Right-to-left page |
| --- | --- | --- |
| `'end'` (default) | right | left |
| `'start'` | left | right |

```tsx
// At the end of the layout — the right in English, the left in Arabic.
<ChatApp mode="sidebar" embedded />

// Opposite something the host keeps at the end, such as a preview pane.
<ChatApp mode="sidebar" embedded side="start" />
```

What the side places, per mode:

- **Floating:** the card, and the launcher button a closed card shows, in the
  bottom corner at that edge — the same corner, so opening still reads as the
  panel growing out of the button. On a phone (640px and under) the card is
  full width whatever its side.
- **Sidebar (overlay):** the panel at that edge of the viewport, its border on
  the inner edge, sliding in from (and out past) that edge. (The frame's own
  border is on its outer edge too, as 4.1's panel at the right had it.) Shut,
  it is `visibility: hidden` once it has slid out, so a change of side or
  direction while it is shut — the edge flips at once, the slide is animated —
  never sweeps it across the page.
- **Embedded:** a flex child of the host's row, its border on the inner edge.
  `'start'` sets `order: -1`, so the chat lands at the start of the row
  whatever its place in the DOM; `'end'` leaves `order` alone, so it stays
  where the host put it — after the content, when the host appends it. That
  keeps a 4.1 host that placed its chat by DOM order where it was; a host
  whose DOM order can vary (a portal appended once, with layouts mounted
  around it) gives the chat `order: 1` itself to hold it at the end. Under
  768px an embedded docked panel becomes a full-width overlay at that edge.
- **Fullscreen:** the whole page; `side` changes nothing.

**The direction is the page's, read from the browser.** The chat inherits
`dir` like any element — from `<html dir="rtl">` or any ancestor — and its
placement follows what the browser computed for it, a host stylesheet's
`direction` included. It is read again after every render of the chat and
whenever a `dir` attribute changes anywhere in the document, so a host that
switches language at runtime is followed; a direction switched by a
stylesheet class alone is picked up on the chat's next render. The stylesheet
is injected from JavaScript, so a host's RTL tooling (`postcss-rtl` and the
like) never sees it: the library mirrors itself. Everything is drawn with
logical properties (`inset-inline-end`, `border-inline-start`,
`margin-inline-end` …), which give a left-to-right page exactly the pixels
4.1's physical ones did — except inside an element that is `dir="auto"`
(a message bubble), where a logical property would follow the text's own
language; those few rules are physical, keyed on the chat's `cb-dir-rtl`.

Inside the chat, in a right-to-left page: the conversation drawer opens from
the right (the inline start, whatever the chat's side), with its open and
close icons mirrored; the header's menu and the usage popover align to the
inline end of their buttons and the composer's tool menu to the inline start;
switches turn on toward the inline end; meters fill from the right; a user's
message squares its corner on the left, and an answer is flush right.

**Classes and tokens.** The panel and the launcher carry `cb-side-end` or
`cb-side-start`, and `cb-dir-ltr` or `cb-dir-rtl`; `ChatRoot` carries the
same. Two custom properties on the container give the slides their sign,
because a transform has no logical form: `--cb-dir-sign` (`1` when the inline
end is the right, `-1` when it is the left) and `--cb-edge-sign` (`1` when the
chat's edge is the right, `-1` when it is the left). Restyle a placement with
the logical properties, not `left`/`right` — see [Migrating from 4.1
(4.2)](#migrating-from-41-42).

### The floating button's icon

The round button a closed floating chat shows is a sparkle by default. Change it
on the instance, or for every instance through the configuration:

```tsx
import { ChatApp } from 'iocloud-chatbot-library';
import { ReactComponent as AssistantIcon } from './assistant.svg';

// On this instance — any React node: an SVG, an icon component, a font icon, an <img>.
<ChatApp mode="floating" launcherIcon={<AssistantIcon />} />
<ChatApp mode="floating" launcherIcon={<img src="/logo.png" alt="" />} />

// For every instance under the provider, or for one screen with useChatOverrides.
<ChatbotProvider config={{ icons: { launcher: <AssistantIcon /> } }}>…</ChatbotProvider>
```

`launcherIcon` wins over `config.icons.launcher`, which wins over the default.
The button stays a 56px circle on `--cb-accent-gradient` with a white
(`currentColor`) icon: an SVG is drawn at 24px, an `<img>` at 28px, a font icon
at `font-size: 24px`. Restyle the icon's box through `.cb-launcher-icon`, the
button through `.cb-launcher-btn`. Its accessible name is `labels.openChat`.

### The welcome screen's icon

An empty conversation shows a mark above its greeting ("What would you like to
do?"): a sparkle by default. It is passed the way the floating button's icon is
(since 4.6), so a host can put its assistant's own icon in both places:

```tsx
<ChatApp mode="floating" launcherIcon={<AssistantIcon />} welcomeIcon={<AssistantIcon />} />

// For every instance — or under your own layout, on <MainChat welcomeIcon={…} />.
<ChatbotProvider config={{ icons: { welcome: <AssistantIcon /> } }}>…</ChatbotProvider>
```

`welcomeIcon` wins over `config.icons.welcome`, which wins over the default.
The mark stays on the library's 44px gradient tile and is drawn white
(`currentColor`): an SVG at its own size (the default is 22px), a font icon at
`font-size: 22px`, an `<img>` at 26px. Restyle it through
`.cb-welcome-sparkle-badge`. It is hidden from screen readers: the greeting
under it says what the screen is.

### No floating button

A host that opens the chat from a control of its own — a button in its header,
say — removes the floating button with `launcher={null}` (2026-10-22), or
replaces it with a node of its own. The control opens the chat through the
provider, so the host's `onOpenChange` still decides:

```tsx
const AssistantButton = () => {
  const chat = useChatActions();
  const isOpen = useChatState(s => s.isOpen);
  return (
    <button type="button" aria-pressed={isOpen} onClick={isOpen ? chat.close : chat.open}>
      <AssistantIcon />
    </button>
  );
};

<ChatApp mode="floating" launcher={null} />
```

Only a closed floating chat draws a launcher, so `launcher` changes nothing
while the chat is open, docked (`sidebar`) or `fullscreen`. A replacement is
drawn as it is, with none of the round button's placement, theme or label.

## Configuration

One typed object on the provider, `config: ChatbotConfig`. Every group is
partial, and what a layer leaves out keeps the value beneath it. The layers stack
in this order: library defaults, then the provider's `config`, then each
`useChatOverrides` layer.

```tsx
const config: ChatbotConfig = {
  language: 'de',                                           // the chat's language; see Internationalisation
  translations: { de: { newChat: 'Neuer Chat' }, ar: { newChat: 'محادثة جديدة' } },
  labels: { brandTitle: 'Acme Assistant' },                 // overrides, in every language; see DEFAULT_LABELS
  icons: { sidebarToggle: <MyPanelIcon /> },                // every icon; see DEFAULT_ICONS
  header: { close: false, switchView: false, actions: <MyHeaderButtons />, menuItems: [...] },
  composer: { mic: true, onVoiceInput: startDictation, usageDetails: false },
  sidebar: { items: [{ id: 'tasks', label: 'Tasks', icon: <Box />, onSelect: openTasks }] },
  markdown: { blockRenderers: BLOCK_RENDERERS },            // fences the host draws; see Rich blocks
  projects: true,                                           // off by default; see Projects
  greeting: { title: 'Hi {name}, what are we doing today?' },
  suggestions: [...], quickActions: [...], featureCards: [...],
};
```

- **Visibility flags only hide.** A control also needs something to do, and it
  renders only when it has both — the tables below say what each one needs. No
  flag can conjure a button that does nothing.
- **Lists replace rather than merge**, in every layer: `quickActions: [...]` is the
  whole set, and `featureCards: []` removes the cards. Groups (`header`,
  `composer`, …) merge key by key.
- **Memoise the object** (or define it at module level). A new `config` on every
  render re-renders everything that reads it.

### `header`

| Key | Default | Shows when |
| --- | --- | --- |
| `visible` | `true` | `false` removes the whole bar. |
| `brand` | icon + `labels.brandTitle` | Any React node replaces it; `false` removes it. |
| `actions` | — | Host controls, before the built-in buttons. `null` in a layer removes them. |
| `menuItems` | `[]` | Extra menu entries: `{ id, label, icon?, onSelect, danger? }`. |
| `sidebarToggle` | `true` | `sidebar.enabled`; hidden while the inline sidebar is open (it has its own collapse button). |
| `newChat` | `true` | The conversation has messages. |
| `share` | `true` | The provider has `onShare`. |
| `menu` | `true` | The menu has at least one entry. |
| `switchView` | `true` | A view other than the one in effect — see [Views](#views-the-switch-view-entry). |
| `views`, `allowedViews` | — | See [Views](#views-the-switch-view-entry). |
| `creditUsage` | `true` | The client can read the allowance (`GatewayStreamClient`) — see [Credit usage](#credit-usage). |
| `standingContext` | `true` | The client can reach the user's standing context (`GatewayStreamClient`) — see [Memory & instructions](#memory--instructions). Since 4.4; since 4.5 also `{ personal, workspace }`, choosing the dialog's parts. |
| `copyConversationId` | `true` | A conversation is active. Copies the provider's `conversationLink` when it has one ("Copy conversation link"), the id otherwise. |
| `deleteConversation` | `true` | A conversation is active. Takes two clicks: the first asks, in place. |
| `files` | `true` | A conversation is active, the provider has `storageApiUrl` and `accessToken`, and the Artifacts view is not showing in its place. Opens "Conversation files" — see [Conversation files and artifacts](#conversation-files-and-artifacts). |
| `close` | `true` | The provider has `onOpenChange`, or the chat is floating and not embedded (its launcher can reopen it). |

### Views: the "Switch view" entry

One entry at the top of the header's menu, `labels.switchView` with
`icons.switchView`. Choosing it opens the views right beneath it, inside the
menu, the one in effect ticked (`icons.check`); choosing another applies it and
closes the menu. A submenu beside the menu would run out of room in a narrow
floating panel, and an entry per view made the menu as long as the list. The
entry shows only while there is a view other than the one in effect, and a
divider follows it when the menu has other entries.

- **Built in:** without `header.views`, the views are the container's
  `allowedModes`, labelled `labels.viewFloating` / `viewSidebar` /
  `viewFullscreen` with the icons of the same names. Choosing one calls the
  provider's `onSwitchMode(mode)`, which must exist.
- **The host's own:** a host whose placements are not the library's three passes
  `header.views` — every view, the one in effect included — and the library lists
  exactly those:

  ```ts
  interface ChatViewOption {
    id: string;              // the host's own id
    label: string;           // the view's name: "Docked panel"
    icon?: React.ReactNode;
    active?: boolean;        // the view in effect; ticked in the list
    onSelect: () => void;    // the host applies it — or navigates, for a page
  }
  ```

  A view can be a route rather than a placement: one host lists its `/ai` page as
  "Full page", whose `onSelect` navigates there.
- **Narrowing and hiding:** `header.allowedViews: ['floating', 'sidebar']` keeps
  only those ids (of either kind), and `header.switchView: false` removes the
  entry — both usually from one screen's [override
  layer](#changing-the-chat-on-one-screen-usechatoverrides).

### Credit usage

A menu entry, `labels.creditUsage` with `icons.creditUsage`, opens a dialog over
the chat with the signed-in user's **own** allowance, read afresh from
`GET /v1/user/credits` each time it opens: the credits left, a meter of used
against granted, the date it lasts until, and one row per grant when a plan
allowance has top-ups beside it. A user with no allowance of their own sees "No
personal limit" and what their work was charged this month. When a request could
not start now, a sentence says whose limit stops it — theirs, their
organisation's, the provider account's, or no plan — and never the
organisation's or the provider's figures, which the Gateway does not send.

- Shown when `header.creditUsage` is on (the default) and the client can read the
  allowance (`canShowCredits`: `GatewayStreamClient`'s `getCredits()`). A
  Gateway without the route answers 404, and the dialog says the feature is not
  available there rather than offering a retry.
- Open it from anywhere with `useChatActions().openCreditUsage()`;
  `closeCreditUsage()`, Escape, the close button or a click outside close it.
- `ChatContainer` renders the dialog. A host with its own layout renders
  `<CreditUsageDialog />` once, inside a positioned element it should cover.
- The figures come back as `UserCredits` — read them without the dialog through
  `useChatRuntime().services.fetchCredits()` or `ConversationClient.getCredits()`.
- Its text is the `credits*` and `creditGrant*` labels.

#### The credit notice above the composer

Since 4.3 the composer tells the user about their allowance before a request is
refused, in a line directly above its box:

- **A warning** once the allowance passes a threshold — 90% used, by default:
  "You've used 92% of your credits — 8 credits left." (`labels.creditsWarning`).
  The user can close it; it stays closed until the chat is next opened (`isOpen`
  turning true), or until a higher threshold is passed. Set the thresholds with
  `composer.creditWarningThresholds` — percentages, the highest one passed
  shown: `[75, 90]` warns at 75% and again at 90%; `[]` never warns. A user with
  no personal limit is never warned: the Gateway does not send the
  organisation's figures, so there is nothing to measure against.
- **Out of credits** — a request submitted now would not be admitted
  (`can_run: false`) — it says whose limit stops them, with the dialog's
  sentence (`creditsBlocked*`), and the send button is disabled (Enter too). This
  one cannot be closed: it is why nothing can be sent. Suggestions and quick
  actions still send, and the Gateway still refuses them with its own error.
- "View usage" (`labels.creditsViewUsage`) opens the dialog, while
  `header.creditUsage` offers it.

The allowance is read when the chat opens and after every turn, and the dialog's
read updates the notice too; a host that knows it changed calls
`useChatActions().refreshCredits()`. A failed read keeps the last figures.
`composer: { creditAlerts: false }` turns all of it off — nothing is read and
sending is never disabled. A host with a composer of its own renders
`<CreditNotice />` above it, and disables sending while
`useChatState(s => s.credits?.can_run) === false`. The warning's tint is
`--cb-status-warning`.

```tsx
const config: ChatbotConfig = { composer: { creditWarningThresholds: [80, 95] } };
```

### Memory & instructions

Since 4.4. A menu entry, `labels.standingContext` with `icons.standingContext`,
opens a dialog over the chat with the user's **standing context** — the short
instructions and memories the assistant is told in every conversation (the
platform's ADR-021), read afresh from `GET /v1/user/standing-context` each time
it opens:

- **Your instructions** and **What the assistant remembers** — the user's own:
  they add one (a text, and optionally the last day it applies), change its text
  or end date, and delete it with a second click. A memory the assistant saved
  (`source: 'agent'`, on a turn the user approved) says so; one past its end date
  is struck through and marked expired — no conversation is told it any more.
- **From your organization** — the organisation's entries in force, read-only:
  set by its administrators, for everyone; `standingNoOrganization` when there
  are none.
- **Two tabs** (since 4.5), "Personal" and "Organization"
  (`standingTabPersonal`, `standingTabOrganization`), the user's own first, when
  the dialog shows both parts; arrow keys move between them. With one part
  there are no tabs. A kind with nothing yet says so in a dashed frame where its
  list will be.
- **Limits are counted as the user types**, the platform's: one memory at most
  300 characters, 50 memories, 4,000 characters of instructions in all; only
  what is in force counts. The Gateway is authoritative, and when it refuses,
  the dialog says why in words (`standingError*`) — the refusal's `reason`
  (`STANDING_CONTEXT_FULL`, `STANDING_ENTRY_TOO_LONG`, …) arrives on the
  rejected error with its `status` (`GatewayError`).
- An entry keeps its lines (since 4.5; one line in 4.4) — the Gateway tidies
  spaces and blank lines and removes `<` / `>` — and shows them as written; the
  text box says so (`standingOneLine`, whose name is from 4.4). Its Markdown is
  drawn (since 4.5, `StandingEntryText`): `**bold**`, `*italic*`, `~~struck~~`,
  `- ` and `1. ` lists and `[links](https://…)` — what a host's settings editor
  writes — through react-markdown with remark-gfm, nothing else (a heading or
  an image shows as its text), a link in a new tab; the buttons' accessible
  names use the text without its markers (`entryPlainText`). An end date is
  the last day, inclusive, in UTC; one before today is refused.

**Through the host's own backend** (since 5.1). Give the provider a
`standingContext` adapter — `{ list, create, update, remove }`, the shape of
`StandingContextService` — and the dialog reads and writes through it instead
of the Gateway: for a host that keeps every administrative call on its own
backend and leaves the browser only the job's own traffic. Each call rejects
with the refusal's `status` and `reason`, as the Gateway gives them, so the
dialog says the same words. An entry may leave out `editable`: the user's own
(`scope: 'user'`) are then theirs to change, the organisation's not. `list`
returns the user's own and, where the dialog shows them, the organisation's.

```tsx
<ChatbotProvider
  client={client}
  standingContext={{
    // Your backend's own routes, which call the platform's partner API.
    list: () => backend.listMyEntries(),
    create: draft => backend.createMyEntry(draft),
    update: (uuid, changes) => backend.updateMyEntry(uuid, changes),
    remove: uuid => backend.deleteMyEntry(uuid),
  }}
>
```

Shown when `header.standingContext` is on (the default) and the provider has
a `standingContext` adapter or the client can reach it
(`canManageStandingContext`: `GatewayStreamClient`'s `listStandingContext()`).
Since 4.5 `header.standingContext` also takes
`{ personal, workspace }` (`StandingContextOptions`): which parts the dialog
shows, a part left out staying on — `{ workspace: false }` for a host that
shows the organisation's on its own screens, `{ personal: false }` for one that
manages each user's itself. With both off the entry is hidden and
`openStandingContext()` opens nothing, as with `false`.

```tsx
const config: ChatbotConfig = { header: { standingContext: { personal: true, workspace: false } } };
```
 A Gateway without the route answers 404, and the
dialog says the feature is not available there rather than offering a retry.
Open it with `useChatActions().openStandingContext()`; `closeStandingContext()`,
Escape, the close button or a click outside close it. `ChatContainer` renders
it; a host with its own layout renders `<StandingContextDialog />` once, inside a
positioned element it should cover. Read and write without the dialog through
`useChatRuntime().services.standingContext` (`list`, `create`, `update`,
`remove`) or `ConversationClient`'s `listStandingContext()`,
`createStandingEntry()`, `updateStandingEntry()` and `deleteStandingEntry()`.
Its text is the `standing*` labels, plus `edit`, `cancel`, `retry`, `close` and
`loading`.

### `composer`

| Key | Default | Shows when |
| --- | --- | --- |
| `attachments` | `true` | The attach button, or with a `skills` or an `mcpServers` adapter the `+` menu's "Add files or photos" (`false` leaves the menu without it); uploading needs `storageApiUrl` and `accessToken`. It takes images (JPEG, PNG, GIF, WebP), PDF, plain text, CSV, Word (`.docx`) and Excel (`.xlsx`, `.xls`) — the storage API's upload types, kept in `UPLOADABLE_TYPES` (`src/common/attachmentUtils.ts`). A file the browser gives no type, or one not in that list (`application/wps-office.xlsx` on Linux with WPS Office), is judged by its extension. *Until 4.5.3, no Word or Excel.* |
| `tools` | — | No effect since 4.6, accepted so a host passing it still builds. *Until 4.6 the tools menu of user-switchable tools, which the platform listed through `GET /v1/user/tools/enablable` until it removed that route on 2026-12-08.* |
| `density` | `'auto'` | Not a control: how much room the composer takes — see below. |
| `usage` | `true` | The consumption indicator under the composer: a ring for the context window, and the conversation's total credits beside it (*until 4.0, the window's percentage, or the latest turn's credits*). |
| `usageDetails` | `true` | The breakdown card the indicator opens on click. `false` leaves the ring and the total with nothing to open: `config={{ composer: { usageDetails: false } }}`. |
| `disclaimer` | `true` | "This is AI, and can make mistakes. Verify results." (`labels.disclaimer`). |
| `mic` | `true` | `onVoiceInput` is set — the library records no audio itself. |
| `onVoiceInput` | — | Called by the mic button. |
| `creditAlerts` | `true` | The credit notice above the composer, and the send button disabled while the user is out of credits; needs a client that can read the allowance. `false` reads nothing and never disables sending. See [The credit notice](#the-credit-notice-above-the-composer). Since 4.3. |
| `mentions` | `true` | The menu of the user's other chats at an `@`: see [Naming another chat](#naming-another-chat-the--menu). `false` where the platform gives your agents neither `search_session_transcripts` nor `read_session`, since a chat they cannot read is no use to them. Since 6.0. |
| `creditWarningThresholds` | `[90]` | Not a control: the percentages of the allowance used at which the notice warns. `[]` warns only once the user is out. Since 4.3. |

**The usage card** (`usageDetails`) reads the platform's per-step usage events,
so every figure is what was metered — the same numbers as the credit ledger.
What each row means, because two of them are easy to misread:

| Row | What it is |
| --- | --- |
| **Context window** | The size of the agent's *last* prompt — everything sent on its latest model call — against the model's input window (`quota.models.max_input_tokens`). This is the figure that grows as a conversation gets longer, and the one the ring draws. **"limit unknown"** and an empty ring mean the model has no window configured: set it in the admin dashboard, or the platform can neither warn about nor automatically compact a long conversation. |
| **This turn** | Credits, and tokens in / out / steps, summed over **every charged step** of the turn: each model call of the agent, and each tool that runs a model of its own. So **"in" is not a context size**: every model call re-sends the whole conversation and is counted again, and a tool such as web research adds what *its* model read. 1.1M in can be eight calls of 30–60k each plus one research call that read 600k of web pages. |
| This agent / *n* sessions | The turn's credits, split between the chat itself and the [sessions](#sessions-work-done-in-another-chat) it started; shown only when it started any. The tokens and steps above are the chat's own. |
| Limit for one message | What the message and its sessions may spend together, when the platform sets a limit (`max_tree_credits`). Once it is reached, no further session is started for that message. |
| **Whole conversation** | Credits over every turn of the thread. |

Credits are charged per step and **rounded up per step**, a tool's multiplied by its
weight first: a model call worth 0.2 of a credit costs 1. "Steps" counts charged
steps only — meta-tool calls, refusals and the call that starts a session are free
and not counted.

**Density.** `'comfortable'` is the roomy box: the text above a row of buttons.
`'compact'` is a single 48px row — the `+` on the left (with the tools button until
4.6), mic and send on the right, the text between them — with the disclaimer and the usage ring on the
footer line beneath. `'auto'`, the default, is comfortable while the
conversation is empty, where the composer is the page, and compact once it has
messages, where the height belongs to the transcript. On that footer line the
usage indicator always keeps its full width at the end: in a narrow chat (a
floating card, a phone) the disclaimer moves off centre and then wraps, rather
than running under the indicator (*in 4.5.2 and earlier the indicator overlapped
it, its figure broken onto two lines*).

The input grows with its text up to 180px and keeps one row while empty: it is
never sized by its placeholder, and it re-fits when its width changes. A compact
composer gives the text the full width, buttons on a row beneath, once the text
needs a second line, and keeps that layout until the box is emptied — switching
back as soon as the text fit again would re-wrap it at the narrower width and
flip straight back.

```tsx
// A screen with little height to spare: compact even before the first message.
useChatOverrides({ composer: { density: 'compact' } });
```

**The questionnaire** an `ask_user_questions` call raises sits above the
composer, the same width as its box. Choices are chips that wrap, so short
answers share a row; a single question has no pager; radios move with the arrow
keys; and Enter in its text fields answers — Shift+Enter is a new line — the way
it sends from the composer. While it waits, the composer stays, disabled, because
it holds the Stop button for the run that asked.

### `sidebar`

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | `false` removes the sidebar and its toggle. |
| `newChat` | `true` | The "New chat" entry. |
| `artifacts` | `true` | The "Artifacts" entry under "New chat"; shown only while the provider has `storageApiUrl` and `accessToken`. See [Conversation files and artifacts](#conversation-files-and-artifacts). |
| `items` | `[]` | Navigation entries under "Artifacts": `{ id, label, icon?, onSelect, active?, badge? }` — a Tasks page, say. None by default. |
| `starred` | `true` | The Starred section; shown only while the Gateway reports `starred_at`. |
| `search` | `true` | The search box. |
| `rename` | `true` | "Rename" in a row's menu; needs a client with `renameConversation`. |
| `deleteConversation` | `true` | "Delete" in a row's menu; two clicks. |

### Welcome content

What an empty conversation shows. None of it has defaults: 3.0 ships no prompts,
cards or privacy claims, because they describe one host's product. Choosing a
prompt sends it.

| Key | Where | Shape |
| --- | --- | --- |
| `greeting` | Every mode | `{ title?, privacyBadges? }`. `{name}` in the title is the provider's `userName`; the title defaults to `labels.greetingTitle`. A badge is `{ text, icon? }`, icon `lock` / `shield` / `check`. |
| `suggestions` | Compact (floating, sidebar) | `{ id, text, prompt?, icon? }`, icon `pin` / `clipboard` / `message` or any React node. |
| `quickActions` | Fullscreen | Pills: `{ id, label, prompt?, icon?, prompts? }`, icon `clock` / `pencil` / `bolt` / `sparkle` / `clipboard` / `message` / `help` or any React node. |
| `featureCards` | Fullscreen, under the pills | `{ id, title, description, badge?, icon?, image?, prompt? }`. `icon` (`globe`, `file`, `settings`, `shield`, `chart`, `slides`) also picks the card's illustration unless `image` is set. |

**A quick action with `prompts` is a category.** Its pill opens a list of those
prompts between the pills and the feature cards, which stay visible below. The
pill again, or Escape, closes it.

```tsx
quickActions: [{
  id: 'analyze', label: 'Analyze', icon: 'bolt',
  prompts: [
    { id: 'gaps', label: 'Show me compliance gaps across my sites' },
    { id: 'template', label: 'Show me how a template is performing', behavior: 'insert' },
  ],
}]
```

| Prompt key | Meaning |
| --- | --- |
| `id`, `label` | The row. |
| `prompt` | What is sent or inserted; the label when omitted. |
| `behavior` | `'send'` (default) sends it. `'insert'` puts it in the composer for the user to finish — for a prompt that needs a name, a date or a site first. |

### Labels

Every string the chat shows is a key of `ChatLabels`, with its English default
in `DEFAULT_LABELS` — since 4.2 every one of them, the components' fallback and
error texts and the welcome cards' pictures included (a test,
`common/hardcodedText.test.ts`, fails on English written into a component). The
library ships English only; a host translates it with `translations` and says
which language is in force with `language` — see
[Internationalisation](#internationalisation). `labels` is the layer above
both: a key given there wins **in every language**, so use it to reword a key
everywhere (or to translate the 4.1 way, for one language at a time).

- Placeholders are `{name}` style (`fileTooLarge: 'File too large ({size}). Max: {max}'`),
  so a label can come straight from a translation file. Fill your own with
  `formatLabel(template, values)`; `labelPlaceholders(value)` lists a label's.
- **A counting label is a plural label** (4.2): one text per CLDR plural
  category — `credits: { one: '{count} credit', other: '{count} credits' }`,
  Arabic's `{ zero, one, two, few, many, other }` — chosen for the chat's
  language by `formatPlural(label, count, values?, language?)`, which also writes
  `{count}` as that language's number ("1,250", "1.250"). A plain text is every
  form; a form a label leaves out uses its `other`. `PLURAL_LABEL_KEYS` lists
  them. The 4.1 one/other pairs (`creditsOne` / `creditsOther`, …) still work as
  deprecated aliases — see [Migrating from 4.1](#migrating-from-41-42).
- **An empty value falls through** (4.2): `''` or a text of spaces shows the
  next source's text, not nothing. To hide a control, use its visibility flag.
- `LABEL_KEYS` is the full list (the deprecated names are not in it). Read a
  host catalogue's raw messages rather than formatting them: the library fills
  its own placeholders, and a formatter such as IntlMessageFormat throws on a
  placeholder it was given no value for.

The keys, by area: header (`brandTitle`, `openSidebar`, `closeSidebar`, `newChat`,
`newChatTitle`, `share`, `moreOptions`, `switchView`, `viewFloating`,
`viewSidebar`, `viewFullscreen`, `creditUsage`, `copyConversationId`, `copiedConversationId`,
`copyConversationLink`, `copiedConversationLink`, `deleteThread`, `confirmDeleteThread`,
`closeChat`, `openChat`); sidebar (`sidebarTitle`, `collapseSidebar`,
`searchPlaceholder`, `starred`, `starredEmpty`, `recents`, `searchResults`,
`noSearchResults`, `star`, `unstar`, `conversationActions`, `renameConversation`,
`conversationTitle`, `deleteConversation`, `confirmDeleteConversation`, `untitledConversation`,
`loadMore`, `loading`, `noHistoryTitle`, `noHistoryBody`, `today`, `yesterday`,
`previous7Days`, `older`); transcript (`scrollToLatest`, `staleClientCall`,
`greetingTitle`); composer (`composerPlaceholder`, `questionnairePlaceholder`,
`dropFiles`, `addAttachment`, `attachmentsUnavailable`, `removeAttachment`,
`uploadingFiles`¹, `unsupportedFileType`, `fileTooLarge`, `uploadNeedsStorageUrl`,
`uploadNeedsToken`, `uploadFailed`, `tools`, `voiceInput`, `send`,
`waitingForUploads`, `stop`, `stopping`, `disclaimer`); the skill picker (5.1:
`skillPicker`, `mySkills`, `systemSkills`, `manageSkills`, `loadingSkills`,
`skillsLoadFailed`, `retrySkills`, `noSkills`, `noSkillsMatch`, `chosenSkill`,
`typeToFilter`); the `+` menu (5.1: `composerMenu`, `addFiles`, `mcpServers`,
`searchMcpServers`, `manageMcpServers`, `loadingMcpServers`,
`mcpServersLoadFailed`, `retryMcpServers`, `noMcpServers`, `noMcpServersMatch`);
messages
(`assistantName`, `copy`, `copied`, `reply`, `edit`, `retry`, `continue`,
`thinking`, `workingWords` (5.2), `thoughtBriefly`, `show`, `hide`, `toolCalling`, `toolUsed`,
`toolRunning`, `toolFailed`, `toolRan`, `openResult`, `openPreview`,
`toolArguments`, `toolResult`, `searchResultsHeading`, `previousVersion`,
`nextVersion`, `confirm`, `cancel`, `executingTool`, `confirmedExecuting`,
`cancelled`); meta-tool steps (`metaSearchingTools`, `metaSearchedTools`,
`metaLoadingTools`, `metaLoadedTools`, `metaSearchingSkills`,
`metaSearchedSkills`, `metaLoadingSkill`, `metaLoadedSkill`, `metaRefused`¹, and
since 5.2 `metaReadingFile`, `metaReadFile`, `metaReadUnnamedFile`,
`metaFilePage`, `metaFilePages` —
see [Meta-tool steps](#meta-tool-steps)); the activity section
(`activityThoughts`¹, `activitySearches`¹, `activitySkillLoads`¹,
`activityToolLoads`¹, `activityFileReads`¹ (5.2), `activityRanTool`, `activityRanToolTimes`¹,
`activityRanTools`¹, `activityFailed`¹, `activitySeparator` — see
[The activity section](#the-activity-section)); sessions, since 6.0
(`sessionUntitled`, `sessionSuggested`, `sessionQueued`, `sessionStarting`, `sessionWorking`,
`sessionWaiting`, `sessionDone`, `sessionFailed`, `sessionStopped`, `sessionMessageSent`,
`sessionStart`, `sessionDoHere`, `sessionDoHereMessage`, `sessionActionFailed`, `sessionKeep`,
`sessionMessageFrom`, `sessionMessageFromChat`, `sessionAnswerFrom`,
`sessionAnswerFromSession`, `sessionBackTo`,
`sessionBackToChat`, `sessionStartedFrom` — see
[Sessions](#sessions-work-done-in-another-chat)); projects, since 6.0 (`projects`,
`projectsEmpty`, `projectsLoadFailed`, `searchProjects`, `noProjectResults`, `newProject`,
`openProject`, `backToProjects`, `projectName`, `projectDescription`, `createProject`,
`editProject`, `projectSaveFailed`, `deleteProject`, `confirmDeleteProject`,
`projectDeleteFailed`, `projectLoadFailed`, `projectGone`, `projectChats`, `projectNoChats`,
`projectChatsLoadFailed`, `projectInstructions`, `projectInstructionsHint`,
`projectAddInstructions`, `projectFiles`, `projectFilesHint`, `projectAddFiles`,
`projectFilesLoadFailed`, `projectFilesFull`, `projectRemoveFile`, `confirmProjectRemoveFile`,
`projectRemoveFileFailed`, `moveToProject`, `noProject`, `moveToProjectFailed` — see
[Projects](#projects-chats-that-belong-together));
rich blocks (`blockPreparing`, `blockFailed`, `blockShowSource`, `blockExpand`,
`blockMore`, `blockCopySource`, `blockClose` — see [Rich blocks](#rich-blocks-charts-tables-and-cards-in-an-answer));
a table (`table`, `tableCopyMarkdown`, `tableMaximizeWidth`, `tableRestoreWidth`, and the
blocks' `blockExpand`, `blockMore` and `blockClose` — see [Tables](#tables-in-an-answer));
attachment viewer (`close`, `closeAttachment`, `attachmentLoadFailed`,
`attachmentLoadFailedStatus`, `attachmentNoAuth`, `pdfLoadFailed`, `downloadFile`,
`downloadFailed`, `previewTruncated`¹); conversation files and artifacts (`conversationFiles`,
`conversationFilesEmpty`, `filesLoadFailed`, `fileArtifactBadge`,
`fileGeneratedBadge`, `previewFile`, `artifacts`, `artifactsEmpty`,
`artifactsLoadFailed`, `searchArtifacts`, `noArtifactResults`,
`noArtifactFilterResults`, `artifactKindFilter`, `artifactKindAll`,
`artifactKindChart`, `artifactKindTable`, `artifactKindKpi`, `artifactKindReport`,
`artifactKindFile`, `openConversation`, `backToArtifacts`, `deleteArtifact`,
`confirmDeleteArtifact`, `artifactDeleteFailed`); saved and not saved (`savedBadge`,
`notSavedBadge`, `saveFile`, `saveFileFailed`, `fileSavedAnnouncement`, `showInChat`, `showInChatUnavailable`,
`blockUntitled`, `blockNoRenderer`, `blockLoadFailed`, `filesFilter`, `filesFilterAll`,
`filesFilterVisuals`, `filesFilterFiles`, `conversationVisualsEmpty`, `artifactStatus`,
`artifactStatusAll`, `artifactStatusSaved`, `artifactStatusUnsaved`, `artifactsSavedEmpty`,
`artifactsUnsavedEmpty`); the files panel's look (`conversationFilesEmptyTitle`,
`conversationFilesEmptyHint`, `filesItems`¹, `filesSavedCount`¹,
`itemKindChart`, `itemKindTable`, `itemKindKpi`, `itemKindReport`, `itemKindFile`,
`itemKindImage`, `itemKindPdf`, `itemKindSpreadsheet`); questionnaire (`answerPlaceholder`,
`otherOption`, `customAnswerPlaceholder`, `previousQuestion`, `nextQuestion`,
`submit`, `submitted`); usage (`usageTitle`, `usageFootnote`, `usageUpdating`, `usageTrigger`,
`usageSummaryWithWindow`, `usageSummary`, `usageContextWindow`, `usageLimitUnknown`,
`usageNearLimit`, `usageThisTurn`, `usageThisAgent`, `usageSessions`¹ (6.0),
`usageWholeConversation`, `usageFreeCalls`, `usageWaived`, `usageTurnLimit`
and `usageTurnLimitReached` (6.0), `usageTokens`, `credits`¹,
`steps`¹, `turns`¹); credit usage
(`creditsLeft`¹, `creditsUsedOfCap`, `creditGrantPlan`,
`creditGrantTopUp`, `creditGrantLeft`, `creditsValidUntil`, `creditsNoLimitTitle`,
`creditsNoLimitBody`, `creditsUsedThisMonth`, `creditsBlockedUser`,
`creditsBlockedOrganization`, `creditsBlockedProvider`, `creditsBlockedNoPlan`,
`creditsLoadFailed`, `creditsUnavailable`; since 4.3 the composer's notice,
`creditsWarning` and `creditsViewUsage`).

Since 4.2, what the components and hooks wrote in English: how a label and a
name are put together (`actionOnItem` "Download: Q3 report",
`actionOnItemUnavailable`, `parenthetical` "a (1 refused)", `quotedText` “…”,
`positionOf` "2 / 5", `pageOf`, `usageOfLimit` "12k / 200k (6.0%)"); units
(`fileSizeBytes`, `fileSizeKilobytes`, `fileSizeMegabytes`, `tokensThousands`,
`tokensMillions`, `durationSeconds`, `durationMinutes`); names for what has none
(`defaultUserName`, `toolName`, `attachmentName`, `fileName`,
`downloadFileName`, `imageAlt`, `imageUnavailable`, `confirmAction`); messages and
the viewer (`editSend`, `closeWithShortcut`, `previousPage`,
`nextPage`, `blockFailedReason`); what the chat writes into a turn
(`stoppedNotice`, `staleTurnNotice`, `continuePrompt`, `checkInTitle`, `checkInBody`, `checkInBodyWithCredits`,
`checkInRecorded`, `approvalInApp`, `approvalOnServer`, `approvalInAppWith`,
`approvalOnServerWith`, `approvalMessageTo` and `approvalMessageToChat` (6.0),
`errorGeneric`, `creditsStopped`, `creditsStoppedProvider`,
`turnNotFinished` (5.2), `errorTryAgain`, `errorGatewayUnreachable`,
`errorRateLimited`, `errorServiceUnavailable`, `errorRequestRefused`,
`errorStreamLost`, `errorStreamFailed`, `errorNoStream`, `errorNoStreamBody`,
`errorHttpStatus`, `errorNoResponseBody`, `uploadFailedStatus`,
`uploadMissingFileId`); and the welcome cards' pictures (`featureCardAgentPrimary`,
`featureCardAgentSecondary`, `featureCardQuestion`, `featureCardSource`).

Also since 4.2, what a review of the first pass found still in English: the PDF
viewer's own messages (`pdfPageLoadFailed`, `pdfNoFile`, `pdfNoPage`,
`pdfPasswordProtected` — a protected PDF is refused, never asked a password
for); an answer's footnotes (`footnotes`, the screen-reader heading, and
`footnoteBack`, "Back to reference {reference}"); the storage API's failures
as `StorageRequestError.labelKey` names them (`storageNotConfigured`,
`storageUnreachable`, `storageRequestFailed`, `storageBadResponse`); and **the
platform's tools by name** — `toolNameWebSearch` "Web search",
`toolNameFetchWebPage`, `toolNameContextRetrieve`, … one per entry of
`TOOL_NAME_LABELS` (slug → label key; `DEFAULT_TOOL_NAMES` is their English).
See [Internationalisation](#internationalisation) for how a tool is named.

¹ A plural label.

### Icons

Every built-in icon is a key of `ChatIcons`, with its default in `DEFAULT_ICONS`.
Values are plain React nodes — a font icon, an `<img>` or another icon library's
component — and the defaults are drawn with `currentColor`, so they follow the
theme.

`brand`, `launcher` (also the `launcherIcon` prop — see [The floating button's icon](#the-floating-buttons-icon)), `welcome` (also the `welcomeIcon` prop — see [The welcome screen's icon](#the-welcome-screens-icon)), `sidebarToggle`, `sidebarCollapse`, `newChat`, `search`,
`star`, `starFilled`, `sectionCollapsed`, `sectionExpanded`, `promptRow`, `delete`,
`rename`, `more`, `share`, `viewFloating`, `viewSidebar`, `viewFullscreen`, `switchView`,
`check`, `creditUsage`, `copy`, `link`, `close`, `attach`, `tools`, `mic`, `send`, `stop`,
`addFiles`, `skills`, `mcpServers`, `submenu` and `openSettings` (the `+` menu's entries, and the arrows after an entry that opens a list
or the host's settings, drawn pointing right and mirrored right-to-left, 5.1), `openSession` (the arrow of a session's row, drawn and mirrored the same way, 6.0), `conversation` (a chat in the `@` menu, 6.0), `projects` (a project, wherever one is named, 6.0), `scrollDown`, `files`, `artifacts`, `download`, `expand`, `maximizeWidth`, `restoreWidth` (a table's, 5.1), `openConversation`, `back`
(an opened artifact's "Back to artifacts", drawn pointing left and mirrored
right-to-left), and one per artifact kind: `artifactChart`, `artifactTable`, `artifactKpi`, `artifactReport`,
`artifactFile`; one per plain file's type, in the files lists' rows: `fileImage`, `filePdf`,
`fileSpreadsheet` (anything else is `artifactFile`); and for saved and not saved: `saved` (the "Saved" mark), `notSaved` (the
"Not saved" mark), `save` (a generated file's Save) and `showInChat` (a block's "Show in chat"
in the files panel).

`sidebarToggle` and `sidebarCollapse` are one panel drawn twice, its chevron
reversed: the header shows the first while the sidebar is closed and the second
while it is open, and the sidebar's own collapse button shows the second.
Replace them as a pair.

## Internationalisation

The library ships English. A host gives it the words of any other language,
and says which language is in force (4.2):

```tsx
import { ChatbotProvider, ChatbotConfig, ChatTranslations } from 'iocloud-chatbot-library';

// Partial maps of the label keys (see Labels), per BCP 47 language tag.
// Typically built once from the host's own locale files.
const TRANSLATIONS: ChatTranslations = {
  de: {
    newChat: 'Neuer Chat',
    artifacts: 'Artefakte',
    composerPlaceholder: 'Beschreibe, was du tun möchtest…',
    credits: { one: '{count} Credit', other: '{count} Credits' },
    filesItems: { one: '{count} Element', other: '{count} Elemente' },
  },
  ar: {
    newChat: 'محادثة جديدة',
    artifacts: 'العناصر المحفوظة',
    composerPlaceholder: 'صف ما تريد القيام به…',
    // Arabic has six plural categories; a category left out uses `other`.
    filesItems: {
      zero: 'لا عناصر',
      one: 'عنصر واحد',
      two: 'عنصران',
      few: '{count} عناصر',
      many: '{count} عنصرًا',
      other: '{count} عنصر',
    },
  },
};

function Chat({ uiLanguage }: { uiLanguage: string }) {
  // `uiLanguage` is the host's current language — 'de', 'ar', 'de-AT' …
  const config = React.useMemo<ChatbotConfig>(
    () => ({ language: uiLanguage, translations: TRANSLATIONS }),
    [uiLanguage]
  );
  return <ChatbotProvider client={client} config={config}>{/* … */}</ChatbotProvider>;
}
```

**Which text a label shows.** Each key on its own, the first source that has a
text for it winning:

1. `config.labels[key]` — an explicit override, in every language;
2. `translations[language][key]`, then the language's shorter tags (`'de-AT'`
   → `'de'`); tags match without regard to case (`'DE-at'`, `'de_AT'`);
3. `translations.en[key]` — the host's own English, when it rewords any;
4. `DEFAULT_LABELS[key]` — the library's English.

A missing key, `''` and a text of spaces fall through. A tag is read as BCP 47
with `_` taken for `-` (`'pt_BR'` is `'pt-BR'`), and canonicalised for the plural
rules, the formats and `lang`. Without `language` the chat shows `labels`, then
`translations.en`, then the library's English, and formats for the page.

`useChatOverrides` layers are sources of their own, in layer order: a later
layer's text wins key by key (in `labels`, and in each language of
`translations`), its empty text leaves the layer beneath in force, and a layer
may set its own `language`. Resolution is `resolveLabels(language,
translations, labels)`, exported; `translations` and `labels` may each be one
map or a list of them in layer order.

**Switching at runtime** is a new `language` — a new `config` (memoised on the
language, as above) or a layer. Every label re-resolves at once, `useLabels()`
re-renders what reads them, and the chat's `lang` follows. So does text the
chat *wrote into a turn* itself — an error, a "waiting for capacity" notice, a
check-in's question, an approval card: the step keeps it as a function of the
language (`MessageStep.localizedContent`, `localizedConfirmLabel`,
`localizedConfirmDescription` — `LocalizedText`), drawn again in the language in
force each render, beside the text as first written (`content`, …) for whatever
reads the step. A reloaded conversation rebuilds its pending check-ins and
approvals the same way; its errors and notices were never kept (they belong to
the page that saw them). Two exceptions keep the language they were written in,
because they are part of the answer's own text — copied with it, saved with
it: "Stopped." after an answer the user stopped (`stoppedNotice`) and the
stale-turn notice (`staleTurnNotice`). Row errors in the files panels are kept
as label keys and follow a switch too.

**Counts.** A plural label's form is chosen with `Intl.PluralRules` for the
language its forms are written in: the translation's, or English's for the
English a missing translation fell back to (French counts 0 as `one`; the English
fallback still says "0 credits"). The categories are CLDR's, not numbers — in
Russian `one` is also 21 and 31 — so write `{count}` in every form unless the
category holds one number only.

**Numbers, dates, sizes, lists** are written for `language` — "1.250", "2,0 KB",
"vor 5 Minuten", "a und b", "12 %" — and without one for the page's
`<html lang>`, as before 4.2. The units themselves are labels
(`fileSizeKilobytes: '{size} KB'`, `durationMinutes`, `tokensThousands`).
`useChatFormat()` gives a host's own widgets or block renderers the same:
`format.plural(labels.credits, n)`, `format.number(n)`, `format.fileSize(bytes)`,
`format.date(iso)`, `format.dateTime(iso)`, `format.relativeDate(iso)`,
`format.list(names)`, `format.percent(ratio)`, `format.duration(seconds)`;
`useChatLanguage()` is the locale they use. Outside React, `createChatFormat(labels, language)`.

**Language and direction.** `lang` is set on the chat (`.cb-chat-container`,
the launcher, `ChatRoot`, and the attachment viewer and a block's expanded view,
which are portals) from `language`, so screen readers pronounce it in that
language; without one the chat inherits the page's `lang`. The **layout's**
direction stays the page's (`dir` on `<html>` or an ancestor — see [Side and
right-to-left pages](#side-and-right-to-left-pages)): a language is not a
layout. Text whose direction can differ from the page's has its own, **by its
words, not its first letter** (5.1; `dir="auto"`, the browser's first-letter rule,
until 2026-12-23): each word counts for the direction of its own first letter, and
above 40% of right-to-left words the text is right-to-left. It is the estimate of
Google's bidi libraries, `estimateDirection` here and exported for a host's own
texts:

```tsx
import { estimateDirection } from 'iocloud-chatbot-library';

estimateDirection('React هي مكتبة لبناء الواجهات.'); // 'rtl': it only opens in English
estimateDirection('The word السلامة means safety.'); // 'ltr'
estimateDirection('42');                              // undefined: the page's

<p dir={estimateDirection(text)}>{text}</p>
```

Code, URLs and a skill's `/name` are not counted, being Latin in every language, and
a text with no word of its own follows the chat. So an English sentence in a
right-to-left chat reads "What would you like to do?", not "?What would you like to
do", and an Arabic one that opens with an English name keeps its words in order. It
holds for the greeting, privacy badges, suggestions, quick actions and their prompts,
feature cards, conversation titles, errors and notices, the activity header, the
questionnaire's question and options, approval cards, skill descriptions, the composer,
the edit box and the search fields (empty, they and their placeholders take the
chat's); and in a message for the whole, and for every paragraph, heading, quote,
table and cell. **A list has one direction**, by all its items, and everything in it
follows, so its markers stand on one side. Code stays left-to-right. A name alone — a
file's, an agent's, a skill's, a server's — is `dir="auto"`. While an answer streams, a
paragraph may turn once, as its first words arrive. Chrome text keeps the chat's
alignment (`.cb-bidi`: `text-align: match-parent`); an answer's blocks align to their
own start.

**A tool's name** is worked out when its row is drawn — never stored — so it
follows the language, live and in a reloaded conversation alike
(`resolveToolDisplayName(slug, tools, { labels, rawName })`):

1. the host's `tools[slug]` entry's `name` / `displayName` (or its definition's)
   — a host translates its own tools' names itself, as it renders;
2. the platform tool's label (`TOOL_NAME_LABELS[slug]`: `web_search` →
   `toolNameWebSearch`), translated like every label;
3. the platform's own name for it (the event's `tool_name`, kept on the step
   as `MessageStep.toolName`) — English, for a tool neither names;
4. the slug in words (`list_inspections` → "List Inspections").

**Not labels:** what the user, the model, the platform or the host wrote — the
messages, agent and conversation names, a server's error message (shown as it
came), the platform's name for a tool nothing above names, and the host's
welcome content, header entries and views (`suggestions`, `quickActions`,
`featureCards`, `header.menuItems`, `header.views`, `sidebar.items`: pass them
translated). Text the library sends *to the model* (a questionnaire's answers,
a tool failure's description, a host request's answer) stays English: the
model words its reply in the user's language. A failure a host shows — a
`StorageRequestError` from `saveFile`, say — names a label (`labelKey`): show
`describeLabelledError(error, useLabels(), useChatLanguage())` rather than its
`message`, which is for a developer.

**For a host's tests:** `LABEL_KEYS` (every key), `PLURAL_LABEL_KEYS`,
`DEPRECATED_LABEL_ALIASES` (`{ creditsOne: { key: 'credits', form: 'one' }, … }`),
`labelPlaceholders(DEFAULT_LABELS[key])` (to check a translation keeps the
placeholders), and `missingTranslations(translations, language?)` — the keys a
language lacks (counting its base language), or, without a language, a map of
every language's:

```ts
expect(missingTranslations(TRANSLATIONS, 'de')).toEqual([]);
Object.entries(TRANSLATIONS.ar).forEach(([given, value]) => {
  // A deprecated 4.1 name (`creditsOne`) is checked against the label it fills.
  const key = (DEPRECATED_LABEL_ALIASES[given as DeprecatedLabelKey]?.key ?? given) as LabelKey;
  expect(LABEL_KEYS).toContain(key);
  expect(labelPlaceholders(value!)).toEqual(labelPlaceholders(DEFAULT_LABELS[key]));
});
```

`labelPlaceholders` takes the placeholders of every form of a plural label
together, so a form may leave `{count}` out where its category holds one number
— as the English `{ one: 'thought once', … }` does — and the label still
matches. (A lone deprecated `…One` is a single form: compare it with that form's
placeholders, or rename it.)

## Changing the chat on one screen: `useChatOverrides`

A screen lays its own configuration over the provider's for as long as it is
mounted, and the layer is withdrawn when it unmounts — no cleanup code, no state
left behind for the next screen:

| On this screen… | Layer |
| --- | --- |
| no close button | `{ header: { close: false } }` |
| no "Switch view" entry | `{ header: { switchView: false } }` |
| only some views | `{ header: { allowedViews: ['floating', 'sidebar'] } }` |
| no header controls of the host's | `{ header: { actions: null } }` |
| different quick-action pills, or categories | `{ quickActions: [...] }` |
| no quick-action pills | `{ quickActions: [] }` |
| different feature cards | `{ featureCards: [...] }` |
| no feature cards | `{ featureCards: [] }` |
| different compact suggestions | `{ suggestions: [...] }` |
| another composer placeholder | `{ labels: { composerPlaceholder: '…' } }` |
| no sidebar | `{ sidebar: { enabled: false } }` |
| no microphone or attachments | `{ composer: { mic: false, attachments: false } }` |

```tsx
// A module constant: the same object on every render.
const AUDIT_SCREEN_CHAT: ChatbotConfig = {
  header: { close: false, allowedViews: ['floating'] },
  featureCards: [],
};

function AuditScreen() {
  useChatOverrides(AUDIT_SCREEN_CHAT);

  // Translated content is built once with useMemo.
  const prompts = useMemo<ChatbotConfig>(() => ({
    quickActions: [{
      id: 'audit', label: t('audit.ai.category'), icon: 'bolt',
      prompts: [{ id: 'gaps', label: t('audit.ai.gaps') }],
    }],
  }), []);
  useChatOverrides(prompts);
  …
}
```

- Layers apply in the order they were first registered, over the provider's
  `config`.
- **Pass a stable object** — a module constant or a `useMemo` result. A layer equal
  to the one already registered is ignored, which keeps a literal of plain values
  cheap — `labels` and `translations` are compared one level further, so plural
  forms (`{ credits: { one, other } }`) and a language's map written inline are
  plain values too. A literal holding elements or functions is new on every
  render and re-registers every render.
- A screen with a provider of its own (a separate chat) configures that provider
  directly; overrides affect the nearest provider above the caller.

## The conversation sidebar

New chat, then **Projects** (with `config.projects` — see
[Projects](#projects-chats-that-belong-together)), then **Artifacts** (with a storage API — see
[Conversation files and artifacts](#conversation-files-and-artifacts)), then the host's `sidebar.items`,
then **Starred** and **Recents**, with search over all of them. Selecting from an overlay closes it; the
fullscreen column on a wide screen stays open.

The column and the overlay share one open state, but not one meaning: a column
is part of the page, an open overlay is a drawer over the transcript. So when
the column gives way to an overlay — a fullscreen chat switched to `floating`
or `sidebar`, or the viewport narrowed under it — the sidebar closes, and when
a column comes back it reopens if it was open as the last one was left
(2026-10-22). A sidebar opened in an overlay, or by `defaultSidebarOpen`, is
left as it is. A host that controls it (`sidebarOpen`) is asked through
`onSidebarOpenChange`, as for any other change.

- **Starred** appears only when the Gateway reports `starred_at` on its
  conversations (revision 009, `PATCH /v1/user/conversations/{id}`). On an
  older Gateway, starring could not persist, so it is not offered. A star moves
  the row at once and moves it back if the server refuses.
- **Search** asks the Gateway (`q`), which matches the stored title, anything
  the user wrote in the conversation and, since platform ADR-026, the assistant's
  answers — never what another chat wrote to it, nor a hidden session. It is debounced (250ms). On a Gateway that predates search, the
  results are narrowed to matching titles on the client instead.
- **Recents** are grouped Today / Yesterday / Previous 7 days / Older and paged
  20 at a time.
- Each row's **"more" menu** holds Star, Rename and Delete — one button rather
  than three, which left a title a few characters in a 260px column.
- **Rename** edits the title in place: Enter or leaving the field saves, Escape
  cancels. The row shows the new title at once and the old one again if the
  server refuses. A title the user chose is never overwritten by a generated one.
- **Titles** are generated by the Gateway from a thread's first turn, after that
  turn ends, so the list is read again a few seconds after a new thread's first
  reply (3s and 8s) to pick the title up.
- **Delete** takes two clicks — the first turns the entry into the question — and
  the row is removed only after the server accepts. The Gateway hides a deleted
  conversation and removes nothing (revision 011). *Until 4.0 delete was off by
  default, because the Gateway served no `DELETE` route.*

## Rich blocks: charts, tables and cards in an answer

*New in 4.1 (2026-10-14).* A host draws fenced code blocks itself. The model
writes a fence in its answer — ` ```chart `, ` ```table `, whatever languages the
host registers — and the chat draws the host's component in its place: inline,
next to the sentence that refers to it, several per answer. The library knows no
chart; it owns the frame, the streaming, the failure path and the plumbing.

```tsx
const BLOCK_RENDERERS: Record<string, BlockRenderer> = {   // module level: its identity is compared
  chart: { component: ChartBlock, label: 'chart', minHeight: 260 },
  table: { component: TableBlock, label: 'table' },
};

<ChatbotProvider config={{ markdown: { blockRenderers: BLOCK_RENDERERS } }} … />
```

| `BlockRenderer` | Default | Meaning |
| --- | --- | --- |
| `component` | — | A component taking `BlockRenderProps`. Rendered only once the fence is whole. A renderer without one React can render is ignored with a console warning. |
| `placeholder` | the library's skeleton | Shown while the fence streams: `{ language, partialSource, label }`. |
| `toText(source)` | `[<label>: <title>]` | What the block reads as in "Copy". |
| `minHeight` | `160` | Height (px) the skeleton reserves, so the transcript does not jump. |
| `label` | the language | The word the skeleton ("Preparing chart…") and the fallback use. |
| `frame` | `true` | `false` draws the component bare: no border, title, toolbar or menu. |

`config.markdown.onExpandBlock(block)` takes "Expand" over — return `true` to
show the block somewhere of your own (a side panel); otherwise the library's
overlay opens. A layer's `blockRenderers: { chart: null }` removes a renderer set
beneath it, for a screen that must not draw charts.

The resolved map (`useMarkdownConfig().blockRenderers`) has **no prototype**: a
fence's language is text from the answer, and ` ```constructor ` must not find
`Object.prototype.constructor`. Read it by key or with `Object.keys`, or look a
language up with `rendererFor(map, language)` — which also guards a map of your
own — but not with `map.hasOwnProperty(…)`, which it does not have.

**What a block's component is given** (`BlockRenderProps`):

| Prop | Meaning |
| --- | --- |
| `language`, `source`, `meta`, `blockKey`, `messageId` | The fence: its language, body and info string after the language; `blockKey` is `fnv1a(language + '\n' + source)`, the same live and after a reload. |
| `jobUuid`, `conversationId` | The turn that wrote the answer and its conversation — what a block is saved against (`saveArtifact(jobUuid, …)`). `jobUuid` is `null` until a live turn's first frame names its job. |
| `streaming` | The turn is still in flight: a reference to one of its steps may not have a result yet. Wait rather than fail. |
| `expanded` | Drawn in the expanded overlay. |
| `width` | The width the component can draw in, in px: the body's content box (inside its padding), the same box on the first measurement as on every later one. Kept current; `0` until measured. |
| `theme`, `direction`, `mode` | `'light'`/`'dark'` as drawn (`system` resolved), the text direction around the block, the chat's placement. |
| `getMessageSource()` | The whole answer's text, for a block that exports its siblings (a report). |
| `setTitle(title)` | The title in the frame's header. |
| `setActions(actions)` | The block's actions: `{ id, label, icon?, run({ element, messageElement }), placement?: 'menu' \| 'toolbar', disabled? }`. Menu entries sit under "More actions" with "Copy source"; at most one or two `toolbar` buttons beside Expand. Calling it again with the same ids, labels, placements and states changes nothing, so it is safe in an effect; a click runs the latest `run`. |
| `openExpanded()` | Opens the overlay (or `onExpandBlock`). |
| `fail(reason)` | Shows the library's fallback: "Couldn't display this chart: *reason*", with the source. |

How it behaves:

- **Streaming.** A fence is drawn as a skeleton — with the title once `"title"`
  has streamed — until its closing line arrives; nothing is parsed from a
  partial body. A fence the answer ended inside counts as closed. Once drawn, a
  block **is not rendered again by later tokens**: the `components` map is a
  module constant, the block is memoised on its props, and `getMessageSource` is
  a stable reader. Memoise `config` and the renderer map, or every change of
  them re-renders every block.
- **Failure.** A component that throws is caught by an error boundary around
  each block; the answer around it stays, and the fallback shows the reason and
  the source. A `component` React cannot render at all is caught there too.
- **Whose messages.** Only the assistant's answers draw blocks. A user's own
  message shows a fence they pasted as code, and its "Copy" gives back exactly
  what they wrote. `MarkdownContent`'s `blocks={false}` does the same for a host.
- **A user's lines.** A user's own message keeps the lines they typed (Shift+Enter):
  each newline is a line break, where markdown would draw it as a space and run
  the lines together (*in 4.5.2 and earlier it did*). Code keeps its own
  newlines. The assistant's answers keep markdown's rule. `MarkdownContent`'s
  `breaks` does the same for a host (since 4.6).
- **Expanded.** A modal overlay portalled to `document.body`, carrying `.cb-root`
  and the chat's `data-theme` so the tokens apply there too. Escape and the
  scrim close it; Tab stays inside (a popup your component portals out of it
  keeps its own Tab order); focus returns to Expand. Its header is the title,
  the `toolbar` actions, "More actions", then the close button — last.
- **Copy.** The message's "Copy" replaces each claimed fence with
  `renderer.toText(source)` or `[<label>: <title>]` (`toPlainText`).
- **Line endings.** A block's `source` has `\n` line endings whatever the
  answer used, so its `blockKey` is the one `extractBlocks` gives for it.
- **A fence the answer ended inside** is drawn (once the text stops) with its
  body as the parser hands it over: without the text's final line break.
  `extractBlocks` reads it the same way since 2026-10-14, so its `blockKey` —
  the one a Save sends and the platform indexes — is the drawn block's.
- **Found again.** A drawn block's frame carries `data-block-key` and
  `data-job-uuid` (its turn), which the files panel's "Show in chat" goes to.
- **Indexed.** Every job names the languages the page draws
  (`block_languages`, from the merged `blockRenderers`), so the platform
  indexes those blocks when the turn ends: a block nobody saved is listed as
  "Not saved" in the conversation's files and under Artifacts — see
  [Saved and not saved](#saved-and-not-saved).
- **Width.** An answer takes its row's whole width since 4.1 (a user message keeps
  80%), so a block gets ~330px in the 400px floating panel.
- **Styles.** A block's body sits inside the message's `.cb-markdown-content`,
  whose rules (`p`, `table`, `code`…) reach a renderer's elements: scope a
  renderer's styles with a class of its own. The frame is `figure.cb-md-block`
  (`.cb-md-block-header`, `-title`, `-toolbar`, `-body`, `-fallback`), tokens only.
- **Without renderers** — another host, an old answer — a fence stays a code
  block, so the JSON is still readable.

Exports for a host that renders or exports answers itself: `MarkdownContent`
(the one markdown renderer every answer goes through; `blocks={false}` keeps
every fence as code, `breaks` draws each newline as a line break), `toPlainText(markdown, renderers)`, `extractBlocks(markdown,
languages, messageId?)` (every block of those languages, with the same
`blockKey`), `scanBlocks(markdown, languages, messageId?)` (the same, with
whether each fence has closed), `extractBlockTitle`, `isFenceClosed`, `fnv1a`,
`blockKeyOf`, `blockLanguagesOf(languages)` (what a job sends as
`block_languages`), `rendererFor(renderers, language)`, and `useMarkdownConfig()`.

A block drawn **outside its message** — in a panel of your own, say — is
`<ExpandedBlock language source renderer jobUuid conversationId meta? messageId?
getMessageSource? streaming? onClose? />`: the host renderer, expanded and not
streaming (pass `streaming` while the block's turn is still under way, and a
`getMessageSource` that reads the message's current text), in the library's
frame, so its own Save saves it against `jobUuid` (pass the turn's). `<BlockDialog label onClose returnFocusTo?>` is the library's expanded
overlay around it — a modal dialog over the page, as the files panel opens a
block in.

## Tables in an answer

Since 5.1. Every markdown table (`MarkdownTable`, drawn by `MarkdownContent`) has two
buttons over the end of its header, shown with the pointer on the table or the
keyboard in them, and always on a touch screen:

- **Expand** opens it at the size of the screen, in the dialog a rich block opens in:
  its header row and first column stay in view.
- **More actions**: **Copy as Markdown**, the table as the answer wrote it; and
  **Maximize width**, the table past its column to the transcript's edges, until
  "Restore width". The width is offered where there is something to gain, so not
  outside a transcript (`.cb-scroll-view`), and is not remembered over a reload.

Each column has room by its longest cell (`common/tableColumns.ts`): short texts stay
on one line, sentences get at least a readable one, and the table scrolls sideways
once that no longer fits. A table a host draws in its own block has none of this but
the column rules' defaults. The buttons are not printed.

## Conversation files and artifacts

*New in 4.1 (2026-10-14).* With `storageApiUrl` and `accessToken` on the
provider, the chat shows what a conversation has stored, and what the user chose
to keep:

- **The header's files button** (`header.files`) opens **"Conversation files"**:
  everything of the open conversation, newest first — what the user attached,
  what the application generated (an export), what the user saved, and every
  chart, table, KPI card or report its answers drew — with filter chips (All ·
  Visuals · Files) and a **Saved / Not saved** mark (an icon and the word) on
  every artifact; the user's uploads carry none. A file opens in the viewer
  (images, PDFs, a CSV as a table, text; anything else as a download) and
  downloads with the user's token; a generated file nobody saved has a Save
  button. A drawn block opens **drawn live** by its renderer in the expanded
  overlay — its own Save saves it — and "Show in chat" closes the panel and
  goes to it in the transcript. See [Saved and not saved](#saved-and-not-saved).
  It is a dialog sized to its list (2026-10-14): centred and rounded, as
  tall as its content up to `min(680px, 80vh)` with the list scrolling under
  a fixed header and filter — a sheet at the bottom of the chat, with small
  margins, in a narrow one (the floating card, a docked panel). Its header
  says the conversation and "6 items · 2 saved"; the filter is a segmented
  control with a count per option; under "All" the list is two sections,
  Visuals then Files, newest first in each. A row is a tile tinted by its kind
  (chart, table, KPI card, report, image, PDF, spreadsheet, file — or the image
  itself), its title, its mark as a small pill, and its details (kind, when —
  relative within the week in whole units, the full date as the tooltip — and
  size); its actions show on hover or focus with a mouse, and always on a
  touch screen or in a narrow chat. In a narrow chat the pill is its icon (a
  filled or a dashed bookmark; the word stays in the row's name) and the
  details wrap between parts to a second line, so the date and the size
  always show. Loading shows four rows' skeletons; an empty
  conversation, a heading ("No files yet") and what will appear there; an empty
  filter, its own line; a failed read, a message with Retry.
- **The sidebar's "Artifacts" entry** (`sidebar.artifacts`), under "New chat",
  opens **"Artifacts"**: everything the answers produced, across conversations,
  saved and not saved — a segmented control (All · Saved · Not saved) above
  the kind filter (charts, tables, KPIs, reports, files), a mark on every row
  — with search, 20 at a time, each with its conversation's title and a button
  that opens it, download (a stored file), and delete (an artifact; two
  clicks). "Load more", a search and a save keep the pages
  already loaded: a read again reads everything on screen, not just page one,
  in pages of at most 100. A "Load more" under way when the list is read again
  is neither lost nor shown twice, even when that read fails.
- **"Artifacts" is a view in place of the chat, not a dialog over it.** It
  takes the chat column's place — where the transcript and the composer are —
  under the header, with the sidebar where it was (inline in fullscreen; a
  drawer elsewhere, which closes as it does for a conversation). The entry is
  marked current (`aria-current="page"`) while it shows, and no conversation
  is. The transcript and the composer stay mounted behind it, hidden from the
  eye and from assistive technology, so a draft, an upload under way and the
  scroll position are there to come back to. The view is a labelled region:
  no scrim, no focus trap. Opening it puts focus in its search; choosing
  "Artifacts" again while it shows goes back to the list (from an open
  artifact) with focus in the search. The header's files button hides while
  it shows: the conversation it would describe is not on screen.
- **An artifact opens in full in that same column.** Its header has "Back to
  artifacts" at the start, its kind and title, its Saved / Not saved mark, its
  actions (Save, download, open its conversation, delete) and the close button
  last; below, its conversation,
  date and size, then the file — an image as wide as the column (scrolling
  when taller), a PDF a page at a time at the column's width, a CSV as a table,
  text as text, anything else as a card with a download — in the chat's own
  theme. A file that cannot be fetched says so in place, and the artifact
  stays open. A block nobody saved is **drawn live** there, full width, by the
  host's renderer; a generated file nobody saved shows as its file with Save.
  "Back" returns to the list as it was left: search, filters, the pages
  loaded, the scroll position, and focus on the row (or on the artifact it
  was saved as).
- **Leaving the view.** Its close button, "Open conversation", a conversation
  picked in the sidebar, "New chat" (sidebar or header) and `setComposerText`
  give the column back to the chat. The conversation that was open behind the
  view, picked again, comes back as it was — not loaded again, so an answer
  still streaming goes on. Escape steps back — from an artifact to the list,
  from the list to the chat — when pressed in the chat (the view, or an inline
  sidebar beside it), not from the host's page around it. While another
  dialog (credit usage), an overlay sidebar or the header's menu is open, the
  Escape is theirs, wherever focus is. Focus goes back to the "Artifacts"
  entry when it is on screen, else to the composer; after "Open
  conversation", to the composer; and nowhere when a dialog took the column
  (`openFiles()`), which keeps it.
- **The files panel is a modal dialog over the chat column.** Tab stays inside
  it. Escape closes it from anywhere in the chat (the panel, or the sidebar
  beside it), but not from the host's page around the chat; with nothing
  focused — the row the user was on was deleted — it goes by where the user
  last clicked or focused. A file opens in the viewer (a lightbox over the
  page); closing it puts focus back on its row.
- **A header's close button is last** — in the files panel, the Artifacts view
  and an opened artifact, the attachment viewer and an expanded block: after
  every action and the "More actions" menu. The row follows the page's
  direction, so right-to-left it is the left end.
- **Thumbnails.** An image of up to 1 MB shows itself in its row, fetched only
  once the row comes near the visible list and three at a time; a larger one
  shows its kind's icon (the storage API has no smaller rendition). The
  provider keeps fetched files' object URLs in a bounded cache (60 files or
  48 MB, least recently used out first) and lets a deleted artifact's go at once.

### The files of a call

Since 6.0. A platform tool's result may name files for the user, and the chat draws them
under the call, live and after a reload: an image as itself, several as tiles, any other
file as its row with its download. Either opens in the viewer.

- **Which files.** The ones the call made, under `generated_files` (an image from
  `generate_image`), and the ones it shows, under `sent_files`: with the platform's
  `send_user_file` the model shows a file of the conversation again, whoever made it. An
  entry is `{ attachment_uuid | file_id, job_uuid, filename, content_type, size_bytes }`. The
  chat goes by these lists, never by the tool's name, and draws a file named twice in one
  answer once.
- It stays in view under its closed [activity section](#the-activity-section). What a
  [session](#sessions-work-done-in-another-chat) made is drawn once the agent shows it.
- It needs `storageApiUrl` and `accessToken`: an image is fetched with the user's token
  once it comes near the visible part of the chat, any other file when it is opened. A
  `url` in the result is not used.
- The chat hears of a file a moment before the platform has recorded it, so a 404 is
  asked about again for 15 s. After that, or at any other failure, the image's place
  says it is unavailable; pressing it tries again, in the viewer.
- A failed call draws none.

### Saving a file or an artifact

A file is stored against a **turn**: `saveFile(jobUuid, file, options)` — the
block's own `jobUuid`. The storage API checks that the turn is the user's.

```tsx
const ChartBlock: React.FC<BlockRenderProps> = ({ jobUuid, source, setActions }) => {
  const { saveArtifact } = useChatActions();
  const [saved, setSaved] = React.useState(false);
  const { title } = JSON.parse(source);
  React.useEffect(() => setActions([
    { id: 'png', label: 'Download PNG', run: ({ element }) => downloadPng(element) },
    {
      id: 'save', label: saved ? 'Saved' : 'Save', placement: 'toolbar', icon: <SaveIcon />,
      disabled: saved || !jobUuid,
      run: async ({ element }) => {
        await saveArtifact(jobUuid!, await toPngBlob(element), { title, kind: 'chart', spec: source });
        setSaved(true);
      },
    },
  ]));
  …
};
```

| `SaveFileOptions` | Meaning |
| --- | --- |
| `isArtifact` | `true`: an artifact, listed under "Artifacts" too. `false` (the default): a generated file of the conversation — an export. `saveArtifact` sets it. |
| `title` | Shown instead of the file name (one line, 255 characters). |
| `kind` | `'chart'`, `'table'`, `'kpi'`, `'report'` or `'file'`. |
| `spec` | What the file was drawn from (the block's body), kept so it can be drawn again. The storage API keeps one JSON object of at most 256 KiB, and refuses the whole save otherwise, so: an object, or a string holding one, is sent as that object; anything else — JSON your renderer had to repair, an array — is kept as its text under `source` (`{"source": "…"}`; hand `spec.source` back to the renderer to draw it again); a spec still over the limits (size, 64 levels of nesting, a NUL character) is left out with a console warning and the file is saved without it. `prepareSpec(spec)` says beforehand what will be sent. |
| `filename` | The name for a bare `Blob`; otherwise the title plus the type's extension. |
| `blockKey` | For an artifact saved from a drawn block: the block's `blockKey` prop, sent as `block_key`. It marks the block "Saved" in the conversation's files and takes it off "Not saved" under Artifacts. Sent only with `isArtifact: true`; a key the storage API would refuse is left out with a console warning. |

The promise resolves to the stored `ConversationFile` (`attachment_uuid`,
`job_uuid`, `conversation_uuid`, `conversation_title`, `filename`,
`content_type`, `size_bytes`, `is_artifact`, `artifact_kind`, `title`,
`has_spec`, `source`, `created_at`, `download_url`, and since 2026-10-14
`saved`, `block_key`, `saved_from_uuid`) and rejects with the
server's reason (`StorageRequestError`: `status`, `code`, `message`) — a type it
does not store (SVG and HTML are refused), more than 10 MB, a turn that is not the
user's. After it resolves the panels read again and `chat.files.changed` fires.

A block's `jobUuid` is set as soon as the stream names the turn, a moment before
the platform has written the turn's row, so a Save pressed at once can find the
storage API not knowing the turn yet (404 `JOB_NOT_FOUND`). `saveFile` tries
that answer again three times, 0.5, 1 and 1.5 s apart, before rejecting with
it; every other refusal rejects at once. A turn that really is not the user's
is therefore refused about 3 s later.

`useStorageClient()` (or `new StorageClient({ storageApiUrl, token })`) reads
directly: `listConversationFiles(conversationId)` → `{ conversation_uuid,
files, blocks }` (the files newest first; the blocks the platform indexed,
`BlockRecord[]`, oldest turn first — dedupe them by `(turn_job_uuid,
block_key)`; until 2026-10-14 it resolved to the files alone),
`listArtifactEntries({ status, kind, q, limit, offset })` → `{ items:
ArtifactEntry[], total, limit, offset, hasMore }` (saved and not saved;
`status` `all` | `saved` | `unsaved`), `getBlock(uuid)` (a block with its
`source`, to draw it again), `saveGeneratedFile(uuid)`, `listArtifacts({
limit, offset, q, kind })` → `{ items, total, limit, offset, hasMore }` (saved
artifacts only) — every list query brought within what the storage API takes:
`limit` 1–100, `offset` 0–1,000,000 (`MAX_ARTIFACT_OFFSET`; a page past it is
empty, without a request), `q` without NUL characters and cut at 200
characters (it answers anything else with a 422) — `getArtifact(uuid)` (with its `spec`), `deleteArtifact(uuid)`,
`fetchFile(file)` → `Blob`, `downloadFile(file)`, `fileDownloadUrl(jobUuid,
attachmentUuid)`. `normalizeConversationFile`, `normalizeBlockRecord` and
`normalizeArtifactEntry` read the storage API's records for a host that calls
a route of its own.

### Saved and not saved

*2026-10-14.* An **artifact** is anything the agent produced for the user:
every block it drew (a fence of a language with a renderer) and every file a
tool generated. **Saved** — the user pressed Save, and a stored, downloadable
artifact exists; **Not saved** — drawn or generated, never saved. The user's
own uploads are neither.

- **Indexing.** Every job carries `block_languages` — the languages of the
  merged `config.markdown.blockRenderers` the platform takes
  (`^[a-z][a-z0-9_-]{0,31}$`, each once, sorted, at most 16; left out with
  none). When the turn ends, the platform indexes those fences of its answer.
  `GatewayStreamClient.setBlockLanguages(languages)` and
  `getBlockLanguages()` (the provider calls the first; a host rarely needs
  them), or `blockLanguages` in its config.
- **The link.** A block is known by `(turn job, blockKey)`. A block's Save
  passes `blockKey` to `saveArtifact` against the block's `jobUuid` (the
  turn's), and the block is then Saved. Deleting the artifact makes it Not
  saved again.
- **The files panel** lists the server's blocks together with those in the
  loaded transcript — the turn under way (a fence still being written is
  left out) and older conversations the platform never indexed show at once —
  one row per turn and key. A saved block's artifact, and a generated file's
  saved copy, are folded into that block's or file's row. It reads again on
  `chat.files.changed` and twice shortly after a turn ends (1.5 s and 5 s),
  when the platform has indexed it. A block of the turn under way opens with
  `streaming: true` and a `getMessageSource` that reads its message as it
  grows, until the turn ends. Picking another conversation (the inline
  sidebar stays usable beside the panel) shows that one's list, never the
  previous one's. A block of a language with no renderer on
  this page is a row with its language that opens nothing; "Show in chat" is
  off, with its reason, for a block whose answer is not in the transcript on
  screen.
- **Artifacts** reads `GET artifact-entries`: a saved block is listed as its
  artifact file; a not-saved block is fetched (`getBlock`) and drawn live
  when opened — `expanded: true`, `streaming: false`, `jobUuid` the block's
  turn, `conversationId` its conversation (not the one open), `blockKey` its
  key — so a renderer that resolves references reads that conversation.
- **Renderers.** Drawn outside its message, a block is given `messageId` `''`
  (or its message's, from the panel) and a `getMessageSource` of its answer
  when the transcript holds it, else of its own body. Its Save works as in
  the chat; show "Saved" from `chat.files.changed` (`blockKey`, `jobUuid`).
- **Known divergences.** The transcript's extraction (`scanBlocks`,
  `extractBlocks`) and the platform's index — a port of it — read two shapes
  otherwise than the renderer draws them: an unclosed fence in a list item
  followed by less-indented text (extracted to the end of the text, drawn to
  the end of the item: the drawn block's key is not the indexed one, so it
  stays Not saved in the lists after a save) and a fence inside an HTML block
  (drawn as HTML, still listed as Not saved). The skill that writes rich
  blocks produces neither.

### What the storage API must serve

Under `{storageApiUrl}/api/v1/attachments`, with the user's bearer token
(platform ADR-020):

| Call | Used for |
| --- | --- |
| `POST jobs/{job_uuid}/files` — multipart `file`, `title?`, `kind?`, `spec?`, `is_artifact`, `block_key?` | `saveFile` / `saveArtifact`; answers `data.file`. A 404 `JOB_NOT_FOUND` is tried again for 3 s (the turn's row may not be written yet). |
| `POST files/{attachment_uuid}/save` | `saveGeneratedFile`: 201 `ARTIFACT_SAVED` or 200 `ARTIFACT_ALREADY_SAVED`, `data.file` the copy; 409 `NOT_GENERATED`, 404 `ATTACHMENT_NOT_FOUND`. |
| `GET conversations/{conversation_uuid}` | The files panel; answers `data.{conversation_uuid, files, blocks}`. A 404 (a thread the platform has not stored yet) reads as nothing yet. |
| `GET artifact-entries?status&kind&q&limit&offset` | The Artifacts view, saved and not saved; answers `data.artifact_entries.{items, pagination}`. `limit` 1–100, `offset` 0–1,000,000, `q` up to 200 characters without NUL. |
| `GET blocks/{block_uuid}` | `getBlock`: `data.block` with `source`; 404 `BLOCK_NOT_FOUND`. |
| `GET artifacts?limit&offset&q&kind` | `listArtifacts` (saved artifacts only); answers `data.artifacts.{items, pagination}`. |
| `GET artifacts/{uuid}` | `getArtifact`, with `spec`. |
| `DELETE artifacts/{uuid}` | Deleting an artifact (204). |
| `GET jobs/{job_uuid}/files/{attachment_uuid}` | Previews, downloads, and the images of a call. |

And under `{storageApiUrl}/api/v1/projects`, for [projects](#projects-chats-that-belong-together)
(since 6.0, platform ADR-026):

| Call | Used for |
| --- | --- |
| `GET {project}/files`, `POST {project}/files` — multipart `file` | `listProjectFiles`, `addProjectFile`; answer `data.files` and `data.file`. 409 when the project is full. |
| `GET {project}/files/{file}`, `DELETE {project}/files/{file}` | Previews and downloads, a call's file from the project included; `removeProjectFile` (204). |

## A running turn in another tab

A conversation opened while its last turn is still running follows that turn to its
end, in any tab, browser or device of the same user (since 5.2). The steps and the
answer arrive live, the composer shows Stop, and the indicator goes when the run
ends. The conversation list is read again then, so a new conversation gets its title
there too. *In 5.1 and earlier only the tab that sent the message did this; any other
showed the step that was running when it opened, and never updated.*

`GatewayStreamClient.followStream` does it. The provider calls it when a
conversation opens, its last turn is running and this tab does not hold the turn's
own stream credential.

### Where it starts reading

`POST jobs/{id}/stream-token` gives the job's owner a stream token, but one that
starts at the end of the stream, and the part of the answer being written is stored
nowhere else until its step completes. So the client asks for the turn from its
start: it sends a `Last-Event-ID` one minute before the job's `created_at`, which
Stream Edge prefers over the token's own start. The minute covers a difference
between the database's clock and Redis's. Events of an earlier turn that fall inside
it are dropped by their job.

### Who runs the client tools

**The tab that sent the message, and no other.** Every tab that reads a conversation
receives every `client_tool_call`, and the Gateway takes only the first answer; that
does not stop a second tab from *running* the tool.

- A tab that follows shows the call as running until its result arrives. It runs no
  `run` handler, and opens no `preview` by itself; the step's own action still
  works.
- The questionnaire (`ask_user_questions`) is the exception: it only asks the user,
  so it shows in every tab. The first answer counts, and the form closes in the
  others.
- Approvals can be answered from any tab.
- "Duplicate tab" copies the sending tab's credential. A Web Lock per turn tells the
  copy that the turn is taken, and it follows. Without that browser API (a page on
  plain HTTP) both tabs run the tools, as before 5.2.
- A tab reading its own turn ignores a call from a turn another tab sent in the same
  conversation.
- Opening a conversation never runs a host tool from the history. A last turn that
  waits on one and is not followed (below) shows `labels.staleClientCall`.

### A call still waiting in the history

The platform stores a call that waits on somebody as a step with the status
`waiting`, and `waiting_for` says on what (since 2026-12-10). A reloaded
conversation draws it as it stood live:

| The history has | The transcript shows |
| --- | --- |
| A `waiting` call, whatever it waits for | Its row, in progress. *In 5.1 and earlier it was drawn as failed.* |
| A call held for an approval: a `waiting` step and a `pending_approvals` entry, joined by `waiting_ref` | The approval card once, where the step stands. |
| A `waiting` call to a [session](#sessions-work-done-in-another-chat) | The session's row. |
| A check-in, which has no step | Its card, after the steps. |
| A `waiting` call of a turn that is over | Its row, failed: nothing will answer it any more. |
| An unanswered questionnaire of the last turn | Its row, and the form, for as long as it waits. |

The questionnaire needs no stream: the questions are in the step's `tool_input` and
the answer goes to the step's own uuid. So it can be answered after the stream was
deleted, a day after its last event. The turn then goes on below the steps read from
the history. An earlier turn's questionnaire is not asked, as the user has moved on.

`findPendingClientToolCalls(jobs)` lists every client tool call of the history that
waits for its answer. Do not run them from it: the tab that sent the message may be
running them now.

### What ends the indicator

A job's row can go on saying `processing` after its run was lost, so the status is
never believed alone. One of these always ends it:

1. The stream's `end` or `error`.
2. **The history says the turn is over.** After 20 seconds without an event the
   client reads the conversation again, then less and less often, up to every five
   minutes. If the turn is over, the transcript is replaced with the stored one. This
   covers a stream that expired and a run the platform closed out elsewhere.
3. **65 minutes without a sign of life**: no event, and no step started or finished.
   The platform itself gives a silent run an hour. The chat then shows
   `staleTurnNotice` and frees the composer. A turn already silent for that long when
   the conversation opens is not followed at all.

A turn that waits on the user, for an approval or a questionnaire's answers, or on a
session it started, waits for as long as that takes, and is followed however long ago
it stopped.

### Limits

- A turn is followed when the conversation is opened. One sent from another tab later
  shows within `refreshIntervalSeconds` (below), and without it once the conversation is
  opened again.
- If the tab that sent the message is closed, a client tool call waits; no other tab
  runs it. A reload of that tab picks it up while its stream token is valid (30
  minutes from sending). After that the tab follows like any other.
- The platform keeps a conversation's last 10,000 events, for a day. The beginning of
  a longer turn is missing until the conversation is opened again after it ends.

### What another tab changes later

`refreshIntervalSeconds` (since 5.2) is for a chat left open while another tab or device
uses it:

```tsx
<ChatbotProvider client={client} refreshIntervalSeconds={5}>
```

Every so many seconds the provider reads the newest page of the conversation list, one
request. New conversations, new titles and what was deleted or starred elsewhere show at
once, and the pages already loaded below stay. When the list says the open conversation
moved, it is read too, and a message this page has not shown is drawn and its answer
followed, as when the conversation is opened.

- Nothing is asked while the chat is closed, the tab is hidden or a turn is live on this
  page. A tab that is shown again asks at once.
- The next wait starts when a read has come back. A read that fails is left at that.
- A message sent elsewhere shows up to that many seconds late.

### Later: one stream kept open

*Not built (2026-12-26).* The interval is what the chat does for now. What should replace
it is a stream that stays open on the open conversation, so that the platform says when
something happens and no tab asks:

1. **The subscription.** A tab opens one stream for the conversation it shows and keeps it
   between turns. The platform's streams are already the conversation's, not the turn's;
   what ends a connection today is Stream Edge, at the turn's last event. It needs a
   credential for the conversation instead of a job, from the Gateway, and a read that goes
   on after `end`.
2. **The announcement.** When a job is created the Gateway publishes an event with the
   job's id and the user's message to that stream. Every other tab draws the message and
   then the answer, from the one connection. The tab that sent it knows its own job.
3. **Coming back.** A tab that lost the connection, or was hidden and let it go, continues
   from its last event id, and reads the history when the platform no longer has that event.
4. **The list.** New conversations and titles are the user's, not one conversation's, so
   they need a stream of their own. Until then the interval can stay for the list alone.

Two things to settle: a browser opens six connections to a site over HTTP/1.1 (about a
hundred over HTTP/2), so a hidden tab must give its own up; and each open tab holds one
connection on Stream Edge.

claude.ai seems to work this way. Anthropic documents nothing of it, but the authors of a
browser extension who read its traffic report a stream opened before the message is sent
and kept for the next one ([ecologits-extension 67](https://github.com/Adr1enR1chard/ecologits-extension/pull/67),
2026-12-18). That it is also what keeps its tabs in step is our reading, not theirs.

## What the Gateway must serve

What `GatewayStreamClient` calls, all under `/v1/user/` with the session's bearer
token:

| Call | Used for |
| --- | --- |
| `POST jobs`, then the job's stream URL, `POST jobs/{id}/stream-token` | Sending a message and streaming the turn; a new stream token when the first expires, or to follow a turn [another tab sent](#a-running-turn-in-another-tab). Every job carries the app's `client_tools`, with or without `agent_id` (since 5.0; *until then a job without an agent carried `host_catalogue=true` instead*); `block_languages` (a JSON array) when the page draws rich blocks; and `invoked_skill` when the user chose a skill (since 5.1: refused `422 SKILL_NOT_AVAILABLE` for one they cannot reach). |
| `POST jobs/{id}/cancel` | Stop, and a session's *Stop*. |
| `POST tools/jobs/{id}/tool-results`, `tool-approvals` | Answering a client tool call or a host request; approving or denying a held call. |
| `GET agents` | Only `listAgents()`, for a host that shows agents itself; the chat never calls it. |
| `GET conversations?limit&offset&q&title&starred&project_id` | Recents, Starred and search, and the `@` menu's search by title (`title`, since 6.0) among the open chat's project or, with `project_id=none`, those in none; a project's chats; with `refreshIntervalSeconds`, the newest page again and again. Items carry `starred_at` on a Gateway that supports starring. |
| `GET conversations/{id}` | Opening a conversation; reading the open one again when the list says it moved; asking whether a followed turn that has gone quiet is over. |
| `PATCH conversations/{id}` `{ starred }`, `{ title }`, `{ hidden: false }` or `{ project_id }` | Starring and renaming; *Keep in chats* and *Move to project* (since 6.0). |
| `GET`, `POST projects`; `GET`, `PATCH`, `DELETE projects/{id}` | [Projects](#projects-chats-that-belong-together) (since 6.0). `POST jobs` carries `project_id` in one. |
| `GET conversations/{id}/sessions` | What a conversation's [sessions](#sessions-work-done-in-another-chat) are doing, for their rows, and its newest turns (since 6.0). |
| `POST session-suggestions/{step}/start` | *Start session* on a suggestion (since 6.0). |
| `GET credits` | The "Credit usage" dialog: the user's own allowance, this month's charges, and whether a job can start now. |
| `GET`, `POST standing-context`; `PATCH`, `DELETE standing-context/{id}` | "Memory & instructions" (since 4.4): the user's own entries and their organisation's in force; `PATCH` takes `{ body?, expires_on?, status? }`, `expires_on: null` clearing the end date. Not called with a `standingContext` adapter (5.1). |
| `DELETE conversations/{id}` | Deleting (204). |

## Your own layout

The widgets (`ChatContainer`, `ChatHeader`, `ConversationSidebar`, `MainChat`,
`Composer`, `WelcomeScreen`) all read the provider, so any of them can be
placed alone. Put widgets that sit outside a `ChatContainer` inside `ChatRoot`,
which supplies the design tokens and theme without the frame:

```tsx
<ChatRoot theme="light">
  <Composer placeholder="Describe the checklist you need…" />
</ChatRoot>
```

| Component | Props |
| --- | --- |
| `ChatRoot` | `theme`, `mode` (default `'fullscreen'`: what the widgets inside lay themselves out for), `side` (default `'end'`: reported to the widgets inside; the root places nothing itself), `className`, `style` |
| `ChatHeader` | `className`, `style` |
| `ConversationSidebar` | `embedded` (a column the host placed: no collapse button, and a pick does not close it), `className`, `style` |
| `MainChat` | `emptyComposer` (centred under the greeting while empty), `className`, `style` |
| `WelcomeScreen` | `composer` |
| `Composer` | `disabled`, `placeholder`, `className` (`toolMenuPlacement` is accepted and ignored since 4.6) |
| `CreditUsageDialog` | none — draws itself while `isCreditUsageOpen`, covering its nearest positioned ancestor |
| `StandingContextDialog` | none — draws itself while `isStandingContextOpen`, covering its nearest positioned ancestor (since 4.4) |
| `CreditNotice` | `id`, `className` — the composer's credit notice, drawn while `creditAlert` is set; `Composer` already has it (since 4.3) |
| `ConversationFilesPanel` | none — draws itself while the panel is open, covering its nearest positioned ancestor (`ChatContainer` puts it over the chat column) |
| `ArtifactsPanel` | none — the Artifacts view, drawn while `isArtifactsPanelOpen`, filling the element it is rendered in (see below) |
| `ProjectsPanel` | none — the Projects view, drawn while `projectsView` is set, placed as `ArtifactsPanel` is (since 6.0) |
| `MoveToProjectDialog` | none — draws itself while `movingConversation` is set, covering its nearest positioned ancestor (since 6.0) |
| `MarkdownContent` | `content`, `streaming`, `turnInFlight`, `messageId`, `jobUuid`, `conversationId`, `getMessageSource` — the transcript's markdown, with the host's blocks; wrap it in `.cb-markdown-content` for the transcript's typography |

**The Artifacts view in your own layout.** `ChatContainer` draws it in the
transcript's place. A layout of your own decides where it goes: render
`ArtifactsPanel` where the view belongs — usually in your chat column, instead
of `MainChat` and the composer while `isArtifactsPanelOpen`. It is
`height: 100%` of the element it is rendered in and scrolls inside it, so give
it an element of its own with a definite height — nothing else stacked in it —
such as a flex child with `flex: 1` and `min-height: 0` under the header. It
renders nothing while the view is closed. Keep the chat mounted and hide it
rather than unmounting it if a draft should survive the visit:

```tsx
const showingArtifacts = useChatState(s => s.isArtifactsPanelOpen);

<ChatRoot theme="light" className="my-chat-column">
  <ChatHeader />
  <div className="my-chat-body" hidden={showingArtifacts}>
    <MainChat />
    <Composer />
  </div>
  {showingArtifacts && (
    <div className="my-chat-body">
      <ArtifactsPanel />
    </div>
  )}
</ChatRoot>
```

```css
.my-chat-column { display: flex; flex-direction: column; height: 100%; }
.my-chat-body { display: flex; flex: 1; flex-direction: column; min-height: 0; }
.my-chat-body[hidden] { display: none; }
```

A `ConversationSidebar` in the same `ChatRoot` (or `ChatContainer`) is "the
chat" for Escape, and its "Artifacts" entry is where focus returns when the
view closes.

`Composer` keeps two per-instance overrides, `disabled` and `placeholder`.
Everything else it shows comes from the provider, so two composers on one page
agree. Its ref is a `ComposerHandle`: `focus()`, `setText(text)`,
`directToolCall(slug, input)`, `getAttachedFiles()`, `clearAttachedFiles()`. To
reach the mounted composer from anywhere, prefer `useChatActions().focusComposer()`
and `setComposerText(text)`.

## A fixed agent for one screen

The chat offers no agent picker. A message sent without an agent runs the
platform's **central mode**: the application's central agent, which finds the
deferred tools the turn needs with `tool_search` and loads skills with
`load_skill` (see [Meta-tool steps](#meta-tool-steps)). A thread already bound to
an agent on the server — started with one, or handed to one — keeps it either way.

A screen built around one specialist — a "create a template with AI" page,
say — binds that agent on its own client:

```ts
const client = new GatewayStreamClient({ gatewayUrl, token, agentId: CHECKLIST_AGENT_ID });

// or, on a client you already have, before the provider first sees it:
client.setAgentId(CHECKLIST_AGENT_ID);
```

- **Bind it before the provider first sees the client.** Every job then carries
  `agent_id` and runs exactly that agent, as before 4.0. A later `setAgentId`
  changes what the next job sends. The app's tools go with every job either way
  (see [The app's tools and skills](#the-apps-tools-and-skills)).
- **Not persisted.** The client parks its conversation in `sessionStorage`
  (`chatbot-ui.active-session`) so a remount continues the thread, but not the
  agent. That key is per tab, shared by every client in it, and a restored agent
  outlived the screen that chose it: the next screen's client picked it up and
  silently bypassed central mode. Pass the agent each time the screen builds its
  client. A value 3.x stored is ignored, and the next write removes it.
- **Without one** no `agent_id` is sent. `setAgentId(null)` returns a client to
  central mode.
- `getAgentId()` reads the binding, and `listAgents()` (`GET /v1/user/agents`)
  remains for a host that shows agents itself.

## Telling the agent about the user: host context

Your app knows things the platform does not — which of *your* permissions the
user holds, the interface language, the page they are on and the record open on
it. Give the client a function and it sends the result as `host_context` with
every message:

```ts
import ability from './acl'

const client = new GatewayStreamClient({
    gatewayUrl,
    hostContext: () => ({
        'Can create, import and edit checklist templates': ability.can('call', 'CKL_MANAGE_TEMPLATES'),
        'Interface language': currentLanguage(),
        'Current page': window.location.pathname,
        'Open template': openTemplate?.title,   // null/undefined is left out
    }),
});
// or later: client.setHostContext(() => ({ ... }))   — null sends none
```

The platform shows it at the end of that turn's system prompt as a
`<host_context>` block, framed as information rather than instructions (platform
ADR-019), so the agent knows from its first step what not to offer.

- **Computed at each send.** A function runs as the message goes out, so the facts
  describe that moment; a plain object is sent as is.
- **Never in the way.** A function that throws, or returns nothing, sends the
  message without the field.
- **It grants nothing.** The browser sends it, so the user could change it, and
  nothing the platform enforces reads it. Enforce permissions in your own API;
  use this so the agent does not *offer* what would fail.
- **Small.** At most 30 facts, labels of 64 characters, values of 300, 4 KB in
  all — the gateway refuses more with a 422. Booleans read as yes/no, lists are
  joined. Leave heavy page content to an on-demand tool.
- **Sessions** the turn starts are told the same.
- **Phrase a missing permission as a "cannot".** The platform's header for the block
  carries one rule: when a fact says the user cannot do something, the agent does
  not offer or attempt it, even if its own instructions say to, and tells the user
  it needs that permission. `'Can import checklists': false` (sent as "no") or
  "User is not allowed to import checklists" both trigger it. The rule only narrows,
  so a forged fact can never widen what the agent does.
- **API.** `GatewayStreamClientConfig.hostContext` and `setHostContext(context | provider | null)`;
  `resolveHostContext()` returns what the next job would carry (after the provider
  runs and `null`/`undefined` facts are dropped) — handy in a test. Types:
  `HostContext`, `HostContextValue`, `HostContextProvider`.

## The working indicator

A moving mark with a phrase beside it stands under the transcript **for as long as a turn
runs** (since 5.2): before the first word, between two pieces of the answer, during a tool
call, and while the run waits for its turn on the platform. It is away only while the turn
waits for the user, for an approval, a check-in or a questionnaire's answers. *Until 5.2 it
left with the answer's first word, and a run that waited said why ("Waiting for
capacity…"), which a user can do nothing about.*

The phrases are one label, `workingWords`, with a `|` between them. One shows at a time,
another every four seconds in no order:

```ts
translations: { de: { workingWords: 'Arbeitet…|Überlegt…|Setzt alles zusammen…' } }
```

- Write only phrases that are true whatever the run is doing: "Working…", not
  "Searching…" or "Almost done…".
- One phrase alone is always the one shown; `'|'` leaves the mark without words.
- A screen reader hears the `thinking` label once, not each phrase.
- `WorkingIndicator` draws it in a layout of your own; `ThinkingIndicator` is the mark,
  with a `text` of yours or none. `--cb-thinking-indicator-color` colours it.

## The activity section

The agent's working between two pieces of its answer is drawn as **one
collapsible row**. A run of consecutive thinking and tool calls —
a central-mode turn is often think, search the skills, load one, think, run a
tool, think — becomes a section, closed by default:

| | Header |
| --- | --- |
| While the run goes on | the newest step in words, with a spinner: `Running List Inspections`, `Searching skills… “inspections list”`, the last line of the thought being written |
| Once done | a count of what happened: `Thought 4 times · searched 2 times · loaded a skill · ran List Inspections`, then `· 1 failed` if any step failed |
| Opened | every step, drawn exactly as on its own (thinking, tool rows with their actions) |

- **What ends a run, and stays in view:** the answer's text, a
  [session's row](#sessions-work-done-in-another-chat), an approval waiting
  for the user, an error with its button, a notice. Text the agent writes between
  steps ("Let me check one more thing") splits the working into two sections.
- **A run of one step** is drawn as that step: a section around one row adds
  nothing.
- **Live** means a step in it is running, or it is the turn's newest item while
  the turn goes on (`isTurnComplete: false`). A thread loaded from history shows
  every section finished.
- **The files its calls made or show** are drawn under it, always in view: see [The files
  of a call](#the-files-of-a-call).
- An action placed on its step (`placement: 'step'`) is inside the section, one
  click away; `'turn'` and `'turn-end'` actions are hoisted to the turn's row as
  before, so a result the user must act on is never hidden.
- The header's words are the `activity*` labels, joined by `activitySeparator`
  with the first letter capitalised (in the chat's language) — so write them
  lower-case. The counts are plural labels (4.2): `activityThoughts`,
  `activitySearches`, `activitySkillLoads`, `activityToolLoads`,
  `activityFileReads`. One call reads
  `activityRanTool` ("ran web_search"), one tool called several times
  `activityRanToolTimes` ("ran web_search 3 times"), several tools
  `activityRanTools` ("ran 4 tools"); failures `activityFailed`.
- Restyle through `.cb-activity` (`.is-running`, `.is-finished`, `.has-failed`),
  `.cb-activity-btn`, `.cb-activity-text`, `.cb-activity-detail` and
  `.cb-activity-items`.
- For a renderer of your own: `groupActivity(steps)` returns the items to draw
  (`single` or `activity`), `summarizeActivity(steps, labels, toolName?, language?)`
  the finished header, `describeLatestActivity(steps, labels, toolName?, language?)`
  the live one as `{ text, detail? }`. Pass `useLabels()` and `useChatLanguage()`.

## Sessions: work done in another chat

Since 6.0 (platform ADR-026). An agent can hand work to another **session**: a chat of
the same user that the platform starts, with its own turns, tools and credits. The agent
waits for the session's answer, lets it work in the background while the chat goes on, or
only suggests it.

**Each call that starts one or writes to one** (`start_session`, `send_message`) is one row,
live and after a reload: the session's name, what it is doing, and an arrow. A click
anywhere on it opens the session. What the session did, said and made is not in the chat:
the agent that asked for it tells the user, and shows them a file with `send_user_file`
([The files of a call](#the-files-of-a-call)).

| The row says | |
| --- | --- |
| Starting…, Working… | |
| Waiting for its turn | The session is busy with another, and this call's message waits for that to end. |
| Waiting for you | It needs an approval or an answer, or a session it started does. Open it to give it. |
| Message sent | Until the first news of what it does with the message. |
| Done, Failed, Stopped | |

**One that is only suggested** is a question first: its title, the paragraph its task opens
with, *Do it here* and *Start session*. *Start session* starts it in the background, from the
call as the platform stored it. *Do it here* sends "Do it here: …" as the user's own
message. Once the user has written something after it, it is a row as well, which opens the
question again.

- **Hidden** is how a session starts unless the agent says otherwise: it is not in the
  list, and only its row opens it. *Keep in chats* on the opened session, or writing in it,
  puts it there, with "From “…”" under its title.
- **An opened session** has a bar with the way back to the chat that started it. What it
  waits for is answered in it, and *Stop* stops it, as in any chat. Its turn begins with
  what that chat wrote, under "Message from “…”", never drawn as the user's own words
  (`MessageProps.sessionMessage`). A server's sign-in or questions are not drawn in any chat
  yet, so *Stop* is the way out of those.
- **An answer that comes back later** opens a turn of its own, which the platform starts.
  The chat shows it by itself: the line "Answer from “…”", which opens the session, then the
  agent's reply. One that runs beside the user's own turn is drawn when that one has ended.
  Answers that waited until the user wrote went into that turn, and stand above their
  message once the conversation is read again.
- **In the agent's text** a session is a link that opens it here:
  `[Supplier research](#session_<its id>)`, which the platform tells the agent to write.
- **How the row stays current:** `GET conversations/{id}/sessions`, when such a call appears
  or settles and when a turn ends, and every 3 s while a session works or an answer is still
  to come, the chat is open and the tab is visible. The same reply names the conversation's
  newest turns, which is how a page sees one that no tab sent, and what each session spent,
  which the usage panel counts. `useChatState(s => s.sessions)` is the list.
- **A message to another chat of the user** asks first, the first time, and names that chat.
- **The app's own tools are not offered to a session**: they run in the tab that sent a
  message, and nobody sent this one from a tab. The agent that started it applies the
  result with them. In a session the user writes in, their turn has every tool.
- A turn that waits for a session waits for as long as it takes.
- A client without `getSessions` still gets the row, from the call alone.
- Restyle through `.cb-session-card` (`.is-queued`, `.is-starting`, `.is-working`,
  `.is-waiting`, `.is-done`, `.is-failed`, `.is-stopped`, `.is-suggested`; `.is-link` when it
  opens something), `.cb-session-suggestion`, `.cb-session-answer`, `.cb-session-message` and
  `.cb-chat-bar`.

## Meta-tool steps

A run finds the deferred tools it needs with `tool_search`, loads skills with
`load_skill` (platform ADR-024 §6) and opens a file of the conversation again with
`read_file` (platform ADR-025 §6), and their steps render as one line saying what
happened, not "Ran Search tools":

| Step | While it runs | Once done |
| --- | --- | --- |
| `tool_search` | Searching tools… “query” | Loaded tools · Read checklist, Add to checklist — or, when it found none, Searched tools “query” |
| `load_skill` | Loading skill… audit-planning | Loaded skill · audit-planning |
| `read_file` | Reading file… pages 2–4 | Read file · report.pdf pages 2–4 |

- "Loaded tools" lists the tools the search found (its `tool_reference` blocks),
  which the model can call at once, named the way every tool row is: the host's
  `tools[slug].name`, then the platform tool's label (`TOOL_NAME_LABELS`, in the
  chat's language), then the slug title-cased (see
  [Internationalisation](#internationalisation)). A `select:a,b` query reads the
  same way. "Loaded skill" names the skill the model asked for.
- "Read file" (since 5.2) names the file and, when it has more than one page, the
  pages shown, both from the result's `file_ref` block. The call holds only the
  file's id, so a running read names the pages it asked for alone. So does a read of
  pages the conversation shows already, whose result holds no `file_ref`: "Read a
  file", with the pages asked for.
- **Transcripts from before ADR-024** hold the four meta-tools the platform had
  then, which still render as they did: `search_tools` and `search_skills`
  ("Searched tools “query”"), `load_tool` ("Loaded tools · Web search (1
  refused)") and the old `load_skill` result. Their host requests
  (`__host_request`, `LEGACY_HOST_REQUEST_SLUG`) still draw no row, and are never
  answered.
- **The generic row stays** for a failed call, for a load that loaded nothing,
  and for a meta-tool whose `tools` entry carries its own `name`. The details —
  arguments and result — expand on every row, meta or not.
- Inside an [activity section](#the-activity-section) every meta step is its own
  row, and it counts in the section's header ("searched 2 times · loaded a skill").
- Restyle them through `.cb-modern-tool-call--meta` (`.cb-modern-tool-meta-text`,
  `.cb-modern-tool-meta-detail`), or `.cb-tool-invocation--meta` on the legacy
  `ToolInvocation`. The words are the `meta*` labels:
  `metaLoadedTools: 'Loaded tools · {names}'` (the names joined as the
  language joins a list), `metaLoadedSkill: 'Loaded skill · {name}'`, a query in
  `quotedText`, `metaReadFile: 'Read file · {name}'` with `metaFilePage` or
  `metaFilePages` beside it, and the running/searched pairs. The skill and refusal
  labels stay for the older transcripts.
- For a renderer of your own, `describeMetaTool(slug, status, args, result,
  labels, toolName?, language?)` returns `{ text, detail? }`, or `null` where the generic
  row belongs; `isMetaTool(slug)` and `META_TOOL_SLUGS` say which steps qualify.

## The app's tools and skills

Since 5.0 the app's tools reach the platform as the Claude API takes them (platform
ADR-024 §7), and its skills live on the platform.

**Tools ride on every job.** Each `tools` entry with a `definition` is sent as one
of the job's `client_tools` — the full definition, with or without an agent — and
the browser runs the call when the model makes it:

- **`defer_loading: true`** keeps a tool out of the model's context until it needs
  it: the model sees its name, finds it with the platform's `tool_search` (by its
  name, description and arguments, in any language) and can then call it. Use it
  for every tool a turn seldom needs, so a chat with many tools pays for their
  schemas only when one is used. A tool without it is offered from the run's first
  step.
- **`requires_approval: true`** holds each call for the user's approval in the
  chat; `run` never sees a refused one.
- A [session](#sessions-work-done-in-another-chat) the agent starts gets none of them.
- **The platform's limits**, which refuse the whole job: a description of at most
  8 192 characters, all the definitions together at most 100 000 bytes, and at
  most 32 tools (the Gateway's `MAX_CLIENT_TOOLS_PER_JOB`). A tool under a name
  the platform keeps for itself (`tool_search`, `load_skill`, since 5.2 `read_file`,
  and since 6.0 `send_user_file`, `start_session`, `send_message`,
  `search_session_transcripts` and `read_session`) is left out, with a warning, rather
  than failing every message.
- **A tool's `skills` and `loads_with`** are gone: the platform ignores them, and
  the client no longer sends them.

**Skills live on the platform.** An app never sends a skill's text. It registers
its skills there, for its partner, one of its applications or a user, in the Agent
Skills format (a `SKILL.md` with a `name` of lowercase letters, digits and hyphens
and a `description` of at most 1 024 characters, plus its files), and every run
those scopes reach lists them; the model loads one with `load_skill`, or the user
chooses one in the composer (since 5.1, see [Choosing a skill](#choosing-a-skill-the--picker)).
A skill brings no tools: the ones it needs are the app's, found by `tool_search`.
5.0's removal of the `skills` prop, `setSkills` and `ClientSkillDefinition` stands
(see [Migrating from 4.6](#migrating-from-46-50)): 5.1's `skills` prop lists
skills for the picker, it sends none.

**A tool that is no longer there.** The page that registered a tool may change
while a turn runs. A `client_tool_call` for a slug with no `run` here is answered
`{ error: "No handler for '<slug>' is registered in this application right now." }`,
so the model can say so — not, as before 4.0, a `{ status: 'previewed' }` success
for a call that never ran.

## Choosing a skill: the `/` picker

Since 5.1. The user picks a skill for their message, and the platform loads it
before the model's first step (its ADR-024 §7, amendment of 2026-12-17), as
Claude Code runs a `/name` skill itself: the model starts with the skill in
front of it rather than deciding whether to load it.

**The host lists the skills.** Pass the provider a `skills` adapter:

```tsx
<ChatbotProvider
  client={client}
  skills={{
    // Through your backend, which reads the platform's partner API
    // (`GET …/tenants/{tenant}/users/{user}/capabilities`): its `skills` as they come.
    list: () => backend.myCapabilities().then(capabilities => capabilities.skills),
    onManage: () => navigate('/settings/ai#skills'),
  }}
>
```

`list` resolves to `ChatSkill`s — the platform's capabilities listing passes
through unchanged: `name` (as typed after `/`: `build-checklist`, or
`<server>:<skill>` for an MCP server's), `description`, `source` (`'mine'` for
the user's own, anything else is the system's), and `user_invocable` and
`enabled`. The library drops a skill whose `user_invocable` is `false` (its
`SKILL.md` keeps it for the model) or whose `enabled` is `false` (the user
switched it off), and a second of one name. It is read when the chat opens and
each time the picker opens, one read at a time; `refreshSkills()` reads it again
on demand. The library never lists skills from the platform itself: a host whose
rule is that administration goes through its own backend keeps it that way. The
adapter may be written inline: it is keyed on whether there is one, not on its
identity.

**The picker.** With an adapter, a `/` typed anywhere in the message opens a
compact menu at it: at the start of the text or after whitespace, never inside a
word, a URL or a path (`slashTokenAt`). **Skills** (`labels.skillPicker`) in the
composer's [`+` menu](#mcp-servers-the--menu) types one at the caret. The menu lists **My skills** (`labels.mySkills`) and
**System skills** (`labels.systemSkills`), one line each — the name, then as much
of the description as fits, the whole of it in the tooltip — filtered by what
follows the `/` up to the caret: a name that starts with it first, then one that
holds it, then a description that does (a server's skill is found by its own name
as well). Until something is typed, `labels.typeToFilter` stands after the `/`.

The arrows move, Enter, Tab or a click chooses, and Escape closes the menu for as
long as that `/` is being typed, leaving the text as it is. Leaving the box or
moving the caret off the `/` closes it too, and only typing opens it: a caret
passing through a name already written does not. Focus stays in the text box,
which names the list and its active row (`aria-controls`,
`aria-activedescendant`, `aria-autocomplete="list"`), so a screen reader follows
the rows while the user types. Under the list come **Try again**
(`labels.retrySkills`) after a failed read, and **Manage skills**
(`labels.manageSkills`) when the adapter has `onManage`; Enter on a query that
matches no skill sends the message, unless the user moved to one of those. The
menu opens above the line, or below it where there is more room, and stays inside
the composer's width; on a touch screen its rows are 44px tall.

**A chosen skill is text.** Its `/name` takes the place of the `/` typed, with the
caret after it and the words around it kept, and is marked while the message will
run it. It is edited and deleted like any word: the text alone says what runs, so
a `/name` typed or pasted by hand counts as well, and one with a letter missing
does not. **One skill runs per message**, as the platform takes one: the one
picked last, or else the first in the text. Another `/name` stays as text,
unmarked, and the model still reads it. (`skillMentions`, `skillToInvoke`; the
marks are drawn by `ComposerHighlights`, the same text unseen behind the field.)
The text runs in the direction of the user's words, a skill's name left out: an
Arabic message that starts with one is still right-to-left.

**What is sent.** The message as written, and the skill's name as the job's
`invoked_skill`. The platform gives the skill the whole message as its arguments,
less a `/name` it starts with. The platform reads a `/name` by itself only at the
very start of a message, so for one further in `invoked_skill` is what runs it.
Send one yourself with
`useChatActions().sendMessage(skillPrompt(name, args), files, { invokedSkill: name })`.
The Gateway refuses a skill the user cannot reach with `422 SKILL_NOT_AVAILABLE`,
and the turn shows the refusal as any other.

**In the transcript.** The message reads as it was written, the skill's `/name`
marked where the user put it, live and when the conversation is opened again: the
platform's load of a chosen skill comes before the turn's first model step, and
`invokedSkillOf(job)` reads it back from the history (a load after a model step is
the model's own choice). A message sent with a skill its text does not name shows
it as a chip above (`SkillChip`). The turn's activity then starts with "Loaded
skill · name".

Without a `skills` adapter there is no picker, and a typed
`/name` is sent as text, which the platform also reads.

## Naming another chat: the `@` menu

Since 6.0 (platform ADR-026). An agent can search and read the user's other chats
(`search_session_transcripts`, `read_session`). With `@` the user says which one they mean.

**The menu.** An `@` typed at the start of a word opens the user's other chats, the latest
first, and what follows it filters them by title. It is drawn, placed and moved through as the
[`/` picker](#choosing-a-skill-the--picker) is. The chats the list has are there at once; older
ones are read from the server after a pause in the typing and come below them, so that no row
moves. The open chat is left out. Where no title has what is typed there is no menu, and Enter
sends the message: an `@` in an e-mail address, or one that means something else, is text. A
space ends it too. Like the `/` picker, it opens while a turn runs as well, for the next message.

**A chosen chat is text.** `@its title` takes the place of what was typed, marked as a chosen
skill is. Changed by hand, it is text again. A `/name` inside a title runs no skill.

**What is sent** is a link in the message itself, `[@its title](#session_<its id>)`: the one an
agent writes for a [session](#sessions-work-done-in-another-chat). The platform tells its agents
what it means, and nothing travels beside the message. In the transcript it is a link that opens
that chat. A message you send yourself may hold one too.

**Naming a chat lets the agent read it, not write in it**: before its first message to a chat it
did not start, the user is asked.

**Only chats the agent reaches are offered**: from a chat in a [project](#projects-chats-that-belong-together)
that project's, and from any other the ones in no project.

`config.composer.mentions: false` turns the menu off. Its words are `sidebarTitle` (its name, for
a screen reader) and `typeToFilter`, and its icon is `conversation`.

## Projects: chats that belong together

Since 6.0 (platform ADR-026 §8). A user groups chats in a project, and gives them all the same
instructions and files. `config: { projects: true }` turns it on; without it, or with a client that
has no `listProjects`, the chat shows nothing of projects.

- **"Projects" in the sidebar** opens the user's projects in the chat's place, as "Artifacts" is:
  the one in which something happened last first, with a search and *New project*.
- **A project's page** has *New chat*, its chats, its instructions and its files, side by side where
  there is room. The files need the provider's `storageApiUrl` and `accessToken`; they are of the
  types and the size a message takes. Deleting a project, at a second click, keeps its chats.
- **"Move to project"** in a chat's menu puts it in one, or takes it out.
- **A chat in a project says so** above its transcript, a new one before its first message too. The
  name opens the project's page.

What the agent makes of it is the platform's: each turn is told the project's instructions and files
as they are then, and looks into this project's chats alone.

A host that draws its own reads and writes them with `GatewayStreamClient` (`listProjects`,
`getProject`, `createProject`, `updateProject`, `deleteProject`), and their files with
`StorageClient` (`listProjectFiles`, `addProjectFile`, `removeProjectFile`).

## MCP servers: the `+` menu

Since 5.1. With a `skills` or an `mcpServers` adapter the composer's `+` opens a
menu instead of the file chooser: **Add files or photos** (`labels.addFiles`),
**Skills**, which types a `/` at the caret (with a `skills` adapter), and, with an
`mcpServers` adapter, **Connections** (`labels.mcpServers`): the MCP servers that reach the user, each with a switch, a
search field, and **Manage connections** (`labels.manageMcpServers`) when the
adapter has `onManage`.

```tsx
<ChatbotProvider
  client={client}
  mcpServers={{
    // The same listing the skills come from: its `mcp_servers` as they come.
    list: () => backend.myCapabilities().then(capabilities => capabilities.mcp_servers),
    setEnabled: (uuid, enabled) => backend.switchMcpServer(uuid, enabled),
    onManage: () => navigate('/settings/ai#tools'),
  }}
>
```

`list` resolves to `ChatMcpServer`s (`uuid`, `name`, `enabled`) and is read each
time the menu opens. As with the skills, the library asks the platform nothing
itself, and the adapter may be written inline.

**A switch** is the user's own (the platform's capability switches): off, their
next message has none of the server's tools or skills, and the skills leave the
picker (the platform's rule since 2026-12-23; *before that its `mcp_server` switch
covered the tools alone*). On again, they return, less any skill the user switched
off by itself. It moves at once, calls `setEnabled`, and goes back when that
rejects — the host says why, as the chat does not know. The switches of one server
go out in turn, so the last one pressed stands, and a list answered meanwhile does
not undo it. Once one is kept the skills are read again, for a host whose list
follows its servers.

The list opens beside the menu, on a click, the arrow towards it or the pointer
over its entry, and closes when the pointer rests on another entry. A chat too narrow for both, such as the floating card, shows it in
the menu's place on a click, with a way back. The arrows move within a panel,
Escape leaves the list and then the menu, with focus back on the `+`; a press
outside, or Tab past the end, closes it.

Without either adapter the `+` chooses files, as before.

## The `tools` prop

Everything this application contributes to a tool goes in one entry, keyed by tool
slug: its handler, its schema if it has no backend row, and how its completed step
presents an action.

```tsx
<ChatApp
  client={client}
  tools={{
    // client-dispatched — handed the agent's tool_input; the return resumes the job
    read_page_context: {
      run: ({ scope }) => collectContext(scope),
      show: false,                     // nothing here a user would re-open
    },

    // server-dispatched (kafka/inline) — handed the worker's parsed tool_output
    generate_structured_output: {
      preview: (output) => openResult(output),
      autoRun: false,                  // don't open it mid-turn
      placement: 'turn-end',           // offer the control once the turn is done
      render: ({ onAction, payload }) => (
        <button onClick={onAction}>Open “{payload.title}”</button>
      ),
    },

    // app-supplied — no backend row; sent with every job as one of its
    // client_tools, deferred until the platform's tool_search finds it
    query_customer_api: {
      run: ({ resource }) => fetchFromMyApi(resource),
      definition: {
        description: 'Look up records in this app\'s own customer API.',
        input_schema: { type: 'object', properties: { resource: { type: 'string' } } },
        requires_approval: true,
        defer_loading: true,
      },
    },
  }}
/>
```

### Which handler an entry carries

A tool call has two ends and a host application can only sit on one of them,
decided by the tool's `quota.tools.dispatch_mode`. The handler field is what says
which:

| | `run` | `preview` |
| --- | --- | --- |
| `dispatch_mode` | `client` | `kafka` / `inline` |
| SSE event | `client_tool_call` | `tool_result` |
| Receives | the agent's `tool_input` | the worker's `tool_output`, parsed |
| Return value | posted back to resume the suspended job | ignored |
| Fires on arrival | always — the job is waiting | unless `autoRun: false` |

Both fire only in the tab that sent the message: see [A running turn in another
tab](#a-running-turn-in-another-tab).

**An entry carries one or the other, never both.** Writing both, or `autoRun` on a
`run` entry, or `definition` on a `preview` entry, is a type error. That is the
point: a `kafka` tool emits no `client_tool_call`, so a `run` registered for one
would simply never fire, and before these were one type that mistake compiled.

A `run` may return a Promise that resolves once the user has acted — that is how an
interactive tool works, and the job stays suspended until it settles. Returning
nothing acks the call with a `{ status: 'previewed' }` placeholder. A `run` that
throws or rejects is answered
`{ error: "'<slug>' failed in this application: <message>" }`, with the message cut
to 500 characters, so the model learns that the call failed. A call for a
slug with no `run` registered is answered with an error (see [A tool that is no
longer there](#the-apps-tools-and-skills)).

### Fields

| Field | Applies to | Default | Meaning |
| --- | --- | --- | --- |
| `run` | client tools | — | Executes the call. `(input, context) => result` |
| `preview` | server tools | — | Receives the output. `(output, context) => void` |
| `definition` | client tools | — | `{ description, input_schema, requires_approval?, defer_loading? }`, sent as a `client_tools` entry on every job ([the app's tools](#the-apps-tools-and-skills)). Omit for a backend-registered tool. `defer_loading: true` keeps it out of the model's context until `tool_search` finds it. |
| `autoRun` | server tools | `true` | `false` makes the preview click-only |
| `show` | both | `true` | `false` offers no action control |
| `label` | both | `labels.openPreview` / `labels.openResult` | Button text. Ignored when `render` is given |
| `render` | both | — | Your own control instead of the built-in button. It gets `{ onAction, payload, result, toolName, label }`: `payload` is what `onAction` passes, `result` the call's parsed result once there is one — so a control for an action that already happened can offer its outcome (open the checklist an import saved) instead of running it again |
| `placement` | both | `'step'` | `'turn'` hoists the control out of the collapsed activity section; `'turn-end'` also waits for the turn to finish |

**Every call is shown.** A tool called several times in one turn — a retry, a
fix pass — renders every call, each with its own action
bound to its own `step_uuid`, and the turn-level row offers one control per
completed result. (Until 4.0, `showLastOnly` — on by default for one slug — hid
all but the last call.) A call reported as
completed whose result is an object with a set top-level `error` is drawn as
**failed** and offers no action: it is not a result. `settledToolStatus(status,
output)` is that rule, exported for a host that draws its own rows.

`placement` governs the *button*. To stop a preview opening itself the moment the
result lands, pair it with `autoRun: false` — including on a reload, where the
once-per-step guard cannot survive the page load.

### Imperatively

The same map can be set on the client instead of passed as a prop:

```ts
client.setTools({ generate_structured_output: { preview: openResult } });
```

## Theming

All colour, spacing, radius, shadow and motion values are design tokens
(`--cb-*`) in [`src/styles.css`](src/styles.css), scoped to `.cb-chat-container`,
`.cb-chat-launcher` and `.cb-root` so nothing leaks into the host. The `theme`
prop sets `data-theme` on those roots; `'system'` sets nothing and follows the OS.
Only the tokens change per theme, so a component styled from tokens works in
both. No component rule asks for `data-theme`, which `'system'` leaves out: the
few colours that are no token are written for both themes with `light-dark()`,
which follows the `color-scheme` those roots set.

### Your brand: `--cb-brand-*`

A host colours the chat with five public custom properties (2026-10-22). The
library reads them and never declares them, so they are **inherited**: set them
on `:root` and every part of the chat follows — the panel, the launcher, and the
dialogs it portals to `<body>` — with no `!important` and no selector to
outrank.

| Property | Default | What follows it |
| --- | --- | --- |
| `--cb-brand-primary` | `#6390f1` | The accent and everything derived from it: the hover, the gradient fill, the strong accent and the focus ring, the tints of every state (hover washes, the chosen conversation, open pills, halos), the soft accent edge, a chart's file tile. |
| `--cb-brand-primary-hover` | the brand at 89%, toward black | A filled accent control under the pointer (send, launcher, questionnaire submit). |
| `--cb-brand-gradient` | the brand to itself at 94%, toward black | The accent's gradient fill (launcher, Save, scroll progress). Any `background-image` value. |
| `--cb-brand-on-primary` | `#ffffff` | Text and icons on an accent fill. Set a dark one for a light brand. |
| `--cb-brand-font-family` | `'Inter', system-ui, -apple-system, sans-serif` | The chat's typeface. |

```css
:root {
  --cb-brand-primary: #0f766e;
  /* Optional; derived from the primary when left out. */
  --cb-brand-on-primary: #ffffff;
  --cb-brand-font-family: 'Source Sans 3', sans-serif;
}
```

From an SCSS host, map its own variables — or its runtime ones, so a brand
switched at runtime carries over (Bootstrap 4 emits `--primary` on `:root`):

```scss
:root {
  --cb-brand-primary: var(--primary);   // or #{$primary}
  --cb-brand-font-family: var(--font-family-sans-serif);
}
```

With no brand the chat looks exactly as it did before 4.2: each derived token
falls back to its own seed, chosen so its formula gives the old colour (the
hover `#093ce3`, the gradient `#2d67f8` → `#265bee`, the tints the old indigo).
`Files.styles.test.ts` checks that, and that one brand colour moves every
accent token in both themes.

Keep the brand's contrast in mind: the library measures its defaults (white on
the default fills is 4.8:1 or more), not yours. `--cb-brand-on-primary` on
`--cb-brand-primary` should be 4.5:1 for the Save button's label, and the light
theme's strong accent (the brand mixed 70/30 toward the text) 3:1 against white
for the focus ring.

What stays the library's own: the multi-hue sparkle (`config.icons.brand`) and
the welcome screen's badge, the feature cards' illustrations, the suggestion
categories' hues, and the status colours (`--cb-status-*`, `--cb-status-warning`
since 4.3), which mean the same
whatever the brand. A browser without `color-mix()` (Chrome/Edge before 111,
Safari before 16.2, Firefox before 113) gets the brand flat for the hover and
the gradient, unless the host sets them, and the tints in the old indigo.

### The internal tokens

The tokens carry `!important` so that a host's CSS reset cannot repaint the
widget. They are internal and may change between releases; theme through
`--cb-brand-*` above. To restyle one on purpose all the same, redefine it with
`!important` from a more specific selector:

```css
.my-app .cb-chat-container,
.my-app .cb-root {
  --cb-bg-primary: #0b1020 !important;
}
```

The files lists tint each row's tile by what it is: `--cb-kind-chart` (the
strong accent by default), `--cb-kind-table`, `--cb-kind-kpi`, `--cb-kind-report`,
`--cb-kind-image`, `--cb-kind-pdf`, `--cb-kind-spreadsheet` and `--cb-kind-file`
(the secondary text by default) — the icon in the hue, the tile a tint of it —
with darker hues in the light theme. Three more tokens serve them (2026-10-14):

- `--cb-accent-strong` — the accent where it must keep 3:1 against a light
  surface or a tint of itself: the chart tile's icon, the header's folder, the
  Saved mark's icon and the files lists' focus rings. The accent itself in the
  dark theme; mixed 70/30 toward the text in the light one, where `#6390f1`
  on its own tint is 2.7:1 (the mix is 4.3:1 there, 5.1:1 on white). It
  follows a rebranded `--cb-accent-primary`.
- `--cb-surface-selected` — the chosen option of a segmented control, above its
  `--cb-surface-hover` track.
- `--cb-border-selected` — that option's edge, 3:1 or more against the track
  (3.6:1 dark, 3.3:1 light), so the choice is seen by more than its fill and
  its weight.

Every focus ring in the chat, and a focused field's edge, is `--cb-focus-ring`
(2026-10-14): `--cb-accent-strong` by default, solid — 4.5:1 or more on the
four backgrounds in both themes, 3.3:1 or more on a hovered, raised or chosen
surface. `--cb-border-focus` (the accent at 50%, about 2:1) is no focus ring:
it stays for a questionnaire's checked option and a hovered quick-action card.
A browser without `color-mix()` (Chrome/Edge before 111, Safari before 16.2,
Firefox before 113) cannot read the light theme's mixed `--cb-accent-strong`,
which would void every ring drawn from it; an `@supports not` block gives it
`#4a6cb4` there (the default mix, 5.1:1 on white), which does not follow a
rebranded accent.

A host that redefines these should keep those ratios: the files lists'
colours and the focus ring are measured against WCAG from the tokens by
`src/components/Files/Files.styles.test.ts`.

The stylesheet is injected by the JavaScript bundle; there is no separate CSS file
to import.

## Developing against a linked host

```bash
# the library
cd frontend/packages/chatbot-ui && yarn link && yarn dev

# the host application
yarn link "iocloud-chatbot-library" && yarn start
```

`yarn dev` is `vite build --watch --mode watch`. A watch build differs from
`yarn build` in two ways, each fixing a failure the host saw on every change:

- **ES only.** Rollup's watcher writes every output format in parallel, and Vite
  emits a library's CSS once per build, so only one format — whichever finished
  first — got the injected styles, and the host (which loads the ES build) often
  rendered unstyled.
- **Overwrite, don't empty.** Vite empties `dist/` at the start of every build,
  and the declaration plugin re-emits `.d.ts` files only when a TypeScript file
  changed. The host then saw no module while a rebuild ran, and no types at all
  after a CSS-only edit (`TS2307: Cannot find module 'iocloud-chatbot-library'`).

Things to know while linked:

- **The host rebuilds on every library rebuild.** Webpack follows the link to its
  real path, which is outside `node_modules`, so it watches `dist/`.
- **Do not run `yarn build` while the host's dev server is running.** It empties
  `dist/`, and the declarations land about ten seconds after the JavaScript; the
  host type-checks in between and keeps the error (often an implicit `any`) until
  one of its own files is saved. To rebuild once without stopping it, run
  `vite build --mode watch`: the watch configuration without `--watch`, which
  rewrites the ES bundle and the declarations in place and empties nothing. For the
  CJS bundle too, build to another directory (`vite build --outDir <tmp>`) and copy
  its `index.cjs.js` over.
- **A watch build does not rebuild `index.cjs.js`.** Jest resolves the package
  through `main`, so run `yarn build` once before the host's tests — or, for a
  test that only needs the label catalogue (`LABEL_KEYS`, `DEFAULT_LABELS`,
  `labelPlaceholders`, `missingTranslations`), read the linked package's
  source, `src/common/i18n.ts`, which imports nothing but `labels.ts`. A host
  test should *fail* rather than skip when neither has the catalogue: a skipped
  check is one nobody runs (one host's `locales.test.ts` does this).
- **Two copies of `@types/react`.** The linked package resolves React's types
  from this workspace, so a host's `React.ReactNode` may not be assignable to the
  library's (`Type 'bigint' is not assignable to type 'ReactNode'`). Pass elements
  instead of raw nodes: wrap `children` in a fragment (`<>{children}</>`) and type
  icon constants as `JSX.Element`. An installed (unlinked) package has one copy
  and no such error.

Publishing: bump `version` in `package.json`, then `npm run release:chatbot` from
`frontend/` (build and publish). Bump the host's dependency only after the publish;
before it, `yarn install` in the host fails to resolve the version.

## Migrating from 5.2 (6.0)

6.0 goes with a platform that has sessions (its ADR-026), so move to both together: 5.x draws
the call that starts one as a plain tool row, and 6.0 no longer draws an older platform's
sub-agents.

**What an app must change**

- **A sub-agent's run is no longer drawn inside the turn.** The call that starts one is the
  [row of a session](#sessions-work-done-in-another-chat).
- **The assistant's replies have no avatar and no name:** a reply starts with its text, on the
  chat's own edge. `MessageProps.senderName` and `labels.assistantName` are what a screen
  reader says. Gone are `.cb-avatar-container`, `.cb-avatar-assistant`, `.cb-avatar-muted` and
  `.cb-sender-name`.
- **`share_with_sub_agents` is gone** from a tool's `definition`; the platform refuses
  nothing for it and reads nothing from it. A session gets none of the app's tools: a
  validator an agent needs to check its own work belongs on your MCP server.
- **Reserved tool names:** `send_user_file`, `start_session`, `send_message`,
  `search_session_transcripts` and `read_session`. An app's tool of one of these names is left
  out with a warning, as the Gateway would refuse every message with it. `run_sub_agent` is
  free again.
- **An `@` in the message box opens a menu** of the user's other chats
  ([Naming another chat](#naming-another-chat-the--menu)). Turn it off with
  `config.composer.mentions: false` where your agents cannot read them.
- **67 new labels to translate**, in English until they are. [Labels](#labels) names them,
  marked 6.0, and the tools' own names are `toolNameSendUserFile`, `toolNameStartSession`,
  `toolNameSendMessage`, `toolNameSearchSessionTranscripts` and `toolNameReadSession`. The 35
  of projects are drawn only once those are on.
- **Labels gone:** `activityUsedAgent`, `activityUsedAgents`, `activityAgentWorking` (and
  the 4.1 `activityAgentOne`, `activityAgentOther`), `subAgentName`, `subAgentFailed`,
  `usageSubAgentContext`, `usageLargestPrompt`, `usageOwnContextNote` and
  `usageLastPromptNote`. **Renamed:** `usageSubAgents` is `usageSessions`,
  `usageSubAgentTree` is `usageTurnLimit`, and `usageTreeLimitReached` is
  `usageTurnLimitReached`.
- **Styles gone:** `.cb-step-sub-agent` and every `.cb-sub-agent-*`.

**What a host that reads the data itself must change**

- `MessageStep`: the type `'sub-agent'` is `'session'`, with a `tool-call`'s fields;
  `agentName` and `subSteps` are gone. `MessageProps`: `embedded` and `subAgentRuns` are
  gone, `sessionMessage` and `isFollowedByUser` are new.
- `ConversationJob`: `sub_agent_jobs`, `triggered_by_job_uuid`, `parent_step_uuid` and
  `handoff` are gone, as a step's `child_job_uuid`; `session_messages` is new. New on
  `ConversationSummary` and `ConversationDetail`: `started_by` and `project`, and on the
  second `hidden`.
- `BlockRecord.turn_job_uuid` is gone: `job_uuid` is the turn.
- `ConversationFile.job_uuid` may be `null`: a project's file belongs to no turn, and has
  `project_uuid`, which is new.
- The stream has no `sub_agent_started` and no `terminates_stream`: every `end` and
  `error` ends the turn.
- `usageSummary` in the chat's state: `ownRun`, `subAgents` and `subAgentContext` became
  `ownCredits` and `sessions`.
- `describeApprovalRequest` with labels of your own needs `approvalMessageTo` and
  `approvalMessageToChat` among them. A held message names its chat in
  `PendingApproval.to_session`.

**Added.** The tables of state, actions and events mark theirs *Since 6.0*.

- [Sessions](#sessions-work-done-in-another-chat): `GatewayStreamClient.getSessions`,
  `startSuggestedSession`, `keepConversation` and `cancelJob`; the types `ChatSession`,
  `ChatSessions`, `SessionMessage` and `ConversationLink`; the icon `openSession`.
- [Naming another chat](#naming-another-chat-the--menu): `title` among the filters of
  `getConversations`; the icon `conversation`.
- [Projects](#projects-chats-that-belong-together), off until `config.projects`: beside the
  methods named there, `GatewayStreamClient.moveConversation` and `setProjectId`, and
  `StorageClient.projectFileDownloadUrl`; `project` among the filters of `getConversations`;
  the types `Project`, `ProjectSummary`, `ProjectDraft`, `ProjectListResponse`,
  `ConversationProject` and `ProjectsView`; the icon `projects`.
- [The files of a call](#the-files-of-a-call): the files a tool made, and those the model shows
  with `send_user_file`, are drawn under the call, an image as itself. A host that opened
  `generate_image`'s result itself, with a `preview` or a client tool, no longer needs to.

**Changed on the way**

- The composer's box stays open while a turn runs, so the next message can be written, and
  *Send* waits for the turn's end.
- A turn that another tab or the platform added is drawn without drawing the rest again, and
  a stream leaves out what belongs to another turn of the conversation.
- A file over the 10 MB the storage API takes is refused before it is sent, in the chat's
  language (*25 MB until 6.0*).
- The light theme is readable throughout. With `theme="system"` on a light computer the open
  chat's title, the start screen's badges and its icons had the dark theme's colours, and in
  every light chat a code block, a refused file's message and the labels of a step's details
  were pale. A code block has one frame, not one a line.
- The header's "…" menu opens over the Artifacts view (*under it until 6.0*).
- In a page that indents every `ul`, the rows of the files panel and the Artifacts view line
  up with their heading.

**6.0.1.** A message of files alone has no empty bubble under them any more; an app has nothing
to change. A platform from before 2026-12-29 refuses such a message.

## Migrating from 5.1 (5.2)

Published 2026-12-27. Nothing a 5.1 host does has to change, unless it registers a tool named
`read_file`.

- **Added:** a conversation opened while its last turn runs follows that turn to its end,
  in any tab, browser or device of the same user, and gets the conversation's new title
  with it. A client of your own may do it with `StreamChatClient.followStream`, which is
  optional; `StreamOutcome` has `settled` for it. See [A running turn in another
  tab](#a-running-turn-in-another-tab).
- **Changed:** opening a conversation never runs a host tool from its history, as the tab
  that sent the message may be running it. 5.1 ran the first one it found waiting. The
  questionnaire is still asked, in every tab, for as long as it waits.
- **Changed:** a call that waits on somebody is drawn in progress when a conversation is
  read back, and one held for an approval as its card alone; 5.1 drew both as failed.
- **Added:** the `read_file` row, "Read file · report.pdf pages 2–4", for a run
  that opens a file of the conversation again (platform ADR-025 §6; see
  [Meta-tool steps](#meta-tool-steps)), and its count in the activity line ("read a
  file"). 5.1 drew it as any other tool call.
- **Added:** `refreshIntervalSeconds`, off unless given: a chat left open shows what
  another tab or device sends. See [What another tab changes
  later](#what-another-tab-changes-later).
- **Added:** a turn stopped because its credits ran out says so, with *Continue*, which
  stays disabled until there are credits (asked about again every 30 seconds while the
  chat is in view). A failed or given-up turn read back from the history now says it did
  not finish, and the thread's last one can be continued; before, it looked like a turn
  that had simply said no more. Needs a platform of 2026-12-26 or later for the reason.
  `MessageStep.awaitsCredits` and `MessageProps.isOutOfCredits` carry it for a layout of
  your own.
- **Changed:** the moving mark stays for as long as the turn runs, with a phrase beside it
  that changes every few seconds. See [The working indicator](#the-working-indicator);
  `WorkingIndicator` draws it in a layout of your own.
  Nothing says *Waiting for capacity…* any more: `waitingForCapacity` and
  `waitingForCapacityIn` are deprecated, still accepted and shown nowhere, and the chat
  adds no `notice` step of its own. Translate `workingWords`; without it the phrases are
  English.
- **Reserved:** `read_file` is the platform's own name now, and the Gateway refuses
  a job whose `client_tools` use it. An app's tool of that name is left out with a
  warning: give it another.
- **Labels:** `metaReadingFile`, `metaReadFile`, `metaReadUnnamedFile`,
  `metaFilePage`, `metaFilePages`, `activityFileReads` (plural) and
  `toolNameReadFile`; `creditsStopped`, `creditsStoppedProvider`, `turnNotFinished` and
  `workingWords`.
  `describeMetaTool`, `summarizeActivity` and
  `describeLatestActivity` still take a label object without them, for the
  library's English.

## Migrating from 5.0 (5.1)

Published 2026-12-23. It needs a platform with the invoked skill (its `refactor/mcp-standards` line, 2026-12-17):
an older Gateway ignores `invoked_skill`, and the run still reads the `/name` the
message starts with.

Nothing a 5.0 host does changes. New, all optional:

- **`skills` prop** — the composer's `/` picker, opened by a `/` anywhere in the
  message, the chosen skill in the text as `/name`, and `invoked_skill` on the job (see [Choosing a skill](#choosing-a-skill-the--picker)).
  With it, `useChatState`'s `canPickSkills`, `skills`, `skillsStatus` and
  `canManageSkills`, and `useChatActions().refreshSkills()` / `manageSkills()`.
- **`mcpServers` prop** — the composer's `+` as a menu, with the user's MCP
  servers and their switches (see [MCP servers](#mcp-servers-the--menu)). With it,
  `useChatState`'s `canSwitchMcpServers`, `mcpServers`, `mcpServersStatus` and
  `canManageMcpServers`, and `useChatActions().refreshMcpServers()`,
  `setMcpServerEnabled()` and `manageMcpServers()`.
- **`standingContext` prop** — "Memory & instructions" through the host's own
  backend instead of the Gateway (see [Memory & instructions](#memory--instructions)).
- **`sendMessage(text, files?, options?)`** — `options.invokedSkill`; the
  `message.sent` event carries it as `invokedSkill`. `StreamChatClient.sendMessage`
  takes the same `options` sixth; a client of a host's own may ignore it.
- **`MessageProps.invokedSkill`** — a user's message marks the skill's `/name`.
  `MarkdownContent` takes it as `skill`.
- **Exports:** `ChatSkill`, `SkillsAdapter`, `SkillsStatus`, `SendMessageOptions`,
  `ChatMcpServer`, `McpServersAdapter`, `McpServersStatus`, `SkillPicker`,
  `SkillChip`, and the pure helpers `pickableSkills`, `groupSkills`,
  `filterSkills`, `slashTokenAt`, `insertSlash`, `insertSkill`, `skillMentions`,
  `skillToInvoke`, `skillPrompt` and `invokedSkillOf`.
- **Labels:** `skillPicker`, `mySkills`, `systemSkills`, `manageSkills`,
  `loadingSkills`, `skillsLoadFailed`, `retrySkills`, `noSkills`, `noSkillsMatch`,
  `chosenSkill`, `typeToFilter`, `composerMenu`, `addFiles`, `mcpServers`,
  `searchMcpServers`, `manageMcpServers`, `loadingMcpServers`,
  `mcpServersLoadFailed`, `retryMcpServers`, `noMcpServers`, `noMcpServersMatch`,
  `table`, `tableCopyMarkdown`, `tableMaximizeWidth`, `tableRestoreWidth`.
  **Icons:** `skills`, `addFiles`, `mcpServers`, `submenu`, `openSettings`,
  `maximizeWidth`, `restoreWidth`.
- **"Copy source"** of a rich block says "Copied!" on its menu's button.
- **Fixed:** in a page whose theme styles react-select by `[class*="-menu"]`, a rich
  block's "More actions" had a box around each entry. Its classes say `popup` now.
- **Mixed Arabic and English:** a text's direction is by its words, not its first
  letter (`estimateDirection`, exported; see [Internationalisation](#internationalisation)).
  A list has one direction, its items none of their own, and a table one too.
- **Tables** give each column room by its longest cell — short texts stay on one line,
  sentences get at least a readable one — and scroll sideways, the first column in view,
  once that no longer fits. They can be expanded to the size of the screen, take the
  transcript's whole width and be copied as markdown (see [Tables](#tables-in-an-answer)).
  Until then a column of sentences beside several short ones
  ran a word to a line in a narrow chat.
- **Fixed:** in a left-to-right answer a list had no indent, its markers hanging in
  the margin, and a quote no bar beside it: the right-to-left rules reset both.
- **Until 2026-12-23** a linked 5.1 drew a chosen skill as a chip above the text,
  opened the picker only for a `/` that started the message or from a `/` button
  beside the `+`, and exported
  `typedSkill`, `withoutSkillPrefix` and the label `removeSkill`, which are gone.
- **Fixed:** the activity line counts the platform's `tool_search` as a search
  ("searched 2 times"), not as a tool it ran.

## Migrating from 4.6 (5.0)

Published 2026-12-16.

**For the platform's ADR-024** (its `refactor/mcp-standards` line, 2026-12-10 and
2026-12-11), which removed the host catalogue and the client skills a browser
served. Against it 4.6 sent `host_catalogue`, which is ignored, and no
definitions, so a central-mode run saw none of the app's tools. A platform from
before ADR-024 still needs 4.6.

- **Changed:** every job carries the app's `client_tools`, with or without an
  agent (see [The app's tools and skills](#the-apps-tools-and-skills)).
  `defer_loading` means something again: set it on the tools a turn seldom needs.
- **Removed:** the `skills` prop, `GatewayStreamClient.setSkills` and `getSkills`,
  the `ClientSkillDefinition` type, a definition's `skills` and `loads_with`
  (sent no more if a host still sets them), and the host catalogue:
  `HOST_REQUEST_SLUG`, `isHostRequestSlug`, `answerHostRequest` and their types.
  Register the app's skills on the platform instead.
- **Removed with it:** the parked readers that kept answering host requests for
  a conversation the user had left. Parking a conversation still keeps its turn
  re-openable, and a client tool call made meanwhile waits for the replay, as
  before.
- **Kept, for transcripts from before ADR-024:** the rows of the four old
  meta-tools, and `LEGACY_HOST_REQUEST_SLUG` / `isLegacyHostRequest`, under which
  their host requests are still hidden and never answered.
- **Added:** the `tool_search` row, "Loaded tools · …" for what it found.

## Migrating from 4.5 (4.6)

**Published** 2026-12-14.

**The composer's tools menu is gone** (2026-12-14). It listed the platform's
user-enabled tools through `GET /v1/user/tools/enablable`, which the platform
removed on 2026-12-08 with the last of those tools (the Gateway README,
"Discovering enablable tools (removed)"). 4.5 still asked for the list when the
provider mounted, so every chat logged a 404 for a menu that could only be
empty; 4.6 makes no such request.

- **Removed:** `GatewayStreamClient.listEnablableTools`, the `EnablableTool`
  type, the `ToolToggles` component with `ToolTogglesProps` and
  `hasRunnableTools`, and the `enablableTools` state. A host that read them got
  an empty list since 2026-12-08; drop the reads.
- **Accepted, no effect:** `config.composer.tools`, `Composer`'s
  `toolMenuPlacement`, `labels.tools` and `icons.tools`, so a host passing them
  still builds. A host setting `composer: { tools: false }` only to stop the
  404 can drop it once it is on 4.6.
- **Kept, reworded:** `enabledToolIds` and `setEnabledToolIds` still put
  `enabled_tool_ids` on every job, which the Gateway now reads as the tools a
  central run offers from its first step. Nothing sets them for the user any
  more, and the selection the menu saved in `localStorage`
  (`chatbot-ui:enabled-tools`) is no longer read or written.

## Migrating from 4.1 (4.2)

Published 2026-10-22.

4.2.0 keeps a 4.1 host working (2026-10-18). Its layout is additive: a host in
a left-to-right page sees no change, pixel for pixel, and needs no change — but
for a shut overlay sidebar (below). Its internationalisation keeps every 4.1
label working, given and read, but rewords some English and changes some data
a host may read: see [What a 4.1 host may notice](#what-a-41-host-may-notice).
An answer's flush side is read from the chat's direction, not its own: the
bubble is `dir="auto"`, so in a left-to-right chat an Arabic answer keeps
4.1's padding (flush left) as an English one does.

- **Behaves differently:** leaving fullscreen with the conversation column
  open no longer opens the next presentation with the sidebar drawn over its
  transcript (2026-10-22): the sidebar closes, and the column reopens when
  fullscreen comes back. See [The conversation sidebar](#the-conversation-sidebar).
- **New:** the `--cb-brand-*` custom properties (2026-10-22) — set
  `--cb-brand-primary` on `:root` and the accent, its hover and gradient, its
  tints and the focus ring all follow. A chat with no brand looks as in 4.1.
  A 4.1 host that redefined `--cb-accent-primary` with `!important` keeps
  working, but its hover, gradient and tints stay blue: move it to
  `--cb-brand-primary`. See [Your brand](#your-brand---cb-brand-).
- **New:** `launcher?: React.ReactNode` on `ChatApp` and `ChatContainer`
  (2026-10-22) — `null` removes the floating button, for a host that opens
  the chat from its own header. See [No floating button](#no-floating-button).
- **New:** `side?: 'end' | 'start'` on `ChatApp`, `ChatContainer` and
  `ChatRoot`, and the `ChatSide` type — see [Side and right-to-left
  pages](#side-and-right-to-left-pages).
- **Looks different in a right-to-left page.** The chat used to sit at the
  right whatever the page's direction, with a drawer, menus and switches laid
  out for left-to-right inside it. It now attaches to the page's end — the
  **left** under `dir="rtl"` — and mirrors its inside. To keep a chat at the
  right of a right-to-left page, pass `side="start"`.
- **Positions are logical properties.** A host stylesheet that moved the chat
  with `right`/`left` (`.cb-mode-floating { right: 80px }`) still works in a
  left-to-right page, but in a right-to-left one it now competes with the
  library's `inset-inline-end` (which is the *left* there) and pins both
  sides. Write `inset-inline-end` / `inset-inline-start` instead; they follow
  the direction as the library's own rules do.
- **New classes:** `cb-side-end` / `cb-side-start` and `cb-dir-ltr` /
  `cb-dir-rtl` on `.cb-chat-container`, `.cb-launcher-btn` and `.cb-root`; and
  the custom properties `--cb-dir-sign` and `--cb-edge-sign` on the first and
  last. An embedded `side="start"` chat has `order: -1`; `side="end"` sets
  no `order`.
- **A shut overlay sidebar is hidden.** `.cb-mode-sidebar.cb-closed` (not
  embedded) is `visibility: hidden` once it has slid out; it slides out as
  before. It was painted off-screen until now, so its shadow showed as a
  faint line at the viewport's edge and its controls stayed in the Tab order.
  A host that reads the shut panel's visibility, or shows something inside it
  with `visibility: visible`, sees the difference.

### Internationalisation (4.2)

- **New:** `config.language` and `config.translations` — see
  [Internationalisation](#internationalisation); `useChatLanguage()`,
  `useChatFormat()`, `createChatFormat`, `resolveLabels`, `missingTranslations`,
  `languageFallbacks`, `formatPlural`, `pluralCategory`, `isPluralLabel`,
  `labelPlaceholders`, `labelledError`, `LABEL_KEYS`, `PLURAL_LABEL_KEYS`,
  `PLURAL_CATEGORIES`, `DEPRECATED_LABEL_ALIASES`, `canonicalLanguage`,
  `describeLabelledError`, `TOOL_NAME_LABELS`, and the types `ChatTranslations`,
  `ChatLabelInputs`, `ChatLabelTexts`, `PluralLabel`, `PluralCategory`,
  `LabelValue`, `LabelKey`, `PluralLabelKey`, `DeprecatedLabels`,
  `DeprecatedLabelInputs`, `DeprecatedLabelKey`, `ChatFormat`, `LabelledError`,
  `ToolNameOptions`, `ToolNamer`, `LocalizedText`, `LocalizeContext`. 109 new
  labels — every English text the components and hooks wrote until then (61),
  then what a review found still English: the platform's 38 tool names, the
  PDF viewer's 4 messages, the footnotes' 2 and the storage API's 4 failures
  (see [Labels](#labels)) — and 14 new names for the counting labels (below).
- **Counting labels are plural labels, and the 4.1 names are deprecated
  aliases** — kept working both ways:
  - **given**, in `labels` or in a translation, each still shows the 4.1 text:
    a pair's `…One` fills the `one` form and its `…Other` the `other`, each
    laid over the forms beneath it — a lone `creditsOther` keeps the English
    `one` ("1 credit", as 4.1's `formatCount` showed it); a name that was not a
    pair is the whole value. In one map the new name wins when both are given;
    in a later configuration layer an old name wins over an earlier layer's
    new one, as any later layer does.
  - **read**, from `useLabels()` or `DEFAULT_LABELS`, each is the 4.1 text
    (`creditsOne` is `credits.one`, `activityRanRepeated` is
    `activityRanToolTimes.other`) — not enumerable, so not in `LABEL_KEYS`,
    `Object.keys` or a spread. `formatCount(n, labels.creditsOne,
    labels.creditsOther)` keeps working. `formatLabel` given a label that
    counts since 4.2 (`uploadingFiles`, `metaRefused`, …) picks the form for
    `values.count`, else `other`. `summarizeActivity` and
    `describeLatestActivity` still take a hand-made 4.1 label object (the old
    pairs, no new names).

  | 4.1 (deprecated) | 4.2 |
  | --- | --- |
  | `creditsOne` / `creditsOther` | `credits` (`one` / `other`) |
  | `stepsOne` / `stepsOther` | `steps` |
  | `turnsOne` / `turnsOther` | `turns` |
  | `creditsLeftOne` / `creditsLeftOther` | `creditsLeft` |
  | `filesItemsOne` / `filesItemsOther` | `filesItems` |
  | `activityThoughtOne` / `activityThoughtOther` | `activityThoughts` |
  | `activitySearchedOne` / `activitySearchedOther` | `activitySearches` |
  | `activityLoadedSkillOne` / `activityLoadedSkillOther` | `activitySkillLoads` |
  | `activityLoadedToolsOne` / `activityLoadedToolsOther` | `activityToolLoads` |
  | `activityRanOne` | `activityRanTool` (a text) |
  | `activityRanRepeated` | `activityRanToolTimes` |
  | `activityRanOther` | `activityRanTools` |

  Plural-capable under their own names: `activityFailed`, `filesSavedCount`,
  `uploadingFiles`, `metaRefused`, `previewTruncated` — a text
  given for one still works as every form.
- **A host that copied every key of `DEFAULT_LABELS` into `labels`** (4.1's
  suggestion, with English for what its catalogue lacked) now passes English as
  overrides, and an override wins in every language: pass `translations` and
  `language` instead, and leave `labels` for a deliberate rewording. Such a
  loop also no longer reads a catalogue's `…One` / `…Other` entries (they are
  not keys any more): rename them, or keep them — they work as aliases in
  `translations` too.
- **Types.** `config.labels` is `Partial<ChatLabelInputs>` (was
  `Partial<ChatLabels>`; a counting key accepts a text or plural forms, and the
  deprecated names are accepted). In `ChatLabels` — what `useLabels()` returns —
  a counting key is a `PluralLabel`: read it with `formatPlural`, not as a
  string — or as 4.1 did, by its deprecated names (above). `ActivityLabels`
  names the new keys and still accepts the 4.1 ones; `MetaToolLabels` names the
  new keys; `summarizeActivity`, `describeLatestActivity` and `describeMetaTool`
  take an optional `language` last. `formatTokens(count, language?, labels?)`;
  `describeApprovalRequest(…, labels?)`; `describeStreamError(error, labels?,
  language?)`; `useStreamChat` takes `getLabels` / `getLanguage`, and
  `useConversations` a third argument `{ getLabels, getLanguage }`.
  `AuthenticatedImage`'s `alt` defaults to the label `imageAlt`; the provider's
  `userName` to `defaultUserName`.
- **An empty label falls through** to the next source, where 4.1 showed nothing.
- **English that reads differently:** "Uploading 1 file…" / "Uploading 3
  files…" (was "Uploading 3 file(s)…"); counts are written as numbers of the
  locale ("1,250 credits" where the usage card wrote "1250 credits"); the image
  placeholder says "Loading…" (was "Loading..."); a tool row with neither a name
  nor a slug says "Tool" (was "Command"); a failure the client describes for a
  developer shows its label (`Gateway unreachable: TypeError: …` →
  "Gateway unreachable"), and an attachment the storage API refused says "Failed
  to load attachment (500)" rather than the fetch's message.
- **Data:** an unnamed sub-agent's step has no `agentName` (was `'Sub-agent'`)
  and its run's `agentName` is `null`; a tool step with neither a name nor a
  slug has no `toolName` (was `'Tool'`). The renderers show the labels.
- `formatCount` is deprecated (English's one/other rule in every language):
  use `formatPlural`. `STOPPED_NOTICE`, `STALE_TURN_NOTICE` and `CONTINUE_PROMPT`
  are the labels' English; the chat writes the labels in force.
- **In the DOM:** `lang` on `.cb-chat-container`, the launcher, `.cb-root`, the
  attachment viewer's and a block's expanded overlay when `language` is set;
  `dir="auto"` on the texts listed in [Internationalisation](#internationalisation),
  and the class `cb-bidi` (`text-align: match-parent`) on those in the chat's
  chrome.

#### What a 4.1 host may notice

- **Tool names.** A platform tool the host has not named shows its label —
  "Web search" — where the platform's `tool_name` ("Web Search") showed
  before; a slug no label names still shows the platform's name. The name is
  worked out when drawn, so a host's `displayName` now applies to a reloaded
  conversation too (it did not: the stored name won).
- **`MessageStep.toolName`** is the platform's name as sent, or absent — no
  longer the name shown. An approval step has no `confirmLabel` (the card shows
  the tool's name), and approval, check-in, error and notice steps carry
  `localized…` functions beside their text (see [Switching at
  runtime](#internationalisation)).
- **`resolveToolDisplayName(slug, tools, options)`** takes `{ labels, rawName,
  fallback }` third (a fallback text is still accepted). `DEFAULT_TOOL_NAMES`
  is the labels' English, and the chat no longer reads it: a host that added
  names to it names its tools with `displayName`, or translates the labels.
  `summarizeActivity` and `describeLatestActivity` without a namer name tools
  as the chat does (they showed the stored name); a namer is called
  `(slug, rawName?)`.
- **`describeApprovalRequest(…, labels?, toolName?)`** fills `{tool}` with the
  tool's name; the chat passes the name shown (was the slug).
- **Errors.** `StorageRequestError` carries `labelKey` / `labelValues` (the
  `storage…` labels; `saveFileFailed`); `StreamClient`'s network and read
  failures are labelled (`errorGatewayUnreachable`, `errorStreamLost`), and
  their `message` reads "Request failed: …" / "Stream read failed: …".
- **The PDF viewer** refuses a password-protected PDF with
  `pdfPasswordProtected`; react-pdf asked for a password with an English
  `window.prompt`.
- **An answer's footnotes** heading has the class `cb-visually-hidden` (the
  chat's own, hidden by its stylesheet) instead of `sr-only`, and is worded by
  `footnotes`.
- **The sidebar's date groups** are keyed `today` / `yesterday` / `week` /
  `older`, not by their words.

## Migrating from 4.0 (4.1)

4.1.0 is additive (2026-10-14): nothing a 4.0 host passes changes meaning.

- **New:** rich blocks (`config.markdown`, `MarkdownContent`, the `Block*` types
  and the fence helpers) — see [Rich blocks](#rich-blocks-charts-tables-and-cards-in-an-answer);
  conversation files and artifacts (`header.files`, `sidebar.artifacts`,
  `ConversationFilesPanel`, `ArtifactsPanel`, `StorageClient`, `useStorageClient`,
  the actions `openFiles`, `closeFiles`, `openArtifacts`, `closeArtifacts`,
  `saveFile`, `saveArtifact`, `deleteArtifact`, the event `chat.files.changed`,
  the state `storageClient`, `isFilesPanelOpen`, `isArtifactsPanelOpen`,
  `filesRevision`) — see [Conversation files and artifacts](#conversation-files-and-artifacts);
  `MessageProps.jobUuid`, set on every reloaded message and on a live answer from
  its first frame.
- **Labels and icons:** new keys only (listed under [Labels](#labels) and
  [Icons](#icons)); a host that maps every key from its catalogue picks them up,
  in English until translated.
- **Looks different:** an answer is as wide as its row (it was 80%); the
  attachment viewer has a download button in its toolbar for every type and shows
  a CSV as a table; with `storageApiUrl` and `accessToken` the header has a files
  button and the sidebar an "Artifacts" entry — `header.files: false` and
  `sidebar.artifacts: false` remove them.
- **Moved:** the attachment viewer's rules from `MessageBubble.css` to
  `AttachmentViewer.css` (same class names); `Attachment` is still exported.
- `sidebar.items` now sit after the Artifacts entry rather than straight after
  "New chat".

**Review fixes before release (2026-10-14).** Still 4.1.0 and still additive;
what changed against the first cut, for a host that built on it:

- A fence named after an inherited member (` ```constructor `, ` ```toString `,
  ` ```__proto__ `) no longer crashes the transcript: renderers are looked up as
  the map's own entries (`rendererFor`), the resolved map has no prototype, a
  renderer without a renderable `component` is dropped with a warning, and a
  component React cannot render is caught by the block's own boundary.
- A block in a **running sub-agent** waits for its fence to close (skeleton)
  and is drawn once, told `streaming: true` until the turn — not only the
  sub-agent — ends. It used to receive every prefix of the spec, remounting per token.
- `width` is the body's content box from the first measurement on (it started
  24px too wide).
- A CRLF answer's block has the same `source` and `blockKey` as `extractBlocks`
  gives.
- `saveFile` sends `spec` the way the storage API keeps it (see the `spec` row
  above) instead of losing the whole save to a 422.
- A user's own message no longer draws blocks; its "Copy" is its text.
- Thumbnails load lazily and a few at a time; the provider's blob cache is
  bounded; the Artifacts panel keeps loaded pages when it reads again, and a
  "Load more" under way then is neither lost nor shown twice; and
  `listArtifacts` keeps `limit`, `offset` and `q` within the storage API's limits.
- The files and artifacts panels keep Tab inside, as their `aria-modal` says,
  and close on Escape only from inside the chat — not from the host's page
  around it (Artifacts has since become a view without a trap — below). A host that pressed Escape in its own page with a panel open no
  longer closes the panel. The expanded block's Tab trap no longer pulls focus
  out of a popup a renderer portals from it.
- `saveFile` / `saveArtifact` try a 404 `JOB_NOT_FOUND` again for 3 s: a Save
  pressed before the platform wrote the turn's row used to fail outright.

**Artifacts in place, and close buttons last (2026-10-14).** Still 4.1.0. From
using it in a host: "Artifacts" opened a modal over the chat, an artifact a
lightbox over that, and an expanded block's close button sat between Save and
"More actions". Now:

- **"Artifacts" is a view in the chat column, in place of the transcript and
  the composer** — no scrim, no dialog, no focus trap; a labelled region. The
  chat stays mounted behind it, hidden (a draft survives). An artifact opens in
  full in the same column, with "Back to artifacts"; the list keeps its search,
  filter, pages and scroll. See [Conversation files and artifacts](#conversation-files-and-artifacts).
- `newChat()`, `selectConversation(id)` and `setComposerText(text)` close the
  view — from the header or a host's button as well as the sidebar.
- `ArtifactsPanel` fills the element it is rendered in instead of covering its
  nearest positioned ancestor. `ChatContainer` hosts need nothing; a host with
  its own layout renders it where the view belongs — see
  [Your own layout](#your-own-layout). `openArtifacts`, `closeArtifacts` and
  `isArtifactsPanelOpen` keep their names and meaning (open = showing).
- `ChatContainer` wraps the transcript and the footer in
  `.cb-chat-stage > .cb-chat-view` (a grid cell the view shares). A host style
  that selected them as direct children of `.cb-chat-content` should drop the
  `>`; descendant selectors are unaffected.
- **Close buttons last:** the expanded block's header is now title, `toolbar`
  actions, "More actions", Close (Expand, unexpanded, keeps its place before
  the menu). The files panel, the views' headers and the attachment viewer
  already ended with theirs, and are tested to.
- Inside the library the attachment viewer is split into the loading, the
  drawing and the lightbox, so an opened artifact draws its file as the viewer
  does without the lightbox. `AttachmentViewerModal` is unchanged, and the
  parts are not public API.
- **New:** the label `backToArtifacts` ("Back to artifacts") and the icon
  `back`. While the view shows, no conversation in the sidebar is marked
  active; the "Artifacts" entry is, and the header's files button is hidden.
- **New state:** `artifactsOpenings`, which counts `openArtifacts()` calls:
  choosing "Artifacts" while the view shows takes it back to its list.
- The header's "More options" menu closes on Escape, and only it closes.
- An opened PDF is measured once it has loaded, so it is drawn at the
  column's width; a page wider than its box (in the lightbox) starts at its
  start edge instead of being cut off there.

**Saved and not saved (2026-10-14).** Still 4.1.0. From the user: "the
folder icon in the chat should show all the artifacts in the conversation,
not only the saved ones, but the artifacts tab should differentiate between
saved and not saved". Against the platform's job blocks (ADR-020, amended
2026-10-14). See [Saved and not saved](#saved-and-not-saved).

- **"Conversation files"** lists every block the answers drew beside the
  files, with All · Visuals · Files chips and a Saved / Not saved mark on each
  artifact (the *Artifact* / *Generated* badges are gone; "Generated" is in
  the row's details). A block opens drawn live in the expanded overlay and has
  "Show in chat"; a generated file nobody saved has Save. The panel is still a
  modal dialog.
- **"Artifacts"** lists saved and not-saved entries (`GET artifact-entries`
  instead of `GET artifacts`), with a segmented All · Saved · Not saved
  control above the kind chips, a mark on every row, and a not-saved block
  drawn live in the column. Delete is offered for artifacts only.
- **Changed:** `StorageClient.listConversationFiles` resolves to `{
  conversation_uuid, files, blocks }` (it was the files array);
  `ConversationFile` gains `saved`, `block_key` and `saved_from_uuid`;
  `chat.files.changed` gains `blockKey` and `savedFromUuid`; `extractBlocks`
  reads a fence the answer ended inside without the text's final line break,
  as the renderer draws it (its `blockKey` was different); the English
  `artifactsEmpty` now speaks of everything, not only what was saved; an
  expanded block drawn without `onClose` has no close button.
- **New:** `StorageClient.listArtifactEntries`, `getBlock`,
  `saveGeneratedFile`; `SaveFileOptions.blockKey`; the action
  `saveGeneratedFile`; `GatewayStreamClient.setBlockLanguages` /
  `getBlockLanguages` and its `blockLanguages` config; `ExpandedBlock`,
  `BlockDialog`, `scanBlocks`, `blockLanguagesOf`, `BLOCK_LANGUAGE_PATTERN`,
  `MAX_BLOCK_LANGUAGES`, `ARTIFACT_STATUSES`, `normalizeBlockRecord`,
  `normalizeArtifactEntry`; the types `ArtifactStatus`, `ArtifactEntry`,
  `ArtifactEntryQuery`, `ArtifactEntryPage`, `BlockRecord`, `BlockWithSource`,
  `ConversationContents`, `ScannedBlock`, `ExpandedBlockProps`; the labels and
  icons listed under [Labels](#labels) and [Icons](#icons); `data-block-key` /
  `data-job-uuid` on a drawn block's frame and `data-message-id` on a message
  row; a reloaded answer's `MessageProps.timestamp` (its job's start).
- **A host's renderer** should pass its `blockKey` prop to `saveArtifact`
  and resolve references from `props.conversationId` (a block drawn from
  Artifacts may be of another conversation than the open one).

**The conversation files dialog (2026-10-14).** Still 4.1.0. From the user:
"fix the design of the artifacts modal in the conversation, it should be
better" — it ran the full height of the chat with square edges, an empty
conversation one grey line at its top.

- **"Conversation files"** is a dialog sized to its content, centred and
  rounded (a bottom sheet in a narrow chat), with a subtitle (the
  conversation, the item and saved counts — also its `aria-describedby`), the
  filter as a segmented control with counts, "All" in Visuals and Files
  sections, rows with a kind-tinted tile, a details line led by the kind and a
  relative date, actions on hover or focus, rows' skeletons while loading, and
  an empty state with a heading and a hint. Behaviour is unchanged.
- **Shared with the Artifacts view** (its layout unchanged): the tile tinted
  by kind — a plain file's icon now says image, PDF or spreadsheet — and the
  Saved / Not saved pill (Saved in the accent, Not saved an outline in the
  muted text; it was a green outline and a dashed grey box). A row's title in
  another direction than the page's keeps to the page's start edge, and the
  header title's `match-parent` now has the `-webkit-` spelling Chromium reads.
- **New:** the labels `conversationFilesEmptyTitle`, `conversationFilesEmptyHint`,
  `filesItemsOne`/`Other`, `filesSavedCount`, `itemKind*` (eight); the icons
  `fileImage`, `filePdf`, `fileSpreadsheet`; the tokens `--cb-kind-*`.
  `conversationFilesEmpty` is now the Files filter's empty line.
- **Changed markup:** the filter is `.cb-files-segmented.cb-files-filter` with
  `.cb-files-segment` buttons (a `.cb-files-segment-label` and a
  `.cb-files-segment-count`), not `.cb-files-chip`; "All" renders
  `.cb-files-section` blocks (an `h3.cb-files-section-title` naming its `ul`);
  the empty state is `.cb-files-empty`; a row's tile carries `data-kind`.

**Review fixes to saved and not saved (2026-10-14).** Still 4.1.0.

- **The files panel** draws a block of the turn under way as still streaming
  (`ExpandedBlock` gains `streaming`), reading its answer as it grows: a
  report no longer offers its exports, or Save, over half an answer. It never
  shows another conversation's list after a conversation is picked beside it,
  and a failed read of the new one keeps none. A Save from a row puts focus on
  that row and is said aloud (a polite live region).
- **Artifacts:** a Save from a row follows the saved copy with focus (the list
  lists it as a new entry, at the top) and is said aloud; a Save in an entry
  open in full keeps the file on screen (it no longer downloads it again) with
  focus on the header's first action, and Back brings the saved row into
  view. Delete, armed, is the icon in a red ring in a narrow header, so the
  close button stays in the column. An empty list says "your search" only for
  a search typed (`noArtifactFilterResults` otherwise), and the Not saved
  filter's empty line no longer claims everything is saved. The kind chips are
  named `artifactKindFilter` ("Kind").
- **History:** a reloaded handoff child's answer belongs to the turn that
  handed over (its `MessageProps.jobUuid` is that turn's job), as live — its
  blocks were two rows in the files panel and read Not saved after a save.
- **StorageClient:** `offset` past 1,000,000 (`MAX_ARTIFACT_OFFSET`, new
  export) answers an empty page without a request; a NUL is dropped from `q`.
- **New labels:** `noArtifactFilterResults`, `artifactKindFilter`,
  `fileSavedAnnouncement`; the English `artifactsUnsavedEmpty` changed.
- Two known divergences between the drawn and the extracted key are
  documented ([Saved and not saved](#saved-and-not-saved)).

**Review fixes to the conversation files dialog (2026-10-14).** Still 4.1.0.
Each colour was measured against WCAG 2.x (4.5:1 for small text, 3:1 for
icons, rings and a control's state); `Files.styles.test.ts` now measures them
from the tokens and fails when a rule falls below.

- **Contrast, dark theme.** The filter's track and the empty state's circle
  were `--cb-surface-sunken`, 1.05:1 on the dialog — invisible; both are a
  lift now (1.2:1). The chosen option was the dialog's own colour behind a
  10% hairline; it is `--cb-surface-selected` edged by `--cb-border-selected`
  (3.6:1 on the track; 3.3:1 in the light theme, where the white chip's edge
  was 1.1:1). A count's pill sinks into the track (its 11px count 6.1:1, was
  4.4:1); every count is the secondary text, the tertiary having been 3.0:1.
  The empty state's folder and Not saved's dashed icon are the secondary text
  too (the tertiary was 2.5:1 on their lifted backgrounds).
- **Contrast, light theme.** The chart tile and the header's folder draw
  `--cb-accent-strong` (new): 4.3:1 on their tint, where the plain accent was
  2.7:1.
- **Focus.** The files lists' rings are `--cb-accent-strong`, solid (5.6:1 on
  the dark dialog, 5.1:1 on white, 3.4:1 or more on a hovered row or the
  filter); `--cb-border-focus` is the accent at 50%, about 2:1 — the rest of
  the chat's rings moved off it in the follow-up below.
- **Older browsers.** The rule keeping a busy row's actions shown (`:has()`)
  is its own: in one list with `:hover` and `:focus-within`, a browser without
  `:has()` (Firefox before 121) dropped all three, and the actions stayed
  invisible. The opened artifact's details line (`.cb-artifact-detail-meta-text`)
  has the `-webkit-match-parent` Chromium reads.
- **Right-to-left.** The error box and the filter's options pad by logical
  sides.
- **Motion.** The scrim only fades (it used `cb-fade-in`, which also slides,
  and left a strip of the chat bare as it opened); the dialog alone rises.
- **A narrow chat** (the floating card, a docked panel) keeps each row's date
  and size: the pill is its icon and the details wrap between parts, each
  part with its dot in a `.cb-file-meta-part` (new markup, every list).
- **Dates** count whole units (`formatRelativeDate`): 59.6 minutes is "59
  minutes ago", not "60 minutes ago"; 23.7 hours "23 hours ago"; 6.8 days "6
  days ago", never "7 days ago" a moment before the short date.
- **Label:** `disclaimer` reads "…Verify results." (it read "Very results.").

**Follow-up to the contrast review (2026-10-14).** Still 4.1.0.

- **Focus, everywhere.** New token `--cb-focus-ring` (the strong accent,
  solid): every focus ring in the chat — the composer's focused edge, the
  sidebar, the welcome screen, the launcher, rich blocks and their menu, the
  attachment viewer's inline actions, tool and thinking headers, confirm
  buttons, credit usage, the questionnaire, the tools menu, the drawer's and
  the files lists' search fields — draws in it: 4.5:1 or more on every
  background, where `--cb-border-focus` was 1.7–2.0:1 and the composer's 40%
  accent 1.7:1. `--cb-border-focus` is unchanged and kept for the two states
  that are not focus (a checked questionnaire option, a hovered quick-action
  card). The lightbox keeps its own light ring on its dark panel.
- **Focus without `color-mix()`.** The light theme's `--cb-accent-strong` is a
  `color-mix()`; in a browser without it every ring drawn in the token
  vanished (an unparsable custom property voids `outline` at computed-value
  time). An `@supports not` block gives it a plain `#4a6cb4` there.
- **Editing a message** (`.cb-edit-container`, `.cb-edit-textarea`, Cancel,
  a disabled Send) takes theme tokens in place of dark literals: in the light
  theme the box was grey with white text, and its ring 2.0:1 at most on the
  box and about 1:1 on the focused field. Now 4.1:1 or more on both, on every
  background; the dark look is kept. The contrast test measures it.
- **The Artifacts view's All · Saved · Not saved** takes the files dialog's
  segmented colours, now shared rules: a lifted track and a chosen option
  edged at 3.7:1 (3.3:1 light) — it was the page's colour on a
  `--cb-bg-secondary` track, 1.1:1 and darker than the track in the dark
  theme. The track keeps its pill shape and loses its hairline.
- **Details text.** A row's details (`.cb-file-meta`) and an opened
  artifact's details line (`.cb-artifact-detail-meta`) are the secondary
  text: the tertiary was 3.3:1 on the dark page, 3.0:1 on a hovered row.
- **Files panel:** a block fetched on a click (`getBlock`) opens only if the
  panel is still open on the conversation it was asked for — a conversation
  picked in the inline sidebar meanwhile opened it under the new one, where
  its Save saved against that one. An open block closes when another
  conversation is picked.

## Migrating from 3.x

4.0 removes the agent picker: the server picks the agent (central mode) unless
a screen binds one on its client. 3.1.0 was never published; its changes ship
in 4.0.

| 3.x | 4.0 |
| --- | --- |
| `agents` and `agentsLoading` on `ChatbotProvider` / `ChatApp` | none — the server picks |
| `agentId` (controlled selection) and `onAgentChange` | none — the server picks. A screen that must use one agent: `new GatewayStreamClient({ agentId })` or `client.setAgentId(id)` before the provider first sees the client — see [A fixed agent for one screen](#a-fixed-agent-for-one-screen) |
| `useChatActions().setAgentId(id)` | `client.setAgentId(id)`; it changes the jobs sent after it, not the tools menu |
| `useChatState(s => s.agents)`, `s.agentId`, `s.agentsLoading` | none; `client.getAgentId()` reads the binding |
| `AgentSwitcher`, `AgentSidebar` and their types (`AgentSwitcherProps`, `AgentSidebarProps`, `AgentSidebarItem`) | none — the server picks; a host that still lists agents builds its own from `client.listAgents()` |
| `config.composer.agentSwitcher`, `config.composer.bottomSection` | none: nothing else sat in that strip or slot |
| `labels.agentAuto`, `selectAgent`, `switchAgent` | none |
| The hard-coded "Assistant" over a live reply | `labels.assistantName` (since 6.0 read out by screen readers, and not drawn) |
| `agentsLoading` holding the send button and turning a welcome prompt into composer text | none — nothing to wait for; prompts always send |
| The agent restored from `sessionStorage` (`chatbot-ui.active-session`) | none — not persisted; bind it on each screen's client. A stored value is ignored and removed on the next write |
| Tool switches stored per agent (`chatbot-ui:enabled-tools:<agent>` / `…:__agentless__`) | one key, `chatbot-ui:enabled-tools`; the agentless selection is read once and carried over |
| `.cb-composer-bottom-row`, `.cb-composer-footer-agent`, `.cb-agent-switcher-*`, `.cb-agent-sidebar-*` | removed with the markup |
| Meta-tool steps drawn as "Ran Search tools", "Ran Load skill" | compact rows — see [Meta-tool steps](#meta-tool-steps); new labels `meta*`, new exports `describeMetaTool`, `isMetaTool`, `META_TOOL_SLUGS` |
| Consecutive tool calls folded into "Ran N commands" (`.cb-modern-tool-group`, `.cb-modern-group-*`), thinking and meta-tool steps each on a row of their own | one [activity section](#the-activity-section) per run of thinking, tool calls and sub-agents (`.cb-activity*`); new labels `activity*`, new exports `groupActivity`, `summarizeActivity`, `describeLatestActivity` |
| `showLastOnly` on a tool entry (and its default for `generate_checklist`) | none — every call is shown, each action on its own step; drop the key. A completed call whose result has a top-level `error` is drawn as failed (`settledToolStatus`) |
| Every `definition` sent as `client_tools` with every job | only when the client is bound to an agent. A central-mode job sends `host_catalogue=true` and the browser answers the platform's host requests (gone in 5.0). Needs a platform that supports the host catalogue: an older Gateway ignores the flag, and its central-mode runs would see none of the app's tools |
| A `client_tool_call` for a slug with no `run` acked `{ status: 'previewed' }` | answered `{ error: "No handler for '<slug>' is registered in this application right now." }` |
| A `run` that threw or rejected acked `{ status: 'previewed' }` | answered `{ error: "'<slug>' failed in this application: <message>" }`, with the message cut to 500 characters |
| Leaving a conversation (switching, or "New chat") stopped reading its turn | still nothing is shown, previewed or run there, but a turn sent with `host_catalogue` keeps one extra connection open, at most three in all, to answer its host requests (gone in 5.0) |

`GatewayStreamClient` keeps `agentId`, `setAgentId`, `getAgentId`,
`listAgents()` and `ChatAgent`.

New in 4.0, additive: `hostContext` / `setHostContext` (see [Telling the agent
about the user](#telling-the-agent-about-the-user-host-context));
`share_with_sub_agents` and `skills` on a client tool's `definition`; the
provider's `skills` prop, `ClientSkillDefinition`, `client.setSkills` /
`getSkills`, and for a host with its own client or transcript `HOST_REQUEST_SLUG`,
`isHostRequestSlug`, `answerHostRequest` and their types (`ClientToolSpec`,
`HostRequest`, `HostRequestAnswer`, `HostCatalogueTool`, `HostCatalogueSkill`).
`defer_loading` on a `definition` is deprecated: with the host catalogue every app
tool loads on demand.

Fixed in 4.0:

- **Legacy tool rows.** `MessageBubble`'s `toolInvocation` path handed
  `ToolInvocation` the display name instead of the slug, so a web search there
  never got its results view. It passes the slug now, which is also how a
  meta-tool is recognised.

## Migrating from 2.x

| 2.x | 3.0 |
| --- | --- |
| `useChatbot()` / `useChatbotContext()` (the whole context, re-rendered on every token) | `useChatState(selector)` to read, `useChatActions()` to act |
| `useChatMessages()`, `useChatConversations()`, `useChatComposer()` | `useChatState(s => s.messages)` etc. These hooks re-rendered on every change too. |
| `isOpen`, `onOpen`, `onClose` | `open`, `defaultOpen`, `onOpenChange` |
| `ChatContainer` `isDrawerOpen` / `onDrawerOpenChange` | provider `sidebarOpen` / `defaultSidebarOpen` / `onSidebarOpenChange` |
| `headerActions`, `brand` | `config.header.actions`, `config.header.brand` |
| `show_tool_toggles` | `config.composer.tools` |
| `onManageMemory`, `onViewUsage` | `config.header.menuItems` |
| "Switch view" (cycled to the next mode) | one "Switch view" entry that lists the views in place; `config.header.views` / `allowedViews`; `labels.switchView`, `viewFloating` / `viewSidebar` / `viewFullscreen`, `icons.switchView`, `viewFloating` / `viewSidebar` / `viewFullscreen` |
| `ChatbotUIConfig` | `ChatbotConfig`; the old name is a deprecated alias |
| `contextSelector`, `onContextChange` | removed; nothing read them |
| Built-in welcome prompts, cards and privacy badges | none by default; pass them in `config` |
| `Composer` data props (`onSend`, `tools`, `usage`, …) and `isRunning` | read from the provider; `disabled` and `placeholder` remain |
| `MainChat` / `ConversationSidebar` / `ChatHeader` data props | read from the provider |
| `<div class="cb-chat-container cb-open">` around a standalone widget | `<ChatRoot>` |
| `apiBaseUrl` | `storageApiUrl` |
| `ConversationDrawer` | `ConversationSidebar`; the old name is a deprecated alias |
| `yarn dev` = `vite build --watch` | `vite build --watch --mode watch` (see [Developing against a linked host](#developing-against-a-linked-host)) |

Fixed in 3.0:

- **Re-renders.** Every context consumer used to re-render on every streamed token. The package had no `React.memo`; `MessageBubble` is now memoised. Under React 17, each token was its own synchronous render.
- **Image flicker.** `AuthenticatedImage` and the attachment viewer re-ran their fetch on every token, so images reset to loading while a turn streamed.
- **Delete.** The button removed the row locally even when the Gateway answered 405. The conversation came back on reload.
- **Mic.** The mic button rendered with no handler.
- **Strings.** Every string was hardcoded in English; all of them are labels now.
- **Tall composer.** An empty composer laid out narrow for a moment (mid-move into a fullscreen page) was sized to its wrapped placeholder and stayed several rows tall until the user typed.
- **Welcome scroll.** The transcript's follow-the-stream scrolling also ran on the empty welcome screen, so anything that grew it scrolled the greeting away.
- **Watch builds.** See [Developing against a linked host](#developing-against-a-linked-host).

## Migrating from 1.x

Three props became one. The shapes map mechanically:

| 1.x | 2.0 |
| --- | --- |
| `external_tools={{ slug: { callback: fn } }}` | `tools={{ slug: { run: fn } }}` |
| `external_tools={{ slug: { callback: fn, definition: d } }}` | `tools={{ slug: { run: fn, definition: d } }}` |
| `result_previewers={{ slug: fn }}` | `tools={{ slug: { preview: fn } }}` |
| `tool_actions={{ slug: { show, label, render, placement } }}` | merge those fields into that slug's entry |
| `client.setExternalTools({ slug: { callback: fn } })` | `client.setTools({ slug: { run: fn } })` |
| `client.setResultPreviewers({ slug: fn })` | `client.setTools({ slug: { preview: fn } })` |

A slug that had entries in two props now has one entry holding both halves:

```tsx
// 1.x
external_tools={{ read_page_context: { callback: collectContext } }}
tool_actions={{ read_page_context: { show: false } }}

// 2.0
tools={{ read_page_context: { run: collectContext, show: false } }}
```

Four things that no longer compile, all of which were broken or inert at runtime:

- **A presentation-only entry** (`{ slug: { show: false } }` with no handler
  anywhere). It never rendered anything, because presentation cannot create an
  action.
- **One slug registered as both** a client tool and a result previewer. 1.x
  resolved this by silently preferring the previewer.
- **A server tool registered in `external_tools`.** It never fired.
- **`ToolActionConfig`, `ExternalToolConfig`, `ResultPreviewer`** as type names —
  use `ToolPresentation`, `ClientToolConfig`, `ServerToolConfig`, or `ToolConfig`
  for the union.

Also renamed, for hosts driving `MessageBubble` or `useStreamChat` directly:
`onToolCall` / `onToolPreview` / `toolActions` are one `tools` prop there too.

### Fixed in 2.0

- `ask_user_questions` now appears in the composer's tool menu. It was registered
  as a handler but left out of the list the menu filters against, so a
  `user_enabled_client_side` questionnaire was hidden even though the UI could run
  it.
- `placement: 'turn-end'` now means what it says. The preview used to auto-open
  mid-turn regardless, because placement only ever governed the button; pair it
  with `autoRun: false`.
- A slug in two registries no longer resolves by silent precedence — it cannot
  happen.

## Other props

`ChatbotProviderProps`, `AppProps` and `ChatbotConfig` are documented in TSDoc on
[`src/context/ChatbotContext.tsx`](src/context/ChatbotContext.tsx),
[`src/components/App/App.tsx`](src/components/App/App.tsx) and
[`src/common/chatbotConfig.ts`](src/common/chatbotConfig.ts). See also
[`LOCAL_NETWORK_ACCESS.md`](LOCAL_NETWORK_ACCESS.md) for reaching a loopback or
private-network gateway from Chromium 142+, and
`services/tool-workers/app/tools/frontend_bridge/README.md` in the platform repo
for the seven kinds of tool and which of them need an entry here.
