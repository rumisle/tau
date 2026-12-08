// Every model call, newest first, as Vercel's logs list requests: its number (the answer's entry ID, which a click
// copies as a tau:// link), a mono timestamp, the call's numbers, and the chat last, taking the room left. A call being
// answered sits on top in blue; a failed one is tinted red with its error. Ordinary rows stay quiet; unusual numbers
// (a cache miss, a slow first token) stand out. Columns are resized by dragging their header's edge, and the widths are
// kept. Filters narrow the list; it shows a page at a time and reads older calls from the server at its end.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { Dialog } from "tau-client/protocol.ts";
import { Elapsed } from "@/components/Elapsed";
import { cn } from "@/lib/utils";
import { cacheHitOf, contextOf, formatCost, formatDuration, formatTime, formatTokens, missOf, modelName, newOf, speedOf } from "@/tau/format";
import { observatory, type Request } from "@/tau/store";

type Props = { requests: Request[]; dialogs: Map<number, Dialog>; serverPrefix?: string; hasOlder: boolean; loadingOlder: boolean };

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

function useColumnWidths() {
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
	const template = `${COLUMNS.map((column) => `${widths[column.id] ?? column.width}px`).join(" ")} minmax(160px, 1fr)`;
	return { template, startResize };
}

/**
 * The numbers' colors, so a call can be followed by eye as new ones push it down: hues far apart, given in turn as
 * calls come, so a call and the next always differ. No reds, yellows or greens, which mean failure, warning and success.
 */
const NUMBER_COLORS = ["text-sky-600 dark:text-sky-400", "text-pink-600 dark:text-pink-400", "text-teal-600 dark:text-teal-400", "text-violet-600 dark:text-violet-400"];
/** The same hues for the highlight of a call that just finished (index.css) */
const DONE_COLORS = ["done-sky", "done-pink", "done-teal", "done-violet"];

function doneClass(request: Request): string | false {
	return justDone(request) && cn("just-done", request.entryId !== undefined && DONE_COLORS[numberColors.get(request.entryId) ?? 0]);
}
const numberColors = new Map<number, number>();

/** Gives the calls not colored yet the color after the one before them, oldest first */
function colorNumbers(requests: Request[]) {
	let previous = -1;
	for (let index = requests.length - 1; index >= 0; index--) {
		const id = requests[index].entryId;
		if (id === undefined) continue;
		let color = numberColors.get(id);
		if (color === undefined) {
			color = (previous + 1) % NUMBER_COLORS.length;
			numberColors.set(id, color);
		}
		previous = color;
	}
}

/** The chats' dots: a color per chat, given in turn as chats show up, of the same far-apart cool hues */
const CHAT_COLORS = ["bg-sky-500", "bg-fuchsia-500", "bg-indigo-500", "bg-cyan-500", "bg-pink-500", "bg-violet-500", "bg-blue-400", "bg-purple-400"];
const chatColors = new Map<number, string>();

function chatColor(conversationId: number): string {
	let color = chatColors.get(conversationId);
	if (color === undefined) {
		color = CHAT_COLORS[chatColors.size % CHAT_COLORS.length];
		chatColors.set(conversationId, color);
	}
	return color;
}

function ChatDot({ conversationId }: { conversationId: number }) {
	return <span className={cn("mr-2 inline-block size-1.5 shrink-0 translate-y-[-1px] rounded-full", chatColor(conversationId))} />;
}

/** How long a call that just finished stays highlighted */
const JUST_DONE_MS = 4000;

function justDone(request: Request): boolean {
	return request.doneAt !== undefined && Date.now() - request.doneAt < JUST_DONE_MS;
}

function Number({ request, serverPrefix }: { request: Request; serverPrefix?: string }) {
	const [copied, setCopied] = useState(false);
	if (request.entryId === undefined) return <span className="text-muted-foreground">…</span>;
	const link = serverPrefix ? `tau://${serverPrefix}/${request.conversationId}/${request.entryId}` : undefined;
	return (
		<button
			type="button"
			title={link ? `Copy ${link}` : undefined}
			className={cn("text-left hover:underline", copied ? "text-muted-foreground" : NUMBER_COLORS[numberColors.get(request.entryId) ?? 0])}
			onClick={() => {
				if (link === undefined) return;
				void navigator.clipboard.writeText(link);
				setCopied(true);
				setTimeout(() => setCopied(false), 1200);
			}}
		>
			{copied ? "copied" : request.entryId}
		</button>
	);
}

function Running({ request }: { request: Request }) {
	return <span className={BLUE}>{request.error ? `retrying: ${request.error.slice(0, 80)}` : <>answering for <Elapsed since={request.at} /></>}</span>;
}

function WideRow({ request, title, template, serverPrefix }: { request: Request; title: string; template: string; serverPrefix?: string }) {
	const failed = request.error !== undefined && !request.running;
	const facts = factsOf(request);
	const { day, time } = formatTime(request.at);
	return (
		<div className={cn("border-b border-border/60 hover:bg-muted/50", failed && "bg-red-500/[0.06] hover:bg-red-500/10", doneClass(request))}>
			<div className="grid items-center gap-x-3 px-4 py-1.5 font-mono text-[12.5px] tabular-nums" style={{ gridTemplateColumns: template }}>
				<Number request={request} serverPrefix={serverPrefix} />
				<span className="truncate text-muted-foreground">
					<span className="opacity-60">{day} </span>
					{time}
				</span>
				<span className="truncate">{modelName(request.model)}</span>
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
			{failed && <div className={cn("truncate px-4 pb-1.5 font-mono text-[12px]", RED)}>{request.error}</div>}
		</div>
	);
}

