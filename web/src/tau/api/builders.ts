// tau's Dialogs and entries as Web A's Api* objects (docs/web.md "Structure inside"): a Dialog is a private chat with a
// user of its own; an entry is a message with its entry ID, `tau` content for tau's row, and a rich message for the rest
import type { Dialog, Entry } from 'tau-client/protocol';

import type {
  ApiChat, ApiFormattedText, ApiMessage, ApiMessageEntity, ApiPageBlock, ApiRichMessage, ApiRichText, ApiThreadInfo,
  ApiUser,
} from '../../api/types';
import type { ThreadReadState } from '../../types';
import type { ApiTauPart, RunSpeed } from './types';
import { ApiMessageEntityTypes, MAIN_THREAD_ID } from '../../api/types';

import { ARCHIVED_FOLDER_ID } from '../../config';
import { formatDuration } from '../components/format';
import { STRINGS } from '../strings';
import { buildMediaRows, readSentFiles, readUserContent } from './attachments';
import { buildMarkdownBlocks, buildParagraph } from './markdown';
import { cleanModelError, compactionError } from './modelErrors';
import { SUBAGENT_REPORT } from './queue';
import {
  callCount, historyCall, historyResult, nestedCall, scriptOutput, scriptSource, timerCallSummary, toolCardTitle,
} from './toolCards';

// The user's own account. Conversation IDs are entry IDs, far below it.
export const ME_ID = '9000000000';
// New Chat's draft, a chat until its conversation exists (session.ts)
export const DRAFT_CHAT_ID = '8999999999';
const MAX_TOOL_OUTPUT = 2000;
// Rows per entry: an entry is one message or several (a user's photos, an album of messages as Telegram sends one), so
// a message's ID is its entry's ID times this, plus its row. Entry IDs stay far below 2^53 / ROWS.
export const ROWS = 32;

export function messageIdOf(entryId: number, row = 0) {
  return entryId * ROWS + row;
}

/** The last ID an entry's rows may take: what is read or sent up to an entry covers all its rows */
export function lastRowIdOf(entryId: number) {
  return entryId * ROWS + ROWS - 1;
}

export function entryIdOf(messageId: number) {
  return Math.floor(messageId / ROWS);
}

export function buildChatId(conversationId: number) {
  return String(conversationId);
}

export function buildTitle(dialog: Dialog) {
  return dialog.title || `Chat ${dialog.conversation.id}`;
}

// Each chat's peer color, by the order members joined the channels it is in (`colorMembers`): its avatar and, in a
// channel, its name, apart from the others there
const memberColors = new Map<number, number>();
// Web A's peer colors in the order a channel's members get them: blue, green, violet, cyan, pink, orange, and red,
// which reads as an error, last
const MEMBER_COLORS = [5, 3, 2, 4, 6, 1, 0];

/**
 * Colors a channel's members by the order they joined, each a color no other member there has while one is left; a
 * chat keeps the color it got first. Returns those colored now, whose users are to be built again.
 */
export function colorMembers(dialog: Dialog) {
  const taken = new Set<number>();
  const colored: number[] = [];
  for (const id of dialog.members ?? []) {
    let color = memberColors.get(id);
    if (color === undefined) {
      color = MEMBER_COLORS.find((each) => !taken.has(each)) ?? MEMBER_COLORS[taken.size % MEMBER_COLORS.length];
      memberColors.set(id, color);
      colored.push(id);
    }
    taken.add(color);
  }
  return colored;
}

export function buildUser(dialog: Dialog): ApiUser {
  const color = memberColors.get(dialog.conversation.id);
  return {
    id: buildChatId(dialog.conversation.id),
    isMin: false,
    type: 'userTypeRegular',
    firstName: buildTitle(dialog),
    phoneNumber: '',
    noStatus: true,
    color: color === undefined ? undefined : { type: 'regular', color },
  };
}

export function buildMe(): ApiUser {
  return {
    id: ME_ID,
    isMin: false,
    isSelf: true,
    type: 'userTypeRegular',
    firstName: 'You',
    phoneNumber: '',
  };
}

/** A draft chat's peer: New Chat's, or an edit's fork before it exists */
export function buildDraftUser(id = DRAFT_CHAT_ID, title: string = STRINGS.NewChat): ApiUser {
  return {
    id,
    isMin: false,
    type: 'userTypeRegular',
    firstName: title,
    phoneNumber: '',
    noStatus: true,
  };
}

export function buildDraftChat(id = DRAFT_CHAT_ID, title: string = STRINGS.NewChat): ApiChat {
  return {
    id,
    type: 'chatTypePrivate',
    title,
    // Joined again after it left the list as its conversation (Web A takes leaving a list as leaving the chat)
    isNotJoined: false,
  };
}

export function buildChat(dialog: Dialog): ApiChat {
  return {
    id: buildChatId(dialog.conversation.id),
    // A channel reads as a group: its messages in bubbles under their senders' names (docs/channels.md)
    type: dialog.channel !== undefined ? 'chatTypeBasicGroup' : 'chatTypePrivate',
    membersCount: dialog.members?.length,
    title: buildTitle(dialog),
    folderId: dialog.archived ? ARCHIVED_FOLDER_ID : undefined,
    isListed: true,
    // Shown again after Hide, which Web A takes as leaving the chat
    isNotJoined: false,
    creationDate: dialog.createdAt ? Math.floor(dialog.createdAt / 1000) : undefined,
  };
}

