// Every model call, newest first, as Vercel's logs list requests: a mono timestamp, then the call's numbers, the chat
// last, taking the room left. A call being answered sits on top in blue; a failed one is tinted red with its error.
// Ordinary rows stay quiet; unusual numbers (a cold cache, a slow first token) stand out. Columns are resized by
// dragging their header's edge, and the widths are kept.
import { useCallback, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { Dialog } from "tau-client/protocol.ts";
import { cn } from "@/lib/utils";
import { cacheHitOf, contextOf, formatCost, formatDuration, formatTime, formatTokens, modelName, speedOf } from "@/tau/format";
import type { Request } from "@/tau/store";
import { useNow } from "@/tau/useNow";

type Props = { requests: Request[]; dialogs: Map<number, Dialog> };

const AMBER = "text-amber-600 dark:text-amber-400";
const BLUE = "text-blue-600 dark:text-blue-400";
const RED = "text-red-600 dark:text-red-400";

export function chatTitle(dialogs: Map<number, Dialog>, id: number): string {
	const dialog = dialogs.get(id);
	const title = dialog?.title ?? `#${id}`;
	const owner = dialog?.conversation.owner?.conversationId;
	return owner === undefined ? title : `${dialogs.get(owner)?.title ?? `#${owner}`} › ${title.split(":")[0]}`;
}

type Cells = { running: string; slowStart: boolean; cold: boolean; speed?: number; hit?: number };

type Column = { id: string; title: string; width: number; right?: boolean; cell: (request: Request, cells: Cells) => ReactNode };

const COLUMNS: Column[] = [
	{
		id: "time",
		title: "Time",
		width: 150,
		cell: (request) => {
			const { day, time } = formatTime(request.at);
			return (
				<span className="text-muted-foreground">
					<span className="opacity-60">{day} </span>
					{time}
				</span>
			);
		},
	},
	{ id: "model", title: "Model", width: 130, cell: (request) => <span className="truncate">{modelName(request.model)}</span> },
	{ id: "context", title: "Context", width: 72, right: true, cell: (request) => <span className="text-muted-foreground">{formatTokens(contextOf(request))}</span> },
	{
		id: "cache",
		title: "Cached",
		width: 64,
		right: true,
		cell: (_request, { hit, cold }) => <span className={cn("text-muted-foreground", cold && AMBER)}>{hit === undefined ? "–" : `${Math.round(hit * 100)}%`}</span>,
	},
	{ id: "ttft", title: "TTFT", width: 64, right: true, cell: (request, { slowStart }) => <span className={cn("text-muted-foreground", slowStart && AMBER)}>{formatDuration(request.firstTokenMs)}</span> },
	{ id: "speed", title: "Speed", width: 64, right: true, cell: (_request, { speed }) => <span className="text-muted-foreground">{speed === undefined ? "–" : `${Math.round(speed)}/s`}</span> },
	{ id: "cost", title: "Cost", width: 72, right: true, cell: (request) => formatCost(request.usage?.cost?.total) },
];
const MIN_WIDTH = 40;
const WIDTHS_KEY = "observatory.requestColumns";

function useColumnWidths() {
	const [widths, setWidths] = useState<Record<string, number>>(() => {
		try {
			return JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? "{}");
		} catch {
			return {};
		}
	});
	const widthOf = (column: Column) => widths[column.id] ?? column.width;
	const startResize = useCallback((column: Column, event: ReactPointerEvent) => {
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
	}, [widths]);
	const template = `${COLUMNS.map((column) => `${widthOf(column)}px`).join(" ")} minmax(160px, 1fr)`;
	return { template, startResize };
}

function cellsOf(request: Request, now: number): Cells {
	const hit = cacheHitOf(request);
	return {
		running: request.error ? `retrying: ${request.error.slice(0, 80)}` : `answering for ${formatDuration(now - request.at)}`,
		slowStart: (request.firstTokenMs ?? 0) > 15_000,
		cold: hit !== undefined && hit < 0.5 && (contextOf(request) ?? 0) > 20_000,
		speed: speedOf(request),
		hit,
	};
}

