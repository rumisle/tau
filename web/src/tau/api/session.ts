// The connections to tau's servers (this origin's first, and those added: docs/web.md "Several servers") and what
// Web A's state is built from: their chat lists by version and a replica per opened chat (tau-client), turned into
// `apiUpdate`s as GramJS's update handler sends them.
import { TauClient } from 'tau-client/connection';
import { DialogList } from 'tau-client/dialogs';
import type { OutgoingMessage, PendingCreate, SendMode, Upload } from 'tau-client/outbox';
import { Outbox, UploadError } from 'tau-client/outbox';
import type { Dialog, Entry, JsonObject } from 'tau-client/protocol';
import { ConversationReplica } from 'tau-client/replica';
import { addCallback } from '../../lib/teact/teactn';
import { getActions, getGlobal } from '../../global';

import type {
  ApiAttachment, ApiChatFolder, ApiChatMember, ApiMessage, ApiUpdate,
} from '../../api/types';
import type { GlobalState } from '../../global/types';
import type { AccountsState } from './accounts';
import type { MessageContext } from './builders';
import type { QueuedMessage } from './queue';
import type { ServerConfig } from './servers';
import type { UsageReport } from './usageReport';
import { MAIN_THREAD_ID } from '../../api/types';

import { ALL_FOLDER_ID, ARCHIVED_FOLDER_ID } from '../../config';
import { selectCurrentMessageList } from '../../global/selectors';
import { selectThreadReadState } from '../../global/selectors/threads';
import { isLocalMessageId } from '../../util/keys/messageKey';
import {
  probe, readToken, saveToken, serverOrigin, socketProtocols, socketUrlOf,
} from '../auth';
import { whenLinkTokenStored } from '../boot';
import { draftsOf } from '../db/drafts';
import {
  cachedNewest, mergeConversation, readConversation, readDialogs, readServerId, resetCache, saveConversation,
  saveDialogs,
} from '../db/entries';
import { openOutboxState } from '../db/outbox';
import { deleteOutboxFile, readOutboxFile, saveOutboxFile } from '../db/outboxFiles';
import { isLooking, notifyAnswer } from '../notifications';
import { frontierOf } from '../reading';
import { STRINGS } from '../strings';
import { AnswerWatch } from './answers';
import { keptUploadsOf, readUserContent } from './attachments';
import {
  buildAssistantParts, buildAssistantRichMessage, buildChat, buildChatId, buildCompactionNote, buildDraftChat,
  buildDraftUser, buildMe, buildMessage, buildReadState, buildRows, buildSummaryMessage, buildThreadInfo, buildTitle,
  buildUser, colorMembers, compactionNotes, DRAFT_CHAT_ID, entryIdOf, lastRowIdOf, ME_ID, messageIdOf, runSpeedOf,
} from './builders';
import { buildParagraph } from './markdown';
import { compactionError, modelErrorReason } from './modelErrors';
import { buildOutgoingRows, outgoingRowCount, prepareUploads } from './outgoing';
import { buildQueue, isInQueue } from './queue';
import { localId as localIdOf, mappedSocket, readServers, slotOf, writeServers } from './servers';
import { countSocket } from './usage';
import { mergeReports } from './usageReport';

// An opened chat's newest entries, and each older page as the chat scrolls up to it (docs/chat-open.md)
const PAGE = 100;
const OLDER_PAGE = 200;
// What is kept on disk is written this long after it last changed
const SAVE_DELAY_MS = 1000;
// Web A drops a typing status a few seconds after it came, as Telegram's clients send theirs again every few seconds
const TYPING_REFRESH_MS = 4000;
const RECONNECT_MS = [500, 1000, 2000, 5000];
// Web A's local message IDs: a fraction above the chat's last message
const LOCAL_ID_STEP = 1e-6;
// Messages an opened chat refreshes in Web A's state, newest first: as many as a chat shows
const REFRESHED_ON_OPEN = 50;
// When drafts an answer replaced are looked for again in Web A's state
const DRAFT_SWEEP_MS = 300;
const WAIT_REFRESH_MS = 5000;
// A chat on screen tells the server what was read at most this often (docs/protocol.md conversation.read)
const READ_INTERVAL_MS = 2000;

export type AuthStatus = 'connecting' | 'needsToken' | 'wrongToken' | 'unreachable' | 'ready';

type Opened = {
  replica: ConversationReplica;
  ready: Promise<void>;
  isLoaded: boolean;
  // The newest entry Web A has as a message: one after it is new, one before it an older page's
  shownThrough: number;
  // An older page on its way
  loadingOlder?: Promise<void>;
  // The newest entry laid out in the list when the seen frontier was last measured: what came after is not yet judged
  // unseen
  judgedThrough?: number;
  saveTimer?: number;
  // Its docs are current: subscribed on this connection
  isSynced: boolean;
  // Entries already turned into messages or folded into one (a tool result into its call)
  seen: Set<number>;
  // Tool results by call ID, and the entry each call is in
  results: Map<string, any>;
  callEntries: Map<string, number>;
  draftId?: string;
  // While the τ waits: its draft, and the timer that sends it again before Web A's draft expiry. The answer then
  // streams in the same draft: `streamsIn` maps its generation's draft ID to the τ's
  waitingDraftId?: string;
  // The chat's last message when the τ's draft was made: Web A numbers a draft after it, so the τ is made again under
  // whatever came after
  waitingAfter?: number;
  waitingCount?: number;
  streamsIn?: { id: string; draftId: string };
  waitTimer?: number;
  // Entries hidden as the rows on screen have it: versions not shown, and an edit on its way (refreshVersions); user
  // messages marked edited
  hiddenIds?: Set<number>;
  editedIds?: Set<number>;
  // When its run began (its first input's time) and the compaction now running, for the title's time
  runSince?: number;
  compactingSince?: number;
  // The compaction failure last seen (`pi.live.compactionFailure`): one that comes in a live commit says so once, as a
  // toast; one a subscribe's snapshot brings (an open, a reconnect, a reload) stays quiet
  seenFailure?: number;
  isSubscribing?: boolean;
  // The notes of compactions that ended unused, by the entry they follow, as last shown
  notes: Map<number, string>;
  // Model errors the server may still ask past: not shown until the run ends on one
  pendingErrors?: Set<number>;
  // Generations answered so far, in the draft's ID: the next generation of a run streams as a draft of its own
  answered: number;
};

export type ServerStatus = 'connecting' | 'ready' | 'refused' | 'unreachable';

/** A server and what this app keeps of it: its connection, its chat list, its outbox */
type ServerLink = {
  slot: number;
  origin: string;
  token?: string;
  client?: TauClient;
  dialogs: DialogList;
  // The database this browser's cache of the server is for (db/entries.ts)
  serverId?: string;
  saveDialogsTimer?: number;
  // The next try while it waits out a backoff
  retryTimer?: number;
  outbox: Outbox;
  status: ServerStatus;
  attempt: number;
  isRemoved?: boolean;
  // Its chat list's first sync after a connect: the baseline of answers (api/answers.ts)
  isSyncing?: boolean;
  // Its logins to model providers (docs/accounts.md), as the server last said; whether it is too old to have them
  accounts?: AccountsState;
  hasNoAccounts?: boolean;
};

let onUpdate: (update: ApiUpdate) => void = () => undefined;
const links = new Map<number, ServerLink>();
const answers = new AnswerWatch();
// The first server, this origin's, was ready once: Web A has its state, and takes changes as updates
let wasConnected = false;
let typingTimer: number | undefined;
let authStatus: AuthStatus = 'connecting';
const authListeners = new Set<(status: AuthStatus) => void>();
const serverListeners = new Set<() => void>();
const accountsListeners = new Set<() => void>();

/** Every server's chat list as one, by global conversation IDs (src/tau/api/servers.ts) */
export const dialogs = {
  dialogs: {
    get: (id: number) => links.get(slotOf(id))?.dialogs.dialogs.get(id),
    values: () => [...links.values()].flatMap((link) => [...link.dialogs.dialogs.values()]),
  },
  /** Newest first: by the last entry's time, as entry IDs are each server's own */
  ordered: () => dialogs.dialogs.values()
    .sort((a, b) => (b.last?.timestamp ?? 0) - (a.last?.timestamp ?? 0) || (b.last?.id ?? 0) - (a.last?.id ?? 0)),
};
const opened = new Map<number, Opened>();
// Reads sent for chats on screen in the last two seconds, with the newest entry to read once they pass
const reading = new Map<number, { at: number }>();
// Entries a chat not open has shown as its Dialog's summary, by conversation: replaced or removed once it opens
const summarized = new Map<number, Set<number>>();
// The call that started each subagent, by the subagent's conversation
const subagentCalls = new Map<number, { parentId: number; callId: string }>();
// Messages on their way as Web A has them: their local message and the state it shows, by request ID
const shown = new Map<string, { chatId: string; localIds: number[]; state: string }>();
// Object URLs of the bytes of the outbox's photos and files, by upload key, while a message has them
const blobUrls = new Map<string, string>();
const changeListeners = new Set<(conversationId?: number) => void>();

export async function start(callback: (update: ApiUpdate) => void) {
  onUpdate = callback;
  await whenLinkTokenStored();
  const others = await readServers();
  await addLink({ slot: 0, origin: serverOrigin() });
  for (const config of others) await addLink(config);
  startFromCache();
  for (const config of others) void connect(links.get(config.slot)!);
  await connect(links.get(0)!);
}

/**
 * The chat list this browser kept of this origin's server: Web A starts with it at once, connecting meanwhile, as
 * Telegram starts with what it has (docs/chat-open.md). A refused token still brings the connect screen.
 */
function startFromCache() {
  const first = links.get(0)!;
  if (!first.serverId || first.dialogs.dialogs.size === 0) return;
  wasConnected = true;
  send({ '@type': 'updateApiReady' });
  authorize();
  send({ '@type': 'updateCurrentUser', currentUser: buildMe(), currentUserFullInfo: {} });
  send({ '@type': 'updateConnectionState', connectionState: 'connectionStateConnecting' });
}

// Web A's auth state is ready: its main screen shows
let isAuthorized = false;

function authorize() {
  if (isAuthorized) return;
  isAuthorized = true;
  send({ '@type': 'updateAuthorizationState', authorizationState: 'authorizationStateReady' });
}

/** A server's link: its token, its outbox as the last page left it, its chat list */
async function addLink(config: ServerConfig) {
  const { state, persist } = await openOutboxState(config.origin);
  // The bytes of what a reload left unsent, for its bubbles
  for (const upload of state.items.flatMap((item) => item.uploads ?? [])) {
    const blob = await readOutboxFile(upload.key);
    if (blob) blobUrls.set(upload.key, URL.createObjectURL(blob));
  }
  const serverId = await readServerId(config.origin);
  const cached = serverId ? await readDialogs(config.origin, config.slot) : undefined;
  const link: ServerLink = {
    slot: config.slot,
    origin: config.origin,
    token: await readToken(config.origin),
    dialogs: cached ? DialogList.restore(cached.dialogs, cached.version) : new DialogList(),
    serverId,
    status: 'connecting',
    attempt: 0,
    outbox: undefined as unknown as Outbox,
  };
  link.outbox = new Outbox({
    state,
    persist,
    upload: (upload) => uploadFile(link, upload),
    events: {
      removed: (_item, keys) => dropUploads(keys),
      changed: (conversationId) => {
        if (conversationId !== undefined) refreshOutgoing(conversationId);
        else refreshDraft();
        emitChange(conversationId);
      },
      created: onCreated,
      placed: onPlaced,
      restored: restoreToField,
    },
  });
  link.dialogs.onChange((changed) => {
    scheduleDialogsSave(link);
    schedulePreload();
    for (const dialog of changed) applyDialog(dialog);
    for (const answer of answers.changed(changed, Boolean(link.isSyncing))) {
      notifyAnswer(answer, buildChatId(answer.conversationId));
    }
  });
  links.set(config.slot, link);
  return link;
}

// MARK: Preloading

// As Telegram's ChatHistoryPreloadManager keeps the top of its list (docs/chat-open.md "Preloading the top of the
// list"): the first chats' caches brought up to their newest entry in the background, one at a time, so a chat with
// new messages opens with them
const PRELOADED_CHATS = 30;
const PRELOAD_PAGE = 100;
const PRELOAD_DELAY_MS = 1000;
// What each chat's cache was brought up to this run
const preloadedThrough = new Map<number, number>();
let preloadTimer: number | undefined;
let isPreloading = false;
let preloadAgain = false;

/** A second after the list arrives or changes, at most once a second while it keeps changing */
function schedulePreload() {
  if (preloadTimer !== undefined) return;
  preloadTimer = window.setTimeout(() => {
    preloadTimer = undefined;
    void preload();
  }, PRELOAD_DELAY_MS);
}

/** The top of the list (pinned first; not archived ones, subagents' or working ones) */
function preloadedChats() {
  const listed = dialogs.ordered().filter((dialog) => isListed(dialog) && !dialog.archived && !dialog.busy);
  const pinned = listed.filter((dialog) => dialog.pinned).sort((a, b) => b.pinned! - a.pinned!);
  return [...pinned, ...listed.filter((dialog) => !dialog.pinned)].slice(0, PRELOADED_CHATS);
}

async function preload() {
  if (isPreloading) {
    preloadAgain = true;
    return;
  }
  isPreloading = true;
  try {
    for (const dialog of preloadedChats()) {
      const id = dialog.conversation.id;
      const newest = dialog.last?.id;
      // Opened: its subscription brings everything
      if (newest === undefined || opened.has(id) || (preloadedThrough.get(id) ?? 0) >= newest) continue;
      const link = linkOf(id);
      if (!link?.client || !link.serverId) continue;
      const cached = await cachedNewest(link.origin, id);
      if (cached === undefined || cached < newest) {
        // Without `before`, so without subscribing; with `after`, more missing than a page is a gap (`hasOlder`)
        const result = await link.client.request<{ entries: Entry[]; hasOlder: boolean }>('conversation.history', {
          conversationId: id, ...(cached === undefined ? {} : { after: cached }), limit: PRELOAD_PAGE,
        }).catch(() => undefined);
        if (!result) continue;
        if (opened.has(id)) continue;
        const replacing = cached === undefined || result.hasOlder;
        const hasOlder = cached === undefined ? result.hasOlder : true;
        await mergeConversation(link.origin, id, result.entries, replacing, hasOlder);
      }
      preloadedThrough.set(id, newest);
    }
  } finally {
    isPreloading = false;
    if (preloadAgain) {
      preloadAgain = false;
      schedulePreload();
    }
  }
}

/** A server's chat list on disk, with its version, a moment after it last changed */
function scheduleDialogsSave(link: ServerLink) {
  window.clearTimeout(link.saveDialogsTimer);
  link.saveDialogsTimer = window.setTimeout(() => {
    if (!link.serverId || link.isRemoved) return;
    void saveDialogs(link.origin, [...link.dialogs.dialogs.values()], link.dialogs.version);
  }, SAVE_DELAY_MS);
}