export function buildReadState(dialog: Dialog): ThreadReadState {
  return {
    unreadCount: dialog.unreadCount,
    hasUnreadMark: dialog.markedUnread,
    lastReadInboxMessageId: dialog.read === undefined ? undefined : lastRowIdOf(dialog.read),
    lastReadOutboxMessageId: dialog.last === undefined ? undefined : lastRowIdOf(dialog.last.id),
  };
}

export function buildThreadInfo(dialog: Dialog): ApiThreadInfo {
  return {
    isCommentsInfo: false,
    chatId: buildChatId(dialog.conversation.id),
    threadId: MAIN_THREAD_ID,
    lastMessageId: dialog.last === undefined ? undefined : messageIdOf(dialog.last.id),
  };
}

/** The chat list's last message, from the Dialog's summary of its newest entry */
export function buildSummaryMessage(dialog: Dialog): ApiMessage | undefined {
  const { last } = dialog;
  if (!last) return undefined;
  return {
    id: messageIdOf(last.id),
    chatId: buildChatId(dialog.conversation.id),
    date: Math.floor((last.timestamp ?? dialog.createdAt ?? Date.now()) / 1000),
    isOutgoing: last.role === 'user',
    senderId: last.role === 'user' ? ME_ID : buildChatId(dialog.conversation.id),
    content: { text: { text: last.text } },
  };
}

// Under a second of writing says too little about the speed
const MIN_WRITING_MS = 1000;

/**
 * The speed of the run that the answer `entryId` ends, as iOS's `RunTiming`: its answers since the run before ended,
 * failed ones left out. `firstTokenMs` is the server's (server/src/timing.ts); answers from before it have none, and
 * their writing is their whole duration.
 */
export function runSpeedOf(entries: Iterable<Entry>, entryId: number): RunSpeed {
  let answers: any[] = [];
  for (const entry of entries) {
    if (entry.id > entryId) break;
    if (entry.kind !== 'pi.assistant') continue;
    const message = (entry.model as any[] | undefined)?.[0];
    if (!message || message.stopReason === 'error') continue;
    if (entry.id < entryId && message.stopReason !== 'toolUse') {
      answers = [];
      continue;
    }
    answers.push(message);
  }
  if (!answers.length) return {};
  let output = 0;
  let writingMs = 0;
  for (const message of answers) {
    if (message.durationMs === undefined) continue;
    output += message.usage?.output ?? 0;
    writingMs += Math.max(0, message.durationMs - (message.firstTokenMs ?? 0));
  }
  return {
    firstTokenMs: answers[0].firstTokenMs,
    tokensPerSecond: writingMs >= MIN_WRITING_MS && output > 0 ? output / (writingMs / 1000) : undefined,
  };
}

/** What building a message needs beyond its entry: from the replica it is in, and the chat list */
export type MessageContext = {
  // Tool results by call ID: a call's result is a later entry, shown in the call's message
  results: Map<string, any>;
  // When the run an assistant entry ends began: its user message's time
  runStartAt: (entryId: number) => number | undefined;
  // A subagent's task, by its conversation, from the call that started it
  subagentTask: (conversationId: number) => string | undefined;
  isBusy: (conversationId: number) => boolean;
  // A chat's title, as the chat list has it now: how a channel shows who said a message and whom it names
  chatTitle: (conversationId: number) => string | undefined;
  // A model error's fate: asked past (another attempt came), pending (the server may ask again), or the run's end
  errorState: (entryId: number) => 'retried' | 'pending' | 'stands';
  // Model errors the server asked past in the run an entry ends
  retriesBefore: (entryId: number) => number;
  // How fast the model answered in the run an entry ends (runSpeedOf)
  runSpeed: (entryId: number) => RunSpeed;
  // The note of a compaction that ended unused after this entry, if any
  compactionNote: (entryId: number) => string | undefined;
  // Entries of versions not shown (`tau.versions`, docs/edits-and-forks.md), and while an edit is on its way, the
  // edited message and what follows it
  isHidden: (entryId: number) => boolean;
  // A user message with other versions: "edited" by its time, Versions in its menu
  isEdited: (entryId: number) => boolean;
};

// The row of an entry a compaction note takes, after the entry's own
const NOTE_ROW = ROWS - 2;

/**
 * What a compaction that ended unused says where the chat was then (docs/compaction.md, iOS's ConversationReplica
 * notes): by `tau.compactions`' records, the newest per entry
 */
export function compactionNotes(records: any[] | undefined) {
  const notes = new Map<number, string>();
  for (const record of records ?? []) {
    if (record.after === undefined) continue;
    const text = record.state === 'stale' ? STRINGS.CompactionStale
      : record.state === 'failed' ? `${STRINGS.CompactionFailedNote}: ${compactionError(String(record.error ?? ''))}`
        .replace(/: $/, '')
        : record.state === 'empty' ? STRINGS.CompactionEmpty : undefined;
    if (text) notes.set(record.after, text);
  }
  return notes;
}

