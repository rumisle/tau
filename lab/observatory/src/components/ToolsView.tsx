// Where the tools' time went, and what they cost the context: every tool run in a window, summed by what it was doing
// (src/tau/toolkinds.ts) and, within that, by program. Totals first, then a bar of the time by kind, then the table:
// calls, time and its share, median, p95 and longest, how much of the time was CPU (little means it waited: on a
// network, a remote machine, a sleep), how often it failed, and how much output it put into the context. A kind opens
// into its programs; a program, into its runs, slowest, largest or failed first, each a click from the call that asked
// for it. With nothing opened: the longest runs, the largest outputs, and the failures by exit code.
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { Dialog } from "tau-client/protocol.ts";
import { chatColor } from "@/components/colors";
import { cn } from "@/lib/utils";
import { formatDuration, formatTime } from "@/tau/format";
import { observatory, type ToolSpan } from "@/tau/store";
import { classify, KINDS, type ToolKind } from "@/tau/toolkinds";

const WINDOWS = [
	{ label: "1h", ms: 3600_000 },
	{ label: "6h", ms: 6 * 3600_000 },
	{ label: "24h", ms: 24 * 3600_000 },
	{ label: "All read", ms: Number.POSITIVE_INFINITY },
];

/** Quiet colors for the kinds, none of red, amber or green (failure, warning, success) */
const KIND_COLORS: Record<ToolKind, string> = {
	wait: "#94a3b8",
	"build & test": "#0ea5e9",
	remote: "#8b5cf6",
	"background job": "#818cf8",
	"run script": "#14b8a6",
	git: "#f472b6",
	web: "#06b6d4",
	"edit files": "#d946ef",
	"read & search": "#93c5fd",
	subagent: "#a78bfa",
	"file tools": "#67e8f9",
	history: "#c4b5fd",
	other: "#d4d4d8",
};

type Run = { tool: ToolSpan; kind: ToolKind; program: string; ms: number };
type Stats = { calls: number; ms: number; cpuMs: number; cpuKnownMs: number; failed: number; outputChars: number; durations: number[] };

const classified = new Map<string, { kind: ToolKind; program: string }>();
function classifyOnce(tool: ToolSpan) {
	let known = classified.get(tool.key);
	if (known === undefined) {
		known = classify(tool);
		classified.set(tool.key, known);
	}
	return known;
}

function statsOf(runs: Run[]): Stats {
	const stats: Stats = { calls: 0, ms: 0, cpuMs: 0, cpuKnownMs: 0, failed: 0, outputChars: 0, durations: [] };
	for (const run of runs) {
		stats.calls++;
		stats.ms += run.ms;
		if (run.tool.cpuMs !== undefined) {
			stats.cpuMs += run.tool.cpuMs;
			stats.cpuKnownMs += run.ms;
		}
		if (run.tool.failed) stats.failed++;
		stats.outputChars += run.tool.outputChars ?? 0;
		stats.durations.push(run.ms);
	}
	stats.durations.sort((a, b) => a - b);
	return stats;
}

function quantile(sorted: number[], q: number): number {
	if (sorted.length === 0) return 0;
	return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))];
}

function formatChars(chars: number): string {
	if (chars < 1000) return `${chars}`;
	if (chars < 1_000_000) return `${(chars / 1000).toFixed(chars < 10_000 ? 1 : 0)}k`;
	return `${(chars / 1_000_000).toFixed(1)}M`;
}

/** Output in tokens, at about four characters each: what it adds to the context */
function formatTokensOf(chars: number): string {
	return formatChars(Math.round(chars / 4));
}

function percent(part: number, whole: number): string {
	if (whole <= 0) return "–";
	const value = (part / whole) * 100;
	if (value > 0 && value < 1) return "<1%";
	return `${Math.round(value)}%`;
}

type SortKey = "ms" | "calls" | "median" | "p95" | "max" | "cpu" | "failed" | "output";
const COLUMNS: { key: SortKey; title: string; about: string }[] = [
	{ key: "calls", title: "Calls", about: "Runs" },
	{ key: "ms", title: "Time", about: "Wall time, summed" },
	{ key: "median", title: "Median", about: "Half the runs took less" },
	{ key: "p95", title: "p95", about: "Nineteen in twenty took less" },
	{ key: "max", title: "Longest", about: "The longest run" },
	{ key: "cpu", title: "CPU", about: "CPU time as a share of the wall time: low, it waited" },
	{ key: "failed", title: "Failed", about: "Share of runs that failed" },
	{ key: "output", title: "Output", about: "Output into the context, in tokens (about four characters each)" },
];

