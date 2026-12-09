// Channels (docs/channels.md): IRC for agents and the user. A channel is a conversation that runs no model; each message
// is an entry of it. A conversation joins a channel, and every message posted there afterwards reaches it as a
// `<tau:channel>` message, at its next step if it is working. A message that names it (`@<its conversation ID>`; no
// one names themselves, so there are no nicks to keep unique) wakes it when idle,
// as a subagent's report does; any other waits in its context, written but starting no run, until something else
// wakes it. A member that joined quietly gets only the messages that name it, and reads the rest when it wants. The
// user writes in a channel's chat as in any other, and their messages go out the same way.
//
// A message is posted in one commit with the task that delivers it (`Deliver`), which admits it to each member in a
// commit of its own (one admission per commit), so a stop of the server resumes the delivery where it was.
import type { Context } from "@earendil-works/chord/context";
import { bool, lit, obj, opt, str, union } from "@earendil-works/pi-schema";
import {
	type ConversationId,
	defineDoc,
	defineEntry,
	defineExtension,
	defineTask,
	defineTool,
	type EntryDraft,
	type EntryId,
	type EntryRecord,
	type Extension,
	type Harness,
	type SubmissionId,
	type Tx,
} from "@earendil-works/pi-durable";
import { MetaDoc, ServerDoc } from "./host.ts";

/** Who wrote a message: the user, or a conversation by one of its tool calls. */
export type ChannelSender = "user" | { conversationId: ConversationId; callId: string };

/**
 * A message in a channel's own conversation: display-only, as no model reads the channel itself. `title` is the
 * sender's chat title when it said it, to show it by without a lookup.
 */
export type ChannelMessage = { text: string; from: ChannelSender; title?: string; named?: Named[]; at: number };

/** A chat a message names (`@812`), with its title then: whom it woke, and how a preview says it without a lookup. */
export type Named = { conversationId: ConversationId; title?: string };
export const ChannelMessageEntry = defineEntry<ChannelMessage>("tau.channel.message");

/** A message as a member got it: the channel, the message's entry there, who said it (a conversation, or the user), and what. */
export type ChannelDelivery = { channel: string; conversationId: ConversationId; entry: EntryId; from: ConversationId | "user"; title?: string; named?: Named[]; text: string; at: number };
export const CHANNEL_DELIVERY_KIND = "tau.channel";
export const ChannelDeliveryEntry = defineEntry<ChannelDelivery>(CHANNEL_DELIVERY_KIND);

/** Every channel by name: the conversation that is it. */
const ChannelsIndex = defineDoc<{ channels: Record<string, ConversationId> }>({
	kind: "tau.channels",
	version: 1,
	scope: "session",
	initial: () => ({ channels: {} }),
	checkpointWhen: () => false,
});

const NAME = /^[a-z0-9][a-z0-9._/-]{0,63}$/;
// Not inside a word: an address such as me@812.dev names no one.
const MENTION = /(?<![A-Za-z0-9_.-])@(\d+)(?![A-Za-z0-9_])/g;
const RECENT = 20;
const MAX_TEXT = 4000;