/** A compaction's note after an entry, as a row of the entry's */
export function buildCompactionNote(entry: Entry, text: string): ApiMessage {
  const chatId = buildChatId(entry.conversationId);
  const timestamp = (entry.model as any[] | undefined)?.[0]?.timestamp ?? Date.now();
  return {
    id: messageIdOf(entry.id, NOTE_ROW),
    chatId,
    date: Math.floor(timestamp / 1000),
    isOutgoing: false,
    senderId: chatId,
    content: { text: { text } },
    tau: { role: 'notice', parts: [{ type: 'note', text }] },
  };
}

/** An entry's messages, in order: none for those the chat does not show, several for an album */
export function buildRows(entry: Entry, context: MessageContext): ApiMessage[] {
  // An edit's and a switch's entries carry only the model's context edits
  if (entry.kind === 'tau.edit' || entry.kind === 'tau.version' || context.isHidden(entry.id)) return [];
  let rows = userMediaRows(entry) ?? sentMediaRows(entry)
    ?? [buildMessage(entry, context)].filter((row) => row !== undefined);
  if (entry.kind === 'pi.user' && context.isEdited(entry.id)) rows = rows.map((row) => ({ ...row, isEdited: true }));
  const note = context.compactionNote(entry.id);
  return note ? [...rows, buildCompactionNote(entry, note)] : rows;
}

/** A user message's rows when it has photos or files: the media, the caption with them */
function userMediaRows(entry: Entry) {
  if (entry.kind !== 'pi.user') return undefined;
  const message = (entry.model as any[] | undefined)?.[0];
  const date = Math.floor((message?.timestamp ?? Date.now()) / 1000);
  const { text, photos, documents } = readUserContent(message?.content, entry.conversationId, entry.id, date);
  if (!photos.length && !documents.length) return undefined;
  return buildMediaRows(
    {
      chatId: buildChatId(entry.conversationId), date, isOutgoing: true, senderId: ME_ID,
    },
    (row) => messageIdOf(entry.id, row),
    entry.id,
    text,
    photos,
    documents,
  );
}

/** What send_file sent, from its result or from a script (`tau.files`): the agent's photos and files, with no card */
function sentMediaRows(entry: Entry) {
  const message = (entry.model as any[] | undefined)?.[0];
  const files = entry.kind === 'pi.tool-result' && message?.toolName === 'send_file' ? message.details?.files
    : entry.kind === 'tau.files' ? (entry.data as any)?.files : undefined;
  if (!files) return undefined;
  const date = Math.floor((message?.timestamp ?? Date.now()) / 1000);
  const { photos, documents } = readSentFiles(files, entry.conversationId, date);
  const chatId = buildChatId(entry.conversationId);
  return buildMediaRows(
    { chatId, date, isOutgoing: false, senderId: chatId },
    (row) => messageIdOf(entry.id, row),
    entry.id,
    '',
    photos,
    documents,
  );
}

/** A command's report (server/src/bash.ts): what a call's card shows of a command its call left running */
type CommandReport = { state: string; code?: number; tail: string; startedAt: number; at: number };
type CommandReportData = CommandReport & { command: string; signal?: string };

/** A command's report as a line: "Finished in 1m 0s: sleep 60", what came first, so a long command is what is cut */
export function commandReportText(data: CommandReportData) {
  const command = data.command.split('\n')[0];
  const ran = formatDuration(Math.max(0, data.at - data.startedAt));
  const what = data.state === 'running' ? `Still running, ${ran}`
    : data.state === 'exited' && data.code === 0 ? `Finished in ${ran}`
      : data.state === 'exited' ? `Failed with exit ${data.code} after ${ran}`
        : data.state === 'killed' ? `Killed by ${data.signal} after ${ran}`
          : `Ended without an exit status after ${ran}`;
  return command ? `${what}: ${command}` : what;
}

function commandStatus(command: CommandReport) {
  if (command.state === 'running') return 'running';
  return command.state === 'exited' && command.code === 0 ? 'done' : 'failed';
}

