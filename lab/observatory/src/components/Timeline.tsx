// The calls and tools on a time axis, drawn on a canvas as Perfetto draws its tracks (its slice track, time axis, WASD
// navigation and area selection, after its sources; the ported parts are in src/timeline/). A lane per chat, its
// subagents' under it, in an order that stays. In a lane each model call is a slice in the chat's color, lighter while
// it waited for the first token and named for what it did (the tools it called, or its answer); each tool run is a grey
// slice named for the tool and what it was asked, and tools that ran side by side stack. A slice still going grows to
// now and fades at its end. Cache refreshes and compactions are marks under the lane.
//
// W and S zoom about the pointer, A and D pan, as do Shift-dragging, a sideways scroll and a pinch; the view goes no
// further than a little past now, and reads older calls when it reaches the oldest. It stays where it is put unless
// Follow keeps now at its right edge. Dragging selects a span: its length on the axis, and below, how each chat spent
// it. A click on a call shows it; on a tool, the call that asked for it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dialog } from "tau-client/protocol.ts";
import { chatColor, chatHex } from "@/components/colors";
import { cn } from "@/lib/utils";
import { formatCost, formatDuration, formatTime, modelLabel } from "@/tau/format";
import { observatory, type Report, type Request, type ToolSpan } from "@/tau/store";
import { KeyboardNavigation } from "@/timeline/wasd";
import { generateTicks, maxMajorTicks, patternFor, tickLabel } from "@/timeline/ticks";

type Row = { request: Request; title: string };

export const SPANS = [
	{ label: "5m", ms: 5 * 60_000 },
	{ label: "15m", ms: 15 * 60_000 },
	{ label: "1h", ms: 3600_000 },
	{ label: "6h", ms: 6 * 3600_000 },
	{ label: "24h", ms: 24 * 3600_000 },
];

// Perfetto's slice layout: padding above and below, the slice height, and a gap between stacked rows
const PADDING = 3;
const SLICE_HEIGHT = 18;
const ROW_GAP = 2;
/** The strip under a lane for the requests that are no answers */
const INSTANT_STRIP = 9;
// Perfetto's: adjacent slices keep a pixel between them; text only in slices this wide
const SLICE_GAP_PX = 1;
const SLICE_MIN_WIDTH_FOR_TEXT_PX = 5;
// Perfetto's timeline: the shortest window, the gap kept past the end, and the eased jump's length
const MIN_DURATION = 50;
const MAX_DURATION = 7 * 24 * 3600_000;
const GUTTER_FRACTION = 0.02;
/** How far past now the view may go, as a share of its width */
const FUTURE_FRACTION = 0.1;
const ANIMATION_DURATION_MS = 300;
const WHEEL_ZOOM_SPEED = -0.02;
const AXIS_HEIGHT = 28;

type Item = (
	| { kind: "call"; request: Request; depth: number; label: string }
	| { kind: "tool"; tool: ToolSpan; depth: number }
	| { kind: "instant"; request: Request }
) & {
	/** Faded: the filter's text names other slices in its lane, and not the chat */
	dim?: boolean;
};
/** A leader starting or writing to a subagent, and its answer coming back: an arrow from one slice to another */
type Flow = { from: { conversationId: number; item: Item }; to: { conversationId: number; item: Item }; kind: "spawn" | "send" | "report"; failed?: boolean };
type Lane = { conversationId: number; title: string; depth: number; rows: number; hasInstants: boolean; items: Item[]; top: number; height: number; parent?: number };
type View = { start: number; duration: number };
type Span = { from: number; to: number };

const RUNNING_END = Number.POSITIVE_INFINITY;

function endOf(item: Item, now: number): number {
	if (item.kind === "call") return item.request.running ? now : item.request.at + (item.request.durationMs ?? 0);
	if (item.kind === "tool") return item.tool.end ?? now;
	return item.request.at;
}

function startOf(item: Item): number {
	return item.kind === "tool" ? item.tool.start : item.request.at;
}

const STOPS: Record<string, string> = { stop: "answer", length: "hit the output limit", aborted: "stopped", error: "failed" };

/** What a call did, for its slice: the tools it called, or how it ended */
function callLabel(request: Request, called: string[] | undefined): string {
	if (request.running) return "answering";
	if (request.error !== undefined) return `failed: ${request.error.split(/(?<=\.)\s/)[0]}`;
	if (called !== undefined && called.length > 0) {
		const counts = new Map<string, number>();
		for (const name of called) counts.set(name, (counts.get(name) ?? 0) + 1);
		return `→ ${[...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join(", ")}`;
	}
	return STOPS[request.stopReason ?? ""] ?? request.stopReason ?? "call";
}

/** Stacks a lane's slices: calls on the first row, tools on the first row free when they start */
function stack(calls: Request[], tools: ToolSpan[], calledBy: Map<string, string[]>): { items: Item[]; rows: number } {
	const all: { start: number; end: number; item: Item }[] = [
		...calls.map((request) => ({
			start: request.at,
			end: request.running ? RUNNING_END : request.at + (request.durationMs ?? 0),
			item: { kind: "call", request, depth: 0, label: callLabel(request, calledBy.get(request.key)) } as Item,
		})),
		...tools.map((tool) => ({ start: tool.start, end: tool.end ?? RUNNING_END, item: { kind: "tool", tool, depth: 0 } as Item })),
	].sort((a, b) => a.start - b.start);
	const rowEnds: number[] = [];
	for (const each of all) {
		let depth = 0;
		if (each.item.kind === "tool") while (rowEnds[depth] !== undefined && rowEnds[depth] > each.start + 1) depth++;
		rowEnds[depth] = Math.max(rowEnds[depth] ?? 0, each.end);
		(each.item as { depth: number }).depth = depth;
	}
	return { items: all.map((each) => each.item), rows: Math.max(1, rowEnds.length) };
}

function laneHeight(rows: number, hasInstants: boolean): number {
	return PADDING * 2 + rows * SLICE_HEIGHT + (rows - 1) * ROW_GAP + (hasInstants ? INSTANT_STRIP : 0);
}

/** Perfetto's cropText: as many characters as fit, with an ellipsis when cut */
function cropText(text: string, charWidth: number, width: number): string {
	const max = Math.floor(width / charWidth) - 1;
	if (text.length <= max) return text;
	if (max <= 1) return "";
	return `${text.slice(0, max - 1)}…`;
}

type Theme = { foreground: string; background: string; muted: string; border: string; tool: string; toolText: string; toolFailed: string; toolFailedText: string; overlay: string; now: string; selection: string; selectionEdge: string };

