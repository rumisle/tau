// The calls on a time axis: a lane per chat, its subagents' lanes under it, each call a bar from its start to its end
// in its chat's hue (its dot's), light while it waited for the first token and solid while it wrote. The gaps in a lane are its
// tools and its waits. A call being answered grows to now in blue; a failed one is red. Cache refreshes and compactions,
// which have no duration in the ledger, are thin marks. The right edge is now; a click on a bar shows the call.
import { useMemo, useState } from "react";
import type { Dialog } from "tau-client/protocol.ts";
import { ChatDot, chatBarColors } from "@/components/colors";
import { cn } from "@/lib/utils";
import { formatCost, formatDuration, formatTime, modelLabel } from "@/tau/format";
import type { Request } from "@/tau/store";
import { useNow } from "@/tau/useNow";

export const SPANS = [
	{ label: "5m", ms: 5 * 60_000 },
	{ label: "15m", ms: 15 * 60_000 },
	{ label: "1h", ms: 3600_000 },
	{ label: "6h", ms: 6 * 3600_000 },
	{ label: "24h", ms: 24 * 3600_000 },
];

/** Steps for the axis's ticks, the first that gives at most eight */
const STEPS = [10_000, 30_000, 60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 15 * 60_000, 30 * 60_000, 3600_000, 2 * 3600_000, 3 * 3600_000];

type Row = { request: Request; title: string };
type Lane = { conversationId: number; title: string; depth: number; requests: Request[] };

/** Lanes of the calls in the window: chats by their latest call, each chat's subagents right under it */
function lanesOf(rows: Row[], dialogs: Map<number, Dialog>, from: number): Lane[] {
	const byChat = new Map<number, { title: string; requests: Request[]; latest: number }>();
	for (const { request, title } of rows) {
		const end = request.running ? Date.now() : request.at + (request.durationMs ?? 0);
		if (end < from) continue;
		const lane = byChat.get(request.conversationId) ?? byChat.set(request.conversationId, { title, requests: [], latest: 0 }).get(request.conversationId)!;
		lane.requests.push(request);
		lane.latest = Math.max(lane.latest, end);
	}
	const ownerOf = (id: number) => dialogs.get(id)?.conversation.owner?.conversationId;
	const rootOf = (id: number) => {
		let root = id;
		for (let owner = ownerOf(root); owner !== undefined && byChat.has(owner); owner = ownerOf(root)) root = owner;
		return root;
	};
	const latestOfTree = new Map<number, number>();
	for (const [id, lane] of byChat) latestOfTree.set(rootOf(id), Math.max(latestOfTree.get(rootOf(id)) ?? 0, lane.latest));
	const depthOf = (id: number) => {
		let depth = 0;
		for (let owner = ownerOf(id); owner !== undefined && byChat.has(owner); owner = ownerOf(owner)) depth++;
		return depth;
	};
	const lanes: Lane[] = [];
	const visit = (id: number) => {
		const lane = byChat.get(id)!;
		lanes.push({ conversationId: id, title: depthOf(id) > 0 ? (dialogs.get(id)?.title ?? lane.title).split(":")[0] : lane.title, depth: depthOf(id), requests: lane.requests });
		const children = [...byChat.keys()].filter((child) => ownerOf(child) === id).sort((a, b) => byChat.get(b)!.latest - byChat.get(a)!.latest);
		for (const child of children) visit(child);
	};
	const roots = [...latestOfTree.keys()].sort((a, b) => latestOfTree.get(b)! - latestOfTree.get(a)!);
	for (const root of roots) visit(root);
	return lanes;
}

function ticksOf(from: number, to: number, most: number): { ticks: number[]; step: number } {
	const step = STEPS.find((each) => (to - from) / each <= most) ?? STEPS[STEPS.length - 1];
	const ticks: number[] = [];
	// On round times of the clock, in the local zone
	const offset = new Date().getTimezoneOffset() * 60_000;
	for (let tick = Math.ceil((from - offset) / step) * step + offset; tick <= to; tick += step) ticks.push(tick);
	return { ticks, step };
}

