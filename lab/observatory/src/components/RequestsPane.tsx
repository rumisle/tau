// Every model call, newest first, as Vercel's logs list requests: its number (the answer's entry ID, which a click
// copies as a tau:// link), a mono timestamp, the call's numbers, and the chat last, taking the room left. A call being
// answered sits on top in blue; a failed one is tinted red with its error. Ordinary rows stay quiet; unusual numbers
// (a cache miss, a slow first token) stand out. Columns are resized by dragging their header's edge, and the widths are
// kept. Filters narrow the list; it shows a page at a time and reads older calls from the server at its end.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { Dialog } from "tau-client/protocol.ts";
import { Elapsed } from "@/components/Elapsed";
import { cn } from "@/lib/utils";
import { cacheHitOf, contextOf, formatCost, formatDuration, formatTime, formatTokens, missOf, modelLabel, modelName, newOf, speedOf } from "@/tau/format";
import { ChatDot, chatColor, colorNumbers, doneClass, numberColor } from "@/components/colors";
import type { Layout } from "react-resizable-panels";
import { RequestDetail, type Dock } from "@/components/RequestDetail";
import { Timeline } from "@/components/Timeline";
import { ToolsView } from "@/components/ToolsView";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { observatory, type Report, type Request, type ToolSpan } from "@/tau/store";

export type View = "list" | "timeline" | "tools";

type Props = { completeSince: number; tools: ToolSpan[]; reports: Report[]; requests: Request[]; dialogs: Map<number, Dialog>; serverPrefix?: string; hasOlder: boolean; loadingOlder: boolean; phone: boolean; view?: View; active?: boolean; focus?: { rowKey: string; at: number } };

const AMBER = "text-amber-600 dark:text-amber-400";
const BLUE = "text-blue-600 dark:text-blue-400";
const RED = "text-red-600 dark:text-red-400";
const PAGE = 200;
const SLOW_START_MS = 15_000;

export function chatTitle(dialogs: Map<number, Dialog>, id: number): string {
	const dialog = dialogs.get(id);
	const title = dialog?.title ?? `#${id}`;
	const owner = dialog?.conversation.owner?.conversationId;
	return owner === undefined ? title : `${dialogs.get(owner)?.title ?? `#${owner}`} › ${title.split(":")[0]}`;
}

type Facts = { miss: boolean; slowStart: boolean; speed?: number };

function factsOf(request: Request): Facts {
	return { miss: missOf(request), slowStart: (request.firstTokenMs ?? 0) > SLOW_START_MS, speed: speedOf(request) };
}

type Column = { id: string; title: string; width: number; right?: boolean; cell: (request: Request, facts: Facts) => ReactNode };

/** The columns after the number, time and model, which a call being answered covers with what it does */
const NUMBERS: Column[] = [
	{ id: "context", title: "Context", width: 64, right: true, cell: (request) => <span className="text-muted-foreground">{formatTokens(contextOf(request))}</span> },
	{
		id: "cache",
		title: "Cache",
		width: 52,
		right: true,
		cell: (request, { miss }) => {
			const hit = cacheHitOf(request);
			return <span className={cn("text-muted-foreground", miss && AMBER)}>{hit === undefined ? "–" : `${Math.floor(hit * 100)}%`}</span>;
		},
	},
	{ id: "new", title: "New", width: 56, right: true, cell: (request, { miss }) => <span className={cn("text-muted-foreground", miss && AMBER)}>{formatTokens(newOf(request))}</span> },
	{ id: "output", title: "Output", width: 56, right: true, cell: (request) => <span className="text-muted-foreground">{formatTokens(request.usage?.output)}</span> },
	{ id: "ttft", title: "TTFT", width: 56, right: true, cell: (request, { slowStart }) => <span className={cn("text-muted-foreground", slowStart && AMBER)}>{formatDuration(request.firstTokenMs)}</span> },
	{ id: "tps", title: "TPS", width: 48, right: true, cell: (_request, { speed }) => <span className="text-muted-foreground">{speed === undefined ? "–" : Math.round(speed)}</span> },
	{ id: "cost", title: "Cost", width: 64, right: true, cell: (request) => formatCost(request.usage?.cost?.total) },
];
const LEADING: Column[] = [
	{ id: "number", title: "#", width: 64, cell: () => null },
	{ id: "time", title: "Time", width: 128, cell: () => null },
	{ id: "model", title: "Model", width: 120, cell: () => null },
];
const COLUMNS = [...LEADING, ...NUMBERS];
const MIN_WIDTH = 36;
const WIDTHS_KEY = "observatory.requestColumns.v4";