function PhoneRow({ request, title }: { request: Request; title: string }) {
	const failed = request.error !== undefined && !request.running;
	const facts = factsOf(request);
	const { time } = formatTime(request.at);
	return (
		<div className={cn("border-b border-border/60 px-4 py-2", failed && "bg-red-500/[0.06]", doneClass(request))}>
			<div className="flex items-baseline gap-2">
				<span className={cn("min-w-0 flex-1 truncate text-[14px]", failed && RED)}>
					<ChatDot conversationId={request.conversationId} />
					{title}
				</span>
				<span className="shrink-0 font-mono text-[12px] tabular-nums">{request.running ? "" : formatCost(request.usage?.cost?.total)}</span>
			</div>
			<div className="flex gap-3 overflow-hidden whitespace-nowrap font-mono text-[12px] tabular-nums text-muted-foreground">
				<span>{time}</span>
				<span className="truncate">{modelName(request.model)}</span>
				{request.running ? (
					<Running request={request} />
				) : (
					<>
						<span>{formatTokens(contextOf(request))}</span>
						<span className={cn(facts.miss && AMBER)}>new {formatTokens(newOf(request))}</span>
						<span>out {formatTokens(request.usage?.output)}</span>
						<span className={cn(facts.slowStart && AMBER)}>{formatDuration(request.firstTokenMs)}</span>
					</>
				)}
			</div>
			{failed && <div className={cn("truncate font-mono text-[12px]", RED)}>{request.error}</div>}
		</div>
	);
}

type Filter = { text: string; model: string; failed: boolean; miss: boolean; slow: boolean };

function matches(request: Request, title: string, filter: Filter): boolean {
	if (filter.model && modelName(request.model) !== filter.model) return false;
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

export function RequestsPane({ requests: all, dialogs, serverPrefix, hasOlder, loadingOlder }: Props) {
	const { template, startResize } = useColumnWidths();
	const scroller = useRef<HTMLDivElement>(null);
	const { shown: requests, waiting, setHovering, setScrolled, release } = useHold(all);
	colorNumbers(all);
	const [filter, setFilter] = useState<Filter>({ text: "", model: "", failed: false, miss: false, slow: false });
	const [shown, setShown] = useState(PAGE);
	const change = (patch: Partial<Filter>) => {
		setFilter((current) => ({ ...current, ...patch }));
		setShown(PAGE);
	};
	const models = useMemo(() => [...new Set(requests.map((request) => modelName(request.model)).filter((name) => name !== "–"))].sort(), [requests]);
	const rows = useMemo(
		() => requests.map((request) => ({ request, title: chatTitle(dialogs, request.conversationId) })).filter(({ request, title }) => matches(request, title, filter)),
		[requests, dialogs, filter],
	);
	const page = rows.slice(0, shown);
	return (
		<div className="flex h-full min-h-0 flex-col">
			<h2 className="hidden shrink-0 items-baseline gap-2 border-b px-4 py-2 text-xs text-muted-foreground md:flex">
				<span className="font-medium text-foreground">Requests</span>
				<span>every model call, newest first</span>
				<Stats requests={requests} />
			</h2>
			<div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b px-4 py-2">
				<input
					value={filter.text}
					onChange={(event) => change({ text: event.target.value })}
					placeholder="Filter by chat, model or number"
					className="h-7 w-56 min-w-40 shrink rounded-md border bg-background px-2.5 text-xs placeholder:text-muted-foreground"
				/>
				<select value={filter.model} onChange={(event) => change({ model: event.target.value })} className="h-7 shrink-0 rounded-md border bg-background px-2 text-xs text-muted-foreground">
					<option value="">All models</option>
					{models.map((model) => (
						<option key={model} value={model}>
							{model}
						</option>
					))}
				</select>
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
			</div>
			<div
				ref={scroller}
				className="min-h-0 flex-1 overflow-auto"
				onPointerEnter={(event) => event.pointerType === "mouse" && setHovering(true)}
				onPointerLeave={() => setHovering(false)}
				onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 8)}
			>
				{/* In the scrolling box, so the header is as wide as the rows below it */}
				<div className="sticky top-0 z-10 hidden border-b bg-background md:block">
					<div className="grid gap-x-3 px-4 text-xs text-muted-foreground" style={{ gridTemplateColumns: template }}>
						{COLUMNS.map((column) => (
							<span key={column.id} className={cn("relative py-2 select-none", column.right && "text-right")}>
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
				</div>
				{waiting > 0 && (
					<div className="sticky top-0 z-10 flex h-0 justify-center md:top-[37px]">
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
					<p className="p-6 text-sm text-muted-foreground">{requests.length === 0 ? "No model calls in the last day." : "No calls match."}</p>
				) : (
					page.map(({ request, title }) => (
						<div key={request.rowKey}>
							<div className="hidden md:block">
								<WideRow request={request} title={title} template={template} serverPrefix={serverPrefix} />
							</div>
							<div className="md:hidden">
								<PhoneRow request={request} title={title} />
							</div>
						</div>
					))
				)}
				{(rows.length > shown || hasOlder) && (
					<div className="flex justify-center p-4">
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
		</div>
	);
}
