// One call in full, beside the list (on a phone, over it): what it was, how its time went, what its tokens were and
// cost, what came in since the call before (the user's message, tool results), and what the model answered: its
// thinking, text and tool calls, and why it stopped. A call being answered shows its answer as it streams.
import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, ChevronUp, Link2, PanelBottom, PanelRight, X } from "lucide-react";
import type { Entry, JsonObject } from "tau-client/protocol.ts";
import { ChatDot, numberColor } from "@/components/colors";
import { Elapsed } from "@/components/Elapsed";
import { cn } from "@/lib/utils";
import { contextOf, formatCost, formatDuration, formatTokens, modelLabel, speedOf } from "@/tau/format";
import { observatory, type Request } from "@/tau/store";

export type Dock = "right" | "bottom";
type Props = {
	request: Request;
	title: string;
	serverPrefix?: string;
	onClose: () => void;
	onStep: (by: number) => void;
	/** Where it sits beside the list, and a change of it; none on a phone, where it covers the list */
	dock?: Dock;
	onDock?: (dock: Dock) => void;
};

/** Entries read for a call's input: enough to reach the call before, nearly always */
const INPUT_LIMIT = 40;

type Call = { name: string; args?: JsonObject };
/** `calls`: the tool calls of the call before, by ID, which the results among the inputs answer */
type Detail = { inputs: Entry[]; answer?: Entry; truncated: boolean; calls: Map<string, Call> };

/** Details read, by conversation and entry, so going back to a call shows it at once */
const details = new Map<string, Detail>();

/** What came in after the call before, and the answer: from a page of history that ends with it */
function detailOf(entries: Entry[], hasOlder: boolean, entryId: number | undefined): Detail {
	const end = entryId === undefined ? entries.length : entries.findIndex((entry) => entry.id === entryId);
	const answer = entryId === undefined ? undefined : entries[end];
	let start = end - 1;
	while (start >= 0 && entries[start].kind !== "pi.assistant") start--;
	const calls = new Map<string, Call>();
	for (const part of (messageOf(entries[start])?.content as JsonObject[] | undefined) ?? []) {
		if (part.type === "toolCall") calls.set(part.id as string, { name: part.name as string, args: part.arguments as JsonObject | undefined });
	}
	return { inputs: entries.slice(start + 1, end < 0 ? entries.length : end), answer, truncated: start < 0 && hasOlder, calls };
}

function useDetail(request: Request): Detail | "loading" | { error: string } | undefined {
	const key = `${request.conversationId}:${request.entryId ?? "running"}`;
	const [state, setState] = useState<{ key: string; value: Detail | { error: string } } | undefined>(undefined);
	useEffect(() => {
		if (request.kind !== undefined) return;
		const known = details.get(key);
		if (known !== undefined && request.entryId !== undefined) {
			setState({ key, value: known });
			return;
		}
		let current = true;
		const before = request.entryId === undefined ? undefined : request.entryId + 1;
		observatory
			.history(request.conversationId, { limit: INPUT_LIMIT, ...(before === undefined ? {} : { before }) })
			.then((result) => {
				const detail = detailOf(result.entries, result.hasOlder, request.entryId);
				if (request.entryId !== undefined) details.set(key, detail);
				if (current) setState({ key, value: detail });
			})
			.catch((error: Error) => current && setState({ key, value: { error: error.message } }));
		return () => {
			current = false;
		};
	}, [key, request.kind, request.entryId, request.conversationId]);
	if (request.kind !== undefined) return undefined;
	return state?.key === key ? state.value : "loading";
}

function messageOf(entry: Entry | undefined): JsonObject | undefined {
	return (entry?.model as JsonObject[] | undefined)?.[0];
}

function textOf(message: JsonObject | undefined): string {
	const content = message?.content;
	if (typeof content === "string") return content;
	return ((content as JsonObject[] | undefined) ?? [])
		.filter((part) => part.type === "text")
		.map((part) => part.text as string)
		.join("\n");
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
	return (
		<section className="border-b px-5 py-4">
			<h3 className="mb-3 flex items-baseline gap-2 text-xs font-medium text-muted-foreground">
				{title}
				{aside !== undefined && <span className="ml-auto font-normal tabular-nums">{aside}</span>}
			</h3>
			{children}
		</section>
	);
}

