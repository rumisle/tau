import type { Request } from "./store";

export function formatTokens(n: number | undefined): string {
	if (n === undefined) return "–";
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 10_000) return `${Math.round(n / 1000)}k`;
	if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
	return String(n);
}

export function formatCost(cost: number | undefined): string {
	if (cost === undefined) return "–";
	if (cost === 0) return "$0";
	if (cost < 0.0005) return "<$0.001";
	// Under a cent, three places; one that rounds up to a cent is shown as one
	if (cost < 0.0095) return `$${cost.toFixed(3)}`;
	return `$${cost.toFixed(2)}`;
}

export function formatDuration(ms: number | undefined): string {
	if (ms === undefined || !Number.isFinite(ms)) return "–";
	if (ms < 1000) return `${Math.round(ms)}ms`;
	const s = ms / 1000;
	if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
	const m = Math.floor(s / 60);
	const rest = Math.floor(s % 60);
	if (m < 60) return rest === 0 ? `${m}m` : `${m}m ${rest}s`;
	return m % 60 === 0 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function formatTime(at: number): { day: string; time: string } {
	const date = new Date(at);
	const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric" }).toUpperCase();
	const time = date.toLocaleTimeString(undefined, { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
	return { day, time };
}

/** All the context the call read: new input, read from the cache, written to it */
export function contextOf(request: Request): number | undefined {
	const usage = request.usage;
	if (usage === undefined) return undefined;
	return usage.input + usage.cacheRead + usage.cacheWrite;
}

/** What the call did not read from the cache: new input and what it wrote to the cache */
export function newOf(request: Request): number | undefined {
	const usage = request.usage;
	if (usage === undefined) return undefined;
	return usage.input + usage.cacheWrite;
}

/** A cache miss: a large context mostly not read from the cache */
export function missOf(request: Request): boolean {
	const context = contextOf(request) ?? 0;
	return context > 20_000 && (newOf(request) ?? 0) > context / 2;
}

/** The share of the context read from the cache, 0 to 1 */
export function cacheHitOf(request: Request): number | undefined {
	const context = contextOf(request);
	if (!context) return undefined;
	return request.usage!.cacheRead / context;
}

/** Below this much writing, a speed says nothing: some output (hidden thinking) comes before the first token */
const MIN_WRITING_MS = 1000;

/** Output tokens a second after the first token, as the apps work it out (web's `runSpeedOf`, iOS's `RunTiming`) */
export function speedOf(request: Request): number | undefined {
	const { usage, durationMs, firstTokenMs } = request;
	if (usage === undefined || durationMs === undefined) return undefined;
	const writing = durationMs - (firstTokenMs ?? 0);
	if (writing < MIN_WRITING_MS || usage.output === 0) return undefined;
	return usage.output / (writing / 1000);
}

export function modelName(model: string | undefined): string {
	if (model === undefined) return "–";
	return model.split("/").at(-1)!;
}

/** What the Model column says of a request: its model, or what a request that is no answer is */
export function modelLabel(request: Request): string {
	if (request.kind === "cache-warming") return "cache warming";
	if (request.kind === "compaction") return "compaction";
	return modelName(request.model);
}