function sortValue(stats: Stats, key: SortKey): number {
	switch (key) {
		case "ms":
			return stats.ms;
		case "calls":
			return stats.calls;
		case "median":
			return quantile(stats.durations, 0.5);
		case "p95":
			return quantile(stats.durations, 0.95);
		case "max":
			return stats.durations[stats.durations.length - 1] ?? 0;
		case "cpu":
			return stats.cpuKnownMs > 0 ? stats.cpuMs / stats.cpuKnownMs : -1;
		case "failed":
			return stats.calls > 0 ? stats.failed / stats.calls : 0;
		case "output":
			return stats.outputChars;
	}
}

const GRID = "grid grid-cols-[minmax(180px,1fr)_56px_72px_minmax(80px,140px)_60px_60px_64px_52px_56px_64px] items-center gap-x-3";
/** On a phone: the columns its width holds, none scrolling sideways (the rest in a run's call) */
const PHONE_GRID = "grid grid-cols-[minmax(0,1fr)_34px_62px_36px_36px] items-center gap-x-2";
const PhoneContext = createContext(false);

function StatCells({ stats, total }: { stats: Stats; total: number }) {
	const cell = "text-right font-mono text-[12px] tabular-nums";
	const failing = stats.failed > 0 && stats.failed / stats.calls >= 0.1;
	if (useContext(PhoneContext)) {
		return (
			<>
				<span className={cell}>{stats.calls}</span>
				<span className={cell}>{formatDuration(stats.ms)}</span>
				<span className={cn(cell, "text-muted-foreground")}>{percent(stats.ms, total)}</span>
				<span className={cn(cell, failing && "text-red-600 dark:text-red-400")}>{stats.failed > 0 ? percent(stats.failed, stats.calls) : ""}</span>
			</>
		);
	}
	return (
		<>
			<span className={cell}>{stats.calls}</span>
			<span className={cell}>{formatDuration(stats.ms)}</span>
			<span className="flex items-center gap-2">
				<span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
					<span className="block h-full rounded-full bg-foreground/50" style={{ width: `${total > 0 ? (stats.ms / total) * 100 : 0}%` }} />
				</span>
				<span className="w-9 text-right font-mono text-[11.5px] text-muted-foreground tabular-nums">{percent(stats.ms, total)}</span>
			</span>
			<span className={cell}>{formatDuration(quantile(stats.durations, 0.5))}</span>
			<span className={cell}>{formatDuration(quantile(stats.durations, 0.95))}</span>
			<span className={cell}>{formatDuration(stats.durations[stats.durations.length - 1] ?? 0)}</span>
			<span className={cn(cell, "text-muted-foreground")}>{stats.cpuKnownMs > 0 ? percent(stats.cpuMs, stats.cpuKnownMs) : "–"}</span>
			<span className={cn(cell, stats.failed > 0 && stats.failed / stats.calls >= 0.1 && "text-red-600 dark:text-red-400")}>{stats.failed > 0 ? percent(stats.failed, stats.calls) : ""}</span>
			<span className={cn(cell, "text-muted-foreground")}>{formatTokensOf(stats.outputChars)}</span>
		</>
	);
}

/**
 * On a phone, a group opened: the figures its table leaves out (median, p95, longest, CPU share, output), so a phone
 * shows all a wide screen does
 */
function PhoneFigures({ stats, indent }: { stats: Stats; indent?: boolean }) {
	const item = (label: string, value: string) => (
		<span className="flex flex-col">
			<span className="text-[10.5px] text-muted-foreground">{label}</span>
			<span className="font-mono text-[12px] tabular-nums">{value}</span>
		</span>
	);
	return (
		<div className={cn("grid grid-cols-5 gap-2 border-b border-border/40 bg-muted/30 py-2 pr-4", indent ? "pl-14" : "pl-10")}>
			{item("Median", formatDuration(quantile(stats.durations, 0.5)))}
			{item("p95", formatDuration(quantile(stats.durations, 0.95)))}
			{item("Longest", formatDuration(stats.durations[stats.durations.length - 1] ?? 0))}
			{item("CPU", stats.cpuKnownMs > 0 ? percent(stats.cpuMs, stats.cpuKnownMs) : "–")}
			{item("Output", formatTokensOf(stats.outputChars))}
		</div>
	);
}