/** Text cut to its first lines, with the rest a click away */
function Clamped({ text, lines = 12, mono }: { text: string; lines?: number; mono?: boolean }) {
	const [open, setOpen] = useState(false);
	const all = text.split("\n");
	const cut = !open && all.length > lines;
	return (
		<div>
			<div className={cn("break-words whitespace-pre-wrap", mono ? "font-mono text-[12px] leading-[1.55]" : "text-[13px] leading-relaxed")}>{cut ? all.slice(0, lines).join("\n") : text}</div>
			{all.length > lines && (
				<button type="button" onClick={() => setOpen(!open)} className="mt-1 text-xs text-muted-foreground hover:text-foreground">
					{open ? "Show less" : `Show all ${all.length} lines`}
				</button>
			)}
		</div>
	);
}

/** A part that starts folded: its label and a line of it, the rest on a click */
function Fold({ label, aside, preview, children, open: initial = false, tone }: { label: ReactNode; aside?: ReactNode; preview?: string; children: ReactNode; open?: boolean; tone?: string }) {
	const [open, setOpen] = useState(initial);
	return (
		<div className="rounded-md border">
			<button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs">
				{open ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
				<span className={cn("shrink-0 font-medium", tone)}>{label}</span>
				{!open && preview && <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">{preview}</span>}
				{aside !== undefined && <span className="ml-auto shrink-0 pl-2 font-mono text-muted-foreground tabular-nums">{aside}</span>}
			</button>
			{open && <div className="border-t px-3 py-2.5">{children}</div>}
		</div>
	);
}

/** A bar on a track of the whole: what part of it a row is, and where in it, so a row needs no legend */
function Track({ from = 0, to, total }: { from?: number; to: number; total: number }) {
	const left = total > 0 ? (from / total) * 100 : 0;
	const width = total > 0 ? ((to - from) / total) * 100 : 0;
	return (
		<div className="relative h-1.5 rounded-full bg-muted">
			{width > 0 && <div className="absolute inset-y-0 rounded-full bg-foreground/60" style={{ left: `${left}%`, width: `max(${width}%, 3px)` }} />}
		</div>
	);
}

/** The call's time as a timeline: waiting for the first token, then writing, each bar where it fell in the whole */
function Timing({ request }: { request: Request }) {
	if (request.running) {
		return (
			<p className="font-mono text-[13px] tabular-nums text-blue-600 dark:text-blue-400">
				answering for <Elapsed since={request.at} />
			</p>
		);
	}
	const total = request.durationMs;
	const first = request.firstTokenMs;
	if (total === undefined) return <p className="text-[13px] text-muted-foreground">Not recorded.</p>;
	const rows = [
		{ label: "First token", value: first, from: 0, to: first },
		{ label: "Writing", value: first === undefined ? undefined : total - first, from: first, to: total },
	];
	return (
		<div className="grid grid-cols-[auto_auto_1fr] items-center gap-x-4 gap-y-2">
			{rows.map((row) => (
				<div key={row.label} className="contents">
					<span className="text-[12.5px]">{row.label}</span>
					<span className="text-right font-mono text-[12px] tabular-nums">{formatDuration(row.value)}</span>
					{row.from !== undefined && row.to !== undefined ? <Track from={row.from} to={row.to} total={total} /> : <span />}
				</div>
			))}
		</div>
	);
}

/** The context's parts, each with its share of it and its cost; then the output and the whole */
function Tokens({ request }: { request: Request }) {
	const usage = request.usage;
	if (usage === undefined) return <p className="text-[13px] text-muted-foreground">Not known until it finishes.</p>;
	const cost = (usage.cost ?? {}) as Record<string, number | undefined>;
	const context = contextOf(request) ?? 0;
	// The ledger keeps a request that is no answer's total cost only
	const partCost = (value: number | undefined) => (cost.input === undefined && cost.output === undefined ? "" : formatCost(value));
	const reasoning = (usage as unknown as { reasoning?: number }).reasoning;
	const rows = [
		{ label: "Cache read", tokens: usage.cacheRead, share: share(usage.cacheRead, context), cost: partCost(cost.cacheRead) },
		{ label: "Cache write", tokens: usage.cacheWrite, share: share(usage.cacheWrite, context), cost: partCost(cost.cacheWrite) },
		{ label: "Input", tokens: usage.input, share: share(usage.input, context), cost: partCost(cost.input) },
		{ label: "Output", tokens: usage.output, share: "", cost: partCost(cost.output) },
	];
	const cell = "py-[3px] text-right font-mono text-[12px] tabular-nums";
	return (
		<table className="w-full">
			<thead>
				<tr className="text-[11px] text-muted-foreground">
					<th className="pb-1 text-left font-normal" />
					<th className="pb-1 text-right font-normal">Tokens</th>
					<th className="pb-1 text-right font-normal">Of context</th>
					<th className="pb-1 text-right font-normal">Cost</th>
				</tr>
			</thead>
			<tbody>
				{rows.map((row) => (
					<tr key={row.label}>
						<td className="py-[3px] text-[12.5px]">{row.label}</td>
						<td className={cell}>{row.tokens.toLocaleString("en-US")}</td>
						<td className={cn(cell, "text-muted-foreground")}>{row.share}</td>
						<td className={cell}>{row.cost}</td>
					</tr>
				))}
				{reasoning ? (
					<tr className="text-muted-foreground">
						<td className="py-[3px] pl-3 text-[12px]">of it thinking</td>
						<td className={cell}>{reasoning.toLocaleString("en-US")}</td>
						<td />
						<td />
					</tr>
				) : null}
				<tr className="border-t font-medium">
					<td className="pt-2 text-[12.5px]">Total</td>
					<td className={cn(cell, "pt-2")}>{(context + usage.output).toLocaleString("en-US")}</td>
					<td />
					<td className={cn(cell, "pt-2")}>{formatCost(usage.cost?.total)}</td>
				</tr>
			</tbody>
		</table>
	);
}

/** A part's share of the context: whole percents, and a tiny part as under one in a thousand rather than as none */
function share(tokens: number, context: number): string {
	if (context === 0) return "";
	if (tokens === 0) return "0%";
	const fraction = tokens / context;
	if (tokens > 0 && fraction < 0.001) return "<0.1%";
	if (tokens < context && fraction > 0.999) return ">99.9%";
	// Near none or near all, a tenth tells more than a whole percent, which would round 99.5% up to all of it
	return fraction < 0.01 || fraction > 0.99 ? `${(fraction * 100).toFixed(1)}%` : `${Math.round(fraction * 100)}%`;
}

function bytes(text: string): string {
	const size = new TextEncoder().encode(text).length;
	return size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`;
}

/** An entry that came in before the call: the user's message, a tool's result, or another kind */
function InputEntry({ entry, calls }: { entry: Entry; calls: Map<string, Call> }) {
	const message = messageOf(entry);
	const text = textOf(message);
	if (entry.kind === "pi.user") {
		return (
			<div className="rounded-md border px-3 py-2.5">
				<div className="mb-1 text-xs font-medium">User</div>
				<Clamped text={text || "(no text)"} />
			</div>
		);
	}
	if (entry.kind === "pi.tool-result") {
		const failed = message?.isError === true;
		const duration = message?.durationMs as number | undefined;
		const call = calls.get(message?.toolCallId as string);
		const name = call?.name ?? (message?.toolName as string) ?? "tool";
		return (
			<Fold
				label={name}
				tone={failed ? "text-red-600 dark:text-red-400" : undefined}
				preview={call === undefined ? (text.split("\n").find((line) => line.trim()) ?? "") : previewOf(call)}
				aside={
					<span className="flex gap-3">
						{duration !== undefined && <span>{formatDuration(duration)}</span>}
						<span>{text ? bytes(text) : "no output"}</span>
					</span>
				}
			>
				{call !== undefined && (
					<div className="mb-2.5 border-b pb-2.5 text-muted-foreground">
						<Clamped text={callText(call.name, call.args)} mono lines={4} />
					</div>
				)}
				<div className={cn(failed && "text-red-700 dark:text-red-300")}>
					<Clamped text={text || "(no output)"} mono lines={30} />
				</div>
			</Fold>
		);
	}
	return (
		<Fold label={entry.kind} preview={text.split("\n")[0]}>
			<Clamped text={text || JSON.stringify(entry, null, 2)} mono />
		</Fold>
	);
}

/** A tool call on one line: its command or code, or its arguments as `key value` pairs */
function previewOf(call: Call): string {
	const args = call.args ?? {};
	if (typeof args.command === "string") return args.command.split("\n")[0];
	if (typeof args.code === "string") return args.code.split("\n").find((line) => line.trim() && !line.startsWith("//")) ?? "";
	return Object.entries(args)
		.map(([key, value]) => `${key} ${typeof value === "string" ? value.split("\n")[0] : JSON.stringify(value)}`)
		.join("   ");
}

/** What a tool call asked for: a command as it would be typed, anything else as its JSON */
function callText(name: string, args: JsonObject | undefined): string {
	if (args === undefined) return "";
	if (typeof args.command === "string" && Object.keys(args).every((key) => key === "command" || key === "timeout")) return args.command;
	if (name === "codemode" && typeof args.code === "string") return args.code;
	return JSON.stringify(args, null, 2);
}

/** The answer's parts in order: thinking folded, text as it reads, tool calls folded with their first line showing */
function Answer({ message }: { message: JsonObject }) {
	const parts = (message.content as JsonObject[] | undefined) ?? [];
	if (parts.length === 0) return <p className="text-[13px] text-muted-foreground">No content.</p>;
	return (
		<div className="space-y-2">
			{parts.map((part, index) => {
				if (part.type === "thinking") {
					const text = (part.thinking as string) ?? "";
					return (
						<Fold key={index} label="Thinking" preview={text.split("\n")[0]}>
							<div className="text-muted-foreground">
								<Clamped text={text || "(redacted)"} lines={40} />
							</div>
						</Fold>
					);
				}
				if (part.type === "toolCall") {
					const call = { name: part.name as string, args: part.arguments as JsonObject | undefined };
					const text = callText(call.name, call.args);
					return (
						<Fold key={index} label={call.name} preview={previewOf(call)}>
							<Clamped text={text} mono lines={30} />
						</Fold>
					);
				}
				if (part.type === "text") {
					return (
						<div key={index} className="px-0.5">
							<Clamped text={(part.text as string) ?? ""} lines={30} />
						</div>
					);
				}
				return (
					<Fold key={index} label={String(part.type)}>
						<Clamped text={JSON.stringify(part, null, 2)} mono />
					</Fold>
				);
			})}
		</div>
	);
}

function Property({ label, children }: { label: string; children: ReactNode }) {
	return (
		<>
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="min-w-0 truncate">{children}</dd>
		</>
	);
}

const STOP_REASONS: Record<string, string> = { toolUse: "tool use", stop: "end of answer", length: "output limit", error: "error", aborted: "stopped" };

export function RequestDetail({ request, title, serverPrefix, onClose, onStep, dock, onDock }: Props) {
	const wide = dock === "bottom";
	const detail = useDetail(request);
	const [copied, setCopied] = useState(false);
	const link = serverPrefix && request.entryId !== undefined ? `tau://${serverPrefix}/${request.conversationId}/${request.entryId}` : undefined;
	const loaded = typeof detail === "object" && "inputs" in detail ? detail : undefined;
	const answer = request.running ? observatory.liveMessage(request.conversationId) : messageOf(loaded?.answer);
	const time = new Date(request.at);
	const failed = request.error !== undefined && !request.running;
	// What the call was, its time and its tokens; then what went in and came out: side by side when there is room
	const meta = (
		<>
				<section className="border-b px-5 py-4">
					<div className="mb-3 flex items-baseline text-[15px] leading-snug font-medium">
						<ChatDot conversationId={request.conversationId} />
						<span className="min-w-0">{title}</span>
					</div>
					<dl className="grid grid-cols-[88px_1fr] gap-x-3 gap-y-1 text-[12.5px]">
						<Property label="Time">
							<span className="font-mono tabular-nums">
								{time.toLocaleDateString("en-US", { month: "short", day: "numeric" })} {time.toLocaleTimeString("en-GB")}.{String(time.getMilliseconds()).padStart(3, "0")}
							</span>
						</Property>
						{messageOf(loaded?.answer)?.provider !== undefined && (
							<Property label="Provider">
								<span className="font-mono">{String(messageOf(loaded?.answer)?.provider)}</span>
							</Property>
						)}
						{request.stopReason !== undefined && <Property label="Stop">{STOP_REASONS[request.stopReason] ?? request.stopReason}</Property>}
						<Property label="Cost">
							<span className="font-mono tabular-nums">{formatCost(request.usage?.cost?.total)}</span>
						</Property>
					</dl>
					{request.kind === "cache-warming" && (
						<p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">The chat's last request sent again with a one-token cap, so the provider keeps its prompt cached while a tool runs or the chat waits for a reply.</p>
					)}
					{request.kind === "compaction" && <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">A summary of the chat's history, written so that its context fits again; the chat goes on from it.</p>}
				</section>
				{failed && (
					<Section title="Error">
						<div className="rounded-md bg-red-500/[0.06] px-3 py-2.5 text-red-700 dark:text-red-300">
							<Clamped text={request.error!} mono lines={20} />
						</div>
					</Section>
				)}
				{request.kind === undefined && (
					<Section title="Timing" aside={request.durationMs === undefined || request.running ? undefined : `${formatDuration(request.durationMs)} total${speedOf(request) === undefined ? "" : `, ${Math.round(speedOf(request)!)} tokens/s`}`}>
						<Timing request={request} />
					</Section>
				)}
				<Section title="Tokens" aside={request.usage ? `${formatTokens(contextOf(request))} context` : undefined}>
					<Tokens request={request} />
				</Section>
		</>
	);
	const content = (
		<>
				{request.kind === undefined && (
					<Section title="Input" aside={loaded ? `${loaded.inputs.length} new since the call before${loaded.truncated ? ", and more earlier" : ""}` : undefined}>
						{detail === "loading" ? (
							<p className="text-[13px] text-muted-foreground">Reading…</p>
						) : loaded === undefined ? (
							<p className="text-[13px] text-red-600">{(detail as { error: string } | undefined)?.error ?? ""}</p>
						) : loaded.inputs.length === 0 ? (
							<p className="text-[13px] text-muted-foreground">Nothing new: the call before's context as it was.</p>
						) : (
							<div className="space-y-2">
								{loaded.inputs.map((entry) => (
									<InputEntry key={entry.id} entry={entry} calls={loaded.calls} />
								))}
							</div>
						)}
					</Section>
				)}
				{request.kind === undefined && (
					<Section title={request.running ? "Answer so far" : "Answer"}>
						{answer === undefined ? <p className="text-[13px] text-muted-foreground">{request.running ? "Waiting for the first token…" : detail === "loading" ? "Reading…" : "Not found."}</p> : <Answer message={answer} />}
					</Section>
				)}
				{loaded?.answer !== undefined && (
					<section className="px-5 py-4">
						<Fold label="Raw entry" aside={bytes(JSON.stringify(loaded.answer))}>
							<pre className="overflow-x-auto font-mono text-[11.5px] leading-[1.5]">{JSON.stringify(loaded.answer, null, 2)}</pre>
						</Fold>
					</section>
				)}
		</>
	);
	return (
		<div className="flex h-full min-h-0 flex-col bg-background">
			<div className="flex h-11 shrink-0 items-center gap-3 border-b px-5">
				{request.kind === undefined && <span className={cn("font-mono text-[13px] tabular-nums", numberColor(request.entryId))}>{request.entryId ?? "answering"}</span>}
				<span className={cn("min-w-0 truncate font-mono text-[13px]", request.kind && "font-sans text-muted-foreground italic")}>{modelLabel(request)}</span>
				<span className="ml-auto flex items-center gap-1">
					<button type="button" title="Newer (↑ or k)" onClick={() => onStep(-1)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
						<ChevronUp className="size-4" />
					</button>
					<button type="button" title="Older (↓ or j)" onClick={() => onStep(1)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
						<ChevronDown className="size-4" />
					</button>
					{link !== undefined && (
						<button
							type="button"
							title={`Copy ${link}`}
							onClick={() => {
								void navigator.clipboard.writeText(link);
								setCopied(true);
								setTimeout(() => setCopied(false), 1200);
							}}
							className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
						>
							<Link2 className="size-3.5" />
							{copied ? "Copied" : "Link"}
						</button>
					)}
					{dock !== undefined && onDock !== undefined && (
						<button
							type="button"
							title={dock === "right" ? "Show below the list" : "Show beside the list"}
							onClick={() => onDock(dock === "right" ? "bottom" : "right")}
							className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
						>
							{dock === "right" ? <PanelBottom className="size-4" /> : <PanelRight className="size-4" />}
						</button>
					)}
					<button type="button" title="Close (Esc)" onClick={onClose} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
						<X className="size-4" />
					</button>
				</span>
			</div>
			{wide ? (
				<div className="grid min-h-0 flex-1 grid-cols-[minmax(340px,420px)_1fr]">
					<div className="min-h-0 overflow-y-auto border-r">{meta}</div>
					<div className="min-h-0 overflow-y-auto">{content}</div>
				</div>
			) : (
				<div className="min-h-0 flex-1 overflow-y-auto">
					{meta}
					{content}
				</div>
			)}
		</div>
	);
}
