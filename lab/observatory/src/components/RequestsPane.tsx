// Every model call, newest first, as Vercel's logs list requests: a mono timestamp, a status dot, then the call's
// numbers. A call being answered sits on top, its dot pulsing. Unusual numbers stand out (a cold cache, a slow first
// token); ordinary ones stay quiet.
import type { Dialog } from "tau-client/protocol.ts";
import { cn } from "@/lib/utils";
import { cacheHitOf, contextOf, formatCost, formatDuration, formatTime, formatTokens, modelName, speedOf } from "@/tau/format";
import type { Request } from "@/tau/store";
import { useNow } from "@/tau/useNow";

type Props = { requests: Request[]; dialogs: Map<number, Dialog> };

export function chatTitle(dialogs: Map<number, Dialog>, id: number): string {
	const dialog = dialogs.get(id);
	const title = dialog?.title ?? `#${id}`;
	const owner = dialog?.conversation.owner?.conversationId;
	return owner === undefined ? title : `${dialogs.get(owner)?.title ?? `#${owner}`} › ${title.split(":")[0]}`;
}

function StatusDot({ request }: { request: Request }) {
	const tone = request.error ? "bg-red-500" : request.running ? "bg-blue-500 animate-pulse" : "bg-emerald-500";
	return <span className={cn("inline-block size-2 shrink-0 rounded-full", tone)} />;
}

function CacheBar({ request }: { request: Request }) {
	const hit = cacheHitOf(request);
	if (hit === undefined) return <span className="text-muted-foreground">–</span>;
	const cold = hit < 0.5 && (contextOf(request) ?? 0) > 20_000;
	return (
		<span className="flex items-center gap-2">
			<span className="h-1.5 w-12 overflow-hidden rounded-full bg-muted">
				<span className={cn("block h-full rounded-full", cold ? "bg-amber-500" : "bg-foreground/60")} style={{ width: `${Math.round(hit * 100)}%` }} />
			</span>
			<span className={cn("w-9 text-right tabular-nums", cold && "text-amber-600 dark:text-amber-400")}>{Math.round(hit * 100)}%</span>
		</span>
	);
}

function Row({ request, dialogs, now }: { request: Request; dialogs: Map<number, Dialog>; now: number }) {
	const { day, time } = formatTime(request.at);
	const speed = speedOf(request);
	const slowStart = (request.firstTokenMs ?? 0) > 15_000;
	const hit = cacheHitOf(request);
	const cold = hit !== undefined && hit < 0.5 && (contextOf(request) ?? 0) > 20_000;
	const title = chatTitle(dialogs, request.conversationId);
	const running = request.error ? `retrying: ${request.error.slice(0, 60)}` : `answering for ${formatDuration(now - request.at)}`;
	return (
		<div className="border-b border-border/60 px-4 hover:bg-muted/50">
			{/* A wide screen: one line in columns */}
			<div className="hidden grid-cols-[150px_10px_minmax(0,1fr)_120px_150px_64px_64px_70px] items-center gap-x-3 py-1.5 font-mono text-[12.5px] md:grid">
				<span className="text-muted-foreground">
					<span className="opacity-60">{day} </span>
					{time}
				</span>
				<StatusDot request={request} />
				<span className="min-w-0 truncate font-sans text-[13px]">{title}</span>
				<span className="truncate">{modelName(request.model)}</span>
				{request.running ? (
					<span className="col-span-4 text-blue-600 dark:text-blue-400">{running}</span>
				) : (
					<>
						<span className="flex items-center gap-2 text-muted-foreground">
							<span className="w-10 tabular-nums">{formatTokens(contextOf(request))}</span>
							<CacheBar request={request} />
						</span>
						<span className={cn("text-right tabular-nums text-muted-foreground", slowStart && "text-amber-600 dark:text-amber-400")}>{formatDuration(request.firstTokenMs)}</span>
						<span className="text-right tabular-nums text-muted-foreground">{speed === undefined ? "–" : `${Math.round(speed)}/s`}</span>
						<span className="text-right tabular-nums">{formatCost(request.usage?.cost?.total)}</span>
					</>
				)}
				{request.error && !request.running && <span className="col-span-6 col-start-3 truncate text-red-600 dark:text-red-400">{request.error}</span>}
			</div>
			{/* A phone: the chat, then the numbers on one line under it */}
			<div className="flex gap-3 py-2 md:hidden">
				<span className="pt-1.5">
					<StatusDot request={request} />
				</span>
				<div className="min-w-0 flex-1">
					<div className="flex items-baseline gap-2">
						<span className="min-w-0 flex-1 truncate text-[14px]">{title}</span>
						<span className="shrink-0 font-mono text-[12px] tabular-nums">{request.running ? "" : formatCost(request.usage?.cost?.total)}</span>
					</div>
					<div className="truncate font-mono text-[12px] text-muted-foreground">
						{time} · {modelName(request.model)}
						{request.running ? (
							<span className="text-blue-600 dark:text-blue-400"> · {running}</span>
						) : (
							<>
								{" · "}
								{formatTokens(contextOf(request))}
								{hit !== undefined && <span className={cn(cold && "text-amber-600 dark:text-amber-400")}> {Math.round(hit * 100)}% cached</span>}
								<span className={cn(slowStart && "text-amber-600 dark:text-amber-400")}> · {formatDuration(request.firstTokenMs)}</span>
							</>
						)}
					</div>
					{request.error && !request.running && <div className="truncate font-mono text-[12px] text-red-600 dark:text-red-400">{request.error}</div>}
				</div>
			</div>
		</div>
	);
}

export function RequestsPane({ requests, dialogs }: Props) {
	const now = useNow(requests.some((request) => request.running) ? 1000 : undefined);
	return (
		<div className="flex h-full min-h-0 flex-col">
			<div className="hidden grid-cols-[150px_10px_minmax(0,1fr)_120px_150px_64px_64px_70px] gap-x-3 border-b px-4 py-2 text-xs text-muted-foreground md:grid">
				<span>Time</span>
				<span />
				<span>Chat</span>
				<span>Model</span>
				<span>Context · cache</span>
				<span className="text-right">TTFT</span>
				<span className="text-right">Speed</span>
				<span className="text-right">Cost</span>
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto">
				{requests.length === 0 ? (
					<p className="p-6 text-sm text-muted-foreground">No model calls in the last day.</p>
				) : (
					requests.map((request) => <Row key={request.key} request={request} dialogs={dialogs} now={now} />)
				)}
			</div>
		</div>
	);
}