function Header({ sort, onSort, label }: { sort: SortKey; onSort: (key: SortKey) => void; label: string }) {
	if (useContext(PhoneContext)) {
		const columns: { key: SortKey; title: string }[] = [
			{ key: "calls", title: "Calls" },
			{ key: "ms", title: "Time" },
			{ key: "ms", title: "Share" },
			{ key: "failed", title: "Fail" },
		];
		return (
			<div className={cn(PHONE_GRID, "sticky top-0 z-10 border-b bg-background px-4 py-2 text-[11px] text-muted-foreground")}>
				<span>{label}</span>
				{columns.map((column, index) => (
					<button key={index} type="button" onClick={() => onSort(column.key)} className={cn("text-right", sort === column.key && index !== 2 && "font-medium text-foreground")}>
						{column.title}
					</button>
				))}
			</div>
		);
	}
	return (
		<div className={cn(GRID, "sticky top-0 z-10 border-b bg-background px-4 py-2 text-[11px] text-muted-foreground")}>
			<span>{label}</span>
			{COLUMNS.map((column) => (
				<button
					key={column.key}
					type="button"
					title={column.about}
					onClick={() => onSort(column.key)}
					className={cn("text-right hover:text-foreground", column.key === "ms" && "col-span-2", sort === column.key && "font-medium text-foreground")}
				>
					{column.key === "ms" ? "Time, share" : column.title}
					{sort === column.key ? " ↓" : ""}
				</button>
			))}
		</div>
	);
}

type RunSort = "slowest" | "largest" | "failed" | "latest";