/** An entry's first message, or undefined for those the chat does not show */
export function buildMessage(entry: Entry, context: MessageContext): ApiMessage | undefined {
  const media = userMediaRows(entry);
  if (media) return media[0];
  const message = (entry.model as any[] | undefined)?.[0];
  const chatId = buildChatId(entry.conversationId);
  const base = {
    id: messageIdOf(entry.id),
    chatId,
    date: Math.floor((message?.timestamp ?? Date.now()) / 1000),
  };

  switch (entry.kind) {
    // A subagent's report: an entry of its own kind (server/src/reports.ts), or before it had one a user message
    case 'tau.subagent-report':
    case 'pi.user': {
      const text = userText(message.content);
      const report = SUBAGENT_REPORT.exec(text);
      if (report) {
        // The subagent's card, on the answer's side
        const [, name, conversation, status, answer] = report;
        const answerBlocks = buildMarkdownBlocks(answer.trim());
        return {
          ...base,
          isOutgoing: false,
          senderId: chatId,
          content: {
            richMessage: {
              blocks: [
                buildParagraph(`${name} ${status}`),
                { type: 'blockquoteBlocks', blocks: answerBlocks, caption: { type: 'empty' } },
              ],
            },
          },
          tau: {
            role: 'assistant',
            parts: [{
              type: 'subagent',
              name,
              conversationId: Number(conversation),
              state: status,
              isFailed: status === 'failed',
              task: context.subagentTask(Number(conversation)) ?? 'Subagent',
              answer: answerBlocks,
            }],
          },
        };
      }
      if (entry.kind !== 'pi.user') return undefined;
      return {
        ...base, isOutgoing: true, senderId: ME_ID, content: { text: { text } },
      };
    }
    case 'tau.command': {
      // A command's report, where the agent read it (it woke the agent when idle): a line saying what came
      const text = commandReportText(entry.data as CommandReportData);
      return {
        ...base,
        isOutgoing: false,
        senderId: chatId,
        content: { text: { text } },
        tau: { role: 'notice', parts: [{ type: 'note', text }] },
      };
    }
    case 'pi.assistant': {
      if (message.stopReason === 'error') {
        // Shown only if the run ends on it, as iOS: the model never reads a failed answer, and another attempt
        // replaces it; meanwhile the τ says the server is asking again
        if (context.errorState(entry.id) !== 'stands') return undefined;
        const content = { ...message, errorMessage: undefined };
        return {
          ...base,
          isOutgoing: false,
          senderId: chatId,
          content: { richMessage: buildAssistantRichMessage(message, context.results) },
          tau: {
            role: 'assistant',
            parts: [
              ...buildAssistantParts(content, context),
              { type: 'error', text: cleanModelError(message.errorMessage ?? STRINGS.ModelErrorUnknown) },
            ],
            copyText: assistantText(message),
          },
        };
      }
      const parts = buildAssistantParts(message, context);
      // Only what shows elsewhere (send_file's files): no row
      if (!parts.length) return undefined;
      const isRunEnd = message.stopReason !== 'toolUse';
      const startAt = isRunEnd ? context.runStartAt(entry.id) : undefined;
      const retries = isRunEnd ? context.retriesBefore(entry.id) : 0;
      return {
        ...base,
        isOutgoing: false,
        senderId: chatId,
        content: { richMessage: buildAssistantRichMessage(message, context.results) },
        tau: {
          role: 'assistant',
          parts,
          copyText: assistantText(message),
          runEnd: isRunEnd
            ? {
              workedForMs: startAt !== undefined ? message.timestamp - startAt : undefined,
              retries: retries || undefined,
              ...context.runSpeed(entry.id),
            }
            : undefined,
        },
      };
    }
    case 'pi.tool-result':
    case 'pi.system':
      return undefined;
    case 'pi.compaction': {
      const summary = compactionSummary(userText((entry.model as any[] | undefined)?.[0]?.content ?? ''));
      const blocks = summary ? buildMarkdownBlocks(summary) : [buildParagraph(STRINGS.NoSummary)];
      return {
        ...base,
        isOutgoing: false,
        senderId: chatId,
        content: { richMessage: { blocks } },
        tau: {
          role: 'notice',
          parts: [{ type: 'compaction', reason: String((entry.data as any)?.reason ?? 'manual'), summary: blocks }],
          copyText: summary,
        },
      };
    }
    case 'tau.subagent': {
      // A subagent a script started, sent to or stopped: the card the model's own call has
      const data = entry.data as any;
      const part = buildToolPart(
        { id: data.callId, name: 'subagent', arguments: data },
        data.at ?? Date.now(),
        { details: { conversationId: data.conversationId, model: data.model, thinking: data.thinking } },
        context,
      );
      return part && {
        ...base,
        date: Math.floor((data.at ?? Date.now()) / 1000),
        isOutgoing: false,
        senderId: chatId,
        content: { text: { text: String(data.message ?? data.name) } },
        tau: { role: 'assistant', parts: [part] },
      };
    }
    case 'tau.channel.message': {
      // A channel's message (server/src/channels.ts): the user's as their own, a member's under its name
      const data = entry.data as ChannelMessageData;
      const date = Math.floor(data.at / 1000);
      if (data.from === 'user') {
        return {
          ...base,
          date,
          isOutgoing: true,
          senderId: ME_ID,
          content: { text: buildMentionedText(data.text, context, data.named) },
        };
      }
      // A member's: Web A's group message, a bubble under its sender's name and avatar, the sender's chat a user
      return {
        ...base,
        date,
        isOutgoing: false,
        senderId: buildChatId(data.from.conversationId),
        content: { richMessage: { blocks: buildChannelBlocks(data.text, context, data.named) } },
      };
    }
    case 'tau.timer': {
      // A timer's fire (server/src/timers.ts): it starts a run as a message does; its card says which timer and fire
      const data = entry.data as TimerFireData;
      const prompt = timerPrompt(userText(message.content));
      return {
        ...base,
        isOutgoing: false,
        senderId: chatId,
        content: { text: { text: prompt } },
        tau: {
          role: 'assistant',
          parts: [{
            type: 'timer',
            title: data.title,
            schedule: data.schedule,
            state: `fire ${data.n}${data.late !== undefined && data.late >= LATE_MS ? ', late' : ''}`,
            prompt: buildMarkdownBlocks(prompt),
          }],
          copyText: prompt,
        },
      };
    }
    case 'tau.channel': {
      // A channel's message as this chat got it: the channel, who said it, and what; marked when it names this chat
      const data = entry.data as ChannelDeliveryData;
      const text = buildChannelBlocks(data.text, context, data.named);
      const sender = data.from === 'user' ? { title: STRINGS.ChannelYou } : {
        title: context.chatTitle(data.from) ?? data.title ?? String(data.from),
        conversationId: data.from,
      };
      const isMention = mentionedIn(data.text).includes(entry.conversationId);
      return {
        ...base,
        date: Math.floor(data.at / 1000),
        isOutgoing: false,
        senderId: chatId,
        content: { richMessage: { blocks: text } },
        tau: {
          role: 'assistant',
          parts: [{
            type: 'channel',
            channel: data.channel,
            channelId: data.conversationId,
            entryId: data.entry,
            sender,
            state: isMention ? STRINGS.ChannelMentionedYou : undefined,
            isMention,
            text,
          }],
          copyText: data.text,
        },
      };
    }
    default:
      // Resets and other kinds: a placeholder per kind
      return {
        ...base,
        isOutgoing: false,
        senderId: chatId,
        content: { text: { text: `[${entry.kind}]` } },
        tau: { role: 'notice', parts: [{ type: 'text', blocks: [buildParagraph(`[${entry.kind}]`)] }] },
      };
  }
}

