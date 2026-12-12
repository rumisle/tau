// The memory store (docs/memory.md): every change to a file under /memories is a version in one table that only grows,
// with who made it; the current tree is each path's newest version. Beside it, what each chat last saw of each file
// (for optimistic concurrency), the chats that are material for dreams and how far dreams covered them, and the dreams.
// One SQLite file beside the database, apart from durable's.
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { parse as parseYaml } from "yaml";

export const ROOT = "/memories";

/** A change's author: a chat and the entry it was at, or the user (from Settings) when both are absent. */
export type Actor = { conversation?: number; entry?: number };

export type Version = {
	seq: number;
	path: string;
	/** Absent for a delete, and for a forgotten version. */
	content?: string;
	deleted: boolean;
	redacted: boolean;
	time: number;
	conversation?: number;
	entry?: number;
};

/** A change to one path: new content, or `null` to delete it. */
export type Change = { path: string; content: string | null };

export type Refusal = {
	path: string;
	/** What is there now; absent when the path does not exist. */
	current?: Version;
	reason: "changed" | "unseen";
};

export class MemoryPathError extends Error {}

/** `path` as stored: under /memories, no empty, `.` or `..` parts, no trailing slash. The root itself is `/memories`. */
export function normalizePath(path: string): string {
	const trimmed = path.trim();
	if (trimmed.includes("\\") || trimmed.includes("\0")) throw new MemoryPathError(`Not a memory path: ${path}`);
	const parts = trimmed.split("/").filter((part) => part !== "");
	if (parts[0] !== "memories" || trimmed[0] !== "/") throw new MemoryPathError(`Memory paths start with ${ROOT}/: ${path}`);
	if (parts.some((part) => part === "." || part === "..")) throw new MemoryPathError(`No . or .. in memory paths: ${path}`);
	const normalized = `/${parts.join("/")}`;
	if (normalized.length > 300) throw new MemoryPathError("Memory paths are at most 300 characters");
	return normalized;
}

/** Whether `path` is `dir` or inside it. */
export function within(path: string, dir: string): boolean {
	return path === dir || path.startsWith(`${dir}/`);
}

/** A file at the top of /memories: in every memory chat's prompt whole. */
export function isTop(path: string): boolean {
	return path.lastIndexOf("/") === ROOT.length;
}

/** The front matter's `description`, when the file starts with one. */
export function description(content: string): string | undefined {
	const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
	if (match === null) return undefined;
	try {
		const value = (parseYaml(match[1]!) as { description?: unknown } | null)?.description;
		return typeof value === "string" && value.trim() !== "" ? value.trim().replace(/\s+/g, " ") : undefined;
	} catch {
		return undefined;
	}
}

type Row = { seq: number; path: string; content: string | null; deleted: number; redacted: number; time: number; conversation: number | null; entry: number | null };

function version(row: Row): Version {
	return {
		seq: row.seq,
		path: row.path,
		...(row.content === null ? {} : { content: row.content }),
		deleted: row.deleted === 1,
		redacted: row.redacted === 1,
		time: row.time,
		...(row.conversation === null ? {} : { conversation: row.conversation }),
		...(row.entry === null ? {} : { entry: row.entry }),
	};
}

export type Dream = { conversation: number; started: number; covers: Record<string, number>; ended?: number; ok?: boolean };

export class MemoryStore {
	readonly db: DatabaseSync;
	readonly #now: () => number;
	readonly #statements: Record<string, StatementSync> = {};
	readonly #listeners = new Set<() => void>();