/** A program's runs, slowest (or largest, failed, latest) first, each a click from its call */
function Runs({ runs, dialogs }: { runs: Run[]; dialogs: Map<number, Dialog> }) {
	const [order, setOrder] = useState<RunSort>("slowest");
	const sorted = useMemo(() => {
		const list = order === "failed" ? runs.filter((run) => run.tool.failed) : [...runs];
		if (order === "slowest") list.sort((a, b) => b.ms - a.ms);
		else if (order === "largest") list.sort((a, b) => (b.tool.outputChars ?? 0) - (a.tool.outputChars ?? 0));
		else list.sort((a, b) => b.tool.start - a.tool.start);
		return list.slice(0, 50);
	}, [runs, order]);
	return (
		<div className="border-b bg-muted/30 px-4 py-2">
			<div className="mb-1.5 flex gap-1">
				{(["slowest", "largest", "failed", "latest"] as RunSort[]).map((each) => (
					<button key={each} type="button" onClick={() => setOrder(each)} className={cn("h-6 rounded-md px-2 text-[11.5px]", order === each ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}>
						{each === "failed" ? `failed (${runs.filter((run) => run.tool.failed).length})` : each}
					</button>
				))}
			</div>
			{sorted.length === 0 ? <p className="py-1 text-[12px] text-muted-foreground">None.</p> : sorted.map((run) => <RunRow key={run.tool.key} run={run} dialogs={dialogs} />)}
		</div>
	);
}

function chatName(dialogs: Map<number, Dialog>, id: number): string {
	const dialog = dialogs.get(id);
	const name = dialog?.title ?? `#${id}`;
	return dialog?.conversation.owner === undefined ? name : name.split(":")[0];
}

function RunRow({ run, dialogs }: { run: Run; dialogs: Map<number, Dialog> }) {
	const { tool } = run;
	const { day, time } = formatTime(tool.start);
	const ending = tool.interrupted ? "cut" : tool.exitCode !== undefined ? `exit ${tool.exitCode}` : tool.failed ? "failed" : "";
	if (useContext(PhoneContext)) {
		// Two lines: what it ran and how long; then where, when, and how it ended
		return (
			<button type="button" onClick={() => tool.callerKey !== undefined && observatory.focus(tool.callerKey)} className="block w-full rounded px-1 py-1.5 text-left active:bg-background">
				<span className="flex items-baseline gap-2">
					<span className="min-w-0 flex-1 truncate font-mono text-[12px]">{tool.preview || tool.name}</span>
					<span className="shrink-0 font-mono text-[12px] tabular-nums">{tool.end === undefined ? "running" : formatDuration(run.ms)}</span>
				</span>
				<span className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
					<span className={cn("size-1.5 shrink-0 rounded-full", chatColor(tool.conversationId))} />
					<span className="min-w-0 truncate">{chatName(dialogs, tool.conversationId)}</span>
					<span className="ml-auto shrink-0 font-mono tabular-nums">
						{day} {time.slice(0, 5)}
					</span>
					{ending && <span className={cn("shrink-0 font-mono", tool.failed && "text-red-600 dark:text-red-400")}>{ending}</span>}
					{tool.cpuMs !== undefined && run.ms > 0 && <span className="shrink-0 font-mono tabular-nums">CPU {percent(tool.cpuMs, run.ms)}</span>}
					<span className="shrink-0 font-mono tabular-nums">{formatTokensOf(tool.outputChars ?? 0)} tok</span>
				</span>
			</button>
		);
	}
	return (
		<button
			type="button"
			onClick={() => tool.callerKey !== undefined && observatory.focus(tool.callerKey)}
			className="grid w-full grid-cols-[96px_minmax(0,140px)_60px_44px_44px_52px_minmax(0,1fr)] items-baseline gap-x-3 rounded px-1 py-[3px] text-left hover:bg-background"
			title={tool.command ?? tool.preview}
		>
			<span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
				<span className="opacity-60">{day} </span>
				{time.slice(0, 5)}
			</span>
			<span className="flex min-w-0 items-center gap-1.5 truncate text-[12px]">
				<span className={cn("size-1.5 shrink-0 rounded-full", chatColor(tool.conversationId))} />
				<span className="truncate">{chatName(dialogs, tool.conversationId)}</span>
			</span>
			<span className="text-right font-mono text-[12px] tabular-nums">{tool.end === undefined ? "running" : formatDuration(run.ms)}</span>
			<span className="text-right font-mono text-[11.5px] text-muted-foreground tabular-nums" title="CPU time">
				{tool.cpuMs !== undefined && run.ms > 0 ? percent(tool.cpuMs, run.ms) : ""}
			</span>
			<span className={cn("text-right font-mono text-[11.5px] tabular-nums", tool.failed ? "text-red-600 dark:text-red-400" : "text-muted-foreground")} title="Exit code">
				{tool.interrupted ? "cut" : tool.exitCode !== undefined ? `exit ${tool.exitCode}` : tool.failed ? "failed" : ""}
			</span>
			<span className="text-right font-mono text-[11.5px] text-muted-foreground tabular-nums" title="Output, in tokens">
				{formatTokensOf(tool.outputChars ?? 0)}
			</span>
			<span className="truncate font-mono text-[11.5px]">{tool.preview || tool.name}</span>
		</button>
	);
}

/** What stands out with nothing opened: the longest runs, the largest outputs, and the failures by exit code */
function Notable({ runs, dialogs }: { runs: Run[]; dialogs: Map<number, Dialog> }) {
	const longest = useMemo(() => [...runs].sort((a, b) => b.ms - a.ms).slice(0, 8), [runs]);
	const largest = useMemo(() => [...runs].sort((a, b) => (b.tool.outputChars ?? 0) - (a.tool.outputChars ?? 0)).slice(0, 8), [runs]);
	const failures = useMemo(() => {
		const byExit = new Map<string, Run[]>();
		for (const run of runs) {
			if (!run.tool.failed) continue;
			const label = run.tool.interrupted ? "cut off (server restart, stop)" : run.tool.exitCode !== undefined ? `exit ${run.tool.exitCode}` : `${run.tool.name} failed`;
			(byExit.get(label) ?? byExit.set(label, []).get(label)!).push(run);
		}
		return [...byExit].sort((a, b) => b[1].length - a[1].length);
	}, [runs]);
	return (
		<div className="grid grid-cols-1 gap-x-8 gap-y-6 px-4 py-5 xl:grid-cols-2 [&>*]:min-w-0">
			<section>
				<h3 className="mb-2 text-xs font-medium text-muted-foreground">Longest runs</h3>
				{longest.map((run) => (
					<RunRow key={run.tool.key} run={run} dialogs={dialogs} />
				))}
			</section>
			<section>
				<h3 className="mb-2 text-xs font-medium text-muted-foreground">Largest outputs, into the context</h3>
				{largest.map((run) => (
					<RunRow key={run.tool.key} run={run} dialogs={dialogs} />
				))}
			</section>
			<section className="xl:col-span-2">
				<h3 className="mb-2 text-xs font-medium text-muted-foreground">Failures, by how they ended</h3>
				{failures.length === 0 ? (
					<p className="text-[12px] text-muted-foreground">None.</p>
				) : (
					failures.map(([label, list]) => <FailureGroup key={label} label={label} runs={list} dialogs={dialogs} />)
				)}
			</section>
		</div>
	);
}

function FailureGroup({ label, runs, dialogs }: { label: string; runs: Run[]; dialogs: Map<number, Dialog> }) {
	const [open, setOpen] = useState(false);
	const programs = new Map<string, number>();
	for (const run of runs) programs.set(run.program, (programs.get(run.program) ?? 0) + 1);
	return (
		<div className="border-b border-border/60">
			<button type="button" onClick={() => setOpen(!open)} className="flex w-full items-baseline gap-3 py-1.5 text-left text-[12.5px] hover:bg-muted/40">
				{open ? <ChevronDown className="size-3.5 self-center text-muted-foreground" /> : <ChevronRight className="size-3.5 self-center text-muted-foreground" />}
				<span className="w-28 shrink-0 font-mono text-[12px] md:w-44">{label}</span>
				<span className="w-10 shrink-0 text-right font-mono tabular-nums">{runs.length}</span>
				<span className="min-w-0 truncate text-muted-foreground">
					{[...programs]
						.sort((a, b) => b[1] - a[1])
						.slice(0, 5)
						.map(([program, count]) => `${program} ${count}`)
						.join(", ")}
				</span>
			</button>
			{open && (
				<div className="pb-2 pl-6">
					{[...runs]
						.sort((a, b) => b.tool.start - a.tool.start)
						.slice(0, 30)
						.map((run) => (
							<RunRow key={run.tool.key} run={run} dialogs={dialogs} />
						))}
				</div>
			)}
		</div>
	);
}

function Figure({ label, value, about }: { label: string; value: string; about?: string }) {
	return (
		<div title={about}>
			<div className="text-[11px] text-muted-foreground">{label}</div>
			<div className="font-mono text-[15px] tabular-nums">{value}</div>
		</div>
	);
}

export function ToolsView({
	tools,
	dialogs,
	query,
	phone,
	visible,
	completeSince,
	hasOlder,
	loadingOlder,
}: {
	tools: ToolSpan[];
	dialogs: Map<number, Dialog>;
	query: string;
	phone: boolean;
	visible: boolean;
	completeSince: number;
	hasOlder: boolean;
	loadingOlder: boolean;
}) {
	const [windowMs, setWindowMs] = useState(24 * 3600_000);
	// Every chat's runs in the window: older calls read until they are, while the view is shown
	const windowStart = Number.isFinite(windowMs) ? Date.now() - windowMs : undefined;
	const reading = visible && windowStart !== undefined && completeSince > windowStart && hasOlder;
	useEffect(() => {
		if (reading && !loadingOlder) void observatory.loadOlder();
	}, [reading, loadingOlder, completeSince]);
	const [sort, setSort] = useState<SortKey>("ms");
	// The table's rows: by kind, each opening into its programs; or by chat, each opening into its kinds
	const [groupBy, setGroupBy] = useState<"kind" | "chat">("kind");
	const [openKinds, setOpenKinds] = useState<Set<string>>(new Set());
	const [openProgram, setOpenProgram] = useState<string | undefined>(undefined);
	const runs = useMemo(() => {
		const now = Date.now();
		const needle = query.trim().toLowerCase();
		const list: Run[] = [];
		for (const tool of tools) {
			if (now - tool.start > windowMs) continue;
			if (needle !== "" && !`${tool.name} ${tool.command ?? tool.preview} ${chatName(dialogs, tool.conversationId)}`.toLowerCase().includes(needle)) continue;
			const { kind, program } = classifyOnce(tool);
			list.push({ tool, kind, program, ms: (tool.end ?? now) - tool.start });
		}
		return list;
	}, [tools, windowMs, query, dialogs]);
	const byKind = useMemo(() => {
		const groups = new Map<ToolKind, Run[]>();
		for (const run of runs) (groups.get(run.kind) ?? groups.set(run.kind, []).get(run.kind)!).push(run);
		return [...groups].map(([kind, list]) => ({ kind, runs: list, stats: statsOf(list) })).sort((a, b) => sortValue(b.stats, sort) - sortValue(a.stats, sort));
	}, [runs, sort]);
	// The table's groups and, inside each, its parts
	const rows = useMemo(() => {
		const outer = (run: Run) => (groupBy === "kind" ? run.kind : String(run.tool.conversationId));
		const inner = (run: Run) => (groupBy === "kind" ? run.program : run.kind);
		const groups = new Map<string, Run[]>();
		for (const run of runs) (groups.get(outer(run)) ?? groups.set(outer(run), []).get(outer(run))!).push(run);
		return [...groups]
			.map(([key, list]) => {
				const parts = new Map<string, Run[]>();
				for (const run of list) (parts.get(inner(run)) ?? parts.set(inner(run), []).get(inner(run))!).push(run);
				return {
					key,
					runs: list,
					stats: statsOf(list),
					parts: [...parts].map(([part, partRuns]) => ({ part, runs: partRuns, stats: statsOf(partRuns) })).sort((a, b) => sortValue(b.stats, sort) - sortValue(a.stats, sort)),
				};
			})
			.sort((a, b) => sortValue(b.stats, sort) - sortValue(a.stats, sort));
	}, [runs, sort, groupBy]);
	const total = statsOf(runs);
	const parallel = runs.filter((run) => run.tool.callerKey !== undefined);
	const callers = new Map<string, number>();
	for (const run of parallel) callers.set(run.tool.callerKey!, (callers.get(run.tool.callerKey!) ?? 0) + 1);
	const batched = [...callers.values()].filter((count) => count > 1).reduce((sum, count) => sum + count, 0);
	const toggleKind = (kind: string) => {
		const next = new Set(openKinds);
		if (next.has(kind)) next.delete(kind);
		else next.add(kind);
		setOpenKinds(next);
	};
	return (
		<PhoneContext.Provider value={phone}>
		<div className={cn("h-full min-h-0", phone ? "overflow-x-hidden overflow-y-auto" : "overflow-auto")}>
			<div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b px-4 py-3">
				<span className="inline-flex h-7 items-center rounded-md border p-0.5">
					{WINDOWS.map((each) => (
						<button
							key={each.label}
							type="button"
							onClick={() => setWindowMs(each.ms)}
							className={cn("h-full rounded-[5px] px-2.5 text-xs", windowMs === each.ms ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
						>
							{each.label}
						</button>
					))}
				</span>
				<span className="inline-flex h-7 items-center rounded-md border p-0.5">
					{(["kind", "chat"] as const).map((each) => (
						<button
							key={each}
							type="button"
							onClick={() => {
								setGroupBy(each);
								setOpenKinds(new Set());
								setOpenProgram(undefined);
							}}
							className={cn("h-full rounded-[5px] px-2.5 text-xs", groupBy === each ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
						>
							By {each}
						</button>
					))}
				</span>
				<Figure label="Tool time" value={formatDuration(total.ms)} about="Wall time of every run, summed (runs side by side count each)" />
				<Figure label="Runs" value={String(total.calls)} />
				<Figure label="Failed" value={total.calls > 0 ? percent(total.failed, total.calls) : "–"} about={`${total.failed} runs`} />
				<Figure label="CPU" value={total.cpuKnownMs > 0 ? percent(total.cpuMs, total.cpuKnownMs) : "–"} about="CPU time as a share of the wall time, where the command said: low, the tools mostly waited" />
				<Figure label="Output" value={`${formatTokensOf(total.outputChars)} tokens`} about="What the runs put into the context, at about four characters a token" />
				<Figure label="Side by side" value={percent(batched, parallel.length)} about="Runs that ran beside another from the same answer" />
				{reading && <span className="text-xs text-muted-foreground">Reading older calls, {formatTime(completeSince).day} {formatTime(completeSince).time.slice(0, 5)} so far…</span>}
			</div>
			{/* The time by kind, as one bar */}
			<div className="border-b px-4 py-3">
				<div className="flex h-3 overflow-hidden rounded-full bg-muted">
					{KINDS.map(({ kind }) => {
						const group = byKind.find((each) => each.kind === kind);
						if (group === undefined || total.ms === 0) return null;
						return <div key={kind} title={`${kind}: ${formatDuration(group.stats.ms)} (${percent(group.stats.ms, total.ms)})`} style={{ width: `${(group.stats.ms / total.ms) * 100}%`, background: KIND_COLORS[kind] }} />;
					})}
				</div>
				<div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground">
					{KINDS.filter(({ kind }) => byKind.some((each) => each.kind === kind && each.stats.ms > 0)).map(({ kind }) => {
						const group = byKind.find((each) => each.kind === kind)!;
						return (
							<span key={kind} className="flex items-center gap-1.5">
								<span className="inline-block size-2 rounded-[2px]" style={{ background: KIND_COLORS[kind] }} />
								{kind}
								<span className="font-mono tabular-nums">{percent(group.stats.ms, total.ms)}</span>
							</span>
						);
					})}
				</div>
			</div>
			<div className={phone ? "" : "min-w-[900px]"}>
				<Header sort={sort} onSort={setSort} label={groupBy === "kind" ? "Kind, program" : "Chat, kind"} />
				{rows.map(({ key, stats, parts }) => {
					const open = openKinds.has(key);
					const kind = key as ToolKind;
					return (
						<div key={key}>
							<button type="button" onClick={() => toggleKind(key)} className={cn(phone ? PHONE_GRID : GRID, "w-full border-b border-border/60 px-4 py-1.5 text-left hover:bg-muted/50")}>
								<span className="flex min-w-0 items-center gap-2">
									{open ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
									{groupBy === "kind" ? (
										<>
											<span className="inline-block size-2 shrink-0 rounded-[2px]" style={{ background: KIND_COLORS[kind] }} />
											<span className="truncate text-[13px] font-medium">{kind}</span>
											<span className="hidden truncate text-[11.5px] text-muted-foreground 2xl:inline">{KINDS.find((each) => each.kind === kind)?.about}</span>
										</>
									) : (
										<>
											<span className={cn("size-1.5 shrink-0 rounded-full", chatColor(Number(key)))} />
											<span className="truncate text-[13px] font-medium">{chatName(dialogs, Number(key))}</span>
										</>
									)}
								</span>
								<StatCells stats={stats} total={total.ms} />
							</button>
							{open && phone && <PhoneFigures stats={stats} />}
							{open &&
								parts.map(({ part, runs: partRuns, stats: partStats }) => {
									const partKey = `${key}:${part}`;
									const partOpen = openProgram === partKey;
									return (
										<div key={partKey}>
											<button type="button" onClick={() => setOpenProgram(partOpen ? undefined : partKey)} className={cn(phone ? PHONE_GRID : GRID, "w-full border-b border-border/40 px-4 py-1 text-left hover:bg-muted/50", partOpen && "bg-muted/40")}>
												<span className="flex min-w-0 items-center gap-2 pl-6">
													{partOpen ? <ChevronDown className="size-3 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3 shrink-0 text-muted-foreground" />}
													{groupBy === "chat" && <span className="inline-block size-2 shrink-0 rounded-[2px]" style={{ background: KIND_COLORS[part as ToolKind] }} />}
													<span className={cn("truncate text-[12px]", groupBy === "kind" && "font-mono")}>{part}</span>
												</span>
												<StatCells stats={partStats} total={total.ms} />
											</button>
											{partOpen && phone && <PhoneFigures stats={partStats} indent />}
											{partOpen && <Runs runs={partRuns} dialogs={dialogs} />}
										</div>
									);
								})}
						</div>
					);
				})}
				{runs.length === 0 && <p className="p-6 text-sm text-muted-foreground">No tool runs in this window.</p>}
			</div>
			{runs.length > 0 && openProgram === undefined && <Notable runs={runs} dialogs={dialogs} />}
		</div>
		</PhoneContext.Provider>
	);
}