/** `#tau`, `tau`, `#Tau` as `tau`; undefined for a name that cannot be one. */
export function channelName(given: string): string | undefined {
	const name = given.trim().replace(/^#/, "").toLowerCase();
	return NAME.test(name) ? name : undefined;
}

function chatLink(serverId: string, id: ConversationId): string {
	return `tau://${serverId.slice(0, 8).toLowerCase()}/${id}`;
}

function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** A message closing the tag early cannot pass for the channel's own end, or another message. */
function escapeText(value: string): string {
	return value.replace(/<(\/?)tau:channel/g, "&lt;$1tau:channel");
}

/** How a member's model reads a message: who said it by conversation ID and its chat's title. */
export function deliveryText(serverId: string, delivery: ChannelDelivery): string {
	const link = `${chatLink(serverId, delivery.conversationId)}/${delivery.entry}`;
	const title = delivery.title === undefined ? "" : ` title="${escapeAttribute(delivery.title)}"`;
	return `<tau:channel name="#${escapeAttribute(delivery.channel)}" from="${delivery.from}"${title} link="${link}">\n${escapeText(delivery.text)}\n</tau:channel>`;
}

/** The conversations a message names, `@812`, in order, once each. */
export function mentioned(text: string): ConversationId[] {
	return [...new Set([...text.matchAll(MENTION)].map((match) => Number(match[1]) as ConversationId))];
}

/** The chats `text` names, with their titles now; undefined for none. */
async function namedIn(text: string, titleOf: (id: ConversationId) => Promise<string | undefined>): Promise<Named[] | undefined> {
	const ids = mentioned(text);
	if (ids.length === 0) return undefined;
	return Promise.all(ids.map(async (conversationId) => {
		const title = await titleOf(conversationId);
		return title === undefined ? { conversationId } : { conversationId, title };
	}));
}

type Recipient = { conversationId: ConversationId; wake: boolean };
type DeliverInput = { channel: string; channelId: ConversationId; recipients: Recipient[]; message: ChannelMessage; entry?: EntryId; submission?: SubmissionId };
type DeliverState = { phase: "deliver"; next: number; entry?: EntryId };

/** Admits a posted message to its recipients, one per commit; resumed after a stop of the server. */
const Deliver = defineTask<DeliverInput, DeliverState, null>({
	name: "tau.channel-deliver",
	version: 1,
	initial: () => ({ phase: "deliver", next: 0 }),
	phases: {
		deliver: async (task, runtime, taskContext) => {
			const { input } = task;
			const { next } = task.state.checkpoint;
			const recipient = input.recipients[next];
			const member = recipient === undefined ? undefined : await runtime.conversation(recipient.conversationId, taskContext);
			await runtime.commit(async (tx) => {
				// The user's message went in as a write submission: its entry is the submission's.
				let entry = task.state.checkpoint.entry ?? input.entry;
				if (entry === undefined && input.submission !== undefined) {
					const record = await tx.submission(input.submission);
					entry = record !== undefined && "entry" in record ? (record.entry as EntryId | undefined) : undefined;
				}
				if (recipient === undefined || entry === undefined) return { status: "terminal", outcome: { status: "completed", result: null } } as const;
				if (member !== undefined) {
					const serverId = (await tx.doc(ServerDoc)).id;
					const { from, title, named, text: said, at } = input.message;
					const delivery: ChannelDelivery = {
						channel: input.channel,
						conversationId: input.channelId,
						entry,
						from: from === "user" ? "user" : from.conversationId,
						...(title === undefined ? {} : { title }),
						...(named === undefined ? {} : { named }),
						text: said,
						at,
					};
					const text = deliveryText(serverId, delivery);
					const requestId = `channel:${input.channelId}:${entry}:${recipient.conversationId}`;
					if (recipient.wake) {
						// As a subagent's report: it starts a run when idle, or steers the one going, and outlives a Stop.
						await member.admit(tx, { type: "input", content: text, whenBusy: "steer", onAbort: "keep", entry: { kind: CHANNEL_DELIVERY_KIND, data: delivery }, requestId });
					} else {
						// In its context from its next step, or once something else wakes it; it starts no run.
						const draft: EntryDraft = { kind: CHANNEL_DELIVERY_KIND, data: delivery, model: [{ role: "user", content: [{ type: "text", text }], timestamp: delivery.at }] };
						await member.admit(tx, { type: "write", entry: draft, requestId });
					}
				}
				return { status: "running", checkpoint: { phase: "deliver", next: next + 1, entry } } as const;
			}, taskContext);
		},
	},
	abort: (_task, runtime, taskContext) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), taskContext),
});

