// The memory store (docs/memory.md): every change to a memory file is a version in one table that only grows, with who
// made it; the current tree is each path's newest version. Beside it, the dreams. One SQLite file beside the
// database, apart from durable's.
//
// Concurrency is HTTP's conditional requests: a change to a file names the version it was based on (If-Match), and a
// new file names none (If-None-Match: *). The store keeps no state about who saw what.
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { parse as parseYaml } from "yaml";

/** A change's author: a chat, the model's call and the entry it is in; or the user (from Settings) when all are absent. */
export type Actor = { conversation?: number; call?: string; entry?: number };

export type Version = {
	seq: number;
	path: string;
	/** Absent for a delete, and for a redacted version. */
	content?: string;
	deleted: boolean;
	redacted: boolean;
	time: number;
	conversation?: number;
	call?: string;
	entry?: number;
};

/** New content for `path`, or `null` to delete it; `version` the one it was based on, absent for a new file. */
export type Change = { path: string; content: string | null; version?: number };

/**
 * Why a change was refused: the file changed since `version` (`stale`), it exists and the change named no version
 * (`exists`), or it does not exist and the change named one (`missing`).
 */
export type Refusal = { path: string; reason: "stale" | "exists" | "missing"; current?: Version };

export class MemoryPathError extends Error {}

/** `path` as stored: from `/`, no empty, `.` or `..` parts, no trailing slash; `/` itself is the root. */
export function normalizePath(path: string): string {
	const trimmed = path.trim();
	if (trimmed[0] !== "/" || trimmed.includes("\\") || trimmed.includes("\0")) throw new MemoryPathError(`Memory paths start with /: ${path}`);
	const parts = trimmed.split("/").filter((part) => part !== "");
	if (parts.some((part) => part === "." || part === "..")) throw new MemoryPathError(`No . or .. in memory paths: ${path}`);
	const normalized = `/${parts.join("/")}`;
	if (normalized.length > 300) throw new MemoryPathError("Memory paths are at most 300 characters");
	return normalized;
}

/** Whether `path` is inside the directory `dir` (`/` holds every path). */
export function within(path: string, dir: string): boolean {
	return dir === "/" ? path !== "/" : path.startsWith(`${dir}/`);
}

