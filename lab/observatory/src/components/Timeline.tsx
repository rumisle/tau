// The calls and tools on a time axis, drawn on a canvas as Perfetto draws its tracks (its slice track, time axis and
// WASD navigation, ported in src/timeline/). A lane per chat, its subagents' under it, in an order that stays put. In a
// lane each model call is a slice in the chat's color, lighter while it waited for the first token, and each tool run
// a grey slice named for the tool and what it was asked; tools that ran side by side stack. A slice still going grows
// to now and fades at its end. Cache refreshes and compactions are marks under the lane. W and S zoom about the
// pointer, A and D pan, as do dragging, a sideways scroll and a pinch. The view stays where it is put unless Follow
// keeps now at its right edge. A click on a call shows it; on a tool, the call that asked for it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dialog } from "tau-client/protocol.ts";
import { ChatDot, chatHex } from "@/components/colors";
import { cn } from "@/lib/utils";
import { formatCost, formatDuration, formatTime, modelLabel, modelName } from "@/tau/format";
import type { Request, ToolSpan } from "@/tau/store";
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
// Perfetto's timeline: the shortest window, the gap kept past now, and the eased jump's length
const MIN_DURATION = 50;
const GUTTER_FRACTION = 0.02;
const ANIMATION_DURATION_MS = 300;
const WHEEL_ZOOM_SPEED = -0.02;

type Item =
	| { kind: "call"; request: Request; depth: number }
	| { kind: "tool"; tool: ToolSpan; depth: number }
	| { kind: "instant"; request: Request };
type Lane = { conversationId: number; title: string; depth: number; rows: number; hasInstants: boolean; items: Item[]; top: number; height: number };

const RUNNING_END = Number.POSITIVE_INFINITY;

function endOf(item: Item, now: number): number {
	if (item.kind === "call") return item.request.running ? now : item.request.at + (item.request.durationMs ?? 0);
	if (item.kind === "tool") return item.tool.end ?? now;
	return item.request.at;
}

function startOf(item: Item): number {
	return item.kind === "tool" ? item.tool.start : item.request.at;
}

