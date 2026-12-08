// What works now: first what deserves a look (src/tau/alerts.ts), each a click from its call and let go with its ×;
// then each working conversation under the one that started it (a subagent under its leader), what it is doing and for
// how long. Below, the idle chats whose prompt cache is still warm, and for how long: a reply to one of them now is
// cheap.
import { useState } from "react";
import { X } from "lucide-react";
import type { Dialog, JsonObject } from "tau-client/protocol.ts";
import { cn } from "@/lib/utils";
import { Elapsed } from "@/components/Elapsed";
import { formatDuration, modelName } from "@/tau/format";
import { type Alert, alertChat, alertsOf } from "@/tau/alerts";
import { type Doing, observatory, type Request, type ToolSpan } from "@/tau/store";
import { useNow } from "@/tau/useNow";

type Props = { dialogs: Map<number, Dialog>; doing: Map<number, Doing>; requests: Request[]; tools: ToolSpan[] };

const DISMISSED_KEY = "observatory.dismissedAlerts";

/** The alerts let go, by key, with when: kept two days, longer than any occasion lasts */
function useDismissed() {
	const [dismissed, setDismissed] = useState<Record<string, number>>(() => {
		try {
			const all = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "{}") as Record<string, number>;
			return Object.fromEntries(Object.entries(all).filter(([, at]) => Date.now() - at < 2 * 86_400_000));
		} catch {
			return {};
		}
	});
	const dismiss = (key: string) => {
		const next = { ...dismissed, [key]: Date.now() };
		localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
		setDismissed(next);
	};
	return { dismissed, dismiss };
}

const SEVERITY_BAR: Record<Alert["severity"], string> = { failure: "bg-red-500", warning: "bg-amber-500", note: "bg-muted-foreground/40" };

function AlertRow({ alert, chat, now, onDismiss }: { alert: Alert; chat?: string; now: number; onDismiss: () => void }) {
	return (
		<div
			className={cn("group flex gap-3 border-b border-border/60 py-2 pr-2 pl-4", alert.rowKey !== undefined && "cursor-pointer hover:bg-muted/50")}
			onClick={() => alert.rowKey !== undefined && observatory.focus(alert.rowKey)}
		>
			<span className={cn("w-0.5 shrink-0 self-stretch rounded-full", SEVERITY_BAR[alert.severity])} />
			<div className="min-w-0 flex-1">
				<div className="flex items-baseline gap-2">
					<span className={cn("truncate text-[13px] font-medium", alert.severity === "failure" && "text-red-600 dark:text-red-400")}>{alert.title}</span>
					{!alert.timed && <span className="ml-auto shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums">{formatDuration(Math.max(0, now - alert.since))} ago</span>}
				</div>
				<div className="flex gap-2 text-[12px] text-muted-foreground">
					{chat !== undefined && <span className="max-w-[45%] shrink-0 truncate">{chat}</span>}
					<span className="min-w-0 truncate font-mono text-[11.5px]">{alert.detail}</span>
				</div>
			</div>
			<button
				type="button"
				title="Let go"
				onClick={(event) => {
					event.stopPropagation();
					onDismiss();
				}}
				className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-60 hover:bg-muted hover:text-foreground hover:opacity-100"
			>
				<X className="size-3.5" />
			</button>
		</div>
	);
}

type Node = { dialog: Dialog; children: Node[] };

/** The working conversations and their ancestors, as trees under the top-level chats */
function workingTrees(dialogs: Map<number, Dialog>): Node[] {
	const keep = new Set<number>();
	for (const dialog of dialogs.values()) {
		if (!dialog.busy) continue;
		for (let id: number | undefined = dialog.conversation.id; id !== undefined && !keep.has(id); id = dialogs.get(id)?.conversation.owner?.conversationId) keep.add(id);
	}
	const nodes = new Map<number, Node>();
	for (const id of keep) {
		const dialog = dialogs.get(id);
		if (dialog !== undefined) nodes.set(id, { dialog, children: [] });
	}
	const roots: Node[] = [];
	for (const node of nodes.values()) {
		const owner = node.dialog.conversation.owner?.conversationId;
		const parent = owner === undefined ? undefined : nodes.get(owner);
		(parent?.children ?? roots).push(node);
	}
	const order = (a: Node, b: Node) => (b.dialog.last?.id ?? 0) - (a.dialog.last?.id ?? 0);
	const sort = (list: Node[]) => {
		list.sort(order);
		for (const node of list) sort(node.children);
	};
	sort(roots);
	return roots;
}

function name(dialog: Dialog): string {
	const title = dialog.title ?? `#${dialog.conversation.id}`;
	return dialog.conversation.owner === undefined ? title : title.split(":")[0];
}