/** A file at the top of the tree: in every memory chat's prompt whole. */
export function isTop(path: string): boolean {
	return path.lastIndexOf("/") === 0;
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

type Row = {
	seq: number;
	path: string;
	content: string | null;
	deleted: number;
	redacted: number;
	time: number;
	conversation: number | null;
	call: string | null;
	entry: number | null;
};

function version(row: Row): Version {
	return {
		seq: row.seq,
		path: row.path,
		...(row.content === null ? {} : { content: row.content }),
		deleted: row.deleted === 1,
		redacted: row.redacted === 1,
		time: row.time,
		...(row.conversation === null ? {} : { conversation: row.conversation }),
		...(row.call === null ? {} : { call: row.call }),
		...(row.entry === null ? {} : { entry: row.entry }),
	};
}

export type Dream = { conversation: number; started: number; ended?: number; ok?: boolean };

export class MemoryStore {
	readonly db: DatabaseSync;
	readonly #now: () => number;
	readonly #statements: Record<string, StatementSync> = {};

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
				call TEXT,
				entry INTEGER
			);
			CREATE INDEX IF NOT EXISTS version_path ON version (path, seq);
			CREATE TABLE IF NOT EXISTS dream (
				conversation INTEGER PRIMARY KEY,
				started INTEGER NOT NULL,
				ended INTEGER,
				ok INTEGER
			);
		`);
	}

	#statement(sql: string): StatementSync {
		return (this.#statements[sql] ??= this.db.prepare(sql));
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

	/** Every file that exists, by path; inside `dir` when given. */
	files(dir = "/"): Version[] {
		const rows = this.#statement(
			"SELECT v.* FROM version v JOIN (SELECT path, MAX(seq) AS seq FROM version GROUP BY path) h ON v.seq = h.seq WHERE v.deleted = 0 ORDER BY v.path",
		).all() as Row[];
		return rows.map(version).filter((each) => within(each.path, dir));
	}

	/** One version, by its number. */
	version(seq: number): Version | undefined {
		const row = this.#statement("SELECT * FROM version WHERE seq = ?").get(seq) as Row | undefined;
		return row === undefined ? undefined : version(row);
	}

	/** Every version of `path`, newest first. */
	history(path: string): Version[] {
		return (this.#statement("SELECT * FROM version WHERE path = ? ORDER BY seq DESC").all(path) as Row[]).map(version);
	}

	/** Every version of every path, newest first, before `before` when given. */
	changes(limit: number, before?: number): Version[] {
		return (this.#statement("SELECT * FROM version WHERE seq < ? ORDER BY seq DESC LIMIT ?").all(before ?? Number.MAX_SAFE_INTEGER, limit) as Row[]).map(version);
	}

	/** Makes every change, or none: each checked against the version it names. */
	change(actor: Actor, changes: readonly Change[]): { versions: number[] } | { refused: Refusal } {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			for (const change of changes) {
				const current = this.file(change.path);
				const reason = current === undefined ? (change.version === undefined ? undefined : "missing") : change.version === undefined ? "exists" : change.version !== current.seq ? "stale" : undefined;
				if (reason !== undefined) {
					this.db.exec("ROLLBACK");
					return { refused: { path: change.path, reason, ...(current === undefined ? {} : { current }) } };
				}
			}
			const time = this.#now();
			const versions: number[] = [];
			for (const { path, content } of changes) {
				const result = this.#statement("INSERT INTO version (path, content, deleted, time, conversation, call, entry) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
					path,
					content,
					content === null ? 1 : 0,
					time,
					actor.conversation ?? null,
					actor.call ?? null,
					actor.entry ?? null,
				);
				versions.push(Number(result.lastInsertRowid));
			}
			this.db.exec("COMMIT");
			return { versions };
		} catch (error) {
			if (this.db.isTransaction) this.db.exec("ROLLBACK");
			throw error;
		}
	}

	/**
	 * Blanks one past version's content, as Anthropic's memory store redacts: the history keeps that it was there and
	 * who made it, not what it said. A file's current version is changed instead (it would leave the file unknown).
	 */
	redact(seq: number): "redacted" | "missing" | "current" {
		const row = this.#statement("SELECT * FROM version WHERE seq = ?").get(seq) as Row | undefined;
		if (row === undefined) return "missing";
		if (row.deleted === 0 && this.latest(row.path)?.seq === seq) return "current";
		this.#statement("UPDATE version SET content = NULL, redacted = 1 WHERE seq = ?").run(seq);
		return "redacted";
	}

	isDream(conversation: number): boolean {
		return this.#statement("SELECT 1 FROM dream WHERE conversation = ?").get(conversation) !== undefined;
	}

	addDream(conversation: number, started: number): void {
		this.#statement("INSERT INTO dream (conversation, started) VALUES (?, ?)").run(conversation, started);
	}

	endDream(conversation: number, ok: boolean): void {
		this.#statement("UPDATE dream SET ended = ?, ok = ? WHERE conversation = ?").run(this.#now(), ok ? 1 : 0, conversation);
	}

	/** Newest first. */
	dreams(): Dream[] {
		const rows = this.#statement("SELECT * FROM dream ORDER BY started DESC").all() as { conversation: number; started: number; ended: number | null; ok: number | null }[];
		return rows.map((row) => ({
			conversation: row.conversation,
			started: row.started,
			...(row.ended === null ? {} : { ended: row.ended }),
			...(row.ok === null ? {} : { ok: row.ok === 1 }),
		}));
	}

	/** How many files each dream changed, by its chat. */
	dreamFiles(): Map<number, number> {
		const rows = this.#statement("SELECT d.conversation, COUNT(DISTINCT v.path) AS files FROM dream d JOIN version v ON v.conversation = d.conversation GROUP BY d.conversation").all() as { conversation: number; files: number }[];
		return new Map(rows.map((row) => [row.conversation, row.files]));
	}

	/** When the last dream that ended well started. */
	lastGoodDream(): number | undefined {
		return (this.#statement("SELECT started FROM dream WHERE ok = 1 ORDER BY started DESC LIMIT 1").get() as { started: number } | undefined)?.started;
	}
}