/** Stacks a lane's slices: calls on the first row, tools on the first row free when they start */
function stack(calls: Request[], tools: ToolSpan[]): { items: Item[]; rows: number } {
	const all: { start: number; end: number; item: Item }[] = [
		...calls.map((request) => ({ start: request.at, end: request.running ? RUNNING_END : request.at + (request.durationMs ?? 0), item: { kind: "call", request, depth: 0 } as Item })),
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

type Theme = { foreground: string; muted: string; border: string; background: string; tool: string; toolText: string; toolFailed: string; toolFailedText: string; overlay: string; now: string; dark: boolean };

function readTheme(): Theme {
	const style = getComputedStyle(document.documentElement);
	const dark = document.documentElement.classList.contains("dark") || matchMedia("(prefers-color-scheme: dark)").matches;
	const css = (name: string) => style.getPropertyValue(name).trim();
	return {
		foreground: css("--foreground") || (dark ? "#fafafa" : "#0a0a0a"),
		muted: css("--muted-foreground") || "#737373",
		border: css("--border") || (dark ? "#262626" : "#e5e5e5"),
		background: css("--background") || (dark ? "#0a0a0a" : "#ffffff"),
		tool: dark ? "#3f3f46" : "#e4e4e7",
		toolText: dark ? "#e4e4e7" : "#3f3f46",
		toolFailed: dark ? "#7f1d1d" : "#fecaca",
		toolFailedText: dark ? "#fecaca" : "#991b1b",
		overlay: dark ? "rgba(0,0,0,0.45)" : "rgba(255,255,255,0.55)",
		now: dark ? "rgba(96,165,250,0.7)" : "rgba(37,99,235,0.6)",
		dark,
	};
}

function describe(item: Item, now: number): string[] {
	if (item.kind === "tool") {
		const { tool } = item;
		return [`${tool.name}${tool.failed ? " (failed)" : ""}`, tool.preview, tool.end === undefined ? `running for ${formatDuration(now - tool.start)}` : formatDuration(tool.end - tool.start)].filter(Boolean);
	}
	const { request } = item;
	const { day, time } = formatTime(request.at);
	const lines = [`${request.entryId ?? ""}  ${modelLabel(request)}`.trim(), `${day} ${time}`];
	if (request.running) lines.push(`answering for ${formatDuration(now - request.at)}`);
	else if (item.kind === "call") lines.push(`first token ${formatDuration(request.firstTokenMs)}, total ${formatDuration(request.durationMs)}`);
	if (!request.running) lines.push(formatCost(request.usage?.cost?.total));
	if (request.error && !request.running) lines.push(request.error.split(/(?<=\.)\s/)[0].slice(0, 160));
	return lines;
}

type View = { start: number; duration: number };

export function Timeline({ rows, tools, dialogs, selectedKey, onSelect, phone }: { rows: Row[]; tools: ToolSpan[]; dialogs: Map<number, Dialog>; selectedKey?: string; onSelect: (key: string) => void; phone: boolean }) {
	const labelWidth = phone ? 120 : 220;
	const view = useRef<View>({ start: Date.now() - 15 * 60_000 * (1 - GUTTER_FRACTION), duration: 15 * 60_000 });
	const [follow, setFollow] = useState(false);
	const followRef = useRef(follow);
	followRef.current = follow;
	const trackBox = useRef<HTMLDivElement>(null);
	const tracksCanvas = useRef<HTMLCanvasElement>(null);
	const axisCanvas = useRef<HTMLCanvasElement>(null);
	const tooltip = useRef<HTMLDivElement>(null);
	const width = useRef(0);
	const hovered = useRef<{ lane: number; item: Item } | undefined>(undefined);
	const frame = useRef<number | undefined>(undefined);
	const theme = useRef<Theme | undefined>(undefined);

	// Lanes in an order that stays: the first seen by latest activity, the new ones on top; subagents under their chat
	const order = useRef(new Map<number, number>());
	const lanes = useMemo<Lane[]>(() => {
		const calls = new Map<number, { title: string; calls: Request[]; instants: Request[]; latest: number }>();
		for (const { request, title } of rows) {
			const lane = calls.get(request.conversationId) ?? calls.set(request.conversationId, { title, calls: [], instants: [], latest: 0 }).get(request.conversationId)!;
			if (request.kind === undefined) lane.calls.push(request);
			else lane.instants.push(request);
			lane.latest = Math.max(lane.latest, request.at);
		}
		const toolsByChat = new Map<number, ToolSpan[]>();
		for (const tool of tools) if (calls.has(tool.conversationId)) (toolsByChat.get(tool.conversationId) ?? toolsByChat.set(tool.conversationId, []).get(tool.conversationId)!).push(tool);
		const unseen = [...calls.keys()].filter((id) => !order.current.has(id)).sort((a, b) => calls.get(b)!.latest - calls.get(a)!.latest);
		const lowest = Math.min(0, ...order.current.values());
		const firstBatch = order.current.size === 0;
		unseen.forEach((id, index) => order.current.set(id, firstBatch ? index : lowest - unseen.length + index));
		const ownerOf = (id: number) => dialogs.get(id)?.conversation.owner?.conversationId;
		const children = new Map<number | undefined, number[]>();
		for (const id of calls.keys()) {
			const owner = ownerOf(id);
			const parent = owner !== undefined && calls.has(owner) ? owner : undefined;
			(children.get(parent) ?? children.set(parent, []).get(parent)!).push(id);
		}
		const result: Lane[] = [];
		let top = 0;
		const visit = (id: number, depth: number) => {
			const lane = calls.get(id)!;
			const { items, rows: stacked } = stack(lane.calls, toolsByChat.get(id) ?? []);
			const hasInstants = lane.instants.length > 0;
			items.push(...lane.instants.map((request) => ({ kind: "instant", request }) as Item));
			const height = laneHeight(stacked, hasInstants);
			result.push({ conversationId: id, title: depth > 0 ? (dialogs.get(id)?.title ?? lane.title).split(":")[0] : lane.title, depth, rows: stacked, hasInstants, items, top, height });
			top += height + 1;
			for (const child of (children.get(id) ?? []).sort((a, b) => order.current.get(a)! - order.current.get(b)!)) visit(child, depth + 1);
		};
		for (const root of (children.get(undefined) ?? []).sort((a, b) => order.current.get(a)! - order.current.get(b)!)) visit(root, 0);
		return result;
	}, [rows, tools, dialogs]);
	const lanesRef = useRef(lanes);
	lanesRef.current = lanes;
	const selectedRef = useRef(selectedKey);
	selectedRef.current = selectedKey;
	const totalHeight = lanes.length === 0 ? 0 : lanes[lanes.length - 1].top + lanes[lanes.length - 1].height + 1;

	const xOf = (time: number) => ((time - view.current.start) / view.current.duration) * width.current;

	const draw = useCallback(() => {
		frame.current = undefined;
		const canvas = tracksCanvas.current;
		const axis = axisCanvas.current;
		if (canvas === null || axis === null || width.current === 0) return;
		const colors = (theme.current ??= readTheme());
		const now = Date.now();
		if (followRef.current) view.current = { start: now + view.current.duration * GUTTER_FRACTION - view.current.duration, duration: view.current.duration };
		const { start, duration } = view.current;
		const w = width.current;
		const dpr = window.devicePixelRatio || 1;
		const x = (time: number) => ((time - start) / duration) * w;
		const ticks = [...generateTicks(start, start + duration, maxMajorTicks(w))];
		const [step] = patternFor(Math.floor(duration / maxMajorTicks(w)));

		// The axis: major ticks and their times, as Perfetto's
		const actx = axis.getContext("2d")!;
		actx.setTransform(dpr, 0, 0, dpr, 0, 0);
		actx.clearRect(0, 0, w, 28);
		actx.font = "11px 'Geist Mono Variable', ui-monospace, monospace";
		actx.textBaseline = "middle";
		for (const tick of ticks) {
			const px = Math.floor(x(tick.time));
			actx.fillStyle = colors.border;
			if (tick.type === "major") {
				actx.fillRect(px, 0, 1, 28);
				actx.fillStyle = colors.muted;
				actx.fillText(tickLabel(tick.time, step), px + 5, 14);
			} else {
				actx.fillRect(px, tick.type === "medium" ? 18 : 22, 1, 28);
			}
		}

		const ctx = canvas.getContext("2d")!;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const height = canvas.height / dpr;
		ctx.clearRect(0, 0, w, height);
		// Gridlines at the major ticks, and the lanes' borders
		ctx.fillStyle = colors.border;
		for (const tick of ticks) if (tick.type === "major") ctx.fillRect(Math.floor(x(tick.time)), 0, 1, height);
		ctx.font = "12px 'Geist Variable', system-ui, sans-serif";
		const charWidth = ctx.measureText("abcdefghijklmnopqrstuvwxyz").width / 26;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		let animating = followRef.current;
		let selected: { x1: number; x2: number; y: number; h: number } | undefined;
		let hover: { x1: number; x2: number; y: number; h: number } | undefined;
		const labels: { text: string; x: number; y: number; color: string }[] = [];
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
					if (hovered.current?.item === item) hover = box;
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
				let text = "";
				let textColor = "#ffffff";
				if (item.kind === "call") {
					const failed = item.request.error !== undefined && !item.request.running;
					ctx.fillStyle = failed ? "#ef4444" : hex;
					ctx.fillRect(left, y, sliceWidth, SLICE_HEIGHT);
					// Waiting for the first token: the light part, as Perfetto lightens a slice's unfilled part
					const first = item.request.firstTokenMs;
					if (!failed && first !== undefined && !item.request.running) {
						const firstPx = Math.min(x(itemStart + first), right);
						if (firstPx > left) {
							ctx.fillStyle = colors.overlay;
							ctx.fillRect(left, y, firstPx - left, SLICE_HEIGHT);
						}
					}
					// Its number: the lane already says the chat, and the model rarely changes within one
					text = item.request.entryId === undefined ? (item.request.running ? "answering" : modelName(item.request.model)) : String(item.request.entryId);
				} else {
					ctx.fillStyle = item.tool.failed ? colors.toolFailed : colors.tool;
					ctx.fillRect(left, y, sliceWidth, SLICE_HEIGHT);
					textColor = item.tool.failed ? colors.toolFailedText : colors.toolText;
					text = item.tool.preview ? `${item.tool.name}  ${item.tool.preview}` : item.tool.name;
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
				if (sliceWidth >= SLICE_MIN_WIDTH_FOR_TEXT_PX) {
					const clampedLeft = Math.max(left, 0);
					const clampedWidth = Math.min(right, w) - clampedLeft;
					const cropped = cropText(text, charWidth, clampedWidth);
					if (cropped) labels.push({ text: cropped, x: clampedLeft + clampedWidth / 2, y: y + SLICE_HEIGHT / 2 + 1, color: textColor });
				}
				const box = { x1: startPx, x2: endPx, y, h: SLICE_HEIGHT };
				if (key === selectedRef.current) selected = box;
				if (hovered.current?.item === item) hover = box;
			}
		}
		for (const label of labels) {
			ctx.fillStyle = label.color;
			ctx.fillText(label.text, label.x, label.y);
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

	// The view's changes, as Perfetto's timeline: pan by a duration, zoom by a ratio about a point
	const pan = useCallback(
		(delta: number) => {
			view.current = { start: view.current.start + delta, duration: view.current.duration };
			requestDraw();
		},
		[requestDraw],
	);
	const zoom = useCallback(
		(ratio: number, center: number) => {
			const { start, duration } = view.current;
			const next = Math.min(Math.max(duration * ratio, MIN_DURATION), 30 * 24 * 3600_000);
			view.current = followRef.current ? { start: Date.now() + next * GUTTER_FRACTION - next, duration: next } : { start: start + (duration - next) * center, duration: next };
			requestDraw();
		},
		[requestDraw],
	);
	// Perfetto's animateToWindow: eased in and out over 300 ms, or at once when asked again before it is done
	const animation = useRef<{ from: View; to: View; startedAt: number } | undefined>(undefined);
	const lastJump = useRef(0);
	const animateTo = useCallback(
		(to: View) => {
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
		[draw, requestDraw],
	);

	// Size: the canvas as wide as its box and as tall as the lanes, at the screen's pixel ratio
	useEffect(() => {
		const box = trackBox.current;
		if (box === null) return;
		const resize = () => {
			width.current = box.clientWidth;
			const dpr = window.devicePixelRatio || 1;
			for (const [canvas, height] of [
				[tracksCanvas.current, Math.max(totalHeight, 1)],
				[axisCanvas.current, 28],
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
	useEffect(() => requestDraw(), [lanes, selectedKey, follow, requestDraw]);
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

	// WASD, as Perfetto's
	useEffect(() => {
		const box = trackBox.current;
		if (box === null) return;
		const navigation = new KeyboardNavigation({
			element: box,
			enabled: () => box.isConnected,
			onPanned: (movedPx) => {
				if (followRef.current) setFollow(false);
				followRef.current = false;
				pan((movedPx / width.current) * view.current.duration);
			},
			onZoomed: (positionPx, ratio) => zoom(1 - ratio, positionPx / width.current),
		});
		return () => navigation.dispose();
	}, [pan, zoom]);

	// A call shown from the list, out of view: brought in, as Perfetto's panIntoView
	useEffect(() => {
		if (selectedKey === undefined) return;
		const request = rows.find((row) => row.request.rowKey === selectedKey)?.request;
		if (request === undefined) return;
		const { start, duration } = view.current;
		const margin = duration * 0.1;
		if (request.at >= start + margin && request.at <= start + duration - margin) return;
		if (followRef.current) {
			setFollow(false);
			followRef.current = false;
		}
		animateTo({ start: request.at - duration / 2, duration });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [selectedKey]);

	// The pointer: hover, click, drag to pan, wheel and pinch
	const hitTest = useCallback((px: number, py: number): { lane: number; item: Item } | undefined => {
		const now = Date.now();
		const laneIndex = lanesRef.current.findIndex((lane) => py >= lane.top && py < lane.top + lane.height);
		if (laneIndex < 0) return undefined;
		const lane = lanesRef.current[laneIndex];
		const inStrip = lane.hasInstants && py >= lane.top + lane.height - INSTANT_STRIP;
		const depth = Math.floor((py - lane.top - PADDING) / (SLICE_HEIGHT + ROW_GAP));
		let best: Item | undefined;
		let bestDistance = Number.POSITIVE_INFINITY;
		for (const item of lane.items) {
			if (inStrip !== (item.kind === "instant")) continue;
			if (item.kind !== "instant" && item.depth !== depth) continue;
			const x1 = xOf(startOf(item));
			const x2 = item.kind === "instant" ? x1 : Math.max(x1 + 1, xOf(endOf(item, now)));
			// Within it, or within 4 px of a thin one: the nearest
			const distance = px < x1 ? x1 - px : px > x2 ? px - x2 : 0;
			if (distance <= 4 && distance < bestDistance) {
				best = item;
				bestDistance = distance;
			}
		}
		return best === undefined ? undefined : { lane: laneIndex, item: best };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const showTooltip = (hit: { lane: number; item: Item } | undefined, clientX: number, clientY: number) => {
		const element = tooltip.current;
		if (element === null) return;
		if (hit === undefined) {
			element.style.display = "none";
			return;
		}
		element.textContent = "";
		describe(hit.item, Date.now()).forEach((line, index) => {
			const div = document.createElement("div");
			div.textContent = line;
			if (index === 0) div.className = "font-medium";
			else div.className = "text-muted-foreground";
			element.appendChild(div);
		});
		element.style.display = "block";
		const bounds = element.parentElement!.getBoundingClientRect();
		const left = Math.min(clientX - bounds.left + 14, bounds.width - element.offsetWidth - 8);
		element.style.left = `${Math.max(8, left)}px`;
		element.style.top = `${clientY - bounds.top + 16}px`;
	};

	const drag = useRef<{ x: number; start: number; moved: boolean } | undefined>(undefined);
	const pointers = useRef(new Map<number, number>());
	const pinch = useRef<{ distance: number; duration: number } | undefined>(undefined);

	useEffect(() => {
		const box = trackBox.current;
		if (box === null) return;
		// Not passive: a sideways scroll, a shift-scroll and a pinch are the timeline's, not the page's
		const onWheel = (event: WheelEvent) => {
			const rect = box.getBoundingClientRect();
			if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
				event.preventDefault();
				if (followRef.current) setFollow(false);
				followRef.current = false;
				pan((event.deltaX / width.current) * view.current.duration);
			} else if (event.ctrlKey || event.metaKey) {
				event.preventDefault();
				const sign = event.deltaY < 0 ? -1 : 1;
				const deltaY = sign * Math.log2(1 + Math.abs(event.deltaY));
				zoom(1 - deltaY * WHEEL_ZOOM_SPEED, (event.clientX - rect.left) / rect.width);
			} else if (event.shiftKey) {
				event.preventDefault();
				if (followRef.current) setFollow(false);
				followRef.current = false;
				pan((event.deltaY / width.current) * view.current.duration);
			}
		};
		box.addEventListener("wheel", onWheel, { passive: false });
		return () => box.removeEventListener("wheel", onWheel);
	}, [pan, zoom]);

	const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
		event.currentTarget.setPointerCapture(event.pointerId);
		pointers.current.set(event.pointerId, event.clientX);
		if (pointers.current.size === 2) {
			const [a, b] = [...pointers.current.values()];
			pinch.current = { distance: Math.abs(a - b) || 1, duration: view.current.duration };
			drag.current = undefined;
		} else {
			drag.current = { x: event.clientX, start: view.current.start, moved: false };
		}
	};
	const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
		const rect = event.currentTarget.getBoundingClientRect();
		if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, event.clientX);
		if (pinch.current !== undefined && pointers.current.size === 2) {
			const [a, b] = [...pointers.current.values()];
			const ratio = pinch.current.distance / (Math.abs(a - b) || 1);
			const center = ((a + b) / 2 - rect.left) / rect.width;
			zoom((pinch.current.duration * ratio) / view.current.duration, center);
			return;
		}
		const current = drag.current;
		if (current !== undefined && (current.moved || Math.abs(event.clientX - current.x) > 3)) {
			if (!current.moved && followRef.current) {
				setFollow(false);
				followRef.current = false;
			}
			current.moved = true;
			view.current = { start: current.start - ((event.clientX - current.x) / width.current) * view.current.duration, duration: view.current.duration };
			showTooltip(undefined, 0, 0);
			requestDraw();
			return;
		}
		const hit = hitTest(event.clientX - rect.left, event.clientY - rect.top);
		if (hit?.item !== hovered.current?.item) {
			hovered.current = hit;
			requestDraw();
		}
		event.currentTarget.style.cursor = hit ? "pointer" : "grab";
		showTooltip(hit, event.clientX, event.clientY);
	};
	const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
		pointers.current.delete(event.pointerId);
		if (pointers.current.size < 2) pinch.current = undefined;
		const current = drag.current;
		drag.current = undefined;
		if (current === undefined || current.moved) return;
		const rect = event.currentTarget.getBoundingClientRect();
		const hit = hitTest(event.clientX - rect.left, event.clientY - rect.top);
		if (hit === undefined) return;
		const key = hit.item.kind === "tool" ? hit.item.tool.callerKey : hit.item.request.rowKey;
		if (key !== undefined) onSelect(key);
	};

	const showLast = (ms: number) => {
		animateTo({ start: Date.now() + ms * GUTTER_FRACTION - ms, duration: ms });
	};

	return (
		<div className="relative flex h-full min-h-0 flex-col">
			<div className="flex h-10 shrink-0 items-center gap-2 border-b px-4">
				<span className="inline-flex h-7 items-center rounded-md border p-0.5">
					{SPANS.map((span) => (
						<button key={span.label} type="button" onClick={() => showLast(span.ms)} className="h-full rounded-[5px] px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
							{span.label}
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
				<span className="ml-auto hidden truncate text-[11.5px] text-muted-foreground md:block">
					<Key>W</Key> <Key>S</Key> zoom, <Key>A</Key> <Key>D</Key> pan, drag or scroll sideways to pan, pinch or Ctrl+scroll to zoom
				</span>
			</div>
			<div className="flex shrink-0 border-b">
				<div className="shrink-0 px-4 py-1.5 text-xs text-muted-foreground" style={{ width: labelWidth }}>
					{lanes.length} chats
				</div>
				<canvas ref={axisCanvas} className="block" />
			</div>
			<div className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
				<div className="flex">
					<div className="shrink-0 border-r" style={{ width: labelWidth }}>
						{lanes.map((lane) => (
							<div key={lane.conversationId} className="flex items-start border-b border-border px-4 pt-[5px] text-[12.5px]" style={{ height: lane.height + 1, paddingLeft: 16 + lane.depth * 14 }}>
								<ChatDot conversationId={lane.conversationId} />
								<span className={cn("min-w-0 truncate leading-[16px]", lane.depth > 0 && "text-muted-foreground")}>{lane.title}</span>
							</div>
						))}
					</div>
					<div
						ref={trackBox}
						className="relative min-w-0 flex-1 touch-none select-none"
						style={{ height: totalHeight }}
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
				{lanes.length === 0 && <p className="p-6 text-sm text-muted-foreground">No calls match.</p>}
			</div>
			<div ref={tooltip} className="pointer-events-none absolute z-20 hidden max-w-[360px] rounded-md border bg-popover px-2.5 py-1.5 font-mono text-[11.5px] leading-[1.5] break-words text-popover-foreground shadow-md" />
		</div>
	);
}

function Key({ children }: { children: string }) {
	return <kbd className="rounded border px-1 font-mono text-[10.5px]">{children}</kbd>;
}