function readTheme(): Theme {
	const style = getComputedStyle(document.documentElement);
	const dark = document.documentElement.classList.contains("dark") || matchMedia("(prefers-color-scheme: dark)").matches;
	const css = (name: string) => style.getPropertyValue(name).trim();
	return {
		foreground: css("--foreground") || (dark ? "#fafafa" : "#0a0a0a"),
		background: css("--background") || (dark ? "#0a0a0a" : "#ffffff"),
		muted: css("--muted-foreground") || "#737373",
		border: css("--border") || (dark ? "#262626" : "#e5e5e5"),
		tool: dark ? "#3f3f46" : "#e4e4e7",
		toolText: dark ? "#e4e4e7" : "#3f3f46",
		toolFailed: dark ? "#7f1d1d" : "#fecaca",
		toolFailedText: dark ? "#fecaca" : "#991b1b",
		overlay: dark ? "rgba(0,0,0,0.45)" : "rgba(255,255,255,0.55)",
		now: dark ? "rgba(96,165,250,0.7)" : "rgba(37,99,235,0.6)",
		selection: dark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.05)",
		selectionEdge: dark ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)",
	};
}

function percent(part: number, whole: number): string {
	return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "";
}

function describe(item: Item, now: number): string[] {
	if (item.kind === "tool") {
		const { tool } = item;
		return [`${tool.name}${tool.failed ? " (failed)" : ""}`, tool.preview, tool.end === undefined ? `running for ${formatDuration(now - tool.start)}` : formatDuration(tool.end - tool.start)].filter(Boolean);
	}
	const { request } = item;
	const { day, time } = formatTime(request.at);
	const lines = [item.kind === "call" ? `${modelLabel(request)}  ${item.label}` : modelLabel(request), `${day} ${time}`];
	if (request.running) lines.push(`answering for ${formatDuration(now - request.at)}`);
	else if (item.kind === "call") {
		const total = request.durationMs ?? 0;
		const first = request.firstTokenMs;
		lines.push(first === undefined ? `total ${formatDuration(total)}` : `first token ${formatDuration(first)} (${percent(first, total)}), writing ${formatDuration(total - first)} (${percent(total - first, total)})`);
		lines.push(`total ${formatDuration(total)}`);
	}
	if (!request.running) lines.push(formatCost(request.usage?.cost?.total));
	return lines;
}