function linkOf(conversationId: number) {
  return links.get(slotOf(conversationId));
}

/** The outbox of a conversation's server */
function outboxOf(conversationId: number) {
  return linkOf(conversationId)!.outbox;
}

/** A message on its way, on whichever server's outbox has it */
function findOutgoing(requestId: string) {
  for (const link of links.values()) {
    const item = link.outbox.item(requestId);
    if (item) return { outbox: link.outbox, item };
  }
  return undefined;
}

/** The connect screen's token: kept when the server takes it */
export async function submitToken(given: string) {
  const result = await probe(serverOrigin(), given);
  if (result !== 'ok') {
    setAuthStatus(result === 'token' ? 'wrongToken' : 'unreachable');
    return false;
  }
  const link = links.get(0)!;
  link.token = given;
  await saveToken(serverOrigin(), given);
  await connect(link);
  return true;
}

export function getAuthStatus() {
  return authStatus;
}

export function onAuthStatus(listener: (status: AuthStatus) => void) {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

function setAuthStatus(status: AuthStatus) {
  authStatus = status;
  for (const listener of authListeners) listener(status);
  if (status === 'needsToken' || status === 'wrongToken') {
    // Web A's auth screen, where tau's connect screen is (src/tau/components/Connect.tsx)
    isAuthorized = false;
    send({ '@type': 'updateAuthorizationState', authorizationState: 'authorizationStateWaitPhoneNumber' });
  }
}

async function connect(link: ServerLink) {
  if (link.isRemoved) return;
  const isFirst = link.slot === 0;
  const result = await probe(link.origin, link.token);
  if (result !== 'ok') {
    if (result === 'token') {
      setStatus(link, 'refused');
      if (isFirst) setAuthStatus(link.token ? 'wrongToken' : 'needsToken');
    } else {
      scheduleReconnect(link, 'unreachable');
    }
    return;
  }
  let client: TauClient;
  try {
    const socket = new WebSocket(socketUrlOf(link.origin), socketProtocols(link.token));
    countSocket(socket, link.origin);
    client = await TauClient.open(mappedSocket(socket, link.slot));
  } catch {
    scheduleReconnect(link, 'unreachable');
    return;
  }
  if (link.isRemoved) {
    void client.close();
    return;
  }
  const serverId = String(client.hello?.serverId);
  if (link.serverId !== serverId) {
    // Another database: what was kept is of other conversations, by the same IDs. Kept for the new one from now on;
    // a page that showed the old one starts again.
    await resetCache(link.origin, serverId);
    if (link.serverId !== undefined && wasConnected) {
      window.location.reload();
      return;
    }
    link.serverId = serverId;
    link.dialogs.dialogs.clear();
    link.dialogs.version = undefined;
  }
  link.client = client;
  link.attempt = 0;
  client.on((push) => {
    if (push.event === 'submission') link.outbox.apply(push.record as JsonObject);
    if (push.event === 'accounts') setAccounts(link, push.state as AccountsState);
  });
  void subscribeAccounts(link, client);
  void client.closed.then(() => disconnected(link, client));
  link.isSyncing = true;
  try {
    await link.dialogs.sync(client);
  } finally {
    link.isSyncing = false;
  }
  reportPresence(link);
  // After the chat list's subscribe, which brings every conversation's submission pushes
  link.outbox.connected(client, String(client.hello?.serverId));
  // Back after a dropped socket: its open chats subscribe again from their newest entry
  for (const each of opened.values()) {
    if (slotOf(each.replica.id) === link.slot && each.isLoaded) void syncReplica(each);
  }
  setStatus(link, 'ready');
  if (isFirst) {
    if (!wasConnected) {
      wasConnected = true;
      send({ '@type': 'updateApiReady' });
      authorize();
      send({ '@type': 'updateCurrentUser', currentUser: buildMe(), currentUserFullInfo: {} });
    }
    authorize();
    setAuthStatus('ready');
    // Web A syncs (`loadAllChats`, then `fetchChats`) once connected and authorized
    send({ '@type': 'updateConnectionState', connectionState: 'connectionStateReady' });
  } else if (wasConnected) {
    // Another server's chats, into the list Web A has already
    for (const dialog of link.dialogs.dialogs.values()) applyDialog(dialog);
  }
  refreshTyping();
}

/**
 * Whether the user looks at this page, to each server (`client.presence`, docs/notifications.md "Pushes"): it pushes
 * an answer to the phone only while no client is in the foreground
 */
function reportPresence(link: ServerLink) {
  link.client?.request('client.presence', { active: isLooking(), computer: true }).catch(() => undefined);
}

let wasLooking: boolean | undefined;
function onLookChange() {
  const looking = isLooking();
  if (looking === wasLooking) return;
  wasLooking = looking;
  for (const link of links.values()) reportPresence(link);
}
for (const event of ['focus', 'blur']) window.addEventListener(event, onLookChange);
document.addEventListener('visibilitychange', onLookChange);

/** A server's socket closed, or was given up for dead: its chats wait for the next one */
function disconnected(link: ServerLink, client: TauClient) {
  if (link.client !== client) return;
  link.outbox.disconnected();
  for (const each of opened.values()) {
    if (slotOf(each.replica.id) === link.slot) each.isSynced = false;
  }
  link.client = undefined;
  if (link.isRemoved) return;
  if (link.slot === 0) send({ '@type': 'updateConnectionState', connectionState: 'connectionStateConnecting' });
  scheduleReconnect(link, 'connecting');
}

function scheduleReconnect(link: ServerLink, status: AuthStatus & ServerStatus) {
  setStatus(link, status);
  if (link.slot === 0 && !wasConnected) setAuthStatus(status);
  const delay = RECONNECT_MS[Math.min(link.attempt++, RECONNECT_MS.length - 1)];
  window.clearTimeout(link.retryTimer);
  link.retryTimer = window.setTimeout(() => {
    link.retryTimer = undefined;
    void connect(link);
  }, delay);
}

// Back after this long away, a socket is replaced at once: a laptop that slept, a network that changed, have left it
// dead without a word. After less, it answers within the wait or is replaced (docs/network.md "Waking").
const WAKE_REPLACE_MS = 40_000;
const WAKE_PING_MS = 3000;
let hiddenAt: number | undefined;

/** The page shows again, or the browser is back online: each server's socket checked, a backoff's wait cut short */
function wake(awayMs: number) {
  for (const link of links.values()) {
    if (link.isRemoved) continue;
    const { client } = link;
    if (!client) {
      // Waiting out a backoff: tried now
      if (link.retryTimer === undefined) continue;
      window.clearTimeout(link.retryTimer);
      link.retryTimer = undefined;
      link.attempt = 0;
      void connect(link);
      continue;
    }
    if (awayMs >= WAKE_REPLACE_MS) {
      replaceSocket(link, client);
      continue;
    }
    const timeout = new Promise<'dead'>((done) => {
      window.setTimeout(() => done('dead'), WAKE_PING_MS);
    });
    void Promise.race([client.request('client.presence', { active: isLooking(), computer: true }).catch(() => 'dead'), timeout])
      .then((result) => {
        if (result === 'dead') replaceSocket(link, client);
      });
  }
}

function replaceSocket(link: ServerLink, client: TauClient) {
  if (link.client !== client) return;
  link.attempt = 0;
  disconnected(link, client);
  void client.close();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    hiddenAt = Date.now();
    return;
  }
  const away = hiddenAt === undefined ? 0 : Date.now() - hiddenAt;
  hiddenAt = undefined;
  wake(away);
});
window.addEventListener('online', () => wake(Infinity));

function setStatus(link: ServerLink, status: ServerStatus) {
  link.status = status;
  for (const listener of serverListeners) listener();
}

function applyDialog(dialog: Dialog) {
  const id = dialog.conversation.id;
  emitChange(id);
  refreshTyping();
  refreshPins();
  if (dialog.conversation.owner) refreshSubagentCard(id);
  if (!wasConnected) return;
  if (!isListed(dialog)) {
    const chatId = buildChatId(id);
    // Out of Web A's lists: hidden (here or on another device), or a subagent's, as iOS's list leaves them out, whatever
    // put it there (Web A adds a chat to its list on a message of it, or on its Dialog before the owner was known)
    if (isInWebAList(chatId)) send({ '@type': 'updateChatLeave', id: chatId });
    // A subagent's conversation open in Web A: kept up to date, not listed (and joined again after the leave above)
    if (dialog.conversation.owner && getGlobal().chats.byId[chatId]) sendUnlisted(dialog);
    return;
  }
  sendDialog(dialog);
}

/**
 * A Dialog as Telegram's server sends a dialog (GramJS's `requestChatUpdate`): its peer, the chat, its thread's info and
 * read state, and its last message. A chat not open learns of new entries this way only, which skips some: the summary
 * is the chat's last message until it opens, not a message in its history (`newMessage` would make the history Web A
 * has of it look whole, with the entries between missing).
 */
/**
 * The Channels folder (docs/channels.md): a tab of every channel, by Web A's own Groups type, as a channel is a group to
 * it; there once the first channel is
 */
export const CHANNELS_FOLDER: ApiChatFolder = {
  id: 2,
  title: { text: STRINGS.ChannelsFolder },
  groups: true,
  excludeArchived: true,
  includedChatIds: [],
  excludedChatIds: [],
};
let hasChannelsFolder = false;

/** The Channels folder is in Web A's list (`fetchChatFolders` gave it) */
export function noteChannelsFolder() {
  hasChannelsFolder = true;
}

function showChannelsFolder() {
  if (hasChannelsFolder) return;
  hasChannelsFolder = true;
  send({ '@type': 'updateChatFolder', id: CHANNELS_FOLDER.id, folder: CHANNELS_FOLDER });
}

/** Colors a channel's members (`colorMembers`), and sends those colored now again, so their avatars and names take it */
function colorChannelMembers(dialog: Dialog) {
  for (const id of colorMembers(dialog)) {
    const member = dialogs.dialogs.get(id);
    if (member) send({ '@type': 'updateUser', id: buildChatId(id), user: buildUser(member) });
  }
}

function sendDialog(given: Dialog) {
  const id = given.conversation.id;
  // A rename shows at once and stands until the server's Dialog has it
  const renamed = titleOverrides.get(id);
  if (renamed !== undefined && given.title === renamed) titleOverrides.delete(id);
  const dialog = renamed !== undefined && given.title !== renamed ? { ...given, title: renamed } : given;
  const chatId = buildChatId(id);
  // Archived or back: Web A moves a chat between its lists on this, not on the chat's folder (read before it changes)
  const known = getGlobal().chats.byId[chatId];
  // Archived or back, or shown again after Hide: into the list it belongs in
  const isMoved = known !== undefined && ((known.folderId === ARCHIVED_FOLDER_ID) !== Boolean(dialog.archived)
    || !isInWebAList(chatId));
  send({ '@type': 'updateUser', id: chatId, user: buildUser(dialog) });
  if (dialog.channel !== undefined) {
    colorChannelMembers(dialog);
    showChannelsFolder();
  }
  send({ '@type': 'updateThreadInfo', threadInfo: buildThreadInfo(dialog) });
  send({
    '@type': 'updateChat', id: chatId, chat: buildChat(dialog), readState: readStateOf(dialog),
  });
  // Web A takes a chat's read state from this, not from `updateChat`: unread counts, and the checks of what the
  // agent has read (everything in the transcript)
  send({
    '@type': 'updateThreadReadState', chatId, threadId: MAIN_THREAD_ID, readState: readStateOf(dialog),
  });
  if (isMoved) {
    send({
      '@type': 'updateChatListType', id: chatId, folderId: dialog.archived ? ARCHIVED_FOLDER_ID : ALL_FOLDER_ID,
    });
  }
  if (!opened.has(id) && dialog.last) {
    send({ '@type': 'updateChatLastMessage', id: chatId, lastMessage: summaryOf(dialog)! });
  }
}

/**
 * A chat's last message for the chat list: its entry's message once the chat is open, else the Dialog's summary,
 * which the entry's message replaces when it opens (Web A keeps a message it has over the history's)
 */
export function chatListMessage(dialog: Dialog): ApiMessage | undefined {
  const each = opened.get(dialog.conversation.id);
  if (!each) return summaryOf(dialog);
  // Opening: its last message comes once it is loaded
  if (!each.isLoaded) return undefined;
  for (const entry of each.replica.ordered().reverse()) {
    const message = buildRows(entry, contextOf(each)).at(-1);
    if (message) return message;
  }
  return undefined;
}

/** The chat list's last messages, as updates: Web A stores them under messages it may have already, not over them */
export function sendChatListMessages(messages: ApiMessage[]) {
  for (const message of messages) send({ '@type': 'updateChatLastMessage', id: message.chatId, lastMessage: message });
}

// Web A's sync, once its first batch of chats is in, drops the messages it had (`resetMessages`, for a Telegram cache
// gone stale), the chat list's last messages that came with that batch among them: they go again once it is synced
let wasWebASynced = false;
addCallback((global: GlobalState) => {
  if (!global.isSynced) {
    wasWebASynced = false;
    return;
  }
  if (wasWebASynced) return;
  wasWebASynced = true;
  const missing = dialogs.ordered().filter(isListed).map(chatListMessage)
    .filter((message) => message && !global.messages.byChatId[message.chatId]?.byId[message.id]);
  sendChatListMessages(missing as ApiMessage[]);
});

function summaryOf(dialog: Dialog) {
  const message = buildSummaryMessage(dialog);
  if (!message) return undefined;
  const id = dialog.conversation.id;
  if (!summarized.has(id)) summarized.set(id, new Set());
  summarized.get(id)!.add(dialog.last!.id);
  return message;
}

/** Web A asks for a chat it knows only from an update: what the server has of it now */
export function requestDialog(chatId: string) {
  const dialog = dialogs.dialogs.get(Number(chatId));
  if (dialog && isListed(dialog)) sendDialog(dialog);
}

export function isListed(dialog: Dialog) {
  return !dialog.hidden && !dialog.conversation.owner;
}

/** A conversation's replica, subscribed and loaded whole on first use */
function open(conversationId: number) {
  let each = opened.get(conversationId);
  if (each) return each;
  const replica = new ConversationReplica(conversationId);
  each = {
    replica,
    ready: Promise.resolve(),
    isLoaded: false,
    shownThrough: 0,
    isSynced: false,
    seen: new Set(),
    results: new Map(),
    callEntries: new Map(),
    notes: new Map(),
    answered: 0,
  };
  const current = each;
  opened.set(conversationId, each);
  replica.onChange(() => applyReplica(current));
  each.ready = load(current);
  return each;
}