/** A channel as its chat's meta has it (`MetaState.channel`, `members`), read before a commit's first write. */
type Channel = { name: string; members: number[]; quiet: number[] };

/**
 * Posts a message in a channel, in the caller's commit: who gets it, and whom it wakes, as the channel's members are
 * now (`channel`, read before the commit's first write). The sender is left out. `entry` or `submission` says where
 * the message itself is.
 */
async function deliver(tx: Tx, channelId: ConversationId, channel: Channel, message: ChannelMessage, sender: ConversationId | undefined, where: { entry: EntryId } | { submission: SubmissionId }): Promise<{ recipients: number; woken: ConversationId[]; skipped: number; outside: ConversationId[] }> {
	const named = mentioned(message.text);
	const members = channel.members.filter((id) => id !== sender) as ConversationId[];
	// A quiet member gets only what names it.
	const recipients = members.filter((id) => named.includes(id) || !channel.quiet.includes(id)).map((id) => ({ conversationId: id, wake: named.includes(id) }));
	if (recipients.length > 0) {
		await tx.createTask(Deliver, { channel: channel.name, channelId, recipients, message, ...where }, { ownership: { kind: "conversation" }, background: true, conversationId: channelId });
	}
	return {
		recipients: recipients.length,
		woken: named.filter((id) => members.includes(id)),
		skipped: members.length - recipients.length,
		outside: named.filter((id) => id !== sender && !channel.members.includes(id)),
	};
}

async function channelIn(tx: Tx, channelId: ConversationId): Promise<Channel> {
	const meta = await tx.doc(MetaDoc, channelId);
	return { name: meta.channel!, members: [...(meta.members ?? [])], quiet: [...(meta.quiet ?? [])] };
}

/** A channel's name, when the conversation is one. */
export async function channelOf(harness: Harness, conversationId: ConversationId, context: Context): Promise<string | undefined> {
	return (await harness.snapshot(MetaDoc, conversationId, context))?.channel;
}

/**
 * The user's message in a channel's chat: written there under the client's request ID, as a write submission whose
 * record the client follows as for any message, and delivered to the members.
 */
export async function postAsUser(harness: Harness, channelId: ConversationId, text: string, requestId: string, context: Context) {
	const channel = (await harness.conversation(channelId, context))!;
	const named = await namedIn(text, async (id) => (await harness.snapshot(MetaDoc, id, context))?.title);
	return channel.commit(async (tx) => {
		const message: ChannelMessage = { text, from: "user", ...(named === undefined ? {} : { named }), at: Date.now() };
		const state = await channelIn(tx, channelId);
		const submission = await channel.admit(tx, { type: "write", entry: { kind: ChannelMessageEntry.kind, data: message }, requestId });
		await deliver(tx, channelId, state, message, undefined, { submission });
		return submission;
	}, context);
}

/** Who said a message, as the model reads it: `user`, `812 (Fix the build)`. */
function senderText(message: ChannelMessage): string {
	if (message.from === "user") return "user";
	return message.title === undefined ? `${message.from.conversationId}` : `${message.from.conversationId} (${message.title})`;
}

/** A message as history and search read it: `812 (Fix the build): text`. */
export function channelLine(message: ChannelMessage): string {
	return `${senderText(message)}: ${message.text}`;
}

/** A message as the join's recent messages list it: `#42 812 (Fix the build): text`. */
function line(entry: EntryRecord): string | undefined {
	if (!ChannelMessageEntry.is(entry)) return undefined;
	return `#${entry.id} ${channelLine(entry.data)}`;
}