function WorkingRow({ node, doing, now, depth }: { node: Node; doing: Map<number, Doing>; now: number; depth: number }) {
	const { dialog } = node;
	const what = doing.get(dialog.conversation.id);
	return (
		<>
			<div className="flex items-start gap-3 border-b border-border/60 py-2 pr-4 hover:bg-muted/50" style={{ paddingLeft: 16 + depth * 18 }}>
				<span className={cn("mt-1.5 inline-block size-2 shrink-0 rounded-full", dialog.busy ? "animate-pulse bg-blue-500" : "bg-muted-foreground/30")} />
				<div className="min-w-0 flex-1">
					<div className="flex items-baseline gap-2">
						<span className="truncate text-[13px] font-medium">{name(dialog)}</span>
						<span className="ml-auto shrink-0 font-mono text-[11.5px] text-muted-foreground">{modelName(dialog.agent.model?.modelId)}</span>
					</div>
					{dialog.busy && (
						<div className="flex gap-2 font-mono text-[12px] text-muted-foreground">
							<span className={cn("truncate", what?.retry && "text-amber-600 dark:text-amber-400")}>{what?.retry ? `retrying: ${what.retry}` : (what?.text ?? "working")}</span>
							{what?.since !== undefined && (
								<span className="ml-auto shrink-0 tabular-nums">
									<Elapsed since={what.since} />
								</span>
							)}
						</div>
					)}
				</div>
			</div>
			{node.children.map((child) => (
				<WorkingRow key={child.dialog.conversation.id} node={child} doing={doing} now={now} depth={depth + 1} />
			))}
		</>
	);
}

/**
 * Until when an idle chat's cache stays warm; undefined when it is cold or unknown. Refreshes kept on between runs
 * (docs/cache.md) make it last past one lifetime: the server says until when (`until`, the idle window's last refresh
 * plus the lifetime). Without them it is the entry's own expiry, a lifetime after its last read or write.
 */
function warmUntil(dialog: Dialog, now: number): number | undefined {
	const cache = dialog.cache as JsonObject | undefined;
	const at = cache?.at as number | undefined;
	const ttl = cache?.ttl as number | undefined;
	if (at === undefined || ttl === undefined) return undefined;
	const until = cache?.warming && typeof cache.until === "number" ? cache.until : at + ttl;
	return until > now ? until : undefined;
}

export function RunningPane({ dialogs, doing, requests, tools }: Props) {
	const trees = workingTrees(dialogs);
	const now = useNow(1000);
	const { dismissed, dismiss } = useDismissed();
	const alerts = alertsOf(requests, tools, doing, now).filter((alert) => dismissed[alert.key] === undefined);
	const warm = [...dialogs.values()]
		.filter((dialog) => !dialog.busy && !dialog.hidden && warmUntil(dialog, now) !== undefined)
		.sort((a, b) => warmUntil(b, now)! - warmUntil(a, now)!);
	return (
		<div className="h-full min-h-0 overflow-y-auto">
			{alerts.length > 0 && (
				<>
					<h2 className="flex items-baseline gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
						<span className="font-medium text-foreground">Attention</span>
						<span>worth a look</span>
						<span className="ml-auto font-mono tabular-nums">
							<span className="text-foreground">{alerts.length}</span>
						</span>
					</h2>
					{alerts.map((alert) => (
						<AlertRow key={alert.key} alert={alert} chat={alertChat(alert, dialogs)} now={now} onDismiss={() => dismiss(alert.key)} />
					))}
				</>
			)}
			<h2 className="hidden items-baseline gap-2 border-b px-4 py-2 text-xs text-muted-foreground md:flex">
				<span className="font-medium text-foreground">Working</span>
				<span>conversations running now</span>
				<span className="ml-auto font-mono tabular-nums">
					<span className="text-foreground">{[...dialogs.values()].filter((dialog) => dialog.busy).length}</span> working
				</span>
			</h2>
			{trees.length === 0 ? (
				<p className="px-4 py-3 text-sm text-muted-foreground">Nothing is running.</p>
			) : (
				trees.map((node) => <WorkingRow key={node.dialog.conversation.id} node={node} doing={doing} now={now} depth={0} />)
			)}
			{warm.length > 0 && (
				<>
					<h2 className="flex items-baseline gap-2 border-b px-4 pb-2 pt-5 text-xs text-muted-foreground">
						<span className="font-medium text-foreground">Warm cache</span>
						<span>idle, a reply is cheap for the time left</span>
					</h2>
					{warm.map((dialog) => {
						const cache = dialog.cache as JsonObject;
						return (
							<div key={dialog.conversation.id} className="flex items-baseline gap-3 border-b border-border/60 px-4 py-1.5">
								<span className="min-w-0 flex-1 truncate text-[13px]">{name(dialog)}</span>
								{cache.warming === true && <span className="shrink-0 text-[12px] text-muted-foreground">refreshed</span>}
								<span className="w-16 shrink-0 text-right font-mono text-[12px] tabular-nums">{formatDuration(warmUntil(dialog, now)! - now)}</span>
							</div>
						);
					})}
				</>
			)}
		</div>
	);
}