/** Subscribes a replica on the current connection; the outbox learns what became of the messages it has */
async function syncReplica(each: Opened) {
  const { replica } = each;
  const link = linkOf(replica.id)!;
  const { client, outbox } = link;
  if (!client) return;
  each.isSubscribing = true;
  try {
    await replica.sync(client, { limit: PAGE });
  } finally {
    each.isSubscribing = false;
  }
  each.isSynced = true;
  dropBeforeGap(each);
  const unsettled = new Set<number>();
  for (const record of replica.submissions.values()) {
    if (record.status === 'queued' || record.status === 'placed') unsettled.add(record.id as number);
    outbox.apply(record);
  }
  outbox.refreshSettled(replica.id, unsettled);
}

/**
 * Opens a chat with what this browser has of it, without the network (docs/chat-open.md): its cached entries are its
 * messages at once, and the subscribe brings what came after them. With nothing cached, the subscribe's newest page.
 */
async function load(each: Opened) {
  const { replica } = each;
  const link = linkOf(replica.id)!;
  const cached = await readConversation(link.origin, replica.id);
  if (cached?.entries.length && replica.entries.size === 0) {
    for (const entry of cached.entries) replica.entries.set(entry.id, entry);
    replica.hasOlder = cached.hasOlder;
    applyReplica(each);
  }
  if (replica.entries.size === 0) await seedFork(each);
  if (replica.entries.size > 0) {
    show(each);
    // Now if connected; else once it is, as every opened chat
    if (link.client) void syncReplica(each);
    return;
  }
  // A server not connected yet: its chats load once it is
  while (!link.client) await new Promise((resolve) => window.setTimeout(resolve, RECONNECT_MS[0]));
  await syncReplica(each);
  show(each);
}

/**
 * A fork with nothing kept starts from what this browser has of the conversation it was made from (docs/network.md):
 * the entries up to its point are the same ones, by the same IDs, so its subscribe brings only what comes after them
 */
async function seedFork(each: Opened) {
  const { replica } = each;
  const parent = (dialogs.dialogs.get(replica.id)?.conversation as { parent?: { conversationId: number; at: number } })
    ?.parent;
  if (!parent) return;
  const loaded = opened.get(parent.conversationId)?.replica;
  const source = loaded?.entries.size ? { entries: loaded.ordered(), hasOlder: loaded.hasOlder }
    : await readConversation(linkOf(replica.id)!.origin, parent.conversationId);
  const inherited = source?.entries.filter((entry) => entry.id <= parent.at) ?? [];
  if (!inherited.length || replica.entries.size) return;
  for (const entry of inherited) replica.entries.set(entry.id, entry);
  replica.hasOlder = source!.hasOlder;
  applyReplica(each);
}

/**
 * More missing than a subscribe brings (its `gap`): what was kept from before goes, here and in Web A, rather than show
 * a transcript with a hole in it; older pages come as the chat scrolls up to them (iOS's subscribe does the same)
 */
function dropBeforeGap(each: Opened) {
  const { replica } = each;
  const gap = replica.holes.at(-1);
  replica.holes.length = 0;
  if (!gap) return;
  const chatId = buildChatId(replica.id);
  const removed: number[] = [];
  for (const entry of replica.ordered()) {
    if (entry.id > gap.after) break;
    if (each.isLoaded) removed.push(...buildRows(entry, contextOf(each)).map((message) => message.id));
    replica.entries.delete(entry.id);
    each.seen.delete(entry.id);
  }
  replica.hasOlder = true;
  if (removed.length) send({ '@type': 'deleteMessages', ids: removed, chatId });
  scheduleSave(each);
}

/** An older page, once at a time: Web A scrolled up to the oldest entry here */
function loadOlder(each: Opened) {
  const { client } = linkOf(each.replica.id)!;
  if (!client || !each.replica.hasOlder) return Promise.resolve();
  each.loadingOlder ??= each.replica.loadOlder(client, OLDER_PAGE)
    .catch(() => undefined)
    .finally(() => {
      each.loadingOlder = undefined;
    });
  return each.loadingOlder;
}

/** A chat's newest entries on disk a moment after they last changed */
function scheduleSave(each: Opened) {
  window.clearTimeout(each.saveTimer);
  each.saveTimer = window.setTimeout(() => {
    const link = linkOf(each.replica.id);
    if (!link?.serverId) return;
    void saveConversation(link.origin, each.replica.id, each.replica.ordered(), each.replica.hasOlder);
  }, SAVE_DELAY_MS);
}

/** Its entries are Web A's messages from now on: what Web A kept of the chat is brought up to date */
function show(each: Opened) {
  const { replica } = each;
  each.isLoaded = true;
  each.shownThrough = replica.maxId;
  // What the rows are built with from now on; a change of it shows in refreshVersions
  const marks = versionMarks(each);
  each.hiddenIds = marks.hidden;
  each.editedIds = marks.edited;
  // Web A keeps a message it has over the history's: what stood for entries as the Dialog's summary, and what its own
  // cache kept from an earlier visit (a tool card before its result), is replaced by the entry's message, or removed
  // when the entry has none (a tool's result, which shows in its call's card). The newest page covers what the cache
  // keeps.
  const chatId = buildChatId(replica.id);
  const stale = new Set(summarized.get(replica.id));
  const lastId = dialogs.dialogs.get(replica.id)?.last?.id;
  if (lastId !== undefined) stale.add(lastId);
  for (const entry of replica.ordered().slice(-REFRESHED_ON_OPEN)) stale.add(entry.id);
  summarized.delete(replica.id);
  const removed: number[] = [];
  let last: ApiMessage | undefined;
  for (const id of [...stale].sort((a, b) => a - b)) {
    const entry = replica.entries.get(id);
    const rows = entry ? buildRows(entry, contextOf(each)) : [];
    for (const message of rows) {
      if (message.tau?.parts[0]?.type !== 'note') last = message;
      send({
        '@type': 'updateMessage', chatId, id: message.id, message, isFull: true,
      });
    }
    if (rows.length === 0) removed.push(messageIdOf(id));
  }
  if (removed.length > 0) send({ '@type': 'deleteMessages', ids: removed, chatId });
  if (last) send({ '@type': 'updateChatLastMessage', id: chatId, lastMessage: last });
}

function applyReplica(each: Opened) {
  const fresh = each.replica.ordered().filter((entry) => !each.seen.has(entry.id));
  for (const entry of fresh) index(each, entry);
  // An edit or a switch the commit brings: rows shown go or come back
  refreshVersions(each, new Set(fresh.map((entry) => entry.id)));
  // Before they show: a message on its way becomes its entry in one step, not a duplicate first
  const users = fresh.filter((entry) => entry.kind === 'pi.user').map((entry) => {
    const content = (entry.model as any[])[0]?.content;
    const { text, photos, documents } = readUserContent(content, entry.conversationId, entry.id, 0);
    return { id: entry.id, text, files: photos.length + documents.length };
  });
  if (users.length > 0) linkOf(each.replica.id)?.outbox.matchPlacements(each.replica.id, users);
  if (each.isLoaded) {
    // New ones; an older page's are Web A's to ask for (fetchHistory)
    for (const entry of fresh) {
      if (entry.id <= each.shownThrough) continue;
      emitEntry(each, entry);
    }
    each.shownThrough = Math.max(each.shownThrough, each.replica.maxId);
  }
  if (fresh.length) scheduleSave(each);
  updateNotes(each, fresh);
  if (fresh.some((entry) => entry.kind === 'pi.assistant')) endDraft(each);
  for (const entry of fresh) {
    if (entry.kind === 'pi.assistant' && (entry.model as any[])?.[0]?.stopReason === 'error') {
      (each.pendingErrors ??= new Set()).add(entry.id);
    }
  }
  flushErrors(each);
  updateDraft(each);
  updateTimes(each);
  emitChange(each.replica.id);
}

/** Compaction notes that came or changed, on entries already shown (a fresh entry brings its own) */
function updateNotes(each: Opened, fresh: Entry[]) {
  const notes = compactionNotes((each.replica.docs['tau.compactions'] as { items?: any[] } | undefined)?.items);
  const freshIds = new Set(fresh.map((entry) => entry.id));
  const chatId = buildChatId(each.replica.id);
  for (const [entryId, text] of notes) {
    const was = each.notes.get(entryId);
    if (was === text) continue;
    const entry = each.replica.entries.get(entryId);
    if (!each.isLoaded || !entry || freshIds.has(entryId)) continue;
    const message = buildCompactionNote(entry, text);
    send(was === undefined
      ? { '@type': 'newMessage', chatId, id: message.id, message }
      : { '@type': 'updateMessage', chatId, id: message.id, message, isFull: true });
    // Web A counts a new message unread; a note is not one, so the chat's read state goes again
    const dialog = dialogs.dialogs.get(each.replica.id);
    if (dialog) {
      send({
        '@type': 'updateThreadReadState', chatId, threadId: MAIN_THREAD_ID, readState: readStateOf(dialog),
      });
    }
  }
  each.notes = notes;
}

/** When its run and its compaction began, as the title counts them: told to the title when either changes */
function updateTimes(each: Opened) {
  const live = each.replica.docs['pi.live'] as Record<string, any> | undefined;
  const first = live?.run ? each.replica.entries.get(live.run.first) : undefined;
  const runSince = live?.run
    ? (first?.model as any[] | undefined)?.[0]?.timestamp ?? each.runSince ?? Date.now() : undefined;
  const compactingSince = compactionOf(each)?.since;
  const failure = live?.compactionFailure as { taskId: number; error?: string } | undefined;
  if (each.isSubscribing) {
    each.seenFailure = failure?.taskId;
  } else if (failure && failure.taskId !== each.seenFailure) {
    each.seenFailure = failure.taskId;
    const error = compactionError(failure.error ?? '');
    getActions().showNotification({ message: `${STRINGS.CompactionFailed} ${error}`.trim() });
  }
  if (runSince === each.runSince && compactingSince === each.compactingSince) return;
  each.runSince = runSince;
  each.compactingSince = compactingSince;
  refreshTyping();
}

const firstSeen = new Map<number, number>();

/** When the compaction running in a chat began, if one runs */
export function compactionSince(chatId: string) {
  const each = opened.get(Number(chatId));
  return each && compactionOf(each)?.since;
}

/**
 * The compaction running in a chat, from the server's records (`tau.compactions`, docs/compaction.md) or, without
 * them, from durable's live status, timed from when this page first saw it
 */
function compactionOf(each: Opened): { taskId: number; since: number } | undefined {
  const records = (each.replica.docs['tau.compactions'] as { items?: any[] } | undefined)?.items;
  const running = records?.find((record) => record.state === 'running');
  if (running) return { taskId: running.taskId, since: running.startedAt };
  const live = each.replica.docs['pi.live'] as Record<string, any> | undefined;
  const status = live?.compactions?.[0];
  if (!status || records?.some((record) => record.taskId === status.taskId)) return undefined;
  if (!firstSeen.has(status.taskId)) firstSeen.set(status.taskId, Date.now());
  return { taskId: status.taskId, since: firstSeen.get(status.taskId)! };
}

function index(each: Opened, entry: Entry) {
  each.seen.add(entry.id);
  const message = (entry.model as any[] | undefined)?.[0];
  if (entry.kind === 'pi.assistant') {
    for (const part of message.content) {
      if (part.type === 'toolCall') each.callEntries.set(part.id, entry.id);
    }
  } else if (entry.kind === 'pi.tool-result') {
    // With its entry, where its images are; a command its call left running (server/src/bash.ts) runs on
    const running = ((entry.data as any)?.diagnostics ?? []).some((diagnostic: any) => diagnostic.code === 'running');
    each.results.set(message.toolCallId, {
      ...message, entry: { id: entry.id, conversationId: entry.conversationId }, ...(running ? { running } : {}),
    });
    const childId = message.details?.conversationId;
    if (message.toolName === 'subagent' && childId !== undefined) {
      subagentCalls.set(childId, { parentId: each.replica.id, callId: message.toolCallId });
    }
  } else if (entry.kind === 'tau.command-state'
    || (entry.kind === 'tau.command' && (entry.data as any)?.state !== 'running')) {
    // A command its call left running, as it changes: in the call's card at once; its report the agent read is a
    // line, and its end, for a transcript from before the state entries
    const data = entry.data as { callId: string };
    const result = each.results.get(data.callId);
    if (result) each.results.set(data.callId, { ...result, command: data });
  } else if (entry.kind === 'tau.subagent') {
    // A subagent a script started: its entry is its card, as a call's is
    const data = entry.data as { callId: string; conversationId?: number };
    each.callEntries.set(data.callId, entry.id);
    if (data.conversationId !== undefined) {
      subagentCalls.set(data.conversationId, { parentId: each.replica.id, callId: data.callId });
    }
  }
}

function emitEntry(each: Opened, entry: Entry) {
  const chatId = buildChatId(entry.conversationId);
  if (entry.kind === 'tau.command-state') {
    // A command's state changes its call's card, and has no row of its own
    const call = each.replica.entries.get(each.callEntries.get((entry.data as { callId: string }).callId)!);
    const byId = getGlobal().messages.byChatId[chatId]?.byId;
    for (const message of call ? buildRows(call, contextOf(each)) : []) {
      if (byId?.[message.id]) {
        send({
          '@type': 'updateMessage', chatId, id: message.id, message, isFull: true,
        });
      }
    }
    return;
  }
  if (entry.kind === 'pi.tool-result') {
    // The result shows in its call's message, which changes (and is new when only the result shows it: a failed
    // send_file's card)
    const call = each.replica.entries.get(each.callEntries.get((entry.model as any[])[0].toolCallId)!);
    const byId = getGlobal().messages.byChatId[chatId]?.byId;
    for (const message of call ? buildRows(call, contextOf(each)) : []) {
      if (byId?.[message.id]) {
        send({
          '@type': 'updateMessage', chatId, id: message.id, message, isFull: true,
        });
      } else {
        send({
          '@type': 'newMessage', chatId, id: message.id, message,
        });
      }
    }
    // What the result has of its own: the files send_file sent
    const rows = buildRows(entry, contextOf(each));
    for (const message of rows) {
      send({
        '@type': 'newMessage', chatId, id: message.id, message,
      });
    }
    if (rows.length) send({ '@type': 'updateChatLastMessage', id: chatId, lastMessage: rows.at(-1)! });
    return;
  }
  const rows = buildRows(entry, contextOf(each));
  if (!rows.length) return;
  const outbox = linkOf(entry.conversationId)?.outbox;
  const sent = entry.kind === 'pi.user' ? outbox?.placedAs(entry.conversationId, entry.id) : undefined;
  const local = sent && shown.get(sent.requestId);
  if (sent) {
    shown.delete(sent.requestId);
    outbox!.settle(sent.requestId);
  }
  const localIds = local?.localIds ?? [];
  rows.forEach((message, row) => {
    if (row < localIds.length) {
      // The bubble that was on its way is the entry now: Telegram's send succeeded (its handler keeps what the local
      // message had, the clock too, unless the entry's message says otherwise)
      send({
        '@type': 'updateMessageSendSucceeded',
        chatId,
        localId: localIds[row],
        message: { ...message, sendingState: undefined },
      });
    } else {
      send({
        '@type': 'newMessage', chatId, id: message.id, message,
      });
    }
  });
  if (localIds.length > rows.length) send({ '@type': 'deleteMessages', ids: localIds.slice(rows.length), chatId });
  // The entry's own message, not a compaction's note after it
  const lastRow = rows.findLast((row) => row.tau?.parts[0]?.type !== 'note') ?? rows.at(-1)!;
  // At once, not after Web A's 350 ms for an open chat: a typing draft is numbered after the chat's last message
  send({ '@type': 'updateChatLastMessage', id: chatId, lastMessage: lastRow });
}