/** Narrower defaults on a phone, where the time has no day */
const PHONE_WIDTHS: Record<string, number> = { number: 56, time: 64, model: 112 };

/** The cell the number sits in: on a phone, where the table scrolls sideways, it stays at the left edge */
const STICKY = "max-md:sticky max-md:left-0 max-md:z-[1] max-md:-ml-4 max-md:pl-4 max-md:bg-background";
/** A row's number cell also covers the row's padding above and below, so what scrolls under it does not show */
const STICKY_ROW = `${STICKY} max-md:-my-1.5 max-md:py-1.5`;

function useColumnWidths(phone: boolean) {
	const [widths, setWidths] = useState<Record<string, number>>(() => {
		try {
			return JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? "{}");
		} catch {
			return {};
		}
	});
	const startResize = useCallback(
		(column: Column, event: ReactPointerEvent) => {
			event.preventDefault();
			const startX = event.clientX;
			const start = widths[column.id] ?? column.width;
			const move = (moveEvent: PointerEvent) => setWidths((current) => ({ ...current, [column.id]: Math.max(MIN_WIDTH, Math.round(start + moveEvent.clientX - startX)) }));
			const up = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				setWidths((current) => {
					localStorage.setItem(WIDTHS_KEY, JSON.stringify(current));
					return current;
				});
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
		},
		[widths],
	);
	const template = `${COLUMNS.map((column) => `${widths[column.id] ?? (phone ? PHONE_WIDTHS[column.id] : undefined) ?? column.width}px`).join(" ")} minmax(160px, 1fr)`;
	return { template, startResize };
}

function Number({ request }: { request: Request }) {
	// A request that is no answer has no entry
	if (request.kind !== undefined) return <span />;
	if (request.entryId === undefined) return <span className="text-muted-foreground">…</span>;
	return <span className={numberColor(request.entryId)}>{request.entryId}</span>;
}

/**
 * An error as the list shows it: its first sentence, without links, at most a line. A provider's JSON body gives its
 * message. The details show it whole.
 */
export function shortError(error: string): string {
	let text = error;
	const json = text.match(/\{.*\}/s)?.[0];
	if (json !== undefined) {
		try {
			const body = JSON.parse(json);
			const message = body?.error?.message ?? body?.message;
			if (typeof message === "string") text = `${text.slice(0, text.indexOf(json)).trim()} ${message}`.trim();
		} catch {
			// Not JSON after all: as it is
		}
	}
	text = text
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/https?:\/\/\S+/g, "")
		.replace(/\s+/g, " ")
		.trim();
	const sentence = text.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? text;
	return sentence.length > 120 ? `${sentence.slice(0, 119)}…` : sentence;
}

function Running({ request }: { request: Request }) {
	return <span className={BLUE}>{request.error ? `retrying: ${shortError(request.error)}` : <>answering for <Elapsed since={request.at} /></>}</span>;
}