function WideRow({ request, title, cells, template }: { request: Request; title: string; cells: Cells; template: string }) {
	const failed = request.error !== undefined && !request.running;
	return (
		<div className={cn("border-b border-border/60 hover:bg-muted/50", failed && "bg-red-500/[0.06] hover:bg-red-500/10")}>
			<div className="grid items-center gap-x-4 px-4 py-1.5 font-mono text-[12.5px] tabular-nums" style={{ gridTemplateColumns: template }}>
				{COLUMNS[0].cell(request, cells)}
				{COLUMNS[1].cell(request, cells)}
				{request.running ? (
					<span className={cn("col-span-5", BLUE)}>{cells.running}</span>
				) : (
					COLUMNS.slice(2).map((column) => (
						<span key={column.id} className={cn("min-w-0 truncate", column.right && "text-right")}>
							{column.cell(request, cells)}
						</span>
					))
				)}
				<span className={cn("min-w-0 truncate font-sans text-[13px]", failed && RED)}>{title}</span>
			</div>
			{failed && <div className={cn("truncate px-4 pb-1.5 font-mono text-[12px]", RED)}>{request.error}</div>}
		</div>
	);
}

function PhoneRow({ request, title, cells }: { request: Request; title: string; cells: Cells }) {
	const failed = request.error !== undefined && !request.running;
	const { time } = formatTime(request.at);
	return (
		<div className={cn("border-b border-border/60 px-4 py-2", failed && "bg-red-500/[0.06]")}>
			<div className="flex items-baseline gap-2">
				<span className={cn("min-w-0 flex-1 truncate text-[14px]", failed && RED)}>{title}</span>
				<span className="shrink-0 font-mono text-[12px] tabular-nums">{request.running ? "" : formatCost(request.usage?.cost?.total)}</span>
			</div>
			<div className="flex gap-3 overflow-hidden whitespace-nowrap font-mono text-[12px] tabular-nums text-muted-foreground">
				<span>{time}</span>
				<span className="truncate">{modelName(request.model)}</span>
				{request.running ? (
					<span className={BLUE}>{cells.running}</span>
				) : (
					<>
						<span>{formatTokens(contextOf(request))}</span>
						{cells.hit !== undefined && <span className={cn(cells.cold && AMBER)}>{Math.round(cells.hit * 100)}%</span>}
						<span className={cn(cells.slowStart && AMBER)}>{formatDuration(request.firstTokenMs)}</span>
					</>
				)}
			</div>
			{failed && <div className={cn("truncate font-mono text-[12px]", RED)}>{request.error}</div>}
		</div>
	);
}

export function RequestsPane({ requests, dialogs }: Props) {
	const now = useNow(requests.some((request) => request.running) ? 1000 : undefined);
	const { template, startResize } = useColumnWidths();
	return (
		<div className="flex h-full min-h-0 flex-col">
			<h2 className="hidden shrink-0 items-baseline gap-2 border-b px-4 py-2 text-xs text-muted-foreground md:flex">
				<span className="font-medium text-foreground">Requests</span>
				<span>every model call, newest first</span>
				<span className="ml-auto tabular-nums">{requests.length}</span>
			</h2>
			<div className="min-h-0 flex-1 overflow-auto">
				{/* In the scrolling box, so the header is as wide as the rows below it */}
				<div className="sticky top-0 z-10 hidden border-b bg-background md:block">
					<div className="grid gap-x-4 px-4 text-xs text-muted-foreground" style={{ gridTemplateColumns: template }}>
						{COLUMNS.map((column) => (
							<span key={column.id} className={cn("relative py-2 select-none", column.right && "text-right")}>
								{column.title}
								<span
									role="separator"
									aria-orientation="vertical"
									onPointerDown={(event) => startResize(column, event)}
									className="absolute top-0 -right-2.5 h-full w-2 cursor-col-resize after:absolute after:inset-y-2 after:left-1/2 after:w-px after:bg-border hover:after:bg-foreground/40"
								/>
							</span>
						))}
						<span className="py-2">Chat</span>
					</div>
				</div>
				{requests.length === 0 ? (
					<p className="p-6 text-sm text-muted-foreground">No model calls in the last day.</p>
				) : (
					requests.map((request) => {
						const cells = cellsOf(request, now);
						const title = chatTitle(dialogs, request.conversationId);
						return (
							<div key={request.key}>
								<div className="hidden md:block">
									<WideRow request={request} title={title} cells={cells} template={template} />
								</div>
								<div className="md:hidden">
									<PhoneRow request={request} title={title} cells={cells} />
								</div>
							</div>
						);
					})
				)}
			</div>
		</div>
	);
}