/**
 * A generation's entry came: its draft is gone. Web A's `newMessage` for the entry removes the thread's drafts at once
 * (a Stopped after it would delete the draft again, with an animation, a second after the entry is drawn: the answer
 * twice meanwhile). Without the entry's message (a chat still loading), Stopped removes it. Whatever came between,
 * no draft outlives its answer: a moment later any still in Web A's state goes.
 */
function endDraft(each: Opened) {
  each.answered += 1;
  each.waitingDraftId = undefined;
  each.streamsIn = undefined;
  if (!each.draftId) return;
  const chatId = buildChatId(each.replica.id);
  if (!each.isLoaded) send({ '@type': 'updateChatTypingDraftStopped', chatId, id: each.draftId });
  each.draftId = undefined;
  window.setTimeout(() => {
    if (each.draftId) return;
    const byId = getGlobal().messages.byChatId[chatId]?.byId ?? {};
    const stale = Object.values(byId)
      .filter((message) => message.isTypingDraft && isLocalMessageId(message.id))
      .map((message) => message.id);
    if (stale.length) send({ '@type': 'deleteMessages', ids: stale, chatId });
  }, DRAFT_SWEEP_MS);
}

/**
 * The answer streaming in `pi.live.generation` as Telegram's typing draft (a bot's streamed message), in tau's row:
 * the final entry's `newMessage` takes its place
 */
function updateDraft(each: Opened) {
  const chatId = buildChatId(each.replica.id);
  const live = each.replica.docs['pi.live'] as Record<string, any> | undefined;
  const generation = live?.generation;
  const message = generation?.message;
  const hasContent = message?.content?.some((part: any) => (part.type === 'text' && part.text)
    || (part.type === 'thinking' && part.thinking));
  if (!hasContent && isAgentWaiting(live, each.replica) && !hasBubbleOnItsWay(chatId)) {
    // The τ where the answer will be, in the draft the answer then streams in (iOS's ChatWaitingNode). Always the last
    // row, as iOS's: Web A numbers a draft after the chat's last message when it makes it, so messages that came since
    // (a chat opened while its agent works, its newest entries on their way) get a τ made again after them.
    const last = lastRowOf(each);
    if (each.waitingDraftId && (last?.id ?? 0) > (each.waitingAfter ?? 0)) each.waitingDraftId = undefined;
    if (!each.waitingDraftId) {
      each.waitingCount = (each.waitingCount ?? 0) + 1;
      each.waitingDraftId = `${live?.run?.taskId ?? 0}-waiting-${each.answered}-${each.waitingCount}`;
      each.waitingAfter = last?.id ?? 0;
      // What Web A numbers the draft after: the last row, before the draft (updates apply in order)
      if (last) send({ '@type': 'updateChatLastMessage', id: chatId, lastMessage: last });
    }
    each.draftId = each.waitingDraftId;
    send({
      '@type': 'updateChatTypingDraft',
      chatId,
      id: each.draftId,
      threadId: MAIN_THREAD_ID,
      richMessage: { blocks: [buildParagraph('…')] },
      tau: { role: 'assistant', parts: [{ type: 'waiting', retry: retryOf(each, live) }] },
    });
    keepWaiting(each);
    return;
  }
  if (!hasContent) {
    // The τ goes when it no longer says the agent works on what is shown; an answer's draft, when its generation does
    if (each.draftId && (!generation || each.draftId === each.waitingDraftId)) {
      send({ '@type': 'updateChatTypingDraftStopped', chatId, id: each.draftId });
      each.draftId = undefined;
      each.waitingDraftId = undefined;
    }
    return;
  }
  const id = `${live?.run?.taskId ?? 0}-${generation.attempt ?? 0}-${each.answered}`;
  if (each.waitingDraftId) {
    each.streamsIn = { id, draftId: each.waitingDraftId };
    each.waitingDraftId = undefined;
  }
  each.draftId = each.streamsIn?.id === id ? each.streamsIn.draftId : id;
  send({
    '@type': 'updateChatTypingDraft',
    chatId,
    id: each.draftId,
    threadId: MAIN_THREAD_ID,
    richMessage: buildAssistantRichMessage(message),
    tau: { role: 'assistant', parts: buildAssistantParts(message, contextOf(each)) },
  });
}

/**
 * The agent works and nothing shows it: no answer streams, no call runs (its card has a spinner), and the run's answer
 * is not in yet. The run is the server's, so the τ shows only once the server has the message.
 */
/**
 * A message of the user's on its way in the chat, with its clock: the agent has nothing to work on yet, as iOS has it
 * (its last message delivered). A run starts in the commit before the one with its message, so the τ would show
 * before the message did, for as long as a slow network keeps them apart.
 */
function hasBubbleOnItsWay(chatId: string) {
  for (const local of shown.values()) if (local.chatId === chatId) return true;
  return false;
}

/**
 * The chat's last row as tau shows it, not a compaction's note: from the entries, as Web A applies what it is sent a
 * moment later (a message on its way still has its local ID there when its entry is sent)
 */
function lastRowOf(each: Opened) {
  const context = contextOf(each);
  for (const entry of each.replica.ordered().reverse()) {
    const row = buildRows(entry, context).findLast((message) => message.tau?.parts[0]?.type !== 'note');
    if (row) return row;
  }
  return undefined;
}

function isAgentWaiting(live: Record<string, any> | undefined, replica: ConversationReplica) {
  // A compaction says it works itself
  if (!live?.run || live.compactions?.length) return false;
  // The answer is in: what the run still does after it (a title, a report) is not an answer to wait for; a model
  // error is not one, the server asking again
  const last = replica.entries.get(replica.maxId);
  const stopReason = last?.kind === 'pi.assistant' ? (last.model as any[])?.[0]?.stopReason : undefined;
  if (stopReason && stopReason !== 'toolUse' && stopReason !== 'error') return false;
  const tools: { status?: string }[] = live.tools ?? [];
  return !tools.some((tool) => tool.status !== 'done');
}

/**
 * The server waiting to ask the model again after an error (durable's backoff, `pi.live.generation.retry`), or asking:
 * the attempt that comes, when, and why (iOS's RetryState)
 */
function retryOf(each: Opened, live: Record<string, any> | undefined) {
  const generation = live?.generation;
  if (!generation) return undefined;
  const attempt: number = generation.attempt ?? 1;
  const { retry } = generation;
  if (!retry && attempt <= 1) return undefined;
  const last = each.replica.entries.get(each.replica.maxId);
  const error: string | undefined = retry?.error ?? (last?.model as any[] | undefined)?.[0]?.errorMessage;
  return {
    attempt: retry ? attempt + 1 : attempt,
    at: retry?.at,
    reason: error ? modelErrorReason(error) : 'error',
  };
}

/** Web A drops a typing draft nothing updated for ten seconds: a long wait sends the τ again */
function keepWaiting(each: Opened) {
  window.clearTimeout(each.waitTimer);
  each.waitTimer = window.setTimeout(() => {
    each.waitTimer = undefined;
    if (each.draftId && opened.get(each.replica.id) === each) updateDraft(each);
  }, WAIT_REFRESH_MS);
}

/** An entry that starts a run, as the user's message does: also a subagent's or a command's report (server/src/reports.ts) */
function startsRun(entry: Entry) {
  return entry.kind === 'pi.user' || entry.kind === 'tau.subagent-report' || entry.kind === 'tau.command'
    || entry.kind === 'tau.timer';
}

// MARK: Versions (docs/edits-and-forks.md, server/src/versions.ts)

type Span = [number, number];
type VersionRecord = { message: number; at: number; text: string; spans?: Span[]; answer?: string };
type VersionGroup = { versions: VersionRecord[]; current: number };

/** A chat's edited messages, each with its versions, and the entries of the versions not shown */
function versionsOf(replica: ConversationReplica) {
  const doc = replica.docs['tau.versions'] as { groups?: Record<string, VersionGroup>; hidden?: Span[] } | undefined;
  return { groups: Object.values(doc?.groups ?? {}), hidden: doc?.hidden ?? [] };
}

/** The message of the version a group shows, when it has more than one */
function shownIn(group: VersionGroup) {
  return group.versions.length > 1 ? group.versions[group.current]?.message : undefined;
}

function inSpans(spans: Span[], id: number) {
  let low = 0;
  let high = spans.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const [from, to] = spans[middle];
    if (id < from) high = middle - 1;
    else if (id > to) low = middle + 1;
    else return true;
  }
  return false;
}

/**
 * An edit on its way: the edited message and what follows it go at once, as the server will hide them in the commit
 * that brings the new version (iOS's `editingFrom`)
 */
function editingFrom(each: Opened) {
  let from: number | undefined;
  for (const item of linkOf(each.replica.id)?.outbox.itemsOf(each.replica.id) ?? []) {
    if (item.editOf === undefined) continue;
    const { state } = item;
    const isOnItsWay = state.type === 'pending' || state.type === 'queued'
      || (state.type === 'placed' && each.replica.awaits(state.entryId));
    if (isOnItsWay) from = Math.min(from ?? item.editOf, item.editOf);
  }
  return from;
}

/** Which of a chat's entries are hidden and which user messages say edited, as `contextOf` has them now */
function versionMarks(each: Opened) {
  const context = contextOf(each);
  const hidden = new Set<number>();
  const edited = new Set<number>();
  for (const entry of each.replica.ordered()) {
    if (context.isHidden(entry.id)) hidden.add(entry.id);
    else if (entry.kind === 'pi.user' && context.isEdited(entry.id)) edited.add(entry.id);
  }
  return { hidden, edited };
}

/**
 * The rows on screen follow the versions: an edit or a switch hides a version's rows and brings another's back, and
 * "edited" comes or goes. Entries not yet shown (`fresh`) come as any new one does.
 */
function refreshVersions(each: Opened, fresh = new Set<number>()) {
  if (!each.isLoaded) return;
  const was = { hidden: each.hiddenIds ?? new Set<number>(), edited: each.editedIds ?? new Set<number>() };
  const now = versionMarks(each);
  each.hiddenIds = now.hidden;
  each.editedIds = now.edited;
  const changed = (a: Set<number>, b: Set<number>) => a.size !== b.size || [...a].some((id) => !b.has(id));
  if (!changed(was.hidden, now.hidden) && !changed(was.edited, now.edited)) return;
  const chatId = buildChatId(each.replica.id);
  const context = contextOf(each);
  const everything = { ...context, isHidden: () => false };
  const byId = getGlobal().messages.byChatId[chatId]?.byId ?? {};
  const removed: number[] = [];
  for (const entry of each.replica.ordered()) {
    if (fresh.has(entry.id) || entry.id > each.shownThrough) continue;
    const isHidden = now.hidden.has(entry.id);
    if (isHidden && !was.hidden.has(entry.id)) {
      removed.push(...buildRows(entry, everything).map((message) => message.id).filter((id) => byId[id]));
    } else if (!isHidden && (was.hidden.has(entry.id) || was.edited.has(entry.id) !== now.edited.has(entry.id))) {
      for (const message of buildRows(entry, context)) {
        send(byId[message.id]
          ? { '@type': 'updateMessage', chatId, id: message.id, message, isFull: true }
          : { '@type': 'newMessage', chatId, id: message.id, message });
      }
    }
  }
  if (removed.length) send({ '@type': 'deleteMessages', ids: removed, chatId });
  // The chat's last message is the last one shown
  const last = each.replica.ordered().reverse().flatMap((entry) => buildRows(entry, context))
    .find((message) => message.tau?.parts[0]?.type !== 'note');
  if (last) send({ '@type': 'updateChatLastMessage', id: chatId, lastMessage: last });
}

/**
 * A user message's versions, for its menu (iOS's versionItems): each one's text and the first line of its answer, or
 * its time; the shown one's answer is the transcript's, the last after it
 */