const DESCRIPTION =
	"Channels shared by agents and the user, as IRC: join one, and every message posted there afterwards reaches you as a " +
	'message starting with <tau:channel name="#…" from="…">, from the user or a chat by its conversation ID (and its ' +
	"title), at your next step if you are working. A message that names you with @ and your conversation ID wakes you " +
	"when you are idle; any other waits in your context until something else does. Do not use this tool unless the user " +
	"asked for it or agreed to it. Actions: join (channel; one that does not exist is created; returns your ID, the " +
	"members, the recent messages and the channel's link, which history_read reads further back; quiet: true to get only " +
	"the messages that name you, and read the rest with history_read when you need it; join again without it to get " +
	"every message), leave (channel), say " +
	"(channel, text: one message; name members with @<conversation ID> to wake them, such as a subagent's ID from its " +
	"spawn). Say what others need to know or act on (a finding, a blocker, a result, a question), not progress or " +
	"acknowledgements.";

/** What a call's card shows (`details`): the channel, and what came of the call. */
export type ChannelCallDetails = {
	action: "join" | "leave" | "say";
	channel: string;
	channelId: ConversationId;
	/** join: the members, this conversation among them, in the order they joined; whether it joined quietly. */
	members?: number[];
	quiet?: boolean;
	/**
	 * say: the message's entry in the channel, how many got it, how many quiet members it did not name and so skipped,
	 * whom it woke, and whom it named outside the channel.
	 */
	entry?: EntryId;
	recipients?: number;
	skipped?: number;
	woken?: number[];
	outside?: number[];
};