/** The length of [from, to) that a set of intervals covers, overlaps counted once */
function covered(intervals: [number, number][], from: number, to: number): number {
	const clipped = intervals.map(([a, b]) => [Math.max(a, from), Math.min(b, to)] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
	let total = 0;
	let end = -Infinity;
	for (const [a, b] of clipped) {
		if (b <= end) continue;
		total += b - Math.max(a, end);
		end = b;
	}
	return total;
}

type Breakdown = { lane: Lane; waiting: number; writing: number; tools: number; idle: number; calls: number; cost: number };

/** How a lane spent a span: waiting for first tokens, writing, running tools, and neither */
function breakdown(lane: Lane, span: Span, now: number): Breakdown {
	const callIntervals: [number, number][] = [];
	const waitIntervals: [number, number][] = [];
	const toolIntervals: [number, number][] = [];
	let calls = 0;
	let cost = 0;
	for (const item of lane.items) {
		const start = startOf(item);
		const end = endOf(item, now);
		if (item.kind === "instant") {
			if (start >= span.from && start < span.to) cost += item.request.usage?.cost?.total ?? 0;
			continue;
		}
		if (end <= span.from || start >= span.to) continue;
		if (item.kind === "tool") {
			toolIntervals.push([start, end]);
			continue;
		}
		calls++;
		cost += item.request.usage?.cost?.total ?? 0;
		callIntervals.push([start, end]);
		if (item.request.firstTokenMs !== undefined) waitIntervals.push([start, start + item.request.firstTokenMs]);
	}
	const length = span.to - span.from;
	const model = covered(callIntervals, span.from, span.to);
	const waiting = covered(waitIntervals, span.from, span.to);
	const busy = covered([...callIntervals, ...toolIntervals], span.from, span.to);
	return { lane, waiting, writing: model - waiting, tools: busy - model, idle: length - busy, calls, cost };
}

const ACTIVE_KEY = "observatory.timelineLanes";

/** The lanes with a slice or a mark in view, and the chats over them, in their order */
function activeLanes(lanes: Lane[], view: View, now: number): Lane[] {
	const from = view.start;
	const to = view.start + view.duration;
	const active = new Set<number>();
	for (const lane of lanes) {
		if (lane.items.some((item) => startOf(item) <= to && endOf(item, now) >= from)) active.add(lane.conversationId);
	}
	// A subagent's chat shows over it
	for (const lane of lanes) if (active.has(lane.conversationId)) for (let parent = lane.parent; parent !== undefined; parent = lanes.find((each) => each.conversationId === parent)?.parent) active.add(parent);
	return lanes.filter((lane) => active.has(lane.conversationId));
}

export function Timeline({
	rows,
	tools,
	reports,
	query,
	dialogs,
	selectedKey,
	onSelect,
	phone,
	hasOlder,
	loadingOlder,
	completeSince,
	visible,
}: {
	rows: Row[];
	tools: ToolSpan[];
	reports: Report[];
	/** The filter's text: chats it names show whole, other slices it names stand out and the rest fade */
	query: string;
	dialogs: Map<number, Dialog>;
	selectedKey?: string;
	onSelect: (key: string) => void;
	phone: boolean;
	hasOlder: boolean;
	loadingOlder: boolean;
	completeSince: number;
	/** Shown: hidden, it draws nothing and takes no keys, and keeps its view for when it is shown again */
	visible: boolean;
}) {
	const labelWidth = phone ? 120 : 220;
	const view = useRef<View>({ start: Date.now() - 15 * 60_000 * (1 - GUTTER_FRACTION), duration: 15 * 60_000 });
	const [follow, setFollow] = useState(false);
	const followRef = useRef(follow);
	followRef.current = follow;
	const root = useRef<HTMLDivElement>(null);
	const trackBox = useRef<HTMLDivElement>(null);
	const surface = useRef<HTMLDivElement>(null);
	const tracksCanvas = useRef<HTMLCanvasElement>(null);
	const axisCanvas = useRef<HTMLCanvasElement>(null);
	const tooltip = useRef<HTMLDivElement>(null);
	const width = useRef(0);
	const hovered = useRef<Item | undefined>(undefined);
	const frame = useRef<number | undefined>(undefined);
	const theme = useRef<Theme | undefined>(undefined);
	// The span selected, as it is dragged, and once let go, for the table under the lanes
	const selecting = useRef<Span | undefined>(undefined);
	const [span, setSpan] = useState<Span | undefined>(undefined);
	const spanRef = useRef(span);
	spanRef.current = span;
	const visibleRef = useRef(visible);
	visibleRef.current = visible;
	const olderRef = useRef({ hasOlder, loadingOlder, completeSince });
	olderRef.current = { hasOlder, loadingOlder, completeSince };

	// Lanes in an order that stays: each by its latest call when first seen, so a chat that goes on keeps its place and
	// a new one comes in where its time puts it; subagents under their chat
	const order = useRef(new Map<number, number>());
	const { lanes: allLanes, earliest, flows } = useMemo(() => {
		const byChat = new Map<number, { title: string; calls: Request[]; instants: Request[]; latest: number }>();
		let earliest = Number.POSITIVE_INFINITY;
		for (const { request, title } of rows) {
			const lane = byChat.get(request.conversationId) ?? byChat.set(request.conversationId, { title, calls: [], instants: [], latest: 0 }).get(request.conversationId)!;
			if (request.kind === undefined) lane.calls.push(request);
			else lane.instants.push(request);
			lane.latest = Math.max(lane.latest, request.at);
			earliest = Math.min(earliest, request.at);
		}
		const toolsByChat = new Map<number, ToolSpan[]>();
		const calledBy = new Map<string, string[]>();
		for (const tool of tools) {
			if (!byChat.has(tool.conversationId)) continue;
			(toolsByChat.get(tool.conversationId) ?? toolsByChat.set(tool.conversationId, []).get(tool.conversationId)!).push(tool);
			if (tool.callerKey !== undefined) (calledBy.get(tool.callerKey) ?? calledBy.set(tool.callerKey, []).get(tool.callerKey)!).push(tool.name);
		}
		for (const [id, lane] of byChat) if (!order.current.has(id)) order.current.set(id, lane.latest);
		const rank = (a: number, b: number) => order.current.get(b)! - order.current.get(a)!;
		const ownerOf = (id: number) => dialogs.get(id)?.conversation.owner?.conversationId;
		const children = new Map<number | undefined, number[]>();
		for (const id of byChat.keys()) {
			const owner = ownerOf(id);
			const parent = owner !== undefined && byChat.has(owner) ? owner : undefined;
			(children.get(parent) ?? children.set(parent, []).get(parent)!).push(id);
		}
		const result: Lane[] = [];
		const visit = (id: number, depth: number, parent?: number) => {
			const lane = byChat.get(id)!;
			const { items, rows: stacked } = stack(lane.calls, toolsByChat.get(id) ?? [], calledBy);
			// Refreshes and compactions come from the ledger as far back as any chat's calls were read; a chat's own calls may
			// not go back as far yet, and marks with none of their calls around would mislead: those wait for the calls
			const firstCall = Math.min(...lane.calls.map((request) => request.at));
			const instants = lane.instants.filter((request) => request.at >= firstCall - 3600_000);
			const hasInstants = instants.length > 0;
			items.push(...instants.map((request) => ({ kind: "instant", request }) as Item));
			const height = laneHeight(stacked, hasInstants);
			const title = depth > 0 ? (dialogs.get(id)?.title ?? lane.title).split(":")[0] : lane.title;
			// The filter's text: a chat it names shows whole; in another, the slices it names, the rest faded
			let shown = true;
			if (needle !== "" && !title.toLowerCase().includes(needle) && !lane.title.toLowerCase().includes(needle)) {
				let any = false;
				for (const item of items) {
					const text = item.kind === "tool" ? `${item.tool.name} ${item.tool.preview}` : item.kind === "call" ? `${item.label} ${item.request.model ?? ""} ${item.request.entryId ?? ""}` : (item.request.kind ?? "");
					item.dim = !text.toLowerCase().includes(needle);
					any ||= !item.dim;
				}
				shown = any;
			}
			if (shown) result.push({ conversationId: id, title, depth, rows: stacked, hasInstants, items, top: 0, height, parent });
			for (const child of (children.get(id) ?? []).sort(rank)) visit(child, depth + 1, shown ? id : parent);
		};
		const needle = query.trim().toLowerCase();
		for (const id of (children.get(undefined) ?? []).sort(rank)) visit(id, 0);

		// Arrows: a leader's subagent call to the subagent's first call after it, and a subagent's last call before its
		// answer came back to the leader's first call after that
		const byId = new Map(result.map((lane) => [lane.conversationId, lane]));
		const calls = (lane: Lane | undefined) => (lane?.items ?? []).filter((item) => item.kind === "call");
		const flows: Flow[] = [];
		for (const lane of result) {
			for (const item of lane.items) {
				if (item.kind !== "tool" || item.tool.target === undefined) continue;
				const child = byId.get(item.tool.target.conversationId);
				const first = calls(child).find((call) => startOf(call) >= item.tool.start - 2000);
				if (child !== undefined && first !== undefined) flows.push({ from: { conversationId: lane.conversationId, item }, to: { conversationId: child.conversationId, item: first }, kind: item.tool.target.action === "spawn" ? "spawn" : "send" });
			}
		}
		for (const report of reports) {
			const child = byId.get(report.from);
			const leader = byId.get(report.conversationId);
			if (child === undefined || leader === undefined) continue;
			const last = calls(child).filter((call) => endOf(call, Date.now()) <= report.at + 2000).at(-1);
			const next = calls(leader).find((call) => startOf(call) >= report.at - 1000);
			if (last !== undefined && next !== undefined) flows.push({ from: { conversationId: child.conversationId, item: last }, to: { conversationId: leader.conversationId, item: next }, kind: "report", failed: report.failed });
		}
		return { lanes: result, earliest, flows };
	}, [rows, tools, reports, dialogs, query]);
	const flowsRef = useRef(flows);
	flowsRef.current = flows;
	// With Active only, the lanes with something in view (and the chats over them); laid out top to bottom
	const [activeOnly, setActiveOnly] = useState(() => localStorage.getItem(ACTIVE_KEY) !== "all");
	const activeOnlyRef = useRef(activeOnly);
	activeOnlyRef.current = activeOnly;
	const [, setViewChange] = useState(0);
	const shownSignature = useRef("");
	const lanes = (() => {
		const shown = activeOnly ? activeLanes(allLanes, view.current, Date.now()) : allLanes;
		shownSignature.current = shown.map((lane) => lane.conversationId).join(",");
		let top = 0;
		return shown.map((lane) => {
			const placed = { ...lane, top };
			top += lane.height + 1;
			return placed;
		});
	})();
	const allLanesRef = useRef(allLanes);
	allLanesRef.current = allLanes;
	const lanesRef = useRef(lanes);
	lanesRef.current = lanes;
	const earliestRef = useRef(earliest);
	earliestRef.current = earliest;
	const selectedRef = useRef(selectedKey);
	selectedRef.current = selectedKey;
	const totalHeight = lanes.length === 0 ? 0 : lanes[lanes.length - 1].top + lanes[lanes.length - 1].height + 1;

	/**
	 * A view kept in bounds: no further than a little past now, and no further back than the oldest call read, a little
	 * past it, once there are none older
	 */
	const clamp = useCallback((next: View): View => {
		const duration = Math.min(Math.max(next.duration, MIN_DURATION), MAX_DURATION);
		const latestStart = Date.now() + duration * FUTURE_FRACTION - duration;
		let start = Math.min(next.start, latestStart);
		if (!olderRef.current.hasOlder && Number.isFinite(earliestRef.current)) start = Math.max(start, Math.min(earliestRef.current - duration * FUTURE_FRACTION, latestStart));
		return { start, duration };
	}, []);

	const draw = useCallback(() => {
		frame.current = undefined;
		const canvas = tracksCanvas.current;
		const axis = axisCanvas.current;
		if (canvas === null || axis === null || width.current === 0 || !visibleRef.current) return;
		const colors = (theme.current ??= readTheme());
		const now = Date.now();
		if (followRef.current) view.current = { start: now + view.current.duration * GUTTER_FRACTION - view.current.duration, duration: view.current.duration };
		const { start, duration } = view.current;
		// Reached where some chat's calls may not all be read yet: read older ones
		if (start < olderRef.current.completeSince && olderRef.current.hasOlder && !olderRef.current.loadingOlder) {
			olderRef.current = { ...olderRef.current, loadingOlder: true };
			void observatory.loadOlder();
		}
		// The lanes active in view changed: laid out again
		if (activeOnlyRef.current) {
			const signature = activeLanes(allLanesRef.current, view.current, now)
				.map((lane) => lane.conversationId)
				.join(",");
			if (signature !== shownSignature.current) {
				shownSignature.current = signature;
				setViewChange((count) => count + 1);
			}
		}
		const w = width.current;
		const dpr = window.devicePixelRatio || 1;
		const x = (time: number) => ((time - start) / duration) * w;
		const ticks = [...generateTicks(start, start + duration, maxMajorTicks(w))];
		const [step] = patternFor(Math.floor(duration / maxMajorTicks(w)));
		const selection = selecting.current ?? spanRef.current;

		// The axis: major ticks and their times, as Perfetto's, and a selected span's length
		const actx = axis.getContext("2d")!;
		actx.setTransform(dpr, 0, 0, dpr, 0, 0);
		actx.clearRect(0, 0, w, AXIS_HEIGHT);
		actx.font = "11px 'Geist Mono Variable', ui-monospace, monospace";
		actx.textBaseline = "middle";
		actx.textAlign = "left";
		for (const tick of ticks) {
			const px = Math.floor(x(tick.time));
			actx.fillStyle = colors.border;
			if (tick.type === "major") {
				actx.fillRect(px, 0, 1, AXIS_HEIGHT);
				actx.fillStyle = colors.muted;
				actx.fillText(tickLabel(tick.time, step), px + 5, AXIS_HEIGHT / 2);
			} else {
				actx.fillRect(px, tick.type === "medium" ? 18 : 22, 1, AXIS_HEIGHT);
			}
		}
		if (selection !== undefined && selection.to > selection.from) {
			const left = x(selection.from);
			const right = x(selection.to);
			actx.fillStyle = colors.selection;
			actx.fillRect(left, 0, right - left, AXIS_HEIGHT);
			const label = formatDuration(selection.to - selection.from);
			actx.font = "600 11px 'Geist Mono Variable', ui-monospace, monospace";
			const labelWidth = actx.measureText(label).width + 12;
			const center = Math.min(Math.max((left + right) / 2, labelWidth / 2 + 2), w - labelWidth / 2 - 2);
			actx.fillStyle = colors.foreground;
			actx.beginPath();
			actx.roundRect(center - labelWidth / 2, 5, labelWidth, AXIS_HEIGHT - 10, 4);
			actx.fill();
			actx.fillStyle = colors.background;
			actx.textAlign = "center";
			actx.fillText(label, center, AXIS_HEIGHT / 2 + 0.5);
		}

		const ctx = canvas.getContext("2d")!;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const height = canvas.height / dpr;
		ctx.clearRect(0, 0, w, height);
		ctx.fillStyle = colors.border;
		for (const tick of ticks) if (tick.type === "major") ctx.fillRect(Math.floor(x(tick.time)), 0, 1, height);
		ctx.font = "12px 'Geist Variable', system-ui, sans-serif";
		const charWidth = ctx.measureText("abcdefghijklmnopqrstuvwxyz").width / 26;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		let animating = followRef.current;
		let selected: { x1: number; x2: number; y: number; h: number } | undefined;
		let hover: { x1: number; x2: number; y: number; h: number } | undefined;
		const labels: { text: string; x: number; y: number; color: string; faint?: boolean }[] = [];
		// Where each slice drawn is, for the arrows; and the lanes shown, by chat
		const positions = new Map<Item, { x1: number; x2: number; y: number; h: number }>();
		const laneTops = new Map(lanesRef.current.map((lane) => [lane.conversationId, lane.top]));
		const label = (text: string, from: number, to: number, y: number, color: string, faint?: boolean) => {
			const clampedLeft = Math.max(from, 0);
			const clampedWidth = Math.min(to, w) - clampedLeft;
			if (clampedWidth < SLICE_MIN_WIDTH_FOR_TEXT_PX) return;
			const cropped = cropText(text, charWidth, clampedWidth);
			if (cropped) labels.push({ text: cropped, x: clampedLeft + clampedWidth / 2, y: y + SLICE_HEIGHT / 2 + 1, color, faint });
		};
		for (const lane of lanesRef.current) {
			ctx.fillStyle = colors.border;
			ctx.fillRect(0, lane.top + lane.height, w, 1);
			const hex = chatHex(lane.conversationId);
			for (const item of lane.items) {
				const itemStart = startOf(item);
				const itemEnd = endOf(item, now);
				const running = (item.kind === "call" && item.request.running) || (item.kind === "tool" && item.tool.end === undefined);
				const key = item.kind === "tool" ? item.tool.key : item.request.rowKey;
				if (item.kind === "instant") {
					const px = x(itemStart);
					if (px < -6 || px > w + 6) continue;
					const y = lane.top + lane.height - INSTANT_STRIP + 1;
					ctx.fillStyle = colors.muted;
					ctx.beginPath();
					ctx.moveTo(px, y);
					ctx.lineTo(px + 4, y + 3.5);
					ctx.lineTo(px, y + 7);
					ctx.lineTo(px - 4, y + 3.5);
					ctx.closePath();
					ctx.fill();
					const box = { x1: px - 4, x2: px + 4, y, h: 7 };
					if (key === selectedRef.current) selected = box;
					if (hovered.current === item) hover = box;
					continue;
				}
				const startPx = x(itemStart);
				const rawEndPx = x(itemEnd);
				if (rawEndPx < 0 || startPx > w) continue;
				if (running) animating = true;
				const endPx = Math.max(startPx + 1, rawEndPx - SLICE_GAP_PX);
				const left = Math.max(startPx, -2);
				const right = Math.min(endPx, w + 2);
				const sliceWidth = Math.max(right - left, 1);
				const y = lane.top + PADDING + item.depth * (SLICE_HEIGHT + ROW_GAP);
				ctx.globalAlpha = item.dim ? 0.18 : 1;
				const labelsBefore = labels.length;
				if (item.kind === "call") {
					const failed = item.request.error !== undefined && !item.request.running;
					ctx.fillStyle = failed ? "#ef4444" : hex;
					ctx.fillRect(left, y, sliceWidth, SLICE_HEIGHT);
					// Waiting for the first token: the light part, as Perfetto lightens a slice's unfilled part
					const first = item.request.firstTokenMs;
					let writingFrom = left;
					if (!failed && first !== undefined && !item.request.running) {
						const firstPx = Math.min(x(itemStart + first), right);
						if (firstPx > left) {
							ctx.fillStyle = colors.overlay;
							ctx.fillRect(left, y, firstPx - left, SLICE_HEIGHT);
							// Named where there is room: "first token" in the light part, what it did in the rest
							if (firstPx - left >= 80 && right - firstPx >= 40) {
								label("first token", left, firstPx, y, "#ffffff", true);
								writingFrom = firstPx;
							}
						}
					}
					label(item.label, writingFrom, right, y, "#ffffff");
				} else {
					ctx.fillStyle = item.tool.failed ? colors.toolFailed : colors.tool;
					ctx.fillRect(left, y, sliceWidth, SLICE_HEIGHT);
					label(item.tool.preview ? `${item.tool.name}  ${item.tool.preview}` : item.tool.name, left, right, y, item.tool.failed ? colors.toolFailedText : colors.toolText);
				}
				// Still going: fades at its end, as Perfetto's incomplete slices
				if (running && sliceWidth >= 5) {
					ctx.save();
					ctx.globalCompositeOperation = "destination-out";
					const gradient = ctx.createLinearGradient(left, 0, left + sliceWidth, 0);
					gradient.addColorStop(0.66, "rgba(0,0,0,0)");
					gradient.addColorStop(1, "rgba(0,0,0,1)");
					ctx.fillStyle = gradient;
					ctx.fillRect(left, y, sliceWidth, SLICE_HEIGHT);
					ctx.restore();
				}
				ctx.globalAlpha = 1;
				if (item.dim) labels.splice(labelsBefore);
				const box = { x1: startPx, x2: endPx, y, h: SLICE_HEIGHT };
				positions.set(item, box);
				if (key === selectedRef.current) selected = box;
				if (hovered.current === item) hover = box;
			}
		}
		for (const each of labels) {
			ctx.fillStyle = each.color;
			ctx.globalAlpha = each.faint ? 0.75 : 1;
			ctx.fillText(each.text, each.x, each.y);
		}
		ctx.globalAlpha = 1;
		// Arrows between leaders and subagents, as Perfetto's flows: faint, and strong for the slice hovered or selected
		const hoveredItem = hovered.current;
		for (const flow of flowsRef.current) {
			if (!laneTops.has(flow.from.conversationId) || !laneTops.has(flow.to.conversationId)) continue;
			const place = (end: Flow["from"]) => {
				const item = end.item;
				const lane = lanesRef.current.find((each) => each.conversationId === end.conversationId)!;
				const depth = item.kind === "instant" ? 0 : item.depth;
				return { y: lane.top + PADDING + depth * (SLICE_HEIGHT + ROW_GAP) + SLICE_HEIGHT / 2 };
			};
			const x1 = x(endOf(flow.from.item, now));
			const x2 = x(startOf(flow.to.item));
			if ((x1 < 0 && x2 < 0) || (x1 > w && x2 > w)) continue;
			const { y: y1 } = place(flow.from);
			const { y: y2 } = place(flow.to);
			const isKey = (item: Item) => (item.kind === "tool" ? item.tool.key : item.request.rowKey);
			const strong = [flow.from.item, flow.to.item].some((item) => item === hoveredItem || isKey(item) === selectedRef.current || (item.kind === "tool" && item.tool.callerKey === selectedRef.current));
			ctx.strokeStyle = flow.failed ? "#ef4444" : colors.foreground;
			ctx.fillStyle = ctx.strokeStyle;
			ctx.globalAlpha = strong ? 0.9 : 0.28;
			ctx.lineWidth = strong ? 1.5 : 1;
			// Far apart in time: out sideways and in, as Perfetto's; close in time: down (or up) in an S, so it never loops
			const dx = x2 - x1;
			const sideways = dx > 40;
			const bend = Math.min(120, dx / 2);
			const c1 = sideways ? { x: x1 + bend, y: y1 } : { x: x1, y: (y1 + y2) / 2 };
			const c2 = sideways ? { x: x2 - bend, y: y2 } : { x: x2, y: (y1 + y2) / 2 };
			ctx.beginPath();
			ctx.moveTo(x1, y1);
			ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, x2, y2);
			ctx.stroke();
			// The head, along the curve's end: from its last control point
			const angle = Math.atan2(y2 - c2.y, x2 - c2.x);
			ctx.beginPath();
			ctx.moveTo(x2, y2);
			ctx.lineTo(x2 - 6 * Math.cos(angle - 0.45), y2 - 6 * Math.sin(angle - 0.45));
			ctx.lineTo(x2 - 6 * Math.cos(angle + 0.45), y2 - 6 * Math.sin(angle + 0.45));
			ctx.closePath();
			ctx.fill();
			ctx.globalAlpha = 1;
		}
		// A selected span: shaded, with its edges
		if (selection !== undefined && selection.to > selection.from) {
			const left = x(selection.from);
			const right = x(selection.to);
			ctx.fillStyle = colors.selection;
			ctx.fillRect(left, 0, right - left, height);
			ctx.fillStyle = colors.selectionEdge;
			ctx.fillRect(Math.round(left), 0, 1, height);
			ctx.fillRect(Math.round(right), 0, 1, height);
		}
		// Now
		const nowPx = x(now);
		if (nowPx >= 0 && nowPx <= w) {
			ctx.fillStyle = colors.now;
			ctx.fillRect(Math.round(nowPx), 0, 1, height);
		}
		// The hovered slice, then the selected one over everything, as Perfetto draws its selection last
		if (hover !== undefined && hover !== selected) {
			ctx.strokeStyle = colors.foreground;
			ctx.globalAlpha = 0.5;
			ctx.lineWidth = 1;
			ctx.strokeRect(Math.max(hover.x1, -2) + 0.5, hover.y + 0.5, Math.min(hover.x2, w + 2) - Math.max(hover.x1, -2) - 1, hover.h - 1);
			ctx.globalAlpha = 1;
		}
		if (selected !== undefined) {
			const thickness = 3;
			ctx.strokeStyle = colors.foreground;
			ctx.lineWidth = thickness;
			const selLeft = Math.max(selected.x1, -20);
			const selRight = Math.min(selected.x2, w + 20);
			ctx.strokeRect(selLeft, selected.y - thickness / 2, selRight - selLeft, selected.h + thickness);
		}
		// Running slices grow and Follow moves the view: frame after frame while either does
		if (animating) frame.current = requestAnimationFrame(draw);
	}, []);

	const requestDraw = useCallback(() => {
		frame.current ??= requestAnimationFrame(draw);
	}, [draw]);

	const stopFollowing = useCallback(() => {
		if (!followRef.current) return;
		followRef.current = false;
		setFollow(false);
	}, []);

	// The view's changes, as Perfetto's timeline: pan by a duration, zoom by a ratio about a point
	const pan = useCallback(
		(delta: number) => {
			view.current = clamp({ start: view.current.start + delta, duration: view.current.duration });
			requestDraw();
		},
		[clamp, requestDraw],
	);
	const zoom = useCallback(
		(ratio: number, center: number) => {
			const { start, duration } = view.current;
			const next = Math.min(Math.max(duration * ratio, MIN_DURATION), MAX_DURATION);
			view.current = clamp(followRef.current ? { start: Date.now() + next * GUTTER_FRACTION - next, duration: next } : { start: start + (duration - next) * center, duration: next });
			requestDraw();
		},
		[clamp, requestDraw],
	);
	// Perfetto's animateToWindow: eased in and out over 300 ms, or at once when asked again before it is done
	const animation = useRef<{ from: View; to: View; startedAt: number } | undefined>(undefined);
	const lastJump = useRef(0);
	const animateTo = useCallback(
		(target: View) => {
			const to = clamp(target);
			const now = performance.now();
			const spamming = animation.current !== undefined || now - lastJump.current < ANIMATION_DURATION_MS;
			lastJump.current = now;
			if (spamming) {
				animation.current = undefined;
				view.current = to;
				requestDraw();
				return;
			}
			animation.current = { from: view.current, to, startedAt: now };
			const step = (time: number) => {
				const current = animation.current;
				if (current === undefined) return;
				const progress = Math.min((time - current.startedAt) / ANIMATION_DURATION_MS, 1);
				const eased = progress * progress * (3 - 2 * progress);
				view.current = { start: current.from.start + (current.to.start - current.from.start) * eased, duration: current.from.duration + (current.to.duration - current.from.duration) * eased };
				draw();
				if (progress < 1) requestAnimationFrame(step);
				else animation.current = undefined;
			};
			requestAnimationFrame(step);
		},
		[clamp, draw, requestDraw],
	);

	// For the screenshots of development: a view by its start and length
	useEffect(() => {
		if (!import.meta.env.DEV) return;
		(window as unknown as { timelineTo: (start: number, duration: number) => void }).timelineTo = (start, duration) => {
			view.current = { start, duration };
			requestDraw();
		};
	}, [requestDraw]);

	// Size: the canvas as wide as its box and as tall as the lanes, at the screen's pixel ratio
	useEffect(() => {
		const box = trackBox.current;
		if (box === null) return;
		const resize = () => {
			width.current = box.clientWidth;
			const dpr = window.devicePixelRatio || 1;
			for (const [canvas, height] of [
				[tracksCanvas.current, Math.max(totalHeight, 1)],
				[axisCanvas.current, AXIS_HEIGHT],
			] as const) {
				if (canvas === null) continue;
				canvas.width = Math.round(width.current * dpr);
				canvas.height = Math.round(height * dpr);
				canvas.style.width = `${width.current}px`;
				canvas.style.height = `${height}px`;
			}
			draw();
		};
		const observer = new ResizeObserver(resize);
		observer.observe(box);
		resize();
		return () => observer.disconnect();
	}, [draw, totalHeight]);

	// New data, a selection or the theme: one more frame
	useEffect(() => requestDraw(), [lanes, selectedKey, follow, span, visible, requestDraw]);
	useEffect(() => {
		const media = matchMedia("(prefers-color-scheme: dark)");
		const change = () => {
			theme.current = undefined;
			requestDraw();
		};
		media.addEventListener("change", change);
		return () => media.removeEventListener("change", change);
	}, [requestDraw]);
	useEffect(() => () => void (frame.current !== undefined && cancelAnimationFrame(frame.current)), []);

	// WASD, as Perfetto's; Escape lets go of a selected span
	useEffect(() => {
		const box = trackBox.current;
		if (box === null) return;
		const navigation = new KeyboardNavigation({
			element: box,
			enabled: () => box.isConnected && visibleRef.current,
			onPanned: (movedPx) => {
				stopFollowing();
				pan((movedPx / width.current) * view.current.duration);
			},
			onZoomed: (positionPx, ratio) => zoom(1 - ratio, positionPx / width.current),
		});
		const onKey = (event: KeyboardEvent) => {
			if (!visibleRef.current) return;
			if (event.key === "Escape" && spanRef.current !== undefined) {
				event.stopImmediatePropagation();
				setSpan(undefined);
				return;
			}
			const target = event.target;
			if (event.ctrlKey || event.metaKey || event.altKey || (target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement))) return;
			// N: now, at the same zoom
			if (event.code === "KeyN") {
				const duration = view.current.duration;
				animateTo({ start: Date.now() + duration * GUTTER_FRACTION - duration, duration });
			}
			// F: the selected span, or else the selected call, fills the view, as Perfetto's F
			if (event.code === "KeyF") {
				const fit = (from: number, to: number) => {
					const length = Math.max(to - from, MIN_DURATION);
					stopFollowing();
					animateTo({ start: from - length * 0.1, duration: length * 1.2 });
				};
				if (spanRef.current !== undefined) fit(spanRef.current.from, spanRef.current.to);
				else if (selectedRef.current !== undefined) {
					for (const lane of allLanesRef.current) {
						const item = lane.items.find((each) => each.kind !== "tool" && each.request.rowKey === selectedRef.current);
						if (item !== undefined) {
							fit(startOf(item), Math.max(endOf(item, Date.now()), startOf(item) + 1000));
							break;
						}
					}
				}
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => {
			navigation.dispose();
			window.removeEventListener("keydown", onKey, true);
		};
	}, [pan, zoom, stopFollowing, animateTo]);

	// A call shown from the list, out of view: brought in, as Perfetto's panIntoView
	useEffect(() => {
		if (selectedKey === undefined) return;
		const request = rows.find((row) => row.request.rowKey === selectedKey)?.request;
		if (request === undefined) return;
		const { start, duration } = view.current;
		const margin = duration * 0.1;
		if (request.at >= start + margin && request.at <= start + duration - margin) return;
		stopFollowing();
		animateTo({ start: request.at - duration / 2, duration });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [selectedKey]);

	const timeAt = (px: number) => view.current.start + (px / width.current) * view.current.duration;

	const hitTest = useCallback((px: number, py: number): Item | undefined => {
		const now = Date.now();
		const lane = lanesRef.current.find((each) => py >= each.top && py < each.top + each.height);
		if (lane === undefined) return undefined;
		const inStrip = lane.hasInstants && py >= lane.top + lane.height - INSTANT_STRIP;
		const depth = Math.floor((py - lane.top - PADDING) / (SLICE_HEIGHT + ROW_GAP));
		const x = (time: number) => ((time - view.current.start) / view.current.duration) * width.current;
		let best: Item | undefined;
		let bestDistance = Number.POSITIVE_INFINITY;
		for (const item of lane.items) {
			if (inStrip !== (item.kind === "instant")) continue;
			if (item.kind !== "instant" && item.depth !== depth) continue;
			const x1 = x(startOf(item));
			const x2 = item.kind === "instant" ? x1 : Math.max(x1 + 1, x(endOf(item, now)));
			// Within it, or within 4 px of a thin one: the nearest
			const distance = px < x1 ? x1 - px : px > x2 ? px - x2 : 0;
			if (distance <= 4 && distance < bestDistance) {
				best = item;
				bestDistance = distance;
			}
		}
		return best;
	}, []);

	/** The tooltip beside the pointer, turned to whichever side has room, never past the timeline's edges */
	const showTooltip = (item: Item | undefined, clientX: number, clientY: number) => {
		const element = tooltip.current;
		const box = root.current;
		if (element === null || box === null) return;
		if (item === undefined) {
			element.style.display = "none";
			return;
		}
		element.textContent = "";
		describe(item, Date.now()).forEach((line, index) => {
			const div = document.createElement("div");
			div.textContent = line;
			div.className = index === 0 ? "font-medium" : "text-muted-foreground";
			element.appendChild(div);
		});
		element.style.display = "block";
		element.style.left = "0px";
		element.style.top = "0px";
		const bounds = box.getBoundingClientRect();
		const { offsetWidth: tipWidth, offsetHeight: tipHeight } = element;
		const pointerX = clientX - bounds.left;
		const pointerY = clientY - bounds.top;
		const left = pointerX + 14 + tipWidth <= bounds.width - 8 ? pointerX + 14 : pointerX - 14 - tipWidth;
		const top = pointerY + 16 + tipHeight <= bounds.height - 8 ? pointerY + 16 : pointerY - 12 - tipHeight;
		element.style.left = `${Math.max(8, Math.min(left, bounds.width - tipWidth - 8))}px`;
		element.style.top = `${Math.max(8, Math.min(top, bounds.height - tipHeight - 8))}px`;
	};

	// The pointer: hover, click, drag to select a span (Shift-drag, or a finger, to pan), wheel and pinch
	const drag = useRef<{ x: number; start: number; moved: boolean; mode: "pan" | "select" } | undefined>(undefined);
	const pointers = useRef(new Map<number, number>());
	const pinch = useRef<{ distance: number; duration: number } | undefined>(undefined);

	useEffect(() => {
		const box = trackBox.current;
		const area = surface.current;
		if (box === null || area === null) return;
		// Not passive: a sideways scroll, a shift-scroll and a pinch are the timeline's, not the page's, anywhere over the
		// axis and the lanes, empty space and lane titles too
		const onWheel = (event: WheelEvent) => {
			const rect = box.getBoundingClientRect();
			if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
				event.preventDefault();
				stopFollowing();
				pan((event.deltaX / width.current) * view.current.duration);
			} else if (event.ctrlKey || event.metaKey) {
				event.preventDefault();
				const sign = event.deltaY < 0 ? -1 : 1;
				const deltaY = sign * Math.log2(1 + Math.abs(event.deltaY));
				zoom(1 - deltaY * WHEEL_ZOOM_SPEED, Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1));
			} else if (event.shiftKey) {
				event.preventDefault();
				stopFollowing();
				pan((event.deltaY / width.current) * view.current.duration);
			}
		};
		area.addEventListener("wheel", onWheel, { passive: false });
		return () => area.removeEventListener("wheel", onWheel);
	}, [pan, zoom, stopFollowing]);

	const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		pointers.current.set(event.pointerId, event.clientX);
		if (pointers.current.size === 2) {
			const [a, b] = [...pointers.current.values()];
			pinch.current = { distance: Math.abs(a - b) || 1, duration: view.current.duration };
			drag.current = undefined;
			selecting.current = undefined;
		} else {
			drag.current = { x: event.clientX, start: view.current.start, moved: false, mode: event.pointerType === "mouse" && !event.shiftKey ? "select" : "pan" };
		}
	};
	const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
		const rect = event.currentTarget.getBoundingClientRect();
		if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, event.clientX);
		if (pinch.current !== undefined && pointers.current.size === 2) {
			const [a, b] = [...pointers.current.values()];
			const ratio = pinch.current.distance / (Math.abs(a - b) || 1);
			zoom((pinch.current.duration * ratio) / view.current.duration, ((a + b) / 2 - rect.left) / rect.width);
			return;
		}
		const current = drag.current;
		if (current !== undefined && (current.moved || Math.abs(event.clientX - current.x) > 3)) {
			current.moved = true;
			showTooltip(undefined, 0, 0);
			if (current.mode === "pan") {
				stopFollowing();
				view.current = clamp({ start: current.start - ((event.clientX - current.x) / width.current) * view.current.duration, duration: view.current.duration });
			} else {
				const a = timeAt(current.x - rect.left);
				const b = timeAt(event.clientX - rect.left);
				selecting.current = { from: Math.min(a, b), to: Math.max(a, b) };
			}
			requestDraw();
			return;
		}
		const hit = hitTest(event.clientX - rect.left, event.clientY - rect.top);
		if (hit !== hovered.current) {
			hovered.current = hit;
			requestDraw();
		}
		event.currentTarget.style.cursor = hit ? "pointer" : "crosshair";
		showTooltip(hit, event.clientX, event.clientY);
	};
	const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
		pointers.current.delete(event.pointerId);
		if (pointers.current.size < 2) pinch.current = undefined;
		const current = drag.current;
		drag.current = undefined;
		if (current === undefined) return;
		if (current.moved) {
			if (current.mode === "select" && selecting.current !== undefined) {
				setSpan(selecting.current);
				selecting.current = undefined;
			}
			return;
		}
		const rect = event.currentTarget.getBoundingClientRect();
		const hit = hitTest(event.clientX - rect.left, event.clientY - rect.top);
		// A click on nothing lets go of a selected span
		if (hit === undefined) {
			setSpan(undefined);
			return;
		}
		const key = hit.kind === "tool" ? hit.tool.callerKey : hit.request.rowKey;
		if (key !== undefined) onSelect(key);
	};

	const showLast = (ms: number) => animateTo({ start: Date.now() + ms * GUTTER_FRACTION - ms, duration: ms });

	const table = useMemo(() => {
		if (span === undefined) return undefined;
		const now = Date.now();
		return allLanes.map((lane) => breakdown(lane, span, now)).filter((row) => row.calls > 0 || row.tools > 0);
	}, [span, allLanes]);

	return (
		<div ref={root} className="relative flex h-full min-h-0 flex-col overflow-hidden">
			<div className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b px-4 py-1.5 md:flex-nowrap md:overflow-x-auto [&>*]:shrink-0">
				<span className="inline-flex h-7 items-center rounded-md border p-0.5">
					{SPANS.map((each) => (
						<button key={each.label} type="button" onClick={() => showLast(each.ms)} className="h-full rounded-[5px] px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
							{each.label}
						</button>
					))}
				</span>
				<button
					type="button"
					onClick={() => setFollow(!follow)}
					className={cn("h-7 rounded-md border px-2.5 text-xs", follow ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
					title="Keep now at the right edge"
				>
					Follow
				</button>
				<button
					type="button"
					onClick={() => {
						localStorage.setItem(ACTIVE_KEY, activeOnly ? "all" : "active");
						setActiveOnly(!activeOnly);
					}}
					className={cn("h-7 rounded-md border px-2.5 text-xs", activeOnly ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
					title="Only the chats with something in view"
				>
					Active only
				</button>
				{loadingOlder && <span className="text-xs text-muted-foreground">Reading older calls…</span>}
				<span className="ml-auto hidden truncate text-[11.5px] text-muted-foreground lg:block">
					<Key>W</Key> <Key>S</Key> zoom, <Key>A</Key> <Key>D</Key> pan, <Key>N</Key> now, <Key>F</Key> fit, drag to measure, Shift-drag to pan
				</span>
			</div>
			<div ref={surface} className="flex min-h-0 flex-1 flex-col">
			<div className="flex shrink-0 border-b">
				<div className="shrink-0 border-r px-4 py-1.5 text-xs text-muted-foreground" style={{ width: labelWidth }}>
					{lanes.length} chats
				</div>
				<canvas ref={axisCanvas} className="block" />
			</div>
			<div className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
				{/* At least as tall as the box: the empty space below the lanes takes drags, pinches and wheels too */}
				<div className="flex min-h-full">
					<div className="shrink-0 border-r" style={{ width: labelWidth }}>
						{lanes.map((lane) => (
							<div key={lane.conversationId} className="border-b" style={{ height: lane.height + 1, paddingTop: PADDING, paddingLeft: 16 + lane.depth * 14, paddingRight: 12 }}>
								<div className="flex items-center gap-2" style={{ height: SLICE_HEIGHT }}>
									{lane.depth > 0 && <span className="-ml-1 shrink-0 text-[11px] text-muted-foreground">↳</span>}
									<span className={cn("size-1.5 shrink-0 rounded-full", chatColor(lane.conversationId))} />
									<span className={cn("min-w-0 truncate text-[12.5px]", lane.depth > 0 && "text-muted-foreground")}>{lane.title}</span>
								</div>
							</div>
						))}
					</div>
					<div
						ref={trackBox}
						className="relative min-w-0 flex-1 touch-none select-none"
						style={{ minHeight: totalHeight }}
						onPointerDown={onPointerDown}
						onPointerMove={onPointerMove}
						onPointerUp={onPointerUp}
						onPointerCancel={onPointerUp}
						onPointerLeave={() => {
							hovered.current = undefined;
							showTooltip(undefined, 0, 0);
							requestDraw();
						}}
					>
						<canvas ref={tracksCanvas} className="absolute inset-0 block" />
					</div>
				</div>
				{lanes.length === 0 && (
					<div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground" style={{ paddingLeft: labelWidth }}>
						<span>{allLanes.length === 0 ? "No calls match." : "Nothing in this view."}</span>
						{allLanes.length > 0 && (
							<span className="pointer-events-auto flex gap-2">
								<button type="button" onClick={() => animateTo({ start: view.current.start - view.current.duration * 1.5, duration: view.current.duration * 4 })} className="h-7 rounded-md border px-2.5 text-xs hover:text-foreground">
									Zoom out
								</button>
								<button type="button" onClick={() => showLast(15 * 60_000)} className="h-7 rounded-md border px-2.5 text-xs hover:text-foreground">
									Last 15 minutes
								</button>
							</span>
						)}
					</div>
				)}
			</div>
			</div>
			{span !== undefined && table !== undefined && <SpanTable span={span} rows={table} onClose={() => setSpan(undefined)} />}
			<div ref={tooltip} className="pointer-events-none absolute z-20 hidden max-w-[380px] rounded-md border bg-popover px-2.5 py-1.5 font-mono text-[11.5px] leading-[1.5] break-words text-popover-foreground shadow-md" />
		</div>
	);
}

/** How each chat spent a selected span, as shares of it */
function SpanTable({ span, rows, onClose }: { span: Span; rows: Breakdown[]; onClose: () => void }) {
	const length = span.to - span.from;
	const from = formatTime(span.from);
	const to = formatTime(span.to);
	const calls = rows.reduce((sum, row) => sum + row.calls, 0);
	const cost = rows.reduce((sum, row) => sum + row.cost, 0);
	const cell = "px-2 py-1 text-right font-mono tabular-nums";
	return (
		<div className="max-h-[42%] shrink-0 overflow-y-auto border-t bg-background">
			<div className="sticky top-0 flex items-baseline gap-4 bg-background px-4 pt-2.5 pb-1.5 text-xs">
				<span className="font-medium">{formatDuration(length)} selected</span>
				<span className="font-mono text-muted-foreground tabular-nums">
					{from.time} to {to.time}
				</span>
				<span className="text-muted-foreground">
					<span className="font-mono text-foreground tabular-nums">{calls}</span> {calls === 1 ? "call" : "calls"}
				</span>
				<span className="font-mono tabular-nums">{formatCost(cost)}</span>
				<button type="button" onClick={onClose} className="ml-auto text-muted-foreground hover:text-foreground" title="Let go (Esc)">
					Clear
				</button>
			</div>
			{rows.length === 0 ? (
				<p className="px-4 pb-3 text-xs text-muted-foreground">Nothing ran in it.</p>
			) : (
				<table className="w-full text-[12px]">
					<thead>
						<tr className="text-[11px] text-muted-foreground">
							<th className="px-4 py-1 text-left font-normal">Chat</th>
							<th className="px-2 py-1 text-left font-normal">Time spent</th>
							<th className="px-2 py-1 text-right font-normal">First token</th>
							<th className="px-2 py-1 text-right font-normal">Writing</th>
							<th className="px-2 py-1 text-right font-normal">Tools</th>
							<th className="px-2 py-1 text-right font-normal">Idle</th>
							<th className="px-2 py-1 text-right font-normal">Calls</th>
							<th className="px-4 py-1 text-right font-normal">Cost</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr key={row.lane.conversationId} className="border-t border-border/60">
								<td className="max-w-[200px] truncate px-4 py-1">
									<span className={cn("mr-2 inline-block size-1.5 rounded-full align-middle", chatColor(row.lane.conversationId))} />
									{row.lane.title}
								</td>
								<td className="w-[28%] px-2 py-1">
									<ShareBar row={row} length={length} hex={chatHex(row.lane.conversationId)} />
								</td>
								<td className={cell}>{percent(row.waiting, length)}</td>
								<td className={cell}>{percent(row.writing, length)}</td>
								<td className={cell}>{percent(row.tools, length)}</td>
								<td className={cn(cell, "text-muted-foreground")}>{percent(row.idle, length)}</td>
								<td className={cell}>{row.calls}</td>
								<td className={cn(cell, "pr-4")}>{formatCost(row.cost)}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
		</div>
	);
}

/** A span's parts in a lane as one bar, in the timeline's own colors: light and solid chat color, grey, then empty */
function ShareBar({ row, length, hex }: { row: Breakdown; length: number; hex: string }) {
	const part = (ms: number) => `${(ms / length) * 100}%`;
	return (
		<div className="flex h-2 overflow-hidden rounded-full bg-muted">
			<div style={{ width: part(row.waiting), background: hex, opacity: 0.45 }} />
			<div style={{ width: part(row.writing), background: hex }} />
			<div className="bg-zinc-300 dark:bg-zinc-600" style={{ width: part(row.tools) }} />
		</div>
	);
}

function Key({ children }: { children: string }) {
	return <kbd className="rounded border px-1 font-mono text-[10.5px]">{children}</kbd>;
}