function WideRow({ request, title, template, selected, onSelect }: { request: Request; title: string; template: string; selected: boolean; onSelect: () => void }) {
	const failed = request.error !== undefined && !request.running;
	const facts = factsOf(request);
	const { day, time } = formatTime(request.at);
	return (
		<div
			data-row={request.rowKey}
			onClick={onSelect}
			className={cn(
				"min-w-max cursor-default border-b border-border/60 hover:bg-muted/50",
				failed && "bg-red-500/[0.06] hover:bg-red-500/10",
				doneClass(request),
				selected && "bg-muted hover:bg-muted",
			)}
		>
			<div className="grid items-center gap-x-3 px-4 py-1.5 font-mono text-[12.5px] tabular-nums" style={{ gridTemplateColumns: template }}>
				<span className={cn(STICKY_ROW, failed && "max-md:bg-[color-mix(in_oklab,var(--color-red-500)_6%,var(--background))]")}>
					<Number request={request} />
				</span>
				<span className="truncate text-muted-foreground">
					<span className="opacity-60 max-md:hidden">{day} </span>
					{time}
				</span>
				{request.kind === undefined ? <span className="truncate">{modelName(request.model)}</span> : <span className="truncate font-sans text-[12.5px] text-muted-foreground italic">{modelLabel(request)}</span>}
				{request.running ? (
					<span className="col-span-7 truncate">
						<Running request={request} />
					</span>
				) : (
					NUMBERS.map((column) => (
						<span key={column.id} className={cn("min-w-0 truncate", column.right && "text-right")}>
							{column.cell(request, facts)}
						</span>
					))
				)}
				<span className={cn("min-w-0 truncate font-sans text-[13px]", failed && RED)}>
					<ChatDot conversationId={request.conversationId} />
					{title}
				</span>
			</div>
			{/* No wider than the row's columns make it (w-0 min-w-full), nor than the screen; the error in full is in the details */}
			{failed && (
				<div className="w-0 min-w-full">
					<div className={cn("sticky left-0 max-w-[100vw] truncate px-4 pb-1.5 font-mono text-[12px]", RED)}>{shortError(request.error!)}</div>
				</div>
			)}
		</div>
	);
}

/**
 * A phone's table: the columns a phone's width holds, one line a call, none of it scrolling sideways; the rest of a call
 * is a tap away, in its details
 */
const PHONE_GRID = "grid grid-cols-[56px_minmax(0,1fr)_38px_34px_38px_30px_46px] items-center gap-x-1.5";

function PhoneHeader() {
	return (
		<div className={cn(PHONE_GRID, "sticky top-0 z-10 border-b bg-background px-4 py-2 text-[11px] text-muted-foreground")}>
			<span>Time</span>
			<span>Chat</span>
			<span className="text-right">Ctx</span>
			<span className="text-right">Cache</span>
			<span className="text-right">TTFT</span>
			<span className="text-right">TPS</span>
			<span className="text-right">Cost</span>
		</div>
	);
}

function PhoneRow({ request, title, selected, onSelect }: { request: Request; title: string; selected: boolean; onSelect: () => void }) {
	const failed = request.error !== undefined && !request.running;
	const facts = factsOf(request);
	const hit = cacheHitOf(request);
	const cell = "text-right font-mono text-[12px] tabular-nums";
	return (
		<div data-row={request.rowKey} onClick={onSelect} className={cn("border-b border-border/60 px-4 py-2", failed && "bg-red-500/[0.06]", doneClass(request), selected && "bg-muted")}>
			<div className={PHONE_GRID}>
				<span className="font-mono text-[12px] text-muted-foreground tabular-nums">{formatTime(request.at).time}</span>
				<span className={cn("flex min-w-0 items-center gap-1.5 text-[13px]", failed && RED)}>
					<span className={cn("size-1.5 shrink-0 rounded-full", chatColor(request.conversationId))} />
					<span className="truncate">{request.kind === undefined ? title : <span className="text-muted-foreground italic">{modelLabel(request)}</span>}</span>
				</span>
				{request.running ? (
					<span className="col-span-5 truncate text-right font-mono text-[12px]">
						<Running request={request} />
					</span>
				) : (
					<>
						<span className={cn(cell, "text-muted-foreground")}>{formatTokens(contextOf(request))}</span>
						<span className={cn(cell, "text-muted-foreground", facts.miss && AMBER)}>{hit === undefined ? "–" : `${Math.floor(hit * 100)}%`}</span>
						<span className={cn(cell, "text-muted-foreground", facts.slowStart && AMBER)}>{formatDuration(request.firstTokenMs)}</span>
						<span className={cn(cell, "text-muted-foreground")}>{facts.speed === undefined ? "–" : Math.round(facts.speed)}</span>
						<span className={cell}>{formatCost(request.usage?.cost?.total)}</span>
					</>
				)}
			</div>
			{failed && <div className={cn("mt-0.5 truncate font-mono text-[11.5px]", RED)}>{shortError(request.error!)}</div>}
		</div>
	);
}

