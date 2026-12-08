// What deserves a look, worked out from what the observatory already has: a chat whose calls keep failing or that
// retries now, a call that waits long for its first token, first tokens slow across a model's recent calls, a large
// prompt written again when nothing explains it (no compaction before it), tools that keep failing, and a tool that has
// run a long time (often a wait on purpose, so only a note). Each has a key that names the occasion, so one let go
// stays gone while a new occasion of the same kind comes back.
import type { Dialog } from "tau-client/protocol.ts";
import { formatCost, formatDuration, missOf, modelName } from "@/tau/format";
import type { Doing, Request, ToolSpan } from "@/tau/store";

export type Severity = "failure" | "warning" | "note";

export type Alert = {
	key: string;
	severity: Severity;
	conversationId?: number;
	title: string;
	detail: string;
	/** When it began, for its age */
	since: number;
	/** The call to show for it */
	rowKey?: string;
	/** Its title says how long already: no age beside it */
	timed?: true;
};

const FAILURE_STREAK = 3;
const TOOL_FAILURE_STREAK = 5;
const LONG_TOOL_MS = 10 * 60_000;
const FIRST_TOKEN_WAIT_MS = 90_000;
const SLOW_FIRST_TOKEN_MS = 20_000;
const SLOW_SAMPLE = 10;
const RECENT_MS = 30 * 60_000;
const MISS_COST = 1;
/** A compaction this shortly before a cache miss explains it: the context is new */
const COMPACTION_EXPLAINS_MS = 15 * 60_000;

function shortError(error: string): string {
	const sentence = error.replace(/https?:\/\/\S+/g, "").match(/^.+?[.!?](?=\s|$)/)?.[0] ?? error;
	return sentence.length > 100 ? `${sentence.slice(0, 99)}…` : sentence;
}

function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function alertsOf(requests: Request[], tools: ToolSpan[], doing: Map<number, Doing>, now: number): Alert[] {
	const alerts: Alert[] = [];
	const byChat = new Map<number, Request[]>();
	for (const request of requests) if (request.kind === undefined) (byChat.get(request.conversationId) ?? byChat.set(request.conversationId, []).get(request.conversationId)!).push(request);

	for (const [id, calls] of byChat) {
		// Newest first, as the store has them
		const finished = calls.filter((request) => !request.running);
		const streak: Request[] = [];
		for (const request of finished) {
			if (request.error === undefined) break;
			streak.push(request);
		}
		if (streak.length >= FAILURE_STREAK && now - streak[0].at < 6 * 3600_000) {
			const oldest = streak[streak.length - 1];
			alerts.push({ key: `failing:${id}:${oldest.key}`, severity: "failure", conversationId: id, title: `${streak.length} calls failed in a row`, detail: shortError(streak[0].error!), since: oldest.at, rowKey: streak[0].rowKey });
		}
		const running = calls.find((request) => request.running);
		const what = doing.get(id);
		if (running !== undefined && what?.retry !== undefined) {
			alerts.push({ key: `retrying:${running.rowKey}`, severity: "warning", conversationId: id, title: "Retrying", detail: shortError(what.retry), since: running.at, rowKey: running.rowKey });
		} else if (running !== undefined && what?.text === "waiting for the first token" && now - running.at > FIRST_TOKEN_WAIT_MS) {
			alerts.push({ key: `waiting:${running.rowKey}`, severity: "warning", conversationId: id, title: `No first token for ${formatDuration(now - running.at)}`, detail: modelName(running.model), since: running.at, rowKey: running.rowKey, timed: true });
		}
	}

	// First tokens slow across a model's last calls: the provider, more likely than a chat
	const byModel = new Map<string, Request[]>();
	for (const request of requests) {
		if (request.kind !== undefined || request.running || request.firstTokenMs === undefined || now - request.at > RECENT_MS || request.model === undefined) continue;
		const list = byModel.get(request.model) ?? byModel.set(request.model, []).get(request.model)!;
		if (list.length < SLOW_SAMPLE) list.push(request);
	}
	for (const [model, sample] of byModel) {
		if (sample.length < SLOW_SAMPLE) continue;
		const typical = median(sample.map((request) => request.firstTokenMs!));
		if (typical > SLOW_FIRST_TOKEN_MS) {
			const since = sample[sample.length - 1].at;
			alerts.push({ key: `slow:${model}:${Math.floor(since / 3600_000)}`, severity: "warning", title: `${modelName(model)}: first tokens slow`, detail: `median ${formatDuration(typical)} over its last ${sample.length} calls`, since });
		}
	}

	// A large prompt written again with no compaction before it to explain it
	const compactions = requests.filter((request) => request.kind === "compaction");
	for (const request of requests) {
		if (request.kind !== undefined || request.running || now - request.at > 3600_000 || !missOf(request)) continue;
		const written = (request.usage?.cost as Record<string, number | undefined> | undefined)?.cacheWrite ?? 0;
		if (written < MISS_COST) continue;
		const explained = compactions.some((compaction) => compaction.conversationId === request.conversationId && compaction.at <= request.at && request.at - compaction.at < COMPACTION_EXPLAINS_MS);
		if (explained) continue;
		alerts.push({
			key: `miss:${request.key}`,
			severity: "warning",
			conversationId: request.conversationId,
			title: `Cache miss: ${formatCost(written)} to write the prompt again`,
			detail: `${Math.round(((request.usage?.cacheWrite ?? 0) + (request.usage?.input ?? 0)) / 1000)}k tokens not read from the cache`,
			since: request.at,
			rowKey: request.rowKey,
		});
	}

	// Tools: one failing again and again, and one running a long time
	const toolsByChat = new Map<number, ToolSpan[]>();
	for (const tool of tools) (toolsByChat.get(tool.conversationId) ?? toolsByChat.set(tool.conversationId, []).get(tool.conversationId)!).push(tool);
	for (const [id, list] of toolsByChat) {
		const finished = list.filter((tool) => tool.end !== undefined).sort((a, b) => b.start - a.start);
		const streak: ToolSpan[] = [];
		for (const tool of finished) {
			if (!tool.failed) break;
			streak.push(tool);
		}
		if (streak.length >= TOOL_FAILURE_STREAK && now - streak[0].end! < 3600_000) {
			const oldest = streak[streak.length - 1];
			alerts.push({ key: `toolfail:${id}:${oldest.key}`, severity: "warning", conversationId: id, title: `${streak.length} tool calls failed in a row`, detail: `${streak[0].name}  ${streak[0].preview}`, since: oldest.start, rowKey: streak[0].callerKey });
		}
		for (const tool of list) {
			if (tool.end !== undefined || now - tool.start < LONG_TOOL_MS) continue;
			alerts.push({ key: `long:${tool.key}`, severity: "note", conversationId: id, title: `${tool.name} running for ${formatDuration(now - tool.start)}`, detail: tool.preview, since: tool.start, rowKey: tool.callerKey, timed: true });
		}
	}

	const rank: Record<Severity, number> = { failure: 0, warning: 1, note: 2 };
	return alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || b.since - a.since);
}

/** The chat an alert is about, by name */
export function alertChat(alert: Alert, dialogs: Map<number, Dialog>): string | undefined {
	if (alert.conversationId === undefined) return undefined;
	const dialog = dialogs.get(alert.conversationId);
	const name = dialog?.title ?? `#${alert.conversationId}`;
	return dialog?.conversation.owner === undefined ? name : name.split(":")[0];
}
