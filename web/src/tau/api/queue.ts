// The messages waiting for the agent (docs/sending.md "What the user sees"): the panel above the field shows them, not
// the transcript, until the model has them. As iOS's `ConversationReplica.queue`.
import type { OutgoingMessage, SendMode } from 'tau-client/outbox';
import type { JsonObject } from 'tau-client/protocol';

import { readUserContent } from './attachments';

export type QueuedMessage = {
  // Stable across the switch from on its way to queued: the request ID, or `s<submissionId>` for another device's
  id: string;
  mode: SendMode;
  text: string;
  fileCount: number;
  // On its way to the server: the clock; queued: a check
  isSending: boolean;
  // The outbox's message, when this device sent it
  outgoingId?: string;
  submissionId?: number;
  // A subagent's report the server queued (server/src/subagent.ts): kept through Stop, and never the user's to edit
  isReport?: boolean;
};

/** A subagent's report as the server submits it: `<subagent name="…" conversation="…" status="…">answer</subagent>` */
// Newer reports have `then="…"` after `status`: what the subagent does next, for the model.
export const SUBAGENT_REPORT
  = /^<subagent name="([^"]*)" conversation="(\d+)" status="(\w+)"[^>]*>([\s\S]*)<\/subagent>$/;

const CHANNEL_DELIVERY
  = /^<tau:channel name="#([^"]*)" from="([^"]*)"(?: title="([^"]*)")?[^>]*>\n?([\s\S]*?)\n?<\/tau:channel>$/;

/**
 * A channel's message as the server delivers it to a member (server/src/channels.ts, `deliveryText`), as the panel says
 * it: who said what where, `#tau Fix the build: …`; undefined for any other text
 */
export function channelDeliveryText(text: string) {
  const match = CHANNEL_DELIVERY.exec(text);
  if (!match) return undefined;
  const [, channel, from, title, body] = match;
  const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  const sender = from === 'user' ? 'You' : unescape(title ?? from);
  return `#${unescape(channel)} ${sender}: ${body.replace(/&lt;(\/?)tau:channel/g, '<$1tau:channel')}`;
}

/** Whether a message on its way shows in the panel rather than as a bubble */
export function isInQueue(item: OutgoingMessage) {
  return item.showsInQueue && (item.state.type === 'pending' || item.state.type === 'queued');
}

function fromItem(item: OutgoingMessage, isSending: boolean, submissionId?: number): QueuedMessage {
  return {
    id: item.requestId,
    mode: item.mode,
    text: item.text,
    fileCount: item.uploads?.length ?? 0,
    isSending,
    outgoingId: item.requestId,
    submissionId,
  };
}

/**
 * The queue: the server's inbox in its order (`pi.inbox.items`, only steers and follow-ups), this device's messages
 * matched to them, then this device's messages still on their way to it. `isSynced`: the inbox is current, so a queued
 * message not in it has left it (its record is on the way).
 */
export function buildQueue(inbox: JsonObject[], items: OutgoingMessage[], isSynced: boolean): QueuedMessage[] {
  const result: QueuedMessage[] = [];
  const shown = new Set<string>();
  const bySubmission = new Map<number, OutgoingMessage>();
  for (const item of items) {
    if (item.submissionId !== undefined && !bySubmission.has(item.submissionId)) {
      bySubmission.set(item.submissionId, item);
    }
  }
  for (const raw of inbox) {
    const submissionId = raw.id as number | undefined;
    const mode = raw.mode as string | undefined;
    if (submissionId === undefined || (mode !== 'steer' && mode !== 'followUp')) continue;
    // Input placed as an entry of its own kind is not the user's: a subagent's or a command's report, a channel's
    // message (server/src/reports.ts). It waits for the agent's next step, but not in the user's queue
    if (raw.entry !== undefined) continue;
    const item = bySubmission.get(submissionId);
    if (item) {
      shown.add(item.requestId);
      if (item.state.type !== 'withdrawing') result.push(fromItem(item, false, submissionId));
    } else {
      const { text, photos, documents } = readUserContent(raw.content, 0, 0, 0);
      // A channel's message the server queued for this chat: who said what, kept through Stop as a report
      const delivered = channelDeliveryText(text);
      result.push({
        id: `s${submissionId}`,
        mode,
        text: delivered ?? text,
        fileCount: photos.length + documents.length,
        isSending: false,
        submissionId,
        ...(SUBAGENT_REPORT.test(text) || delivered ? { isReport: true } : {}),
      });
    }
  }
  for (const item of [...items].sort((a, b) => a.seq - b.seq)) {
    if (shown.has(item.requestId) || !isInQueue(item)) continue;
    if (item.state.type === 'queued') {
      if (isSynced && !item.needsRefresh) continue;
      result.push(fromItem(item, false, item.state.submissionId));
    } else {
      result.push(fromItem(item, true));
    }
  }
  return result;
}

/** One line for the panel and the menu: the text, or what it carries */
export function queuedPreview(queued: QueuedMessage) {
  const report = SUBAGENT_REPORT.exec(queued.text);
  const text = (report ? `${report[1]} ${report[3]}: ${report[4]}` : queued.text).replace(/\s+/g, ' ').trim();
  if (text) return text;
  return queued.fileCount > 1 ? `${queued.fileCount} files` : 'File';
}