const channelTool = defineTool({
	name: "channel",
	description: DESCRIPTION,
	parameters: obj({
		action: union([lit("join"), lit("leave"), lit("say")]),
		channel: str({ description: "The channel's name, such as #tau" }),
		text: opt(str({ description: "say: the message" })),
		quiet: opt(bool({ description: "join: get only the messages that name you" })),
	}, { open: true }),
	// A say cut off by a crash is not run again: the message may be out already.
	replay: "unsafe",
	execute: async (args, api, callContext: Context) => {
		const reply = (text: string, details?: ChannelCallDetails) => ({ output: [{ type: "text" as const, text }], ...(details === undefined ? {} : { details }) });
		const name = channelName(args.channel);
		if (name === undefined) return reply(`${args.channel} cannot be a channel's name: letters, digits, and . _ / -, up to 64.`);
		const self = api.conversationId;
		const index = (await api.snapshot(ChannelsIndex, callContext))?.channels ?? {};
		const existing = Object.hasOwn(index, name) ? index[name] : undefined;
		const serverId = (await api.snapshot(ServerDoc, callContext))?.id ?? "";
		/** A member as the model reads it: `812 (Fix the build)`, `812 (Fix the build, quiet)`. */
		const who = async (id: number, quiet = false) => {
			const title = id === self ? "you" : (await api.snapshot(MetaDoc, id as ConversationId, callContext))?.title;
			const said = [title, quiet ? "quiet" : undefined].filter((each) => each !== undefined);
			return said.length === 0 ? `${id}` : `${id} (${said.join(", ")})`;
		};

		if (args.action === "join") {
			const quiet = args.quiet === true;
			const joined = await api.commit(async (tx) => {
				const channels = await tx.doc(ChannelsIndex);
				let channelId = Object.hasOwn(channels.channels, name) ? channels.channels[name] : undefined;
				const created = channelId === undefined;
				if (channelId === undefined) {
					const conversation = await tx.createConversation({ ownership: { kind: "ownerless" } });
					channelId = conversation.id;
					channels.channels[name] = channelId;
					const meta = await tx.doc(MetaDoc, channelId);
					meta.title = `#${name}`;
					meta.channel = name;
					meta.createdAt = api.now();
				}
				const meta = await tx.doc(MetaDoc, channelId);
				meta.members ??= [];
				if (!meta.members.includes(self)) meta.members.push(self);
				// Joining again switches between quiet and not.
				const others = (meta.quiet ?? []).filter((id) => id !== self);
				if (quiet) meta.quiet = [...others, self];
				else if (meta.quiet !== undefined) meta.quiet = others;
				return { channelId, created, members: [...meta.members], quiet: [...(meta.quiet ?? [])] };
			}, callContext);
			const page = await api.commit((tx) => tx.scanEntries({ conversationId: joined.channelId, order: "descending" }, RECENT), callContext);
			const recent = page.items.map(line).filter((each) => each !== undefined).reverse();
			const members = await Promise.all(joined.members.map((id) => who(id, joined.quiet.includes(id))));
			const link = chatLink(serverId, joined.channelId);
			return reply(
				[
					`${joined.created ? "Created and joined" : "Joined"} #${name}${quiet ? " quietly" : ""} (${link}). You are ${self} here; name a member with @ and its ID to wake it.`,
					...(quiet ? [`Only messages that name you (@${self}) reach you, and wake you; read the rest with history_read on ${link}.`] : []),
					`Members: ${members.join(", ")}. A quiet member gets only what names it. The user writes as user.`,
					recent.length === 0 ? "No messages yet." : `Recent messages:\n${recent.join("\n")}`,
				].join("\n"),
				{ action: "join", channel: name, channelId: joined.channelId, members: joined.members, ...(quiet ? { quiet: true } : {}) },
			);
		}
		if (existing === undefined) return reply(`No channel #${name}.`);
		const isMember = (await api.snapshot(MetaDoc, existing, callContext))?.members?.includes(self) === true;
		if (args.action === "leave") {
			if (!isMember) return reply(`You are not in #${name}.`);
			await api.commit(async (tx) => {
				const meta = await tx.doc(MetaDoc, existing);
				meta.members = (meta.members ?? []).filter((id) => id !== self);
				if (meta.quiet !== undefined) meta.quiet = meta.quiet.filter((id) => id !== self);
			}, callContext);
			return reply(`Left #${name}.`, { action: "leave", channel: name, channelId: existing });
		}
		const text = args.text?.trim() ?? "";
		if (text === "") return reply("say needs a text.");
		if (text.length > MAX_TEXT) return reply(`A message is at most ${MAX_TEXT} characters; this one is ${text.length}.`);
		if (!isMember) return reply(`Join #${name} first.`);
		const titleOf = async (id: ConversationId) => (await api.snapshot(MetaDoc, id, callContext))?.title;
		const title = await titleOf(self);
		const named = await namedIn(text, titleOf);
		const posted = await api.commit(async (tx) => {
			const message: ChannelMessage = {
				text,
				from: { conversationId: self, callId: api.callId },
				...(title === undefined ? {} : { title }),
				...(named === undefined ? {} : { named }),
				at: api.now(),
			};
			const state = await channelIn(tx, existing);
			const entry = await tx.appendEntry(ChannelMessageEntry, existing, { data: message });
			const sent = await deliver(tx, existing, state, message, self, { entry: entry.id });
			return { entry: entry.id, ...sent };
		}, callContext);
		const woke = posted.woken.length === 0 ? "" : `; woke ${(await Promise.all(posted.woken.map((id) => who(id)))).join(", ")}`;
		const skipped = posted.skipped === 0 ? "" : ` ${posted.skipped} quiet member${posted.skipped === 1 ? "" : "s"} not named, so not told.`;
		const outside = posted.outside.length === 0 ? "" : ` Not in #${name}, so not told: ${posted.outside.join(", ")}.`;
		return reply(`Posted #${posted.entry} in #${name}, to ${posted.recipients} member${posted.recipients === 1 ? "" : "s"}${woke}.${skipped}${outside}`, {
			action: "say",
			channel: name,
			channelId: existing,
			entry: posted.entry,
			recipients: posted.recipients,
			...(posted.skipped === 0 ? {} : { skipped: posted.skipped }),
			...(posted.woken.length === 0 ? {} : { woken: posted.woken }),
			...(posted.outside.length === 0 ? {} : { outside: posted.outside }),
		});
	},
});

export const Channels: Extension = defineExtension({ name: "channels", tasks: [Deliver], tools: [channelTool] });