	/** `file` omitted: in memory. */
	constructor(file?: string, now: () => number = Date.now) {
		this.db = new DatabaseSync(file ?? ":memory:");
		this.#now = now;
		this.db.exec("PRAGMA journal_mode = WAL");
		this.db.exec("PRAGMA synchronous = NORMAL");
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS version (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				path TEXT NOT NULL,
				content TEXT,
				deleted INTEGER NOT NULL DEFAULT 0,
				redacted INTEGER NOT NULL DEFAULT 0,
				time INTEGER NOT NULL,
				conversation INTEGER,
				entry INTEGER
			);
			CREATE INDEX IF NOT EXISTS version_path ON version (path, seq);
			CREATE TABLE IF NOT EXISTS seen (
				conversation INTEGER NOT NULL,
				path TEXT NOT NULL,
				seq INTEGER NOT NULL,
				PRIMARY KEY (conversation, path)
			) WITHOUT ROWID;
			CREATE TABLE IF NOT EXISTS material (
				conversation INTEGER PRIMARY KEY,
				covered INTEGER NOT NULL DEFAULT 0
			);
			CREATE TABLE IF NOT EXISTS dream (
				conversation INTEGER PRIMARY KEY,
				started INTEGER NOT NULL,
				covers TEXT NOT NULL,
				ended INTEGER,
				ok INTEGER
			);
		`);
	}

	#statement(sql: string): StatementSync {
		return (this.#statements[sql] ??= this.db.prepare(sql));
	}

	/** Called after every change to the tree. */
	onChange(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	close(): void {
		this.db.close();
	}

	/** The newest version of `path`, a delete included. */
	latest(path: string): Version | undefined {
		const row = this.#statement("SELECT * FROM version WHERE path = ? ORDER BY seq DESC LIMIT 1").get(path) as Row | undefined;
		return row === undefined ? undefined : version(row);
	}

	/** The file at `path`, when it exists. */
	file(path: string): Version | undefined {
		const latest = this.latest(path);
		return latest === undefined || latest.deleted ? undefined : latest;
	}

	/** Every file that exists, by path; under `dir` when given. */
	files(dir: string = ROOT): Version[] {
		const rows = this.#statement(
			"SELECT v.* FROM version v JOIN (SELECT path, MAX(seq) AS seq FROM version GROUP BY path) h ON v.seq = h.seq WHERE v.deleted = 0 ORDER BY v.path",
		).all() as Row[];
		return rows.map(version).filter((each) => within(each.path, dir) && each.path !== dir);
	}

	/** Every version of `path`, newest first. */
	history(path: string): Version[] {
		return (this.#statement("SELECT * FROM version WHERE path = ? ORDER BY seq DESC").all(path) as Row[]).map(version);
	}

	/** Every version of every path, newest first, before `before` when given. */
	changes(limit: number, before?: number): Version[] {
		return (this.#statement("SELECT * FROM version WHERE seq < ? ORDER BY seq DESC LIMIT ?").all(before ?? Number.MAX_SAFE_INTEGER, limit) as Row[]).map(version);
	}

	/** The version of `path` the chat last saw. */
	seen(conversation: number, path: string): number | undefined {
		return (this.#statement("SELECT seq FROM seen WHERE conversation = ? AND path = ?").get(conversation, path) as { seq: number } | undefined)?.seq;
	}

	/** The chat has seen `path` as of its newest version. */
	see(conversation: number, path: string): void {
		const latest = this.latest(path);
		if (latest !== undefined) this.#see(conversation, path, latest.seq);
	}

	#see(conversation: number, path: string, seq: number): void {
		this.#statement("INSERT INTO seen (conversation, path, seq) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET seq = excluded.seq").run(conversation, path, seq);
	}

	/**
	 * Changes several paths at once, or none. A chat's change to a path is refused when the path has a version the chat
	 * has not seen: it exists and the chat never saw it, or it changed since. The user's (from Settings) is checked only
	 * against the versions `expected` names, by path.
	 */
	change(actor: Actor, changes: readonly Change[], expected?: ReadonlyMap<string, number | undefined>): { seqs: number[] } | { refused: Refusal } {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			for (const { path } of changes) {
				const latest = this.latest(path);
				let base: number | undefined;
				if (actor.conversation !== undefined) base = this.seen(actor.conversation, path);
				else if (expected?.has(path) === true) base = expected.get(path);
				else continue;
				const exists = latest !== undefined && !latest.deleted;
				const ok = exists ? base === latest.seq : base === undefined || base === latest?.seq;
				if (!ok) {
					this.db.exec("ROLLBACK");
					return { refused: { path, ...(exists ? { current: latest } : {}), reason: exists && base === undefined ? "unseen" : "changed" } };
				}
			}
			const time = this.#now();
			const seqs: number[] = [];
			for (const { path, content } of changes) {
				const result = this.#statement("INSERT INTO version (path, content, deleted, time, conversation, entry) VALUES (?, ?, ?, ?, ?, ?)").run(
					path,
					content,
					content === null ? 1 : 0,
					time,
					actor.conversation ?? null,
					actor.entry ?? null,
				);
				const seq = Number(result.lastInsertRowid);
				seqs.push(seq);
				if (actor.conversation !== undefined) this.#see(actor.conversation, path, seq);
			}
			this.db.exec("COMMIT");
			this.#changed();
			return { seqs };
		} catch (error) {
			if (this.db.isTransaction) this.db.exec("ROLLBACK");
			throw error;
		}
	}

	/**
	 * Blanks one past version's content, as Anthropic's memory store redacts: the history keeps that it was there and
	 * who made it, not what it said. The current version of a file is changed instead (it would leave the file unknown).
	 */
	redact(seq: number): "redacted" | "missing" | "current" {
		const row = this.#statement("SELECT * FROM version WHERE seq = ?").get(seq) as Row | undefined;
		if (row === undefined) return "missing";
		if (row.deleted === 0 && this.latest(row.path)?.seq === seq) return "current";
		this.#statement("UPDATE version SET content = NULL, redacted = 1 WHERE seq = ?").run(seq);
		return "redacted";
	}

	#changed(): void {
		for (const listener of this.#listeners) listener();
	}

	/** The chat is material for dreams from now on (covered from its start). */
	addMaterial(conversation: number): void {
		this.#statement("INSERT OR IGNORE INTO material (conversation) VALUES (?)").run(conversation);
	}

	/** Every material chat and the entry dreams covered it to. */
	material(): { conversation: number; covered: number }[] {
		return this.#statement("SELECT conversation, covered FROM material ORDER BY conversation").all() as { conversation: number; covered: number }[];
	}

	/** Dreams covered these chats up to these entries. */
	cover(covers: Readonly<Record<string, number>>): void {
		const update = this.#statement("UPDATE material SET covered = MAX(covered, ?) WHERE conversation = ?");
		for (const [conversation, entry] of Object.entries(covers)) update.run(entry, Number(conversation));
	}

	isDream(conversation: number): boolean {
		return this.#statement("SELECT 1 FROM dream WHERE conversation = ?").get(conversation) !== undefined;
	}

	addDream(dream: Dream): void {
		this.#statement("INSERT INTO dream (conversation, started, covers) VALUES (?, ?, ?)").run(dream.conversation, dream.started, JSON.stringify(dream.covers));
	}

	endDream(conversation: number, ok: boolean): void {
		this.#statement("UPDATE dream SET ended = ?, ok = ? WHERE conversation = ?").run(this.#now(), ok ? 1 : 0, conversation);
	}

	dreams(): Dream[] {
		const rows = this.#statement("SELECT * FROM dream ORDER BY started DESC").all() as { conversation: number; started: number; covers: string; ended: number | null; ok: number | null }[];
		return rows.map((row) => ({
			conversation: row.conversation,
			started: row.started,
			covers: JSON.parse(row.covers) as Record<string, number>,
			...(row.ended === null ? {} : { ended: row.ended }),
			...(row.ok === null ? {} : { ok: row.ok === 1 }),
		}));
	}
}