/** The summary the model reads, without durable's wrapper (its SUMMARY_PREFIX and the <summary> tags) */
export function compactionSummary(text: string) {
  const start = text.indexOf('<summary>\n');
  const body = start >= 0 ? text.slice(start + '<summary>\n'.length) : text;
  return body.replace(/\n?<\/summary>\s*$/, '').trim();
}

/** An answer's text as the model wrote it, Markdown and all: what Copy copies */
function assistantText(message: any) {
  return (message.content as any[]).filter((part) => part.type === 'text' && part.text)
    .map((part) => part.text as string).join('\n\n');
}

/** An assistant message as tau's row draws it: thinking, Markdown, and a card per tool call */
export function buildAssistantParts(message: any, context?: MessageContext): ApiTauPart[] {
  const parts: ApiTauPart[] = [];
  for (const part of message.content as any[]) {
    if (part.type === 'thinking' && part.thinking) {
      parts.push({ type: 'thinking', text: part.thinking.trim() });
    } else if (part.type === 'text' && part.text) {
      parts.push({ type: 'text', blocks: buildMarkdownBlocks(part.text) });
    } else if (part.type === 'toolCall') {
      const tool = buildToolPart(part, message.timestamp, context?.results.get(part.id), context);
      if (tool) parts.push(tool);
    }
  }
  if (message.errorMessage) parts.push({ type: 'text', blocks: [buildParagraph(`⚠ ${message.errorMessage}`)] });
  return parts;
}