/** A tick's time: with seconds only when the ticks are less than a minute apart */
function tickLabel(tick: number, step: number): string {
	return new Date(tick).toLocaleTimeString("en-GB", step < 60_000 ? { hour: "2-digit", minute: "2-digit", second: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
}

function describe(request: Request): string {
	const { day, time } = formatTime(request.at);
	const parts = [request.entryId === undefined ? modelLabel(request) : `${request.entryId}  ${modelLabel(request)}`, `${day} ${time}`];
	if (request.running) parts.push("answering");
	else if (request.kind === undefined) parts.push(`first token ${formatDuration(request.firstTokenMs)}, total ${formatDuration(request.durationMs)}`);
	parts.push(formatCost(request.usage?.cost?.total));
	if (request.error && !request.running) parts.push(request.error.slice(0, 200));
	return parts.join("\n");
}

const LABEL_WIDTH = "w-32 md:w-56";

export function Timeline({ rows, dialogs, span, selectedKey, onSelect, phone }: { rows: Row[]; dialogs: Map<number, Dialog>; span: number; selectedKey?: string; onSelect: (key: string) => void; phone: boolean }) {
	const now = useNow(span <= 15 * 60_000 ? 250 : 1000);
	const from = now - span;
	const lanes = useMemo(() => lanesOf(rows, dialogs, from), [rows, dialogs, from]);
	const { ticks, step } = ticksOf(from, now, phone ? 3 : 8);
	const x = (time: number) => `${Math.max(0, Math.min(100, ((time - from) / span) * 100))}%`;
	const [hover, setHover] = useState<number | undefined>(undefined);
	return (
		<div className="min-h-0 flex-1 overflow-auto">
			<div className="md:min-w-[640px]">
				{/* The axis */}
				<div className="sticky top-0 z-10 flex border-b bg-background">
					<div className={cn("shrink-0 px-4 py-2 text-xs text-muted-foreground", LABEL_WIDTH)}>{lanes.length} chats</div>
					<div className="relative mr-4 flex-1">
						{ticks.map((tick) => (
							<span key={tick} className="absolute top-2 -translate-x-1/2 font-mono text-[11px] text-muted-foreground tabular-nums" style={{ left: x(tick) }}>
								{tickLabel(tick, step)}
							</span>
						))}
					</div>
				</div>
				{lanes.length === 0 ? (
					<p className="p-6 text-sm text-muted-foreground">No calls in this window.</p>
				) : (
					lanes.map((lane) => (
						<div key={lane.conversationId} className={cn("flex h-8 items-center border-b border-border/60", hover === lane.conversationId && "bg-muted/40")} onPointerEnter={() => setHover(lane.conversationId)} onPointerLeave={() => setHover(undefined)}>
							<div className={cn("flex shrink-0 items-center truncate px-4 text-[12.5px]", LABEL_WIDTH)} style={{ paddingLeft: 16 + lane.depth * 14 }}>
								<ChatDot conversationId={lane.conversationId} />
								<span className={cn("truncate", lane.depth > 0 && "text-muted-foreground")}>{lane.title}</span>
							</div>
							<div className="relative mr-4 h-full flex-1">
								{ticks.map((tick) => (
									<span key={tick} className="absolute inset-y-0 w-px bg-border/50" style={{ left: x(tick) }} />
								))}
								{lane.requests.map((request) => (
									<Bar key={request.rowKey} request={request} now={now} x={x} selected={request.rowKey === selectedKey} onSelect={() => onSelect(request.rowKey)} />
								))}
							</div>
						</div>
					))
				)}
				<div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 text-[11.5px] text-muted-foreground">
					<span>Each chat in its color:</span>
					<span className="flex items-center gap-1.5">
						<span className="inline-block h-2 w-4 rounded-[2px] bg-foreground/20" />
						waiting for the first token
					</span>
					<span className="flex items-center gap-1.5">
						<span className="inline-block h-2 w-4 rounded-[2px] bg-foreground/70" />
						writing
					</span>
					<span className="flex items-center gap-1.5">
						<span className="inline-block h-2.5 w-px bg-foreground/50" />
						cache refresh or compaction
					</span>
					<span>gaps: tools and waits</span>
				</div>
			</div>
		</div>
	);
}

function Bar({ request, now, x, selected, onSelect }: { request: Request; now: number; x: (time: number) => string; selected: boolean; onSelect: () => void }) {
	const title = describe(request);
	if (request.kind !== undefined) {
		return (
			<button type="button" title={title} onClick={onSelect} className={cn("absolute top-1/2 h-3.5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-[1px] bg-foreground/35 hover:bg-foreground/70", selected && "bg-foreground ring-2 ring-foreground/30")} style={{ left: x(request.at) }} />
		);
	}
	const end = request.running ? now : request.at + (request.durationMs ?? 0);
	const firstAt = request.firstTokenMs === undefined ? undefined : request.at + request.firstTokenMs;
	const failed = request.error !== undefined && !request.running;
	const { solid, light } = chatBarColors(request.conversationId);
	const left = x(request.at);
	const width = `max(calc(${x(end)} - ${left}), 3px)`;
	const split = firstAt === undefined || end <= request.at ? 0 : Math.min(1, (firstAt - request.at) / (end - request.at));
	return (
		<button
			type="button"
			title={title}
			onClick={onSelect}
			className={cn("absolute top-1/2 flex h-3 -translate-y-1/2 overflow-hidden rounded-[3px] ring-1 ring-background hover:brightness-110", selected && "ring-2 ring-foreground ring-offset-1 ring-offset-background")}
			style={{ left, width }}
		>
			{request.running ? (
				<span className="h-full w-full animate-pulse bg-blue-500/70" />
			) : failed ? (
				<span className="h-full w-full bg-red-500/80" />
			) : (
				<>
					<span className={cn("h-full", light)} style={{ width: `${split * 100}%` }} />
					<span className={cn("h-full flex-1", solid)} />
				</>
			)}
		</button>
	);
}