type Filter = { text: string; model: string; failed: boolean; miss: boolean; slow: boolean };

function matches(request: Request, title: string, filter: Filter): boolean {
	if (filter.model && modelLabel(request) !== filter.model) return false;
	if (filter.failed && !(request.error !== undefined && !request.running)) return false;
	if (filter.miss && !missOf(request)) return false;
	if (filter.slow && !((request.firstTokenMs ?? 0) > SLOW_START_MS)) return false;
	const text = filter.text.trim().toLowerCase();
	if (text && !title.toLowerCase().includes(text) && !String(request.entryId ?? "").includes(text) && !(request.model ?? "").toLowerCase().includes(text)) return false;
	return true;
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={cn("h-7 shrink-0 rounded-md border px-2.5 text-xs", on ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
		>
			{children}
		</button>
	);
}

function Stats({ requests }: { requests: Request[] }) {
	const since = Date.now() - 3600_000;
	const lastHour = requests.filter((request) => !request.running && request.at >= since);
	const cost = lastHour.reduce((sum, request) => sum + (request.usage?.cost?.total ?? 0), 0);
	return (
		<span className="ml-auto flex gap-3 font-mono tabular-nums">
			<span>
				<span className="text-foreground">{lastHour.length}</span> calls
			</span>
			<span>
				<span className="text-foreground">{formatCost(cost)}</span> in the last hour
			</span>
		</span>
	);
}

/**
 * While the list is looked at (the pointer over it, or scrolled down), calls that start are held back, so the rows do not
 * move under the eye; calls already shown still finish in place. Returns the calls to show and how many wait.
 */
function useHold(all: Request[]) {
	const [hovering, setHovering] = useState(false);
	const [scrolled, setScrolled] = useState(false);
	const [hold, setHold] = useState<{ keys: Set<string>; since: number } | undefined>(undefined);
	const holding = hovering || scrolled;
	const snapshot = useCallback(() => setHold({ keys: new Set(all.map((request) => request.rowKey)), since: Date.now() }), [all]);
	useEffect(() => {
		if (!holding) setHold(undefined);
		else if (hold === undefined) snapshot();
	}, [holding, hold, snapshot]);
	// Calls that started since: older ones read from the server still show
	const shown = hold === undefined ? all : all.filter((request) => hold.keys.has(request.rowKey) || request.at < hold.since - 1000);
	return { shown, waiting: all.length - shown.length, setHovering, setScrolled, release: snapshot };
}

const DOCK_KEY = "observatory.detailDock";
const VIEW_KEY = "observatory.requestsView";
const VIEWS: { value: View; label: string }[] = [
	{ value: "list", label: "Requests" },
	{ value: "timeline", label: "Timeline" },
	{ value: "tools", label: "Tools" },
];

/** A choice of a few, as one control of buttons side by side */
function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
	return (
		<span className="inline-flex h-7 items-center rounded-md border p-0.5">
			{options.map((option) => (
				<button
					key={option.value}
					type="button"
					onClick={() => onChange(option.value)}
					className={cn("h-full rounded-[5px] px-2.5 text-xs", option.value === value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
				>
					{option.label}
				</button>
			))}
		</span>
	);
}
const LAYOUT_KEY = "observatory.detailLayout";
const DEFAULT_LAYOUTS: Record<Dock, Layout> = { right: { list: 58, detail: 42 }, bottom: { list: 45, detail: 55 } };

/** Where a call's details sit, beside the list or below it, and how big, as last left */
function useDock() {
	const [dock, setDock] = useState<Dock>(() => (localStorage.getItem(DOCK_KEY) === "bottom" ? "bottom" : "right"));
	const [layouts] = useState<Record<Dock, Layout>>(() => {
		try {
			return { ...DEFAULT_LAYOUTS, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "{}") };
		} catch {
			return DEFAULT_LAYOUTS;
		}
	});
	const changeDock = useCallback((next: Dock) => {
		localStorage.setItem(DOCK_KEY, next);
		setDock(next);
	}, []);
	const saveLayout = useCallback(
		(layout: Layout) => {
			// Only a layout with both: the list alone says nothing of the split
			if (layout.detail === undefined) return;
			layouts[dock] = layout;
			localStorage.setItem(LAYOUT_KEY, JSON.stringify(layouts));
		},
		[dock, layouts],
	);
	return { dock, changeDock, layouts, saveLayout };
}

export function RequestsPane({ completeSince, tools, reports, requests: all, dialogs, serverPrefix, hasOlder, loadingOlder, phone, view: fixedView, active = true, focus }: Props) {
	const { template, startResize } = useColumnWidths(phone);
	const scroller = useRef<HTMLDivElement>(null);
	const { shown: requests, waiting, setHovering, setScrolled, release } = useHold(all);
	colorNumbers(all);
	const [filter, setFilter] = useState<Filter>({ text: "", model: "", failed: false, miss: false, slow: false });
	const [shown, setShown] = useState(PAGE);
	const change = (patch: Partial<Filter>) => {
		setFilter((current) => ({ ...current, ...patch }));
		setShown(PAGE);
	};
	const models = useMemo(() => [...new Set(requests.map(modelLabel).filter((name) => name !== "–"))].sort(), [requests]);
	const rows = useMemo(
		() => requests.map((request) => ({ request, title: chatTitle(dialogs, request.conversationId) })).filter(({ request, title }) => matches(request, title, filter)),
		[requests, dialogs, filter],
	);
	const page = rows.slice(0, shown);
	const { dock, changeDock, layouts, saveLayout } = useDock();
	const [chosenView, setView] = useState<View>(() => {
		const kept = localStorage.getItem(VIEW_KEY);
		return kept === "timeline" || kept === "tools" ? kept : "list";
	});
	// A phone's tabs choose it; on a wide screen, the switch in the header
	const view = fixedView ?? chosenView;
	const changeView = (next: View) => {
		localStorage.setItem(VIEW_KEY, next);
		setView(next);
	};
	// The timeline shows every call as it comes: it holds nothing back while looked at, its bars do not move under the eye
	// The filter's text is the timeline's to apply (it fades the slices it does not name): the rest of the filter here
	const allRows = useMemo(
		() => all.map((request) => ({ request, title: chatTitle(dialogs, request.conversationId) })).filter(({ request, title }) => matches(request, title, { ...filter, text: "" })),
		[all, dialogs, filter],
	);
	// The call shown in full, by its row: it stays through finishing in place
	const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
	const selected = selectedKey === undefined ? undefined : all.find((request) => request.rowKey === selectedKey);
	// A call asked for from elsewhere (an alert's): shown, and brought into the list's view
	useEffect(() => {
		if (focus === undefined || fixedView === "timeline") return;
		setSelectedKey(focus.rowKey);
		requestAnimationFrame(() => scroller.current?.querySelector(`[data-row="${CSS.escape(focus.rowKey)}"]`)?.scrollIntoView({ block: "nearest" }));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [focus?.at]);

	/** Shows the call `by` rows below the one shown (above, when negative) */
	const step = useCallback(
		(by: number) => {
			const keys = page.map(({ request }) => request.rowKey);
			const next = selectedKey === undefined ? undefined : keys[keys.indexOf(selectedKey) + by];
			if (next === undefined) return;
			setSelectedKey(next);
			scroller.current?.querySelector(`[data-row="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" });
		},
		[page, selectedKey],
	);
	useEffect(() => {
		if (selectedKey === undefined) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.metaKey || event.ctrlKey) return;
			if (event.key === "Escape") setSelectedKey(undefined);
			else if (event.key === "ArrowDown" || event.key === "j" || event.key === "ArrowUp" || event.key === "k") {
				event.preventDefault();
				step(event.key === "ArrowDown" || event.key === "j" ? 1 : -1);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [selectedKey, step]);
	return (
		<div className="flex h-full min-h-0 flex-col">
			<h2 className="hidden shrink-0 items-center gap-3 border-b px-4 py-1.5 text-xs text-muted-foreground md:flex">
				<Segmented value={view} options={VIEWS} onChange={changeView} />
				{view === "list" && <span>every model call, newest first</span>}
				<Stats requests={requests} />
			</h2>
			{/* On a phone: the text and the model on a line, the call filters (the list's only) on the next; nothing scrolls sideways */}
			<div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 md:flex-nowrap md:overflow-x-auto">
				<input
					value={filter.text}
					onChange={(event) => change({ text: event.target.value })}
					placeholder={view === "tools" ? "Filter by chat or command" : "Filter by chat, model or number"}
					className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-xs placeholder:text-muted-foreground md:w-56 md:flex-none"
				/>
				{view !== "tools" && (
					<select value={filter.model} onChange={(event) => change({ model: event.target.value })} className="h-7 w-32 shrink-0 rounded-md border bg-background px-2 text-xs text-muted-foreground md:w-auto">
						<option value="">All models</option>
						{models.map((model) => (
							<option key={model} value={model}>
								{model}
							</option>
						))}
					</select>
				)}
				{view === "list" && (
					<span className="flex w-full items-center gap-2 md:w-auto md:flex-1">
						<Chip on={filter.failed} onClick={() => change({ failed: !filter.failed })}>
							Failed
						</Chip>
						<Chip on={filter.miss} onClick={() => change({ miss: !filter.miss })}>
							Cache miss
						</Chip>
						<Chip on={filter.slow} onClick={() => change({ slow: !filter.slow })}>
							Slow start
						</Chip>
						<span className="ml-auto shrink-0 pl-2 font-mono text-xs tabular-nums text-muted-foreground">{rows.length === requests.length ? requests.length : `${rows.length} of ${requests.length}`}</span>
					</span>
				)}
			</div>
			<ResizablePanelGroup key={dock} orientation={dock === "right" ? "horizontal" : "vertical"} defaultLayout={layouts[dock]} onLayoutChanged={saveLayout} className="min-h-0 flex-1">
			<ResizablePanel id="list" minSize="25%">
			{/* Both views stay, the one not shown hidden in place: switching keeps the list's scroll and the timeline's view */}
			<div className="relative h-full">
			{(fixedView ?? "timeline") === "timeline" && (
				<div className={cn("absolute inset-0 flex min-h-0 flex-col", view !== "timeline" && "invisible pointer-events-none")}>
					<Timeline
						rows={allRows}
						tools={tools}
						reports={reports}
						query={filter.text}
						dialogs={dialogs}
						phone={phone}
						hasOlder={hasOlder}
						loadingOlder={loadingOlder}
						completeSince={completeSince}
						selectedKey={selectedKey}
						onSelect={(key) => setSelectedKey(key === selectedKey ? undefined : key)}
						visible={active && view === "timeline"}
					/>
				</div>
			)}
			{(fixedView ?? "tools") === "tools" && (
				<div className={cn("absolute inset-0", view !== "tools" && "invisible pointer-events-none")}>
					<ToolsView tools={tools} dialogs={dialogs} query={filter.text} phone={phone} visible={active && view === "tools"} completeSince={completeSince} hasOlder={hasOlder} loadingOlder={loadingOlder} />
				</div>
			)}
			{(fixedView ?? "list") === "list" && (
			<div
				ref={scroller}
				className={cn("absolute inset-0 min-w-0", phone ? "overflow-x-hidden overflow-y-auto" : "overflow-auto", view !== "list" && "invisible pointer-events-none")}

				onPointerEnter={(event) => event.pointerType === "mouse" && setHovering(true)}
				onPointerLeave={() => setHovering(false)}
				onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 8)}
			>
				{phone && <PhoneHeader />}
				{/* In the scrolling box, so the header is as wide as the rows below it */}
				{!phone && <div className="sticky top-0 z-10 min-w-max border-b bg-background">
					<div className="grid gap-x-3 px-4 text-xs text-muted-foreground" style={{ gridTemplateColumns: template }}>
						{COLUMNS.map((column) => (
							<span key={column.id} className={cn("relative py-2 select-none", column.right && "text-right", column.id === "number" && STICKY)}>
								{column.title}
								<span
									role="separator"
									aria-orientation="vertical"
									onPointerDown={(event) => startResize(column, event)}
									className="absolute top-0 -right-2 h-full w-2 cursor-col-resize after:absolute after:inset-y-2 after:left-1/2 after:w-px after:bg-border hover:after:bg-foreground/40"
								/>
							</span>
						))}
						<span className="py-2">Chat</span>
					</div>
				</div>}
				{waiting > 0 && (
					<div className="sticky top-[33px] left-0 z-10 flex h-0 justify-center">
						<button
							type="button"
							onClick={() => {
								scroller.current?.scrollTo({ top: 0 });
								release();
							}}
							className="mt-2 h-7 rounded-full border bg-background px-3 font-mono text-xs tabular-nums shadow-sm hover:bg-muted"
						>
							{waiting} new
						</button>
					</div>
				)}
				{page.length === 0 ? (
					<p className="sticky left-0 p-6 text-sm text-muted-foreground">{requests.length === 0 ? "No model calls in the last day." : "No calls match."}</p>
				) : (
					page.map(({ request, title }) =>
						phone ? (
							<PhoneRow key={request.rowKey} request={request} title={title} selected={request.rowKey === selectedKey} onSelect={() => setSelectedKey(request.rowKey === selectedKey ? undefined : request.rowKey)} />
						) : (
						<WideRow
							key={request.rowKey}
							request={request}
							title={title}
							template={template}
							selected={request.rowKey === selectedKey}
							onSelect={() => setSelectedKey(request.rowKey === selectedKey ? undefined : request.rowKey)}
						/>
						),
					)
				)}
				{(rows.length > shown || hasOlder) && (
					<div className="sticky left-0 flex w-[min(100%,100vw)] justify-center p-4">
						<button
							type="button"
							disabled={loadingOlder}
							className="h-8 rounded-md border px-4 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
							onClick={() => {
								if (rows.length > shown) setShown(shown + PAGE);
								else void observatory.loadOlder().then(() => setShown((current) => current + PAGE));
							}}
						>
							{rows.length > shown ? `Show ${Math.min(PAGE, rows.length - shown)} more` : loadingOlder ? "Reading older calls…" : "Read older calls"}
						</button>
					</div>
				)}
			</div>
			)}
			</div>
			</ResizablePanel>
			{selected !== undefined && !phone && (
				<>
					<ResizableHandle />
					<ResizablePanel id="detail" minSize="20%">
						<aside className="h-full">
							<RequestDetail
								key={selected.rowKey}
								request={selected}
								title={chatTitle(dialogs, selected.conversationId)}
								serverPrefix={serverPrefix}
								onClose={() => setSelectedKey(undefined)}
								onStep={step}
								dock={dock}
								onDock={changeDock}
							/>
						</aside>
					</ResizablePanel>
				</>
			)}
			</ResizablePanelGroup>
			{selected !== undefined && phone && (
				<aside className="fixed inset-0 z-50">
					<RequestDetail key={selected.rowKey} request={selected} title={chatTitle(dialogs, selected.conversationId)} serverPrefix={serverPrefix} onClose={() => setSelectedKey(undefined)} onStep={step} />
				</aside>
			)}
		</div>
	);
}