function buildToolPart(
  call: any, startedAt: number, result: any, context?: MessageContext,
): ApiTauPart | undefined {
  const args = call.arguments ?? {};
  const contentParts: any[] = Array.isArray(result?.content) ? result.content : [];
  // A result's images show in the card, by their entry; its text says the rest
  const images = result?.entry ? contentParts.filter((part) => part.type === 'image').map((part, index) => ({
    id: `m${result.entry.conversationId}.${result.entry.id}.${index}`,
    width: part.media?.width,
    height: part.media?.height,
  })) : [];
  const text = images.length
    ? contentParts.filter((part) => part.type === 'text').map((part) => part.text as string).join('\n')
    : result && userText(result.content);
  // A command its call left running (server/src/bash.ts): its reports say how it goes, the last how it ended
  const command = result?.command as CommandReport | undefined;
  // A command left running: what it wrote, not the note to the model that it runs on
  const shown = result?.running ? text.replace(/<harness>[\s\S]*?<\/harness>/g, '') : text;
  const output = command ? command.tail : result ? shown.replace(/<\/?harness>/g, '').trim() : undefined;
  const status = command ? commandStatus(command)
    : !result || result.running ? 'running' : result.isError ? 'failed' : 'done';
  const base = {
    type: 'tool' as const,
    id: call.id,
    status,
    output,
    durationMs: command && command.state !== 'running' ? command.at - command.startedAt
      : result?.running ? undefined : result?.durationMs,
    ...(status === 'running' && result?.running ? { isBackground: true } : {}),
    startedAt,
    images: images.length ? images : undefined,
  } as const;
  switch (call.name) {
    case 'bash':
      return {
        ...base, title: 'Bash', command: `$ ${String(args.command ?? '').trim()}`, language: 'bash',
      };
    case 'read': {
      // An image: the card shows it, and what pi said of it
      if (images.length) {
        return {
          ...base, title: 'Read', summary: shortPath(args.path), isOutputFromStart: true, outputLines: 2,
        };
      }
      // A file reads from its start, colored by its language; an error as it is
      const lines = output && status === 'done' ? output.split('\n').length : undefined;
      return {
        ...base,
        title: 'Read',
        summary: lines ? `${shortPath(args.path)}  ${lines} lines` : shortPath(args.path),
        outputLanguage: status === 'done' ? languageOfPath(args.path) : undefined,
        isOutputFromStart: true,
        outputLines: 5,
      };
    }
    case 'write': {
      const content = String(args.content ?? '');
      const lines = content ? content.split('\n').length : 0;
      const summary = `${shortPath(args.path)}  ${lines} lines`;
      return {
        ...base,
        title: 'Write',
        summary,
        command: content,
        language: languageOfPath(args.path),
        commandLines: 6,
        output: status === 'failed' ? output : undefined,
      };
    }
    case 'edit': {
      // The result's diff, with line numbers; until it comes, each replacement's old lines and then its new ones
      const diff = typeof result?.details?.diff === 'string' && result.details.diff
        ? result.details.diff as string
        : (Array.isArray(args.edits) ? args.edits : [args]).flatMap((edit: any) => [
          ...String(edit.oldText ?? '').split('\n').map((line: string) => `-${line}`),
          ...String(edit.newText ?? '').split('\n').map((line: string) => `+${line}`),
        ]).join('\n');
      const diffLines: string[] = diff.split('\n');
      const added = diffLines.filter((line) => line.startsWith('+')).length;
      const removed = diffLines.filter((line) => line.startsWith('-')).length;
      return {
        ...base,
        title: 'Edit',
        summary: `${shortPath(args.path)}  +${added} −${removed}`,
        diff,
        output: status === 'failed' ? output : undefined,
      };
    }
    case 'codemode': {
      // The script folded to three lines, a line per call it made, then what it wrote and its error (docs/codemode.md)
      const calls = Array.isArray(result?.details?.calls) ? result.details.calls.map(nestedCall) : [];
      const written = output !== undefined ? scriptOutput(output) : undefined;
      // A failure that does not say it as a script error (a timeout): all of it the error
      const error = status === 'failed' ? written?.error ?? written?.output : undefined;
      return {
        ...base,
        title: 'Code',
        summary: callCount(calls.length),
        isSummaryPlain: true,
        command: scriptSource(String(args.code ?? '')),
        language: 'javascript',
        items: calls.length ? calls : undefined,
        itemsFolded: 'earlierCalls',
        output: (status === 'failed' && !written?.error ? undefined : written?.output) || undefined,
        isOutputFromStart: true,
        outputLines: 3,
        error: error || undefined,
      };
    }
    case 'history_search':
    case 'history_read': {
      // The call in words, then a line per hit or message (docs/history.md); a read names its chat by its title
      const about = historyCall(call.name, args);
      const found = status === 'done' && output ? historyResult(call.name, output) : undefined;
      const isSearch = call.name === 'history_search';
      return {
        ...base,
        title: toolCardTitle(call.name),
        summary: found?.title ?? about.code,
        isSummaryPlain: found?.title ? true : about.isPlain,
        summaryWords: about.words || undefined,
        items: found?.items.length ? found.items : undefined,
        itemsFolded: isSearch ? 'more' : 'earlier',
        itemsEmpty: found && !found.items.length ? (isSearch ? STRINGS.NoResults : STRINGS.NoMessages) : undefined,
        output: found ? undefined : output,
        isOutputFromStart: true,
        outputLines: 3,
      };
    }
    case 'send_file': {
      // What it sent shows as the agent's photos and files (sentMediaRows); a card only when it failed
      if (status !== 'failed') return undefined;
      const names = (Array.isArray(args.paths) ? args.paths : []).map((path: string) => String(path).split('/').pop());
      return {
        ...base, title: toolCardTitle('send_file'), summary: names.join(', '), isOutputFromStart: true,
      };
    }
    case 'channel': {
      // What it said, or that it joined or left, in the card a message it got has (server/src/channels.ts)
      const details = result?.details;
      const isSay = args.action === 'say';
      return {
        type: 'channel',
        action: args.action === 'join' || args.action === 'leave' ? args.action : 'say',
        channel: String(details?.channel ?? args.channel ?? '').replace(/^#/, ''),
        channelId: details?.channelId,
        entryId: details?.entry,
        state: status === 'running' ? (isSay ? STRINGS.ChannelSending : undefined)
          : status === 'failed' || !details ? output : channelCallState(details),
        isWorking: status === 'running',
        isFailed: status === 'failed' || (status === 'done' && !details),
        text: isSay && args.text ? buildChannelBlocks(String(args.text), context) : undefined,
      };
    }
    case 'subagent': {
      const childId = result?.details?.conversationId;
      // A send without a message only switches its model or effort: no work of its own, and its quote is the task
      const isSwitch = args.action === 'send' && !args.message
        && (args.model !== undefined || args.thinking !== undefined);
      const isWorking = !result || (!isSwitch && childId !== undefined && context?.isBusy(childId));
      const task = isSwitch
        ? (childId !== undefined && context?.subagentTask(childId)) || STRINGS.Subagent
        : String(args.message ?? args.task ?? '');
      return {
        type: 'subagent',
        name: String(args.name ?? 'subagent'),
        conversationId: childId,
        state: isSwitch
          ? STRINGS.SubagentSwitched
          : args.action === 'spawn' || !args.action ? (isWorking ? 'working' : '') : String(args.action),
        isWorking,
        isFailed: result?.isError,
        task,
        meta: subagentMeta({ ...args, ...result?.details }),
      };
    }
    case 'timer': {
      // A timer set or changed: its title and its schedule as the server says it, once the result has them
      const timer = result?.details?.timer;
      const isSet = (args.action === 'set' || args.action === 'update') && typeof timer?.schedule === 'string';
      return {
        ...base,
        title: toolCardTitle('timer'),
        summary: isSet ? `${timer.title}  ${timer.schedule}` : timerCallSummary(args),
      };
    }
    default: {
      const summary = Object.values(args).find((value): value is string => typeof value === 'string');
      return {
        ...base, title: call.name === 'code' ? 'Code' : call.name, summary: summary?.split('\n')[0],
      };
    }
  }
}

/** A timer's fire as its entry keeps it (server/src/timers.ts, `TimerFireData`) */
type TimerFireData = { id: number; title: string; schedule: string; n: number; late?: number };
// A fire says it was late from a minute on, as the server's text does
const LATE_MS = 60_000;

/** The prompt in `<tau:timer …>\nprompt\n</tau:timer>`, unescaped as the server escapes it */
function timerPrompt(text: string) {
  const match = /^<tau:timer [^>]*>\n([\s\S]*)\n<\/tau:timer>$/.exec(text.trim());
  return (match?.[1] ?? text).replace(/&lt;(\/?)tau:timer/g, '<$1tau:timer');
}

/** A channel's message in its chat (server/src/channels.ts, `ChannelMessage`) */
type ChannelMessageData = {
  text: string; from: 'user' | { conversationId: number }; title?: string; named?: Named; at: number;
};
/** A channel's message as a member got it (`ChannelDelivery`) */
type ChannelDeliveryData = {
  channel: string;
  conversationId: number;
  entry: number;
  from: number | 'user';
  title?: string;
  named?: Named;
  text: string;
  at: number;
};

// `@812`, a chat named by its conversation, as the server reads it; not inside a word, as in me@5.dev
const MENTION = /(?<![A-Za-z0-9_.-])@(\d+)(?![A-Za-z0-9_])/g;

function mentionedIn(text: string) {
  return [...text.matchAll(MENTION)].map((match) => Number(match[1]));
}

type Named = { conversationId: number; title?: string }[];

/** How a mention reads: the chat's title now, else when the message named it, else its ID */
function mentionTitle(conversationId: number, context?: MessageContext, named?: Named) {
  const title = context?.chatTitle(conversationId)
    ?? named?.find((each) => each.conversationId === conversationId)?.title;
  return `@${title ?? conversationId}`;
}

/** A channel's message as Markdown, each `@812` the chat's title, which opens it (Web A's mention of a user) */
function buildChannelBlocks(text: string, context?: MessageContext, named?: Named): ApiPageBlock[] {
  return replaceMentions(buildMarkdownBlocks(text), context, named) as ApiPageBlock[];
}

// Blocks whose text is code: a mention there is written as it is
const CODE_TYPES = new Set(['preformatted', 'fixed']);

function replaceMentions(value: unknown, context?: MessageContext, named?: Named): unknown {
  if (Array.isArray(value)) return value.map((each) => replaceMentions(each, context, named));
  if (!value || typeof value !== 'object') return value;
  const node = value as Record<string, unknown>;
  if (CODE_TYPES.has(node.type as string)) return value;
  if (node.type === 'plain' && typeof node.text === 'string') {
    const parts: ApiRichText[] = [];
    let last = 0;
    for (const match of node.text.matchAll(MENTION)) {
      if (match.index > last) parts.push({ type: 'plain', text: node.text.slice(last, match.index) });
      const conversationId = Number(match[1]);
      parts.push({
        type: 'mentionName',
        text: { type: 'plain', text: mentionTitle(conversationId, context, named) },
        userId: buildChatId(conversationId),
      });
      last = match.index + match[0].length;
    }
    if (!parts.length) return value;
    if (last < node.text.length) parts.push({ type: 'plain', text: node.text.slice(last) });
    return { type: 'concat', texts: parts };
  }
  return Object.fromEntries(Object.entries(node).map(([key, each]) => [key, replaceMentions(each, context, named)]));
}

/** The user's message in a channel's chat: each `@812` the chat's title, as Web A's mention of a user */
function buildMentionedText(text: string, context: MessageContext, named?: Named): ApiFormattedText {
  const entities: ApiMessageEntity[] = [];
  let shown = '';
  let last = 0;
  for (const match of text.matchAll(MENTION)) {
    shown += text.slice(last, match.index);
    const conversationId = Number(match[1]);
    const title = mentionTitle(conversationId, context, named);
    entities.push({
      type: ApiMessageEntityTypes.MentionName,
      offset: shown.length,
      length: title.length,
      userId: buildChatId(conversationId),
    });
    shown += title;
    last = match.index + match[0].length;
  }
  shown += text.slice(last);
  return { text: shown, entities: entities.length ? entities : undefined };
}

/** What came of a channel call, from its result's details: "to 3 members, woke 1", "quietly, 4 members" */
function channelCallState(details: {
  action?: string; members?: number[]; quiet?: boolean; recipients?: number; skipped?: number; woken?: number[];
}) {
  if (details.action === 'leave') return undefined;
  if (details.action === 'join') {
    const count = details.members?.length ?? 1;
    const members = count <= 1 ? STRINGS.ChannelJoinedOne : STRINGS.ChannelJoined.replace('{n}', String(count));
    return details.quiet ? `${STRINGS.ChannelQuietly}, ${members}` : members;
  }
  const recipients = details.recipients ?? 0;
  // Everyone else here quiet, and none of them named
  const to = recipients === 0 ? (details.skipped ? STRINGS.ChannelToNoOne : STRINGS.ChannelToNone)
    : recipients === 1 ? STRINGS.ChannelToOne : STRINGS.ChannelTo.replace('{n}', String(recipients));
  const woken = details.woken?.length ?? 0;
  return woken ? `${to}, ${STRINGS.ChannelWoke.replace('{n}', String(woken))}` : to;
}

/** What a spawn runs on, or a send switched it to (docs/protocol.md: `model`, `thinking`, `fork`), as iOS's card says it under the task */
function subagentMeta({ model, thinking, fork }: { model?: unknown; thinking?: unknown; fork?: unknown }) {
  const parts = [
    typeof model === 'string' ? model.split('/').pop() : undefined,
    typeof thinking === 'string' ? `${STRINGS.Thinking} ${thinking}` : undefined,
    fork === true ? STRINGS.ForkedFromChat : undefined,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : undefined;
}

// File names to the languages Web A colors (ios/Tau/Chat/MarkdownText.swift `language(forPath:)`)
const LANGUAGES: Record<string, string> = {
  swift: 'swift',
  py: 'python',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  json: 'json',
  md: 'markdown',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  rs: 'rust',
  go: 'go',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  m: 'objectivec',
  mm: 'objectivec',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  rb: 'ruby',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'ini',
  html: 'xml',
  xml: 'xml',
  plist: 'xml',
  svg: 'xml',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
};

export function languageOfPath(path: unknown) {
  const name = (typeof path === 'string' ? path : '').split('/').at(-1)?.toLowerCase() ?? '';
  if (name === 'dockerfile') return 'dockerfile';
  if (name === 'makefile') return 'makefile';
  const extension = name.includes('.') ? name.split('.').at(-1)! : '';
  return LANGUAGES[extension];
}

function shortPath(path: unknown) {
  return (typeof path === 'string' ? path : '').replace(/^\/home\/[^/]+/, '~');
}

export function buildAssistantRichMessage(message: any, results?: Map<string, any>): ApiRichMessage {
  const blocks: ApiPageBlock[] = [];
  // Thinking only when there is nothing else: the chat list's preview is the answer, as the Dialog's summary is
  const hasMore = (message.content as any[]).some((part) => (part.type === 'text' && part.text)
    || part.type === 'toolCall');
  for (const part of message.content as any[]) {
    if (part.type === 'thinking' && part.thinking) {
      if (!hasMore) blocks.push({ type: 'thinking', text: { type: 'plain', text: part.thinking } });
    } else if (part.type === 'text' && part.text) {
      blocks.push(...buildMarkdownBlocks(part.text));
    } else if (part.type === 'toolCall') {
      blocks.push(buildToolBlock(part, results?.get(part.id)));
    }
  }
  if (message.errorMessage) blocks.push(buildParagraph(`⚠ ${cleanModelError(message.errorMessage)}`));
  if (!blocks.length) blocks.push(buildParagraph('…'));
  return { blocks };
}

function buildToolBlock(call: any, result: any) {
  const args = call.name === 'bash' && typeof call.arguments?.command === 'string'
    ? call.arguments.command
    : JSON.stringify(call.arguments ?? {}, undefined, 2);
  const firstString = Object.values(call.arguments ?? {}).find((value) => typeof value === 'string') as string;
  const output = result ? userText(result.content) : undefined;
  const blocks: ApiPageBlock[] = [
    { type: 'preformatted', text: { type: 'plain', text: args }, language: '' },
  ];
  if (output) {
    const clipped = output.length > MAX_TOOL_OUTPUT ? `${output.slice(0, MAX_TOOL_OUTPUT)}\n…` : output;
    blocks.push({ type: 'preformatted', text: { type: 'plain', text: clipped }, language: '' });
  }
  const status = !result ? ' …' : result.isError ? ' ✗' : '';
  const summary = (call.name === 'bash' ? args : firstString ?? '').split('\n')[0].slice(0, 60);
  return {
    type: 'details' as const,
    title: { type: 'plain' as const, text: `🔧 ${call.name}: ${summary}${status}` },
    blocks,
  };
}

export function userText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => (part.type === 'text' ? part.text : part.type === 'image' ? '[image]' : ''))
    .join('');
}