export function versionsOfMessage(chatId: string, messageId: number) {
  const each = opened.get(Number(chatId));
  if (!each) return undefined;
  const entryId = entryIdOf(messageId);
  const group = versionsOf(each.replica).groups.find((candidate) => shownIn(candidate) === entryId);
  if (!group) return undefined;
  const context = contextOf(each);
  const shownAnswer = each.replica.ordered()
    .filter((entry) => entry.id > entryId && entry.kind === 'pi.assistant' && !context.isHidden(entry.id))
    .map((entry) => ((entry.model as any[])[0]?.content ?? [])
      .filter((part: any) => part.type === 'text').map((part: any) => part.text).join('').trim())
    .filter(Boolean).at(-1);
  return group.versions.map((version, position) => {
    const isCurrent = position === group.current;
    const answer = isCurrent ? shownAnswer : version.answer;
    return {
      message: version.message,
      text: version.text || STRINGS.Photo,
      detail: answer?.split('\n')[0]
        ?? new Date(version.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isCurrent,
      // Its last entry, where a copy shows it as it was when it is older than the summary
      end: version.spans?.at(-1)?.[1],
    };
  });
}

/**
 * Shows another version of a message (`conversation.version`). One older than the context's summary can't come back
 * in place: a copy of the chat at its last entry shows it, as iOS opens one, created by its first message.
 */
export async function showVersion(chatId: string, message: number, end: number | undefined) {
  const conversationId = Number(chatId);
  const { client } = linkOf(conversationId) ?? {};
  if (!client) return;
  try {
    await client.request('conversation.version', { conversationId, message });
  } catch (error) {
    if ((error as { code?: string }).code !== 'before_summary' || end === undefined) {
      getActions().showNotification({ message: (error as Error).message });
      return;
    }
    const dialog = dialogs.dialogs.get(conversationId);
    const draft: DraftChat = {
      chatId: String(Number(DRAFT_CHAT_ID) - ++lastForkChat),
      title: dialog ? buildTitle(dialog) : STRINGS.NewChat,
      slot: slotOf(conversationId),
      forkOf: conversationId,
      forkAt: end,
    };
    draftChats.set(draft.chatId, draft);
    showDraftChat(draft);
    window.setTimeout(() => getActions().showNotification({ message: STRINGS.VersionInACopy }), 500);
  }
}

function contextOf(each: Opened): MessageContext {
  const { hidden, groups } = versionsOf(each.replica);
  const from = editingFrom(each);
  return {
    isHidden: (entryId) => (from !== undefined && entryId >= from) || inSpans(hidden, entryId),
    isEdited: (entryId) => groups.some((group) => shownIn(group) === entryId),
    results: each.results,
    runStartAt: (entryId) => {
      let startAt: number | undefined;
      for (const entry of each.replica.ordered()) {
        if (entry.id >= entryId) break;
        if (startsRun(entry)) startAt = (entry.model as any[])[0]?.timestamp;
      }
      return startAt;
    },
    subagentTask: (conversationId) => {
      const call = subagentCalls.get(conversationId);
      const parent = call && opened.get(call.parentId);
      const entry = call && parent?.replica.entries.get(parent.callEntries.get(call.callId)!);
      const toolCall = entry?.kind === 'tau.subagent' ? { arguments: entry.data as any }
        : (entry?.model as any[] | undefined)?.[0]?.content.find((part: any) => part.id === call!.callId);
      return toolCall?.arguments?.message ?? toolCall?.arguments?.task ?? dialogs.dialogs.get(conversationId)?.title;
    },
    isBusy: (conversationId) => Boolean(dialogs.dialogs.get(conversationId)?.busy),
    chatTitle: (conversationId) => dialogs.dialogs.get(conversationId)?.title,
    errorState: (entryId) => errorStateOf(each, entryId),
    compactionNote: (entryId) => compactionNotes(
      (each.replica.docs['tau.compactions'] as { items?: any[] } | undefined)?.items,
    ).get(entryId),
    runSpeed: (entryId) => runSpeedOf(each.replica.ordered(), entryId),
    retriesBefore: (entryId) => {
      let retries = 0;
      for (const entry of each.replica.ordered().reverse()) {
        if (entry.id >= entryId) continue;
        if (startsRun(entry)) break;
        if (entry.kind === 'pi.assistant' && (entry.model as any[])?.[0]?.stopReason === 'error') retries++;
      }
      return retries;
    },
  };
}

/**
 * A model error's fate (iOS's ConversationReplica `pendingError`): asked past when an answer came after it in its run;
 * the run's end when a message of the user's came after it, or the run is over; else pending, the server asking again
 */
function errorStateOf(each: Opened, entryId: number): 'retried' | 'pending' | 'stands' {
  for (const entry of each.replica.ordered()) {
    if (entry.id <= entryId) continue;
    if (entry.kind === 'pi.assistant') return 'retried';
    if (startsRun(entry)) return 'stands';
  }
  const live = each.replica.docs['pi.live'] as Record<string, any> | undefined;
  return live?.run ? 'pending' : 'stands';
}

/** Model errors not shown while the server may ask again: shown once the run ends on one (`errorStateOf`) */
function flushErrors(each: Opened) {
  for (const entryId of each.pendingErrors ?? []) {
    const state = errorStateOf(each, entryId);
    if (state === 'pending') continue;
    each.pendingErrors!.delete(entryId);
    const entry = each.replica.entries.get(entryId);
    if (state !== 'stands' || !entry || !each.isLoaded) continue;
    for (const message of buildRows(entry, contextOf(each))) {
      send({
        '@type': 'newMessage', chatId: message.chatId, id: message.id, message,
      });
    }
  }
}

/** A subagent started or stopped working: the card of the call that started it says so */
function refreshSubagentCard(conversationId: number) {
  const call = subagentCalls.get(conversationId);
  const parent = call && opened.get(call.parentId);
  if (!call || !parent?.isLoaded) return;
  const entry = parent.replica.entries.get(parent.callEntries.get(call.callId)!);
  const message = entry && buildMessage(entry, contextOf(parent));
  if (!message) return;
  send({
    '@type': 'updateMessage', chatId: message.chatId, id: message.id, message, isFull: true,
  });
}

/** Messages of an opened chat, newest first, as `messages.getHistory` pages them; then those on their way */
export async function fetchHistory(
  conversationId: number, offsetId: number | undefined, addOffset: number, limit: number,
) {
  const each = open(conversationId);
  await each.ready;
  for (;;) {
    const messages = each.replica.ordered()
      .flatMap((entry) => buildRows(entry, contextOf(each)))
      .reverse();
    messages.unshift(...outgoingOf(conversationId).reverse());
    let first = offsetId ? messages.findIndex((message) => message.id < offsetId) : 0;
    if (first < 0) first = messages.length;
    first = Math.max(0, first + addOffset);
    // Past the oldest entry here: the page before it, from the server
    const hasMore = each.replica.hasOlder && Boolean(linkOf(conversationId)?.client);
    if (first + limit <= messages.length || !hasMore) {
      return { messages: messages.slice(first, first + limit), count: messages.length };
    }
    const before = each.replica.entries.size;
    await loadOlder(each);
    if (each.replica.entries.size === before && !each.replica.hasOlder) continue;
    if (each.replica.entries.size === before) {
      return { messages: messages.slice(first, first + limit), count: messages.length };
    }
  }
}

/** Telegram's typing dots for chats with a run going, their own or a subagent's at any depth */
function refreshTyping() {
  if (!wasConnected) return;
  window.clearTimeout(typingTimer);
  let isAnyBusy = false;
  for (const dialog of dialogs.dialogs.values()) {
    const chatId = buildChatId(dialog.conversation.id);
    if (!isListed(dialog) && !(dialog.conversation.owner && getGlobal().chats.byId[chatId])) continue;
    const working = workingSubagents(dialog.conversation.id);
    const each = opened.get(dialog.conversation.id);
    const compactingSince = dialog.busy ? undefined : each?.compactingSince;
    const isBusy = dialog.busy || working.length > 0 || compactingSince !== undefined;
    isAnyBusy ||= isBusy;
    send({
      '@type': 'updateChatTypingStatus',
      id: chatId,
      peerId: chatId,
      // `tauRun`: its own run, which Stop ends (src/tau/selectors.ts); `tauText` what the title and the list say,
      // `tauSince` since when, which the title counts
      typingStatus: isBusy ? {
        type: 'typing',
        timestamp: Date.now(),
        tauRun: dialog.busy || undefined,
        tauText: compactingSince !== undefined && !working.length
          ? STRINGS.CompactingStatus : activityOf(dialog, working),
        tauSince: dialog.busy ? each?.runSince : compactingSince,
      } : undefined,
    });
  }
  if (isAnyBusy) typingTimer = window.setTimeout(refreshTyping, TYPING_REFRESH_MS);
}

/** The names of a conversation's subagents that work, at any depth (a background subagent is titled "name: task") */
function workingSubagents(conversationId: number, depth = 0): string[] {
  if (depth > 8) return [];
  return dialogs.dialogs.values()
    .filter((dialog) => dialog.conversation.owner?.conversationId === conversationId)
    .flatMap((dialog) => [
      ...(dialog.busy ? [(dialog.title ?? '').split(':')[0] || STRINGS.Subagent] : []),
      ...workingSubagents(dialog.conversation.id, depth + 1),
    ]);
}

/** A subagent as the chat's Subagents list shows it */
export type SubagentRow = {
  conversationId: number;
  name: string;
  task: string;
  isBusy: boolean;
  // Working: since its latest call (spawn or send); done: how long that work took
  since?: number;
  workedMs?: number;
};

/** A chat's subagents, oldest first (iOS's `subagents(of:)`), with the times of their calls in its transcript */
export function subagentsOf(chatId: string): SubagentRow[] {
  const parentId = Number(chatId);
  const calls = new Map<string, number>();
  for (const entry of opened.get(parentId)?.replica.ordered() ?? []) {
    if (entry.kind !== 'pi.assistant') continue;
    const message = (entry.model as any[])[0];
    for (const part of message?.content ?? []) {
      const { action, name } = part.arguments ?? {};
      if (part.type !== 'toolCall' || part.name !== 'subagent' || !name) continue;
      if (!action || action === 'spawn' || action === 'send') calls.set(String(name), message.timestamp);
    }
  }
  return [...dialogs.dialogs.values()]
    .filter((dialog) => dialog.conversation.owner?.conversationId === parentId)
    // The working ones first, then the most recently active
    .sort((a, b) => Number(b.busy) - Number(a.busy) || (b.last?.timestamp ?? 0) - (a.last?.timestamp ?? 0))
    .map((dialog) => {
      const [name, ...task] = (dialog.title ?? '').split(': ');
      const since = calls.get(name);
      const end = dialog.last?.timestamp;
      return {
        conversationId: dialog.conversation.id,
        name: name || STRINGS.Subagent,
        task: task.join(': '),
        isBusy: dialog.busy,
        since,
        workedMs: !dialog.busy && since !== undefined && end !== undefined && end > since ? end - since : undefined,
      };
    });
}

/**
 * Opens a conversation the chat list does not list, a subagent's, as Web A opens a chat it has: the chat is sent to
 * Web A first, not listed, and its title, read state and work follow it as a listed chat's do
 */
/** Opens a chat; at one of its messages, marked, as a search result opens (a channel's card, docs/channels.md) */
export function openConversation(conversationId: number, entryId?: number) {
  const dialog = dialogs.dialogs.get(conversationId);
  if (!dialog) return;
  const chatId = buildChatId(conversationId);
  if (!isListed(dialog)) sendUnlisted(dialog);
  window.setTimeout(() => {
    if (entryId === undefined) getActions().openChat({ id: chatId });
    else getActions().focusMessage({ chatId, messageId: messageIdOf(entryId) });
  });
}

function sendUnlisted(dialog: Dialog) {
  const chatId = buildChatId(dialog.conversation.id);
  send({ '@type': 'updateUser', id: chatId, user: buildUser(dialog) });
  send({ '@type': 'updateThreadInfo', threadInfo: buildThreadInfo(dialog) });
  send({
    '@type': 'updateChat', id: chatId, chat: { ...buildChat(dialog), isListed: false }, readState: readStateOf(dialog),
  });
  send({
    '@type': 'updateThreadReadState', chatId, threadId: MAIN_THREAD_ID, readState: readStateOf(dialog),
  });
}

/** What a chat's agent does, as iOS's title says it: working; reader working; 2 subagents working */
export function activityOf(dialog: Dialog, working: string[]) {
  if (dialog.busy) return STRINGS.Working;
  if (working.length === 1) return `${working[0]} ${STRINGS.Working}`;
  return working.length ? `${working.length} ${STRINGS.SubagentsWorking}` : undefined;
}

// MARK: Sending

/** The composer's Send: a message to the conversation, steering a run that works (docs/sending.md) */
export async function sendText(chatId: string, text: string, attachments: ApiAttachment[] = []) {
  const uploads = attachments.length ? await keepUploads(attachments) : undefined;
  if (isDraftChat(chatId)) {
    sendToDraft(chatId, text, uploads);
    return;
  }
  const conversationId = Number(chatId);
  const how = nextSend.get(chatId);
  nextSend.delete(chatId);
  if (how === 'stopAndSend') {
    // After the abort in the conversation's order: the run is over, so it goes to the chat, not the queue
    interrupt(conversationId);
    outboxOf(conversationId).enqueue({
      text, conversationId, mode: 'steer', showsInQueue: false, uploads,
    });
    return;
  }
  outboxOf(conversationId).enqueue({
    text,
    conversationId,
    mode: how ?? 'steer',
    showsInQueue: Boolean(dialogs.dialogs.get(conversationId)?.busy),
    uploads,
  });
}

/**
 * Retry on an error the run ended on (iOS's `retryAfterError`): the user's message before it, sent again with its
 * files. It is what happens anyway: the server's own retries are over, and the model never read the failed answer.
 */
export function retryAfterError(chatId: string, messageId: number) {
  const conversationId = Number(chatId);
  const each = opened.get(conversationId);
  const errorId = entryIdOf(messageId);
  const user = each?.replica.ordered().filter((entry) => entry.id < errorId && entry.kind === 'pi.user').at(-1);
  if (!user) return;
  const content = (user.model as any[] | undefined)?.[0]?.content;
  const { text } = readUserContent(content, conversationId, user.id, 0);
  outboxOf(conversationId).enqueue({
    text,
    conversationId,
    mode: 'steer',
    showsInQueue: Boolean(dialogs.dialogs.get(conversationId)?.busy),
    uploads: keptUploadsOf(content),
  });
}

// How the next Send of a chat goes, from Send's menu: Web A's send takes no mode, so it waits here a moment
const nextSend = new Map<string, SendMode | 'stopAndSend'>();
const NEXT_SEND_MS = 1000;

/** Send's menu while the agent works: the field's message as a follow-up, or after stopping the run */
export function sendNextAs(chatId: string, how: SendMode | 'stopAndSend') {
  nextSend.set(chatId, how);
  window.setTimeout(() => {
    if (nextSend.get(chatId) === how) nextSend.delete(chatId);
  }, NEXT_SEND_MS);
}

/** The composer's files, kept beside the outbox before the message is: a reload or a crash still sends them */
async function keepUploads(attachments: ApiAttachment[]) {
  const prepared = await prepareUploads(attachments, crypto.randomUUID());
  for (const { upload, blob } of prepared) {
    await saveOutboxFile(upload.key, blob);
    blobUrls.set(upload.key, URL.createObjectURL(blob));
  }
  return prepared.map(({ upload }) => upload);
}

/** `POST /files` for the outbox: the file's ID, or an UploadError when the server refuses it */
async function uploadFile(link: ServerLink, upload: Upload) {
  const blob = await readOutboxFile(upload.key);
  if (!blob) throw new UploadError(400, `${upload.name} is missing`);
  const response = await fetch(`${link.origin}/files?name=${encodeURIComponent(upload.name)}`, {
    method: 'POST', headers: authHeaders(link.slot), body: blob,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => undefined);
    throw new UploadError(response.status, error?.error?.message ?? `${upload.name} was refused`);
  }
  return ((await response.json()) as { id: string }).id;
}

/** What a message that left the outbox kept for its files goes */
function dropUploads(keys: string[]) {
  for (const key of keys) {
    void deleteOutboxFile(key);
    const url = blobUrls.get(key);
    if (url) URL.revokeObjectURL(url);
    blobUrls.delete(key);
  }
}

/** The message on its way a local bubble stands for, if any: what its menu offers (Resend, Delete) depends on it */
export function outgoingForMessage(chatId: string, localId: number) {
  for (const [requestId, local] of shown) {
    if (local.chatId === chatId && local.localIds.includes(localId)) return findOutgoing(requestId)?.item;
  }
  return undefined;
}

/**
 * Delete in a message's menu: a refused one, or one still on its way, which is withdrawn (it never reaches the model,
 * or the withdraw says it already did)
 */
export function deleteOutgoing(requestId: string) {
  const found = findOutgoing(requestId);
  if (!found) return;
  const { outbox, item } = found;
  if (item.state.type === 'failed' || !item.wasSent) outbox.discard(requestId);
  else outbox.withdraw(requestId);
}

/** Resend a refused message: a new one with its text and files, in its place */
export function resendOutgoing(requestId: string) {
  const found = findOutgoing(requestId);
  if (found?.item.state.type !== 'failed') return;
  const { outbox, item } = found;
  outbox.enqueue({
    text: item.text,
    conversationId: item.conversationId,
    createRequestId: item.conversationId === undefined ? item.createRequestId : undefined,
    mode: 'steer',
    showsInQueue: Boolean(item.conversationId !== undefined && dialogs.dialogs.get(item.conversationId)?.busy),
    uploads: item.uploads?.map((upload) => ({ ...upload, serverId: undefined })),
  });
  outbox.discard(requestId);
}

/** Stop: the run ends, and the messages waiting for it come back to the field (docs/sending.md "Stop") */
export function stop(conversationId: number) {
  interrupt(conversationId);
}

/**
 * Stops the run: this device's queued messages are withdrawn in order and come back to the field; the abort withdraws
 * the other devices' ones, which come back too. `sendNow`: one of this device's goes to the chat instead.
 */
function interrupt(conversationId: number, sendNow?: string) {
  const queue = queueOf(conversationId);
  const own = queue.flatMap((queued) => (queued.outgoingId ? [queued.outgoingId] : []));
  // Pending ones the panel shows, and those it does not yet (a reload before the inbox came)
  const outbox = outboxOf(conversationId);
  for (const item of outbox.itemsOf(conversationId)) {
    if (isInQueue(item) && !own.includes(item.requestId)) own.push(item.requestId);
  }
  // A subagent's report never comes back: the server keeps it queued through the Stop, for the next run
  const others = queue.filter((queued) => !queued.outgoingId && queued.text && !queued.isReport);
  void outbox.interrupt(conversationId, { restoring: own, sendNow }).then(() => {
    // Only what the abort withdrew: one kept in the inbox still goes (iOS's `interrupt`)
    const left = new Set(queueOf(conversationId).map((queued) => queued.submissionId));
    for (const queued of others) if (!left.has(queued.submissionId)) restoreToField(conversationId, queued.text);
  }).catch(() => undefined);
}

// MARK: The queue

/** The messages waiting for the agent in a conversation, in the panel's order */
export function queueOf(conversationId: number): QueuedMessage[] {
  const outbox = linkOf(conversationId)?.outbox;
  if (!outbox) return [];
  const each = opened.get(conversationId);
  const inbox = each?.isSynced ? ((each.replica.docs['pi.inbox'] as JsonObject | undefined)?.items ?? []) : [];
  return buildQueue(inbox as JsonObject[], outbox.itemsOf(conversationId), Boolean(each?.isSynced));
}

/**
 * Whether the queue is held: a run failed and no run works, so its messages wait for the next one (the user's next
 * message, or Retry), which takes them first (durable's `afterFailedRun`). Not busy: no Stop, no working, Send sends.
 */
export function isQueueHeld(conversationId: number) {
  const each = opened.get(conversationId);
  const live = each?.replica.docs['pi.live'] as { run?: unknown; runFailure?: unknown } | undefined;
  return Boolean(live && live.run === undefined && live.runFailure !== undefined
    && !dialogs.dialogs.get(conversationId)?.busy);
}

/** Another device's queued message, taken back by its submission ID in the conversation's order */
function withdrawOther(conversationId: number, queued: QueuedMessage) {
  if (queued.submissionId === undefined) return Promise.resolve(false);
  const params = { submissionId: queued.submissionId };
  return outboxOf(conversationId).request<{ result: string }>('submission.abort', { conversationId }, params)
    .then(({ result }) => result === 'aborted', () => false);
}

/** Delete, or Edit (`restore`: its text comes back to the field). False when the model has it already. */
export function withdrawQueued(conversationId: number, queued: QueuedMessage, restore: boolean) {
  if (queued.outgoingId) return outboxOf(conversationId).withdraw(queued.outgoingId, { restore });
  void withdrawOther(conversationId, queued).then((withdrawn) => {
    if (withdrawn && restore) restoreToField(conversationId, queued.text);
  });
  return true;
}

/** Send as Follow-up, or as Steer: withdrawn, then queued anew */
export function moveQueued(conversationId: number, queued: QueuedMessage, mode: SendMode) {
  if (queued.outgoingId) {
    outboxOf(conversationId).move(queued.outgoingId, mode);
    return;
  }
  void withdrawOther(conversationId, queued).then((withdrawn) => {
    if (withdrawn) {
      outboxOf(conversationId).enqueue({
        text: queued.text, conversationId, mode, showsInQueue: true,
      });
    }
  });
}

/** Send Now: the run stops and this message goes to the chat; the others come back to the field */
export function sendQueuedNow(conversationId: number, queued: QueuedMessage) {
  if (queued.outgoingId) {
    interrupt(conversationId, queued.outgoingId);
    return;
  }
  void withdrawOther(conversationId, queued).then((withdrawn) => {
    if (!withdrawn) return;
    interrupt(conversationId);
    outboxOf(conversationId).enqueue({
      text: queued.text, conversationId, mode: 'steer', showsInQueue: false,
    });
  });
}

/** Bubbles for the messages of a conversation on their way, oldest first, numbered after its entries */
function outgoingOf(conversationId: number) {
  return bubblesOf(buildChatId(conversationId), outboxOf(conversationId).itemsOf(conversationId));
}

// A message on its way is a bubble unless it is in the transcript, withdrawn, or waiting in the queue's panel
function isBubble(item: OutgoingMessage) {
  return item.state.type !== 'placed' && item.state.type !== 'withdrawing' && !isInQueue(item);
}

function bubblesOf(chatId: string, items: OutgoingMessage[]) {
  return items
    .filter(isBubble)
    .flatMap((item) => {
      const local = shown.get(item.requestId) ?? showAs(item, chatId);
      local.state = stateOf(item);
      return buildOutgoingRows(item, chatId, local.localIds, blobUrls);
    });
}

function showAs(item: OutgoingMessage, chatId: string) {
  const conversationId = Number(chatId);
  // An edit's fork shows the original up to the fork: its bubbles come after that
  const lastEntry = draftChats.get(chatId)?.forkAt
    ?? opened.get(conversationId)?.replica.maxId ?? dialogs.dialogs.get(conversationId)?.last?.id;
  let last = lastEntry === undefined ? 0 : lastRowIdOf(lastEntry);
  for (const each of shown.values()) if (each.chatId === chatId) last = Math.max(last, ...each.localIds);
  const localIds = Array.from({ length: outgoingRowCount(item) }, (_, row) => last + (row + 1) * LOCAL_ID_STEP);
  const local = { chatId, localIds, state: '' };
  shown.set(item.requestId, local);
  return local;
}

function stateOf(item: OutgoingMessage) {
  return item.state.type === 'failed' ? 'failed' : item.state.type === 'queued' ? 'queued' : 'pending';
}

/** What Web A shows of a conversation's messages on their way follows the outbox: new ones, states, the withdrawn */
function refreshOutgoing(conversationId: number) {
  const each = opened.get(conversationId);
  if (!each?.isLoaded) return;
  refreshBubbles(buildChatId(conversationId), outboxOf(conversationId).itemsOf(conversationId));
  // An edit on its way hides the edited message and what follows it at once
  refreshVersions(each);
}

function refreshBubbles(chatId: string, list: OutgoingMessage[]) {
  const items = new Map(list.map((item) => [item.requestId, item]));
  const gone: number[] = [];
  for (const [requestId, local] of shown) {
    if (local.chatId !== chatId) continue;
    const item = items.get(requestId);
    if (!item || (item.state.type !== 'placed' && !isBubble(item))) {
      shown.delete(requestId);
      gone.push(...local.localIds);
    }
  }
  if (gone.length > 0) send({ '@type': 'deleteMessages', ids: gone, chatId });
  for (const item of items.values()) {
    if (!isBubble(item)) continue;
    const local = shown.get(item.requestId);
    if (!local) {
      const fresh = showAs(item, chatId);
      fresh.state = stateOf(item);
      for (const message of buildOutgoingRows(item, chatId, fresh.localIds, blobUrls)) {
        send({
          '@type': 'newMessage', chatId, id: message.id, message,
        });
      }
      continue;
    }
    const state = stateOf(item);
    if (state === local.state) continue;
    local.state = state;
    for (const message of buildOutgoingRows(item, chatId, local.localIds, blobUrls)) {
      if (item.state.type === 'failed') {
        send({
          '@type': 'updateMessageSendFailed', chatId, localId: message.id, error: item.state.message,
        });
      } else {
        send({
          '@type': 'updateMessage', chatId, id: message.id, message,
        });
      }
    }
  }
}

// MARK: Draft chats

/**
 * A chat not created yet (docs/sending.md "Edits and drafts"): a chat of its own, not listed, whose messages wait in
 * the outbox for the conversation's create. New Chat is one, one at a time as iOS keeps one: what a reload left unsent
 * is still in it. An edit is another: a fork before the edited message, showing the original up to there.
 */
type DraftChat = {
  chatId: string;
  title: string;
  // The server it is created on
  slot: number;
  requestId?: string;
  // The agent it shows (an AgentPatch), which its create asks for
  agent?: JsonObject;
  forkOf?: number;
  forkAt?: number;
  // Named by the user, not after its first answer
  isTitleManual?: boolean;
  // Its history was asked for: until then its bubbles wait for it, since Web A asks for no history once it has a message
  isLoaded?: boolean;
};

const draftChats = new Map<string, DraftChat>();
let lastForkChat = 0;

function newChatDraft() {
  let draft = draftChats.get(DRAFT_CHAT_ID);
  if (!draft) {
    // What a reload left unsent, on whichever server
    const [link, left] = [...links.values()]
      .map((each) => [each, each.outbox.state.creates.find((create) => create.forkOf === undefined)] as const)
      .find(([, create]) => create) ?? [undefined, undefined];
    draft = {
      chatId: DRAFT_CHAT_ID,
      title: STRINGS.NewChat,
      slot: link?.slot ?? 0,
      requestId: left?.requestId,
      agent: left?.agent,
    };
    draftChats.set(DRAFT_CHAT_ID, draft);
  }
  return draft;
}

function outboxOfDraft(draft: DraftChat) {
  return links.get(draft.slot)!.outbox;
}

/** Web A's chat for a draft, with what was written in it, then opened */
function showDraftChat(draft: DraftChat, isEdit = false) {
  send({ '@type': 'updateUser', id: draft.chatId, user: buildDraftUser(draft.chatId, draft.title) });
  send({ '@type': 'updateChat', id: draft.chatId, chat: buildDraftChat(draft.chatId, draft.title) });
  // Its thread, where Web A keeps the history it loaded (an empty one too: without it the chat shows its spinner)
  // and a draft written in it
  send({
    '@type': 'updateThreadInfo',
    threadInfo: { isCommentsInfo: false, chatId: draft.chatId, threadId: MAIN_THREAD_ID },
  });
  // A fork starts read up to the fork, as the server's does: Web A opens a chat at its last read message
  if (draft.forkAt !== undefined) {
    send({
      '@type': 'updateThreadReadState',
      chatId: draft.chatId,
      threadId: MAIN_THREAD_ID,
      readState: {
        unreadCount: 0,
        lastReadInboxMessageId: lastRowIdOf(draft.forkAt),
        lastReadOutboxMessageId: lastRowIdOf(draft.forkAt),
      },
    });
  }
  // What was written in it before, kept as any chat's draft. In place before the chat opens: the composer takes a draft
  // that comes later for the user's own typing, and keeps the field as it is
  const written = draftsOf([draft.chatId])[draft.chatId];
  if (written) {
    send({
      '@type': 'draftMessage', chatId: draft.chatId, threadId: MAIN_THREAD_ID, draft: written,
    });
  }
  // After the updates, which Web A takes one per microtask; an edit's draft in the chat's place, as iOS's (42ea67a)
  window.setTimeout(() => getActions().openChat({ id: draft.chatId, shouldReplaceLast: isEdit }));
}

/** New Chat, on a server (the one used last, or this origin's); a draft that has messages waiting keeps its own */
export function openNewChat(slot = lastSlot) {
  const draft = newChatDraft();
  if (!draft.requestId || !outboxOfDraft(draft).create(draft.requestId)) {
    if (links.has(slot)) draft.slot = slot;
    draft.title = newChatTitle(draft.slot);
  }
  draft.requestId ??= crypto.randomUUID();
  showDraftChat(draft);
}

let lastSlot = 0;

/** New Chat names its server when there are several: New Chat on mac.local */
function newChatTitle(slot: number) {
  return links.size > 1 ? `${STRINGS.NewChat} on ${hostOf(links.get(slot)!.origin)}` : STRINGS.NewChat;
}

export function hostOf(origin: string) {
  return new URL(origin).host;
}

export function isDraftChat(chatId: string) {
  return chatId === DRAFT_CHAT_ID || draftChats.has(chatId);
}

/** A draft's messages, newest first, as a history page: a fork's start with the original's rows up to the fork */
export function draftHistory(chatId: string, offsetId: number | undefined, addOffset: number, limit: number) {
  const draft = chatId === DRAFT_CHAT_ID ? newChatDraft() : draftChats.get(chatId);
  if (!draft || (!draft.requestId && draft.forkOf === undefined)) return { messages: [], count: 0 };
  draft.isLoaded = true;
  // A fork with nothing sent yet (Restore Full Context's copy) shows the original's rows alone
  const messages = draft.requestId
    ? bubblesOf(chatId, outboxOfDraft(draft).itemsOfCreate(draft.requestId)).reverse() : [];
  const parent = draft.forkOf === undefined ? undefined : opened.get(draft.forkOf);
  if (parent && draft.forkAt !== undefined) {
    const inherited = parent.replica.ordered().filter((entry) => entry.id <= draft.forkAt!)
      .flatMap((entry) => buildRows(entry, contextOf(parent)))
      .map((message) => ({ ...message, chatId }));
    messages.push(...inherited.reverse());
  }
  listDraft(draft);
  // As fetchHistory pages
  let first = offsetId ? messages.findIndex((message) => message.id < offsetId) : 0;
  if (first < 0) first = messages.length;
  first = Math.max(0, first + addOffset);
  return { messages: messages.slice(first, first + limit), count: messages.length };
}

function sendToDraft(chatId: string, text: string, uploads?: Upload[]) {
  const draft = chatId === DRAFT_CHAT_ID ? newChatDraft() : draftChats.get(chatId)!;
  draft.requestId ??= crypto.randomUUID();
  const outbox = outboxOfDraft(draft);
  if (draft.chatId === DRAFT_CHAT_ID) lastSlot = draft.slot;
  // New Chat: named after its first answer unless renamed; the server's default model, as iOS's New Chat without a pick
  outbox.enqueueCreate({
    requestId: draft.requestId,
    // A fork (Restore Full Context's copy) keeps the chat's title; New Chat is named after its first answer
    ...(draft.forkOf !== undefined ? { title: draft.title, forkOf: draft.forkOf, forkAt: draft.forkAt }
      : draft.isTitleManual ? { title: draft.title, autoTitle: false } : { autoTitle: true }),
    agent: draft.agent,
  });
  outbox.enqueue({
    text, createRequestId: draft.requestId, mode: 'steer', uploads,
  });
}

/**
 * Restore Full Context on a compaction's summary (iOS's `restoreFullContext`): a copy of the chat from before the
 * summary, opened over it, with all the model read then; created by its first message, as any draft, so leaving it
 * unsent leaves nothing behind
 */
export function restoreFullContext(chatId: string, messageId: number) {
  const conversationId = Number(chatId);
  const parent = opened.get(conversationId);
  const entryId = entryIdOf(messageId);
  const at = Math.max(...[...parent?.replica.entries.keys() ?? []].filter((id) => id < entryId));
  if (!parent || !Number.isFinite(at)) return;
  const dialog = dialogs.dialogs.get(conversationId);
  const draft: DraftChat = {
    chatId: String(Number(DRAFT_CHAT_ID) - ++lastForkChat),
    title: dialog ? buildTitle(dialog) : STRINGS.NewChat,
    slot: slotOf(conversationId),
    forkOf: conversationId,
    forkAt: at,
  };
  draftChats.set(draft.chatId, draft);
  showDraftChat(draft);
  window.setTimeout(() => getActions().showNotification({ message: STRINGS.RestoredFullContext }), 500);
}

/**
 * An edit of the user's message (docs/sending.md "Edits and drafts"): a new version of it in this chat, which goes on
 * from the new text, with the original's files. One older than the context's summary is a fork before it, with the new
 * text and the files as its first message, through the outbox as a create; with the agent the chat shows, since a fork
 * starts with the one the original had back then. The fork's draft opens in the chat's place until the fork exists.
 * Editing the first message there is a new chat with the same agent.
 */
export function editMessage(chatId: string, messageId: number, text: string, agent: JsonObject) {
  const conversationId = Number(chatId);
  const parent = opened.get(conversationId);
  const entryId = entryIdOf(messageId);
  const entry = parent?.replica.entries.get(entryId);
  if (!parent || entry?.kind !== 'pi.user') return;
  const uploads = keptUploadsOf((entry.model as any[] | undefined)?.[0]?.content);
  // In this chat: the message gets a new version, and the chat goes on from it (docs/edits-and-forks.md). Through the
  // outbox as any message, so it outlives a lost connection or a reload.
  const { head } = parent.replica;
  if (head === undefined || entryId >= head) {
    outboxOf(conversationId).enqueue({
      text, conversationId, mode: 'followUp', showsInQueue: false, uploads, editOf: entryId,
    });
    return;
  }
  // Older than the context's summary, where the chat can't go back in place: a fork before the message
  const at = Math.max(...parent.replica.ordered().map((each) => each.id).filter((id) => id < entryId));
  const dialog = dialogs.dialogs.get(conversationId);
  const title = dialog ? buildTitle(dialog) : STRINGS.NewChat;
  let draft: DraftChat;
  if (!Number.isFinite(at)) {
    draft = newChatDraft();
    // On the chat's server, unless New Chat has messages waiting on another
    if (!draft.requestId || !outboxOfDraft(draft).create(draft.requestId)) draft.slot = slotOf(conversationId);
    draft.requestId ??= crypto.randomUUID();
    draft.agent = { ...draft.agent, ...agent };
  } else {
    draft = {
      chatId: String(Number(DRAFT_CHAT_ID) - ++lastForkChat),
      title,
      slot: slotOf(conversationId),
      requestId: crypto.randomUUID(),
      agent,
      forkOf: conversationId,
      forkAt: at,
    };
    draftChats.set(draft.chatId, draft);
    outboxOfDraft(draft).enqueueCreate({
      requestId: draft.requestId!, title, agent, forkOf: conversationId, forkAt: at,
    });
  }
  // Web A's chat first: the message's bubble is an update for it
  showDraftChat(draft, true);
  sendToDraft(draft.chatId, text, uploads);
}

function refreshDraft() {
  for (const draft of [newChatDraft(), ...draftChats.values()]) {
    if (draft.requestId && (draft.isLoaded || draft.forkOf === undefined)) {
      refreshBubbles(draft.chatId, outboxOfDraft(draft).itemsOfCreate(draft.requestId));
    }
    listDraft(draft);
  }
}

/**
 * A draft with messages waiting for its create is in the chat list, at the top with its newest message and the clock,
 * so the chat open is the one highlighted there, as any; it leaves the list when it becomes its conversation, or when
 * nothing waits in it any more
 */
function listDraft(draft: DraftChat) {
  const { chatId } = draft;
  const [requestId, local] = [...shown.entries()].filter(([, each]) => each.chatId === chatId).at(-1) ?? [];
  const item = requestId ? outboxOfDraft(draft).item(requestId) : undefined;
  const isWaiting = Boolean(item && local && draft.requestId);
  if (isWaiting && !isInWebAList(chatId)) {
    send({ '@type': 'updateChat', id: chatId, chat: { ...buildDraftChat(chatId, draft.title), isListed: true } });
    send({ '@type': 'updateChatListType', id: chatId, folderId: ALL_FOLDER_ID });
  }
  if (isWaiting) {
    const lastMessage = buildOutgoingRows(item!, chatId, local!.localIds, blobUrls).at(-1)!;
    send({ '@type': 'updateChatLastMessage', id: chatId, lastMessage });
  } else if (isInWebAList(chatId)) {
    send({ '@type': 'updateChatLeave', id: chatId });
  }
}

/** The draft is a conversation now: its messages show there, and the chat opens in the draft's place */
function onCreated(create: PendingCreate, conversationId: number) {
  const draft = [...draftChats.values()].find((each) => each.requestId === create.requestId);
  if (!draft) return;
  if (draft.chatId === DRAFT_CHAT_ID) {
    draft.requestId = undefined;
    draft.agent = undefined;
  } else {
    draftChats.delete(draft.chatId);
  }
  const { chatId } = draft;
  if (isInWebAList(chatId)) send({ '@type': 'updateChatLeave', id: chatId });
  const wasOpen = Object.values(getGlobal().byTabId)
    .some(({ id: tabId }) => selectCurrentMessageList(getGlobal(), tabId)?.chatId === chatId);
  const gone = [...shown].filter(([, local]) => local.chatId === chatId);
  for (const [requestId] of gone) shown.delete(requestId);
  if (gone.length > 0) {
    send({ '@type': 'deleteMessages', ids: gone.flatMap(([, local]) => local.localIds), chatId });
  }
  // In the draft's place: Back does not lead to a draft that is gone
  if (wasOpen) getActions().openChat({ id: buildChatId(conversationId), shouldReplaceLast: true });
}

/**
 * A message reached the model; when its entry already shows on its own, or is in the history not loaded (placed while
 * this browser was away, behind the subscribe's gap), the bubble that stood for it goes
 */
function onPlaced(item: OutgoingMessage, entryId: number) {
  const each = item.conversationId === undefined ? undefined : opened.get(item.conversationId);
  if (!each) return;
  const isBehind = each.isSynced && !each.replica.entries.has(entryId) && !each.replica.awaits(entryId);
  if (!each.seen.has(entryId) && !isBehind) return;
  const local = shown.get(item.requestId);
  shown.delete(item.requestId);
  outboxOf(item.conversationId!).settle(item.requestId);
  if (local) send({ '@type': 'deleteMessages', ids: local.localIds, chatId: local.chatId });
}

// Texts withdrawn back to the field, gathered per chat: Stop returns all its queued messages at once
const restoring = new Map<number, string[]>();

function restoreToField(conversationId: number, text: string) {
  if (!restoring.has(conversationId)) {
    restoring.set(conversationId, []);
    window.setTimeout(() => {
      const texts = restoring.get(conversationId)!;
      restoring.delete(conversationId);
      send({
        '@type': 'draftMessage',
        chatId: buildChatId(conversationId),
        threadId: MAIN_THREAD_ID,
        draft: { text: { text: texts.join('\n\n') }, isLocal: true },
      });
    });
  }
  restoring.get(conversationId)!.push(text);
}

// MARK: Read state and the chat list's marks

/** The user has seen the chat up to this entry; the server moves `read` forward only */
export function markRead(chatId: string, entryId: number) {
  const client = isDraftChat(chatId) ? undefined : linkOf(Number(chatId))?.client;
  if (!client) return;
  void client.request('conversation.read', { conversationId: Number(chatId), at: entryId }).catch(() => undefined);
}

/** Whether the chat is open in a tab the user sees: what arrives in it is read as it comes */
function isOnScreen(conversationId: number) {
  if (document.visibilityState !== 'visible') return false;
  const global = getGlobal();
  const chatId = buildChatId(conversationId);
  return Object.values(global.byTabId)
    .some(({ id: tabId }) => selectCurrentMessageList(global, tabId)?.chatId === chatId);
}

/**
 * What the user saw of a chat on screen (docs/reading-position.md "Seen, precisely"), from the reading position's
 * frontier (src/tau/readingPosition.ts): the newest entry seen at all is read on the server, at most every two
 * seconds, and the chat's read state is the answers after it that were laid out when it was measured
 */
export function seenThrough(chatId: string, entryId: number, laidOutThrough: number) {
  const conversationId = Number(chatId);
  const each = opened.get(conversationId);
  if (!each) return;
  each.judgedThrough = Math.max(each.judgedThrough ?? 0, laidOutThrough);
  readOnScreen(conversationId, entryId);
  const dialog = dialogs.dialogs.get(conversationId);
  if (!dialog || !isListed(dialog)) return;
  // Only when Web A's differs (it counts an incoming message itself): a measure comes with each frame of a stream
  const readState = readStateOf(dialog);
  const current = selectThreadReadState(getGlobal(), chatId, MAIN_THREAD_ID);
  if (current?.unreadCount === readState.unreadCount
    && current?.lastReadInboxMessageId === readState.lastReadInboxMessageId) return;
  send({
    '@type': 'updateThreadReadState', chatId, threadId: MAIN_THREAD_ID, readState,
  });
}

/** The answers with text after an entry, up to one, as the server counts unread ones (at most 99) */
function answersBetween(each: Opened, after: number, through: number) {
  let count = 0;
  for (const entry of each.replica.entries.values()) {
    if (entry.id <= after || entry.id > through || entry.kind !== 'pi.assistant') continue;
    const content = (entry.model as any[] | undefined)?.[0]?.content;
    if (Array.isArray(content) && content.some((part) => part.type === 'text' && part.text?.trim())) count++;
  }
  return Math.min(count, 99);
}

/** Tells the server what was seen, at most every two seconds per chat: the newest of it then */
function readOnScreen(conversationId: number, newest: number | undefined) {
  if (!newest || !isOnScreen(conversationId)) return;
  if ((dialogs.dialogs.get(conversationId)?.read ?? 0) >= newest) return;
  const pending = reading.get(conversationId);
  if (pending) {
    pending.at = Math.max(pending.at, newest);
    return;
  }
  const state = { at: newest };
  reading.set(conversationId, state);
  markRead(buildChatId(conversationId), newest);
  window.setTimeout(() => {
    reading.delete(conversationId);
    if (state.at > newest) markRead(buildChatId(conversationId), state.at);
  }, READ_INTERVAL_MS);
}

// Back on screen: what came meanwhile is read now
/**
 * A chat's read state for Web A: the server's, but for a chat on screen, whose seen frontier is ahead of the server's
 * marker: the answers after it, of those laid out when the frontier was last measured (one that just came is judged at
 * the next measure, so the open chat's row shows no count for an answer that lands on screen)
 */
function readStateOf(dialog: Dialog) {
  const readState = buildReadState(dialog);
  const id = dialog.conversation.id;
  const each = opened.get(id);
  if (!dialog.last || !each || !isOnScreen(id)) return readState;
  const frontier = frontierOf(buildChatId(id));
  const seen = Math.max(frontier ? entryIdOf(frontier.id) : 0, dialog.read ?? 0);
  const judged = Math.max(each.judgedThrough ?? 0, seen);
  return {
    ...readState,
    unreadCount: answersBetween(each, seen, judged),
    lastReadInboxMessageId: lastRowIdOf(seen),
  };
}

function isInWebAList(chatId: string) {
  const { listIds } = getGlobal().chats;
  return Boolean(listIds.active?.includes(chatId) || listIds.archived?.includes(chatId));
}

// MARK: Pins

// The pinned chats Web A was told of last, by list
const sentPins = { active: '', archived: '' };

/**
 * Pinned chats on top of their list, the latest pin first (docs/protocol.md conversation.mark `pinned`: the time it
 * was pinned, so across servers too); Web A orders a list's pinned chats by these IDs
 */
function refreshPins() {
  if (!wasConnected) return;
  for (const isArchived of [false, true]) {
    const ids = dialogs.dialogs.values()
      .filter((dialog) => dialog.pinned && isListed(dialog) && Boolean(dialog.archived) === isArchived)
      .sort((a, b) => b.pinned! - a.pinned!)
      .map((dialog) => buildChatId(dialog.conversation.id));
    const key = isArchived ? 'archived' : 'active';
    if (ids.join() === sentPins[key]) continue;
    sentPins[key] = ids.join();
    send({ '@type': 'updatePinnedChatIds', ids, folderId: isArchived ? ARCHIVED_FOLDER_ID : ALL_FOLDER_ID });
  }
}

/** Pin or Unpin from the chat list's menu: shown at once, kept on the server */
export function pin(chatId: string, isPinned: boolean) {
  send({ '@type': 'updateChatPinned', id: chatId, isPinned });
  mark(chatId, { pinned: isPinned ? Date.now() : false });
}

// MARK: Rename

const titleOverrides = new Map<number, string>();
const MAX_TITLE = 64;

/** A title as the server keeps it: whitespace collapsed, at most 64 characters; empty for none */
export function normalizeTitle(title: string) {
  return title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
}

/**
 * Rename (docs/protocol.md conversation.rename): shown at once, sent in the conversation's order through the outbox,
 * and believed until the server's Dialog agrees; a draft's create takes it, or a rename follows the create
 */
export function rename(chatId: string, given: string) {
  const title = normalizeTitle(given);
  if (!title) return;
  const draft = isDraftChat(chatId) ? (chatId === DRAFT_CHAT_ID ? newChatDraft() : draftChats.get(chatId)) : undefined;
  if (draft) {
    draft.title = title;
    send({ '@type': 'updateUser', id: chatId, user: buildDraftUser(chatId, title) });
    send({ '@type': 'updateChat', id: chatId, chat: buildDraftChat(chatId, title) });
    draft.isTitleManual = true;
    // Not sent yet: its create takes it, when it goes; on its way: a rename follows it
    const { requestId } = draft;
    const outbox = outboxOfDraft(draft);
    if (!requestId || !outbox.create(requestId)) return;
    if (!outbox.updateCreate(requestId, { title, autoTitle: false })) {
      void outbox.request('conversation.rename', { createRequestId: requestId }, { title }).catch(() => {});
    }
    return;
  }
  const conversationId = Number(chatId);
  const dialog = dialogs.dialogs.get(conversationId);
  if (!dialog) return;
  titleOverrides.set(conversationId, title);
  sendDialog(dialog);
  outboxOf(conversationId).request('conversation.rename', { conversationId }, { title }).catch(() => {
    // Refused: the server's title again
    if (titleOverrides.get(conversationId) !== title) return;
    titleOverrides.delete(conversationId);
    const current = dialogs.dialogs.get(conversationId);
    if (current) sendDialog(current);
  });
}

/** Hide: the chat leaves every list on every device; kept, as durable deletes no conversation */
export function hide(chatId: string) {
  mark(chatId, { hidden: true });
}

/** Mark as Unread or as Read, Archive: on every device, from the next Dialog on */
export function mark(
  chatId: string, marks: { unread?: boolean; archived?: boolean; hidden?: boolean; pinned?: number | false },
) {
  if (isDraftChat(chatId)) return;
  const conversationId = Number(chatId);
  void outboxOf(conversationId).request('conversation.mark', { conversationId }, marks).catch(() => undefined);
}

// MARK: For tau's own UI (agent.ts, the chat menu)

/** A conversation's Dialog or replica changed; undefined for New Chat's draft */
export function onConversationChange(listener: (conversationId?: number) => void) {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function emitChange(conversationId?: number) {
  for (const listener of changeListeners) listener(conversationId);
}

/** A server's connection, while it has one: a conversation's server is its ID's slot (`slotOf`) */
export function clientOf(slot: number) {
  return links.get(slot)?.client;
}

/** A server's address */
export function originOf(slot: number) {
  return links.get(slot)?.origin ?? serverOrigin();
}

/** The headers a request beside a server's socket carries (`/files`) */
export function authHeaders(slot = 0): Record<string, string> {
  const token = links.get(slot)?.token;
  return token === undefined ? {} : { authorization: `Bearer ${token}` };
}

/** A conversation's server's outbox; a draft chat's server's */
export function getOutbox(chatId: string) {
  if (isDraftChat(chatId)) return outboxOfDraft(chatId === DRAFT_CHAT_ID ? newChatDraft() : draftChats.get(chatId)!);
  return outboxOf(Number(chatId));
}

/**
 * A chat's link, or one entry's (docs/links.md): `tau://<the server's ID's first eight>/<conversation>[/<entry>]`;
 * undefined for a draft, or before its server's hello
 */
export function chatLink(chatId: string, entryId?: number) {
  if (isDraftChat(chatId)) return undefined;
  const id = Number(chatId);
  const serverId = links.get(slotOf(id))?.serverId;
  if (!serverId) return undefined;
  return `tau://${serverId.slice(0, 8).toLowerCase()}/${localIdOf(id)}${entryId === undefined ? '' : `/${entryId}`}`;
}

/** The server a chat is on: a draft's, or its conversation's */
/**
 * A channel's members as Web A's group members, for its `@` suggestions (docs/channels.md); each a user Web A has, also
 * a chat the list does not show
 */
export function channelMembersOf(chatId: string): ApiChatMember[] | undefined {
  const dialog = isDraftChat(chatId) ? undefined : dialogs.dialogs.get(Number(chatId));
  if (dialog?.channel === undefined) return undefined;
  return (dialog.members ?? []).flatMap((id) => {
    const member = dialogs.dialogs.get(id);
    if (!member || member.hidden) return [];
    if (!isListed(member)) send({ '@type': 'updateUser', id: buildChatId(id), user: buildUser(member) });
    return [{ userId: buildChatId(id) }];
  });
}

/** The channel a chat is, by name (docs/channels.md): it runs no model */
export function channelOfChat(chatId: string) {
  return isDraftChat(chatId) ? undefined : dialogs.dialogs.get(Number(chatId))?.channel;
}

export function slotOfChat(chatId: string) {
  if (isDraftChat(chatId)) return (chatId === DRAFT_CHAT_ID ? newChatDraft() : draftChats.get(chatId))?.slot ?? 0;
  return slotOf(Number(chatId));
}

// MARK: Servers (src/tau/components/ServersModal.tsx)

export type ServerInfo = { slot: number; origin: string; status: ServerStatus };

// MARK: Usage

/**
 * Settings > Usage: what the models cost over the last `days` days, each day cut at this browser's midnight, from
 * every server that answers, merged; undefined when none does (docs/protocol.md `usage.report`)
 */
export async function usageReport(days: number) {
  const tzOffset = -new Date().getTimezoneOffset();
  const reports = await Promise.all([...links.values()].flatMap((link) => (link.client
    ? [link.client.request<UsageReport>('usage.report', { days, tzOffset }).catch(() => undefined)] : [])));
  return mergeReports(reports.filter((report) => report !== undefined));
}

// MARK: Search

const RECENT_CHATS = 10;

/**
 * Search's empty state: the chats found before (Web A's search history), then the most recently active ones, as
 * Telegram shows when there is no history
 */
export function recentChatIds(found: string[] = []) {
  const listed = dialogs.ordered().filter((dialog) => isListed(dialog) && !dialog.archived)
    .sort((a, b) => (b.last?.timestamp ?? b.createdAt ?? 0) - (a.last?.timestamp ?? a.createdAt ?? 0))
    .map((dialog) => buildChatId(dialog.conversation.id));
  const known = new Set(listed);
  return [...new Set([...found.filter((id) => known.has(id)), ...listed])].slice(0, RECENT_CHATS);
}

/** Cmd+K's chats (components/ChatSwitcher.tsx): the listed ones, most recently active first; the archived ones too */
export function switcherChatIds(withArchived: boolean) {
  return dialogs.ordered()
    .filter((dialog) => isListed(dialog) && (withArchived || !dialog.archived))
    .sort((a, b) => (b.last?.timestamp ?? b.createdAt ?? 0) - (a.last?.timestamp ?? a.createdAt ?? 0))
    .map((dialog) => buildChatId(dialog.conversation.id));
}

export type SearchHit = { kind: string; entryId?: number; time: number; text: string; ranges: [number, number][] };
export type SearchResult = { conversationId: number; score: number; hits: SearchHit[] };

/**
 * The servers' full-text search (docs/search.md, docs/protocol.md `search`): every server asked, their pages merged by
 * score, best first; what the user and the model said and its reasoning, not tool output
 */
export async function searchConversations(query: string, offset: number, limit: number) {
  const pages = await Promise.all([...links.values()].filter((link) => link.client && !link.isRemoved)
    .map((link) => link.client!.request<{ results: SearchResult[]; total: number }>('search', {
      // Messages only: chats by their titles are found in the list itself (`searchChats`)
      // `typing`: the last word a prefix from its second letter, as the field is typed in
      query, offset, limit, typing: true, kinds: ['user', 'assistant', 'reasoning'],
    }).catch(() => undefined)));
  const results = pages.flatMap((page) => page?.results ?? [])
    .filter((result) => {
      const dialog = dialogs.dialogs.get(result.conversationId);
      return dialog && isListed(dialog);
    })
    .sort((a, b) => b.score - a.score);
  const total = pages.reduce((sum, page) => sum + (page?.total ?? 0), 0);
  return { results, total, hasMore: pages.some((page) => (page?.results.length ?? 0) >= limit) };
}

/** One conversation's matching entries, newest first, its origins' up to its fork included */
export async function searchConversation(conversationId: number, query: string) {
  const client = linkOf(conversationId)?.client;
  if (!client) return [];
  const { hits } = await client.request<{ hits: { entryId: number; kind: string; time: number }[] }>('search', {
    query, conversationId, typing: true, kinds: ['user', 'assistant', 'reasoning'],
  }).catch(() => ({ hits: [] }));
  return hits;
}

/** A found entry as a message: the one the chat shows when its replica has it, else its excerpt */
export function searchMessage(
  conversationId: number, hit: Pick<SearchHit, 'entryId' | 'time' | 'kind'> & { text?: string },
) {
  const each = opened.get(conversationId);
  const entry = hit.entryId !== undefined ? each?.replica.entries.get(hit.entryId) : undefined;
  const built = entry && each ? buildRows(entry, contextOf(each))[0] : undefined;
  // The result list shows its text, the excerpt of what matched; the chat shows its row as ever
  if (built) return hit.text ? { ...built, content: { ...built.content, text: { text: hit.text } } } : built;
  const chatId = buildChatId(conversationId);
  // Its excerpt, which the chat's own row replaces once it loads
  return {
    id: messageIdOf(hit.entryId ?? 0),
    chatId,
    date: Math.floor(hit.time / 1000),
    isOutgoing: hit.kind === 'user',
    senderId: hit.kind === 'user' ? ME_ID : chatId,
    content: { text: { text: hit.text ?? '' } },
  } as ApiMessage;
}

// MARK: Accounts

async function subscribeAccounts(link: ServerLink, client: TauClient) {
  try {
    setAccounts(link, await client.request<AccountsState>('accounts.subscribe', {}));
  } catch (err) {
    // A server from before accounts: it does not know the method
    if (link.client === client && (err as { code?: string }).code === 'bad_request') {
      link.hasNoAccounts = true;
      emitAccounts();
    }
  }
}

function setAccounts(link: ServerLink, state: AccountsState) {
  link.accounts = state;
  link.hasNoAccounts = undefined;
  emitAccounts();
}

function emitAccounts() {
  for (const listener of accountsListeners) listener();
}

export type ServerAccounts = {
  slot: number;
  name: string;
  status: ServerStatus;
  state?: AccountsState;
  hasNoAccounts?: boolean;
};

/** Every server's accounts, as Settings > Accounts shows them */
export function accountsOfServers(): ServerAccounts[] {
  return [...links.values()].filter((link) => !link.isRemoved).map((link) => ({
    slot: link.slot,
    name: hostOf(link.origin),
    status: link.status,
    state: link.accounts,
    hasNoAccounts: link.hasNoAccounts,
  }));
}

export function onAccountsChange(listener: () => void) {
  accountsListeners.add(listener);
  return () => accountsListeners.delete(listener);
}

/** One of the `accounts.*` requests to a server (docs/protocol.md) */
export function requestAccounts<T = JsonObject>(slot: number, method: string, params: JsonObject = {}) {
  const client = links.get(slot)?.client;
  if (!client) return Promise.reject(new Error('Not connected'));
  return client.request<T>(method, params);
}

export function servers(): ServerInfo[] {
  return [...links.values()].filter((link) => !link.isRemoved).map((link) => ({
    slot: link.slot,
    origin: link.origin,
    status: link.status,
  }));
}

/** The time zone a server's model reads times in (docs/time-sense.md): the one its Settings name, and the machine's */
export function timeZoneOf(slot: number): { zone?: string; system: string } | undefined {
  const hello = links.get(slot)?.client?.hello as { timeZone?: string | null; systemTimeZone?: string } | undefined;
  if (hello?.systemTimeZone === undefined) return undefined;
  return { zone: hello.timeZone ?? undefined, system: hello.systemTimeZone };
}

/** Names a server's time zone; `undefined` goes back to the machine's */
export async function setTimeZone(slot: number, zone?: string) {
  const client = links.get(slot)?.client;
  if (!client) return;
  const result = await client.request<{ timeZone: string | null; systemTimeZone: string }>(
    'settings.configure', { timeZone: zone ?? '' },
  );
  if (client.hello) Object.assign(client.hello, { timeZone: result.timeZone, systemTimeZone: result.systemTimeZone });
  for (const listener of serverListeners) listener();
}

export function onServersChange(listener: () => void) {
  serverListeners.add(listener);
  return () => serverListeners.delete(listener);
}

/** Adds a server by its address and token, once it takes the token: the reason when it does not */
export async function addServer(origin: string, token: string): Promise<'ok' | 'token' | 'unreachable' | 'known'> {
  if ([...links.values()].some((link) => link.origin === origin && !link.isRemoved)) return 'known';
  const result = await probe(origin, token);
  if (result !== 'ok') return result;
  await saveToken(origin, token);
  const slot = Math.max(...links.keys()) + 1;
  const configs = (await readServers()).filter((config) => config.origin !== origin);
  await writeServers([...configs, { slot, origin }]);
  const link = await addLink({ slot, origin });
  for (const listener of serverListeners) listener();
  void connect(link);
  return 'ok';
}

/** Removes a server added: its chats leave the list; its token and what it has on its way stay for if it comes back */
export async function removeServer(slot: number) {
  const link = links.get(slot);
  if (!link || slot === 0) return;
  link.isRemoved = true;
  await writeServers((await readServers()).filter((config) => config.slot !== slot));
  for (const dialog of link.dialogs.dialogs.values()) {
    const chatId = buildChatId(dialog.conversation.id);
    if (isInWebAList(chatId)) send({ '@type': 'updateChatLeave', id: chatId });
  }
  link.dialogs.detach();
  links.delete(slot);
  void link.client?.close();
  if (lastSlot === slot) lastSlot = 0;
  for (const listener of serverListeners) listener();
}

/** How long a server takes to answer, in milliseconds: its `/auth`, as the probe asks it */
export async function pingServer(slot: number) {
  const link = links.get(slot);
  if (!link) return undefined;
  const started = performance.now();
  const result = await probe(link.origin, link.token);
  return result === 'unreachable' ? undefined : Math.round(performance.now() - started);
}

/** A conversation's entries while it is open, and its context's head */
export function entriesOf(conversationId: number) {
  const replica = opened.get(conversationId)?.replica;
  return { entries: replica?.ordered() ?? [], head: replica?.head };
}

/** A conversation's docs while it is open (`pi.agent`, `pi.usage`, ...) */
export function docsOf(conversationId: number) {
  return opened.get(conversationId)?.replica.docs;
}

/** A draft chat's create and the agent it shows */
export function draftState(chatId: string) {
  const draft = chatId === DRAFT_CHAT_ID ? newChatDraft() : draftChats.get(chatId);
  return { requestId: draft?.requestId, agent: draft?.agent };
}

export function setDraftAgent(chatId: string, agent: JsonObject) {
  const draft = chatId === DRAFT_CHAT_ID ? newChatDraft() : draftChats.get(chatId);
  if (!draft) return;
  draft.agent = { ...draft.agent, ...agent };
  emitChange(undefined);
}

function send(update: object) {
  onUpdate(update as ApiUpdate);
}
