// Full-text search over every conversation, after rumisle/recall (MIT), indexed as entries are written.
//
// One SQLite file beside the database. Each searchable part of an entry (a prompt, an answer, reasoning) and each
// conversation's title is one document of a contentless FTS5 table, the text pre-tokenized (./tokenize.ts) so the index,
// the query and the highlighter agree. The rowid encodes the conversation and the kind, so a search groups and filters on
// the full-text table alone:  rowid = conversation * 2^25 + seq * 8 + kind,  seq 0 being the title. The text itself is
// not copied: excerpts are read from the entries, for the few hits shown.
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { type Compiled, compile, excerpt, ftsExpression, highlight, parseQuery, type Range, type Vocabulary } from "./match.ts";
import { tokenize } from "./tokenize.ts";

export const SCHEMA_VERSION = 5;

export const Kind = { user: 0, assistant: 1, reasoning: 2, title: 3, tool_call: 4, tool_output: 5 } as const;
export type KindName = keyof typeof Kind;
const KIND_NAMES: readonly KindName[] = ["user", "assistant", "reasoning", "title", "tool_call", "tool_output"];
/** What the user's search looks in: tool calls and output are for agents (docs/history.md). */
export const USER_KINDS: readonly KindName[] = ["user", "assistant", "reasoning", "title"];

const CONV_BITS = 25;
const CONV_SHIFT = 2 ** CONV_BITS;
const MAX_SEQ = 2 ** 22 - 1;
/** Text past this is not indexed: a part this long is a pasted file or a log. */
const MAX_PART = 100_000;

export const conversationOf = (rowid: number): number => Math.floor(rowid / CONV_SHIFT);
export const kindOf = (rowid: number): number => rowid % 8;
const range = (conversation: number): [number, number] => [conversation * CONV_SHIFT, (conversation + 1) * CONV_SHIFT - 1];

/**
 * `entry`: where the part is shown, when not its own entry's: a tool's output is shown in its call's entry (`idx` then
 * the result's distance from it, so its text is read from the result).
 */
export type IndexPart = { kind: number; text: string; idx: number; entry?: number };
/** `files`: the kept files the entry names (src/files.ts), so a file an entry names is never swept. */
export type IndexEntry = { conversationId: number; entryId: number; time: number; parts: IndexPart[]; files?: string[] };

export type ConversationInfo = {
	/** Fork source and the last entry it shares. */
	parent?: { conversationId: number; at: number };
};

/** A part's text, for excerpts: read from the entries, which the index does not copy. `idx` -1: the title. */
export type TextLoader = (conversationId: number, entryId: number, idx: number, kind: number) => Promise<string | undefined>;

export type SearchHit = {
	kind: KindName;
	/** Absent for the title. */
	entryId?: number;
	time: number;
	/** Excerpt around the matches; `before` / `after` say whether text was cut there. */
	text: string;
	before: boolean;
	after: boolean;
	/** Highlights within `text`, [start, end) in UTF-16. */
	ranges: [number, number][];
};

export type SearchResult = {
	conversationId: number;
	score: number;
	/** Parts matching every term. */
	matches: number;
	/** The terms only match spread over several parts. */
	spread: boolean;
	hits: SearchHit[];
};

export type SearchOptions = {
	limit?: number;
	offset?: number;
	/** Hits per conversation. */
	hits?: number;
	/** Characters of context in a hit. */
	context?: number;
	kinds?: KindName[];
	/** The last word is still being typed: it matches as a prefix from two letters. */
	typing?: boolean;
	now?: number;
	/** Conversations left out (hidden ones): a fork's shared match goes to the newest one not left out. */
	exclude?: ReadonlySet<number>;
};

export type SearchResponse = {
	results: SearchResult[];
	/** Conversations matching in all. */
	total: number;
	/** The compiled terms, for highlighting elsewhere: tokens, the last one a prefix or not, and typo variants. */
	terms: { tokens: string[]; prefix: boolean; variants: string[] }[];
	ms: number;
};

/** Where history_search looks: conversations, each up to an entry (a fork's origin, up to the fork point). */
export type Scope = { conversationId: number; upTo?: number }[];

export type HitOptions = {
	/** Undefined: every conversation. */
	scope?: Scope;
	kinds?: KindName[];
	exact: boolean;
	/** Hits; -1: all. */
	limit?: number;
	offset?: number;
	now?: number;
	context?: number;
	/** Conversations left out (hidden ones). */
	exclude?: ReadonlySet<number>;
	/** An entry left out: the one making the call. */
	skip?: { conversationId: number; entryId: number };
	/** Default relevance with a query; newest and oldest by the part's time, without bm25. */
	sort?: "relevance" | "newest" | "oldest";
	/** Matching parts read at most; default `MAX_MATCHES` (the benchmark lifts it). */
	cap?: number;
	/** false: hits without their text, which then costs no reads unless the literal check needs them. */
	excerpts?: boolean;
};

export type PartHit = Omit<SearchHit, "entryId"> & { conversationId: number; entryId?: number; idx?: number };

export type HitResponse = {
	hits: PartHit[];
	/** Every hit; a floor when not `complete`. */
	total: number;
	/** False when the index stopped at its scan cap. */
	complete: boolean;
	ms: number;
};

/**
 * `title`: the one indexed, so a start that offers it again writes nothing; null before version 4 kept it. `tools`: the
 * newest entry whose tool calls and output are indexed, behind `cursor` in an index from before version 5 until the
 * start's pass catches it up.
 */
type ConvRow = { id: number; counter: number; cursor: number; updated: number; parent: number | null; parent_at: number | null; archived: number; title: string | null; tools: number };

type Candidate = {
	conversation: number;
	matches: number;
	/** The bm25 of the part that ranks it, and when that part was written: its title's, the conversation's last activity. */
	best: number;
	at: number;
	title: boolean;
	exact: boolean;
	spread: boolean;
	picks: number[];
};

const DAY = 86_400_000;
// Above this many matching parts bm25 (most of the cost) is skipped and parts are only counted.
const HEAVY = 10_000;
/**
 * A search reads at most this many matching parts, the newest conversations' first: a word in most of them (or the
 * two letters being typed) then costs the same in a large index as in a small one, and ranks by recency, which is all
 * that can tell such matches apart.
 */
const MAX_MATCHES = 50_000;
/** Word counts are read again after this many parts were written, or this long. */
const COUNTS_STALE_PARTS = 2_000;
const COUNTS_STALE_MS = 60_000;
// By kind: title and prompts and answers first, then reasoning.
const PRIORITY = [1, 1, 2, 0, 3, 3];

export class SearchIndex {
	readonly db: DatabaseSync;
	readonly #statements = new Map<string, StatementSync>();
	readonly #conversations = new Map<number, ConvRow>();
	/** Words already in `vocab`, so writes skip them. */
	readonly #vocab = new Set<string>();
	/** Parts containing each word, as queries read them: a heuristic, so a little stale is fine. */
	#counts = new Map<string, number>();
	#countsWritten = 0;
	#countsAt = 0;
	/** Conversations with forks: only their matches can belong to another conversation too. */
	readonly #forked = new Set<number>();

	constructor(path: string) {
		this.db = new DatabaseSync(path);
		this.db.exec("PRAGMA journal_mode = WAL");
		this.db.exec("PRAGMA synchronous = NORMAL");
		this.db.exec("PRAGMA cache_size = -8192");
		this.db.exec("PRAGMA temp_store = MEMORY");
		this.#migrate();
		this.reload();
	}

	/** Reads the conversations' rows again: at the start, and after another connection wrote them (a backfill's). */
	reload(): void {
		this.#conversations.clear();
		this.#forked.clear();
		for (const row of this.db.prepare("SELECT * FROM conv").all() as ConvRow[]) {
			this.#conversations.set(row.id, { ...row });
			if (row.parent !== null) this.#forked.add(row.parent);
		}
		this.#countsAt = 0;
	}

	close(): void {
		this.db.close();
	}

	#migrate(): void {
		const version = (this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
		if (version === SCHEMA_VERSION) return;
		if (version === 4) {
			// Version 5 indexes tool calls and output: each conversation's `tools` cursor starts at 0, and the next start
			// indexes them for the entries indexed before (Search's backfill).
			this.db.exec("BEGIN");
			this.#addToolsCursor();
			this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
			this.db.exec("COMMIT");
			return;
		}
		if (version === 3) {
			// Version 4 keeps each conversation's indexed title; the next start writes each title once more.
			this.db.exec("BEGIN");
			this.db.exec("ALTER TABLE conv ADD COLUMN title TEXT");
			this.#addToolsCursor();
			this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
			this.db.exec("COMMIT");
			return;
		}
		this.db.exec("BEGIN");
		for (const table of ["conv", "part", "vocab", "fts", "usage", "file_ref"]) this.db.exec(`DROP TABLE IF EXISTS ${table}`);
		// The files each entry names.
		this.db.exec("CREATE TABLE file_ref (file TEXT NOT NULL, entry INTEGER NOT NULL, PRIMARY KEY (file, entry)) WITHOUT ROWID");
		this.db.exec(`CREATE TABLE conv (
			id INTEGER PRIMARY KEY, counter INTEGER NOT NULL, cursor INTEGER NOT NULL, updated INTEGER NOT NULL,
			parent INTEGER, parent_at INTEGER, archived INTEGER NOT NULL DEFAULT 0, title TEXT, tools INTEGER NOT NULL DEFAULT 0)`);
		this.db.exec("CREATE INDEX conv_parent ON conv (parent)");
		// Where each document came from: its entry and content block, and when.
		this.db.exec("CREATE TABLE part (rowid INTEGER PRIMARY KEY, entry INTEGER NOT NULL, idx INTEGER NOT NULL, time INTEGER NOT NULL)");
		this.db.exec("CREATE INDEX part_time ON part (time)");
		// Words for typo matching: alphabetic terms of 4 to 24 letters, by first letter and length.
		this.db.exec("CREATE TABLE vocab (term TEXT PRIMARY KEY, head TEXT NOT NULL, len INTEGER NOT NULL) WITHOUT ROWID");
		this.db.exec("CREATE INDEX vocab_head ON vocab (head, len)");
		// body: the tokens; parts: identifier parts. Pre-tokenized and lowercased, so the ascii tokenizer only splits on
		// spaces; prefix indexes make the word being typed cheap to match.
		this.db.exec(`CREATE VIRTUAL TABLE fts USING fts5(body, parts, content='', contentless_delete=1, tokenize='ascii', prefix='2 3')`);
		this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
		this.db.exec("COMMIT");
	}

	/** Version 5's: each conversation's tools cursor, at 0 so the start indexes them (`addTools`), and parts by time. */
	#addToolsCursor(): void {
		const columns = this.db.prepare("PRAGMA table_info(conv)").all() as { name: string }[];
		if (!columns.some((column) => column.name === "tools")) this.db.exec("ALTER TABLE conv ADD COLUMN tools INTEGER NOT NULL DEFAULT 0");
		this.db.exec("CREATE INDEX IF NOT EXISTS part_time ON part (time)");
	}

	#statement(sql: string): StatementSync {
		let statement = this.#statements.get(sql);
		if (statement === undefined) {
			statement = this.db.prepare(sql);
			this.#statements.set(sql, statement);
		}
		return statement;
	}

	#conversation(id: number): ConvRow {
		let row = this.#conversations.get(id);
		if (row === undefined) {
			row = { id, counter: 0, cursor: 0, updated: 0, parent: null, parent_at: null, archived: 0, title: null, tools: 0 };
			this.#statement("INSERT OR IGNORE INTO conv (id, counter, cursor, updated) VALUES (?, 0, 0, 0)").run(id);
			this.#conversations.set(id, row);
		}
		return row;
	}

	/** The newest entry of the conversation indexed so far. */
	cursor(conversationId: number): number {
		return this.#conversations.get(conversationId)?.cursor ?? 0;
	}

	/** The newest entry of the conversation whose tool calls and output are indexed. */
	toolsCursor(conversationId: number): number {
		return this.#conversations.get(conversationId)?.tools ?? 0;
	}

	/** Index entries, each once: one past a conversation's cursor is new. One transaction for all. */
	add(entries: readonly IndexEntry[]): void {
		if (entries.length === 0) return;
		const insertFts = this.#statement("INSERT INTO fts (rowid, body, parts) VALUES (?, ?, ?)");
		const insertPart = this.#statement("INSERT INTO part (rowid, entry, idx, time) VALUES (?, ?, ?, ?)");
		const insertVocab = this.#statement("INSERT OR IGNORE INTO vocab (term, head, len) VALUES (?, ?, ?)");
		const updateConv = this.#statement("UPDATE conv SET counter = ?, cursor = ?, updated = ?, tools = ? WHERE id = ?");
		const insertFile = this.#statement("INSERT OR IGNORE INTO file_ref (file, entry) VALUES (?, ?)");
		const touched = new Set<ConvRow>();
		this.db.exec("BEGIN");
		try {
			for (const entry of entries) {
				const conv = this.#conversation(entry.conversationId);
				if (entry.entryId <= conv.cursor) continue;
				// A conversation whose tools are indexed as far as its entries keeps them so; one behind (an index from
				// before version 5) catches up in its own pass (`addTools`).
				if (conv.tools >= conv.cursor) conv.tools = entry.entryId;
				conv.cursor = entry.entryId;
				conv.updated = Math.max(conv.updated, entry.time);
				touched.add(conv);
				for (const file of entry.files ?? []) insertFile.run(file, entry.entryId);
				for (const part of entry.parts) {
					if (conv.counter >= MAX_SEQ) break;
					const tokens = tokenize(part.text.length > MAX_PART ? part.text.slice(0, MAX_PART) : part.text);
					if (tokens.length === 0) continue;
					conv.counter += 1;
					const rowid = conv.id * CONV_SHIFT + conv.counter * 8 + part.kind;
					const body: string[] = [];
					const parts: string[] = [];
					for (const token of tokens) {
						if (token.part === true) parts.push(token.text);
						else {
							body.push(token.text);
							const text = token.text;
							if (text.length >= 4 && text.length <= 24 && !this.#vocab.has(text) && /^\p{L}+$/u.test(text)) {
								this.#vocab.add(text);
								insertVocab.run(text, text[0]!, text.length);
							}
						}
					}
					insertFts.run(rowid, body.join(" "), parts.join(" "));
					insertPart.run(rowid, part.entry ?? entry.entryId, part.idx, entry.time);
					this.#countsWritten += 1;
				}
			}
			for (const conv of touched) updateConv.run(conv.counter, conv.cursor, conv.updated, conv.tools, conv.id);
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			// The rows in memory may be ahead of the file: read them again.
			this.#conversations.clear();
			for (const row of this.db.prepare("SELECT * FROM conv").all() as ConvRow[]) this.#conversations.set(row.id, { ...row });
			throw error;
		}
	}

	/**
	 * The tool calls and output of entries indexed before version 5, up to `upTo` (the conversation's cursor when its
	 * pass began): `entries` hold only those parts. Then the conversation's tools are caught up.
	 */
	addTools(conversationId: number, entries: readonly IndexEntry[], upTo: number): void {
		const conv = this.#conversation(conversationId);
		if (conv.tools >= upTo) return;
		const insertFts = this.#statement("INSERT INTO fts (rowid, body, parts) VALUES (?, ?, ?)");
		const insertPart = this.#statement("INSERT INTO part (rowid, entry, idx, time) VALUES (?, ?, ?, ?)");
		this.db.exec("BEGIN");
		try {
			for (const entry of entries) {
				if (entry.entryId <= conv.tools || entry.entryId > upTo) continue;
				for (const part of entry.parts) {
					if (conv.counter >= MAX_SEQ) break;
					const tokens = tokenize(part.text.length > MAX_PART ? part.text.slice(0, MAX_PART) : part.text);
					if (tokens.length === 0) continue;
					conv.counter += 1;
					const rowid = conv.id * CONV_SHIFT + conv.counter * 8 + part.kind;
					insertFts.run(
						rowid,
						tokens.filter((token) => token.part !== true).map((token) => token.text).join(" "),
						tokens.filter((token) => token.part === true).map((token) => token.text).join(" "),
					);
					insertPart.run(rowid, part.entry ?? entry.entryId, part.idx, entry.time);
					this.#countsWritten += 1;
				}
			}
			conv.tools = upTo;
			this.#statement("UPDATE conv SET counter = ?, tools = ? WHERE id = ?").run(conv.counter, conv.tools, conv.id);
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			this.#conversations.clear();
			for (const row of this.db.prepare("SELECT * FROM conv").all() as ConvRow[]) this.#conversations.set(row.id, { ...row });
			throw error;
		}
	}

	/**
	 * A conversation's title, replacing the one indexed before. The same title again writes nothing: every start offers
	 * every title, and rewriting a full-text row costs a delete in a large index.
	 */
	setTitle(conversationId: number, title: string): void {
		const conv = this.#conversation(conversationId);
		if (conv.title === title) return;
		const rowid = conv.id * CONV_SHIFT + Kind.title;
		const tokens = tokenize(title);
		this.db.exec("BEGIN");
		try {
			this.#statement("DELETE FROM fts WHERE rowid = ?").run(rowid);
			if (tokens.length > 0) {
				this.#statement("INSERT INTO fts (rowid, body, parts) VALUES (?, ?, ?)").run(
					rowid,
					tokens.filter((token) => token.part !== true).map((token) => token.text).join(" "),
					tokens.filter((token) => token.part === true).map((token) => token.text).join(" "),
				);
			}
			this.#statement("UPDATE conv SET title = ? WHERE id = ?").run(title, conv.id);
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
		conv.title = title;
	}

	/** Whether an entry names the kept file. */
	referencesFile(id: string): boolean {
		return this.#statement("SELECT 1 FROM file_ref WHERE file = ? LIMIT 1").get(id) !== undefined;
	}

	/** Where a conversation was forked from. */
	setConversation(conversationId: number, info: ConversationInfo): void {
		const conv = this.#conversation(conversationId);
		const parent = info.parent?.conversationId ?? null;
		const at = info.parent?.at ?? null;
		if (conv.parent === parent && conv.parent_at === at) return;
		conv.parent = parent;
		conv.parent_at = at;
		if (parent !== null) this.#forked.add(parent);
		this.#statement("UPDATE conv SET parent = ?, parent_at = ? WHERE id = ?").run(parent, at, conv.id);
	}

	/** Archived conversations rank lower. */
	setArchived(conversationId: number, archived: boolean): void {
		const conv = this.#conversation(conversationId);
		const value = archived ? 1 : 0;
		if (conv.archived === value) return;
		conv.archived = value;
		this.#statement("UPDATE conv SET archived = ? WHERE id = ?").run(value, conv.id);
	}

	#vocabulary(): Vocabulary {
		this.db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.fts_vocab USING fts5vocab(main, fts, 'row')");
		const count = this.#statement("SELECT doc FROM temp.fts_vocab WHERE term = ?");
		const words = this.#statement("SELECT term FROM vocab WHERE head = ? AND len BETWEEN ? AND ?");
		if (this.#countsWritten > COUNTS_STALE_PARTS || Date.now() - this.#countsAt > COUNTS_STALE_MS) {
			this.#counts = new Map();
			this.#countsWritten = 0;
			this.#countsAt = Date.now();
		}
		const cache = this.#counts;
		return {
			documents(token) {
				let value = cache.get(token);
				if (value === undefined) {
					value = (count.get(token) as { doc: number } | undefined)?.doc ?? 0;
					cache.set(token, value);
				}
				return value;
			},
			words(head, min, max) {
				return (words.all(head, min, max) as { term: string }[]).map((row) => row.term);
			},
		};
	}

	/**
	 * Conversations matching `input`, best first, with their best hits. Strict tiers whatever the age (every word
	 * exactly in one part; then with prefixes or typos; then spread over several parts), then the best part's bm25 times its
	 * recency, and the number of matches. A fork shows a match it shares with its origin once, as the one active last.
	 */
	async search(input: string, load: TextLoader, options: SearchOptions = {}): Promise<SearchResponse> {
		const started = performance.now();
		const now = options.now ?? Date.now();
		const query = parseQuery(input);
		const vocabulary = this.#vocabulary();
		const typing = options.typing === true && !/\s$/.test(input);
		const terms = query.terms.flatMap((term, index) => compile(vocabulary, term, { fuzzy: true, typing: typing && index === query.terms.length - 1 }) ?? []);
		const excluded = query.excluded.flatMap((term) => compile(vocabulary, term, { fuzzy: false }) ?? []);
		const kinds = (options.kinds ?? USER_KINDS).map((kind) => Kind[kind]);
		const limit = options.limit ?? 20;
		const offset = options.offset ?? 0;
		const compiled = terms.map((term) => ({ tokens: term.tokens, prefix: term.prefix, variants: term.variants }));
		if (terms.length === 0) return { results: [], total: 0, terms: compiled, ms: performance.now() - started };

		// One pass over every match, prefixes and typos included; which conversations match exactly is a cheaper set.
		const candidates = new Map<number, Candidate>();
		const fuzzy = terms.some((term) => term.prefix || term.variants.length > 0);
		const exactSet = fuzzy ? this.#conversationSet(terms.map((term) => ftsExpression(term, true)).join(" AND "), kinds) : undefined;
		for (const row of this.#grouped(terms.map((term) => ftsExpression(term)).join(" AND "), kinds, now)) {
			const exact = exactSet === undefined || exactSet.has(row.s);
			const at = row.at ?? this.#conversations.get(row.s)?.updated ?? 0;
			candidates.set(row.s, { conversation: row.s, matches: row.n, best: row.best, at, title: row.title, exact, spread: false, picks: row.picks });
		}
		// Terms spread over different parts of one conversation still find it, ranked below every other match: needed only
		// when those do not fill the page.
		if (terms.length > 1 && candidates.size < offset + limit) {
			const perTerm = terms.map((term) => this.#conversationSet(ftsExpression(term), kinds));
			const [first, ...others] = perTerm;
			for (const conversation of first!) {
				if (candidates.has(conversation) || !others.every((set) => set.has(conversation))) continue;
				const at = this.#conversations.get(conversation)?.updated ?? 0;
				candidates.set(conversation, { conversation, matches: 0, best: 0, at, title: false, exact: false, spread: true, picks: [] });
			}
		}
		const skip = excluded.length === 0 ? new Set<number>() : this.#conversationSet(excluded.map((term) => ftsExpression(term, true)).join(" OR "), kinds);

		// A fork's match in what it shares with its origin goes to whichever of them was active last.
		const ranked: { candidate: Candidate; conv: ConvRow; score: number }[] = [];
		const merged = new Map<number, { candidate: Candidate; conv: ConvRow; score: number }>();
		for (const candidate of candidates.values()) {
			if (skip.has(candidate.conversation) || options.exclude?.has(candidate.conversation) === true) continue;
			let conv = this.#conversations.get(candidate.conversation);
			if (conv === undefined) continue;
			const newest = this.#newestFork(conv, candidate.picks[0], options.exclude);
			if (newest !== conv) {
				conv = newest;
			}
			const existing = merged.get(conv.id);
			if (existing !== undefined) {
				// The fork's own match and the shared one: one result, the better tier, all the matches.
				if (tier(candidate) > tier(existing.candidate)) existing.candidate = { ...candidate, conversation: conv.id, picks: [...candidate.picks, ...existing.candidate.picks] };
				else {
					existing.candidate.picks.push(...candidate.picks);
					// Of the same tier, the stronger part ranks it.
					if (tier(candidate) === tier(existing.candidate) && strength(candidate.best, candidate.at, now) > strength(existing.candidate.best, existing.candidate.at, now)) {
						existing.candidate.best = candidate.best;
						existing.candidate.at = candidate.at;
					}
				}
				existing.candidate.matches += candidate.matches;
				continue;
			}
			const item = { candidate, conv, score: 0 };
			merged.set(conv.id, item);
			ranked.push(item);
		}
		for (const item of ranked) item.score = rank(item.conv, item.candidate, now);
		ranked.sort((a, b) => tier(b.candidate) - tier(a.candidate) || b.score - a.score || b.conv.updated - a.conv.updated);

		const page = ranked.slice(offset, offset + limit);
		const want = Math.max(1, options.hits ?? 1);
		const context = options.context ?? 80;
		const exactTerms = terms.map((term) => ({ ...term, prefix: false, variants: [] }));
		const results: SearchResult[] = [];
		const partRow = this.#statement("SELECT entry, idx, time FROM part WHERE rowid = ?");
		for (const item of page) {
			let picks = [...new Set(item.candidate.picks)];
			if (item.candidate.spread) picks = this.#spreadPicks(item.candidate.conversation, terms, kinds);
			picks.sort((x, y) => PRIORITY[kindOf(x)]! - PRIORITY[kindOf(y)]! || y - x);
			const hits: SearchHit[] = [];
			for (const rowid of picks) {
				if (hits.length >= want) break;
				const kind = KIND_NAMES[kindOf(rowid)]!;
				const source = conversationOf(rowid);
				let text: string | undefined;
				let entryId: number | undefined;
				let time = item.conv.updated;
				if (kind === "title") {
					text = await load(source, 0, -1, Kind.title);
				} else {
					const part = partRow.get(rowid) as { entry: number; idx: number; time: number } | undefined;
					if (part === undefined) continue;
					entryId = part.entry;
					time = part.time;
					text = await load(source, part.entry, part.idx, kindOf(rowid));
				}
				if (text === undefined) continue;
				const ranges = highlight(text, item.candidate.exact ? exactTerms : terms);
				const cut = excerpt(text, ranges, context);
				hits.push({
					kind,
					...(entryId === undefined ? {} : { entryId }),
					time,
					text: cut.text,
					before: cut.before,
					after: cut.after,
					ranges: cut.ranges.map((range: Range) => [range.start, range.end]),
				});
			}
			if (hits.length === 0) continue;
			results.push({ conversationId: item.conv.id, score: item.score, matches: item.candidate.matches, spread: item.candidate.spread, hits });
		}
		return { results, total: ranked.length, terms: compiled, ms: performance.now() - started };
	}

	/**
	 * One conversation's matching entries, newest first, as a chat's own search steps through them: its parts and the
	 * ones it shares with the conversations it was forked from.
	 */
	searchConversation(conversationId: number, input: string, options: { kinds?: KindName[]; limit?: number; typing?: boolean } = {}): {
		hits: { entryId: number; kind: KindName; time: number }[];
		terms: SearchResponse["terms"];
	} {
		const query = parseQuery(input);
		const vocabulary = this.#vocabulary();
		const typing = options.typing === true && !/\s$/.test(input);
		const terms = query.terms.flatMap((term, index) => compile(vocabulary, term, { fuzzy: true, typing: typing && index === query.terms.length - 1 }) ?? []);
		const compiled = terms.map((term) => ({ tokens: term.tokens, prefix: term.prefix, variants: term.variants }));
		if (terms.length === 0) return { hits: [], terms: compiled };
		const kinds = (options.kinds ?? ["user", "assistant", "reasoning"]).map((kind) => Kind[kind]).filter((kind) => kind !== Kind.title);
		const limit = options.limit ?? 1000;
		const expression = terms.map((term) => ftsExpression(term)).join(" AND ");
		const hits: { entryId: number; kind: KindName; time: number }[] = [];
		const seen = new Set<number>();
		// The conversation, then each origin up to where it was forked.
		let conv = this.#conversations.get(conversationId);
		let upTo = Number.POSITIVE_INFINITY;
		while (conv !== undefined && hits.length < limit) {
			const [low, high] = range(conv.id);
			const rows = this.#statement(
				`SELECT f.rowid AS rowid, p.entry AS entry, p.time AS time FROM fts f JOIN part p ON p.rowid = f.rowid
				 WHERE fts MATCH ? AND f.rowid BETWEEN ? AND ? AND (f.rowid & 7) IN (${kinds.join(",")}) ORDER BY f.rowid DESC LIMIT ?`,
			).all(expression, low, high, limit) as { rowid: number; entry: number; time: number }[];
			for (const row of rows) {
				if (row.entry > upTo || seen.has(row.entry)) continue;
				seen.add(row.entry);
				hits.push({ entryId: row.entry, kind: KIND_NAMES[kindOf(row.rowid)]!, time: row.time });
			}
			if (conv.parent === null || conv.parent_at === null) break;
			upTo = Math.min(upTo, conv.parent_at);
			conv = this.#conversations.get(conv.parent);
		}
		hits.sort((a, b) => b.entryId - a.entryId);
		return { hits: hits.slice(0, limit), terms: compiled };
	}

	/**
	 * Every matching part, not one per conversation: history_search's (docs/history.md). `exact`: no prefixes or typos,
	 * and each term found as written in the part's text (`literal`); smart case, as ripgrep's: a query with a capital
	 * matches case. Without terms, the scope's parts newest first. Ranked by tier (every word exactly, then with
	 * prefixes or typos), then the part's bm25 times its recency; a title counts 1.5 times, an archived chat half.
	 */
	async hits(input: string, load: TextLoader, options: HitOptions): Promise<HitResponse> {
		const started = performance.now();
		const now = options.now ?? Date.now();
		const query = parseQuery(input);
		const caseSensitive = /\p{Lu}/u.test(query.terms.map((term) => term.raw).join(" "));
		const vocabulary = this.#vocabulary();
		// A term with a capital is matched as written, case and all: no prefixes or typos for it.
		const terms = query.terms.flatMap((term) => compile(vocabulary, term, { fuzzy: !options.exact && !/\p{Lu}/u.test(term.raw) }) ?? []);
		const excluded = query.excluded.flatMap((term) => compile(vocabulary, term, { fuzzy: false }) ?? []);
		// Kinds the index does not have find nothing.
		const kinds = (options.kinds ?? KIND_NAMES).flatMap((kind) => (Object.hasOwn(Kind, kind) ? [Kind[kind]] : []));
		if (kinds.length === 0) return { hits: [], total: 0, complete: true, ms: 0 };
		const limit = options.limit ?? 20;
		const offset = options.offset ?? 0;
		const exclude = options.exclude ?? new Set<number>();
		const scope = scopeSql(options.scope);
		const kindFilter = ` AND (f.rowid & 7) IN (${kinds.join(",")})`;
		const sort = options.sort ?? (query.terms.length === 0 ? "newest" : "relevance");
		const cap = options.cap ?? MAX_MATCHES;
		const capSql = Number.isFinite(cap) ? ` LIMIT ${Math.trunc(cap)}` : "";
		type Row = { rowid: number; b: number; entry: number | null; idx: number | null; time: number | null };
		let rows: Row[];
		if (terms.length === 0) {
			if (query.terms.length > 0) return { hits: [], total: 0, complete: true, ms: performance.now() - started };
			// No query: the parts newest first, and with them the chats by their titles, each at its last activity (the
			// newest entry it has, as the chat list orders them): a title is no part of an entry and has no time of its own.
			const partKinds = kinds.filter((kind) => kind !== Kind.title);
			const order = sort === "oldest" ? "ASC" : "DESC";
			rows =
				partKinds.length === 0
					? []
					: (this.db
							.prepare(
								`SELECT p.rowid AS rowid, 0 AS b, p.entry AS entry, p.idx AS idx, p.time AS time FROM part p
								 WHERE 1${scope.replaceAll("f.rowid", "p.rowid")} AND (p.rowid & 7) IN (${partKinds.join(",")}) ORDER BY p.time ${order}${capSql}`,
							)
							.all() as Row[]);
			if (kinds.includes(Kind.title)) {
				const within = options.scope === undefined ? undefined : new Set(options.scope.map((each) => each.conversationId));
				const titles: Row[] = [];
				for (const conv of this.#conversations.values()) {
					if (conv.title === null || conv.title.trim() === "" || (within !== undefined && !within.has(conv.id))) continue;
					titles.push({ rowid: conv.id * CONV_SHIFT + Kind.title, b: 0, entry: null, idx: null, time: conv.updated });
				}
				rows = [...rows, ...titles].sort((a, b) => (order === "ASC" ? a.time! - b.time! : b.time! - a.time!));
				if (Number.isFinite(cap)) rows = rows.slice(0, cap);
			}
		} else {
			let expression = terms.map((term) => ftsExpression(term)).join(" AND ");
			if (excluded.length > 0) expression = `(${expression}) NOT (${excluded.map((term) => ftsExpression(term, true)).join(" OR ")})`;
			rows = this.db
				.prepare(
					`SELECT f.rowid AS rowid, ${sort === "relevance" ? "bm25(fts)" : "0"} AS b, p.entry AS entry, p.idx AS idx, p.time AS time FROM fts f LEFT JOIN part p ON p.rowid = f.rowid
					 WHERE fts MATCH ?${scope}${kindFilter} ORDER BY f.rowid DESC${capSql}`,
				)
				.all(expression) as Row[];
		}
		const complete = rows.length < cap;
		const fuzzy = terms.some((term) => term.prefix || term.variants.length > 0);
		const exactRows = fuzzy && sort === "relevance" ? new Set(this.#rowids(terms.map((term) => ftsExpression(term, true)).join(" AND "), scope, kindFilter, capSql)) : undefined;
		// The literal check: a term of lower-case letters and digits found as a token is in the text as written; any other
		// (a capital, punctuation, a phrase's spacing, CJK) is looked for in the text.
		const literal = terms.filter((term) => options.exact || /\p{Lu}/u.test(term.raw)).filter((term) => caseSensitive || !/^[a-z0-9]+$/.test(term.raw));
		const texts = new Map<number, string | undefined>();
		const textOf = async (row: Row): Promise<string | undefined> => {
			if (texts.has(row.rowid)) return texts.get(row.rowid);
			const conversation = conversationOf(row.rowid);
			const text = kindOf(row.rowid) === Kind.title ? await load(conversation, 0, -1, Kind.title) : row.entry === null ? undefined : await load(conversation, row.entry, row.idx ?? 0, kindOf(row.rowid));
			texts.set(row.rowid, text);
			return text;
		};
		const kept: { row: Row; tier: number; score: number; time: number }[] = [];
		for (const row of rows) {
			const conversation = conversationOf(row.rowid);
			if (exclude.has(conversation)) continue;
			if (options.skip !== undefined && conversation === options.skip.conversationId && row.entry === options.skip.entryId) continue;
			if (literal.length > 0) {
				const text = await textOf(row);
				if (text === undefined || !literal.every((term) => contains(text, term.raw, caseSensitive))) continue;
			}
			const conv = this.#conversations.get(conversation);
			const time = row.time ?? conv?.updated ?? 0;
			const kind = kindOf(row.rowid);
			const weight = (kind === Kind.title ? 1.5 : kind >= 4 ? 0.5 : 1) * (conv?.archived === 1 ? 0.5 : 1);
			const age = Math.max(0, now - time);
			const score = Math.max(-row.b, 0.5) * weight * (1 + 1.5 * 2 ** (-age / (14 * DAY)));
			kept.push({ row, tier: exactRows === undefined || exactRows.has(row.rowid) ? 2 : 1, score, time });
		}
		if (sort === "relevance") kept.sort((a, b) => b.tier - a.tier || b.score - a.score || b.time - a.time);
		else if (terms.length > 0) kept.sort((a, b) => (sort === "oldest" ? a.time - b.time : b.time - a.time));
		const page = limit < 0 ? kept.slice(offset) : kept.slice(offset, offset + limit);
		const context = options.context ?? 150;
		const hits: PartHit[] = [];
		for (const item of page) {
			if (options.excerpts === false) {
				hits.push({
					conversationId: conversationOf(item.row.rowid),
					...(item.row.entry === null ? {} : { entryId: item.row.entry, idx: item.row.idx ?? 0 }),
					kind: KIND_NAMES[kindOf(item.row.rowid)]!,
					time: item.time,
					text: "",
					before: false,
					after: false,
					ranges: [],
				});
				continue;
			}
			const text = await textOf(item.row);
			if (text === undefined) continue;
			const ranges = literal.length > 0 || options.exact ? literalRanges(text, terms, caseSensitive) : highlight(text, terms);
			const cut = excerpt(text, ranges.length > 0 ? ranges : highlight(text, terms), context);
			const kind = KIND_NAMES[kindOf(item.row.rowid)]!;
			hits.push({
				conversationId: conversationOf(item.row.rowid),
				...(item.row.entry === null ? {} : { entryId: item.row.entry, idx: item.row.idx ?? 0 }),
				kind,
				time: item.time,
				text: cut.text,
				before: cut.before,
				after: cut.after,
				ranges: cut.ranges.map((range: Range) => [range.start, range.end]),
			});
		}
		return { hits, total: kept.length, complete, ms: performance.now() - started };
	}

	#rowids(expression: string, scope: string, kindFilter: string, capSql: string): number[] {
		return (
			this.db.prepare(`SELECT f.rowid AS rowid FROM fts f LEFT JOIN part p ON p.rowid = f.rowid WHERE fts MATCH ?${scope}${kindFilter} ORDER BY f.rowid DESC${capSql}`).all(expression) as {
				rowid: number;
			}[]
		).map((row) => row.rowid);
	}

	/** The most recently active fork of `conv` that still shares the entry of `rowid`, or `conv`. */
	#newestFork(conv: ConvRow, rowid: number | undefined, exclude?: ReadonlySet<number>): ConvRow {
		if (rowid === undefined || kindOf(rowid) === Kind.title || !this.#forked.has(conv.id)) return conv;
		const entry = (this.#statement("SELECT entry FROM part WHERE rowid = ?").get(rowid) as { entry: number } | undefined)?.entry;
		if (entry === undefined) return conv;
		let best = conv;
		const children = this.#statement("SELECT id FROM conv WHERE parent = ? AND parent_at >= ?");
		const visit = (id: number, depth: number): void => {
			if (depth > 8) return;
			for (const { id: child } of children.all(id, entry) as { id: number }[]) {
				const row = this.#conversations.get(child);
				if (row === undefined) continue;
				if (row.updated > best.updated && exclude?.has(child) !== true) best = row;
				visit(child, depth + 1);
			}
		};
		visit(conv.id, 0);
		return best;
	}

	/**
	 * Matching conversations with their number of matching parts; the part that ranks each, the one whose bm25 times
	 * its recency is highest, when there are few enough matches to afford bm25, else the newest; and parts to show: the
	 * newest prompt or answer or title, the one that ranks it, the newest reasoning. One pass collects them, so showing
	 * hits never runs the match again. `at`: when the ranking part was written, none for a title.
	 */
	#grouped(expression: string, kinds: number[] | undefined, now: number): { s: number; n: number; best: number; at: number | undefined; title: boolean; picks: number[] }[] {
		const filter = kinds === undefined ? "" : ` AND (rowid & 7) IN (${kinds.join(",")})`;
		// Bit operations, cheaper than division and modulo, as each aggregate costs per matching row.
		const counted = this.#statement(
			`SELECT rowid >> ${CONV_BITS} AS s, count(*) AS n,
				max(CASE WHEN (rowid & 7) != 2 THEN rowid END) AS said,
				max(CASE WHEN (rowid & 7) = 2 THEN rowid END) AS thought,
				max((rowid & 7) = 3) AS title
			 FROM (SELECT rowid FROM fts WHERE fts MATCH ?${filter} ORDER BY rowid DESC LIMIT ${MAX_MATCHES}) GROUP BY s`,
		).all(expression) as { s: number; n: number; said: number | null; thought: number | null; title: number }[];
		const total = counted.reduce((sum, row) => sum + row.n, 0);
		const time = this.#statement("SELECT time FROM part WHERE rowid = ?");
		const scored = new Map<number, { best: number; at: number | undefined; top: number; strength: number }>();
		if (total <= HEAVY) {
			const rows = this.#statement(
				`WITH m AS MATERIALIZED (SELECT rowid AS id, bm25(fts) AS b FROM fts WHERE fts MATCH ?${filter})
				 SELECT m.id AS id, m.b AS b, p.time AS time FROM m LEFT JOIN part p ON p.rowid = m.id`,
			).all(expression) as { id: number; b: number; time: number | null }[];
			for (const row of rows) {
				const s = Math.floor(row.id / CONV_SHIFT);
				const at = row.time ?? undefined;
				const value = strength(row.b, at ?? this.#conversations.get(s)?.updated ?? 0, now);
				const kept = scored.get(s);
				if (kept === undefined || value > kept.strength) scored.set(s, { best: row.b, at, top: row.id, strength: value });
			}
		}
		return counted.map((row) => {
			const ranking = scored.get(row.s);
			if (ranking !== undefined) {
				const picks = [row.said, ranking.top, row.thought].filter((rowid): rowid is number => typeof rowid === "number");
				return { s: row.s, n: row.n, best: ranking.best, at: ranking.at, title: row.title === 1, picks: [...new Set(picks)] };
			}
			// Too many matches for bm25: the newest part ranks it.
			const newest = Math.max(row.said ?? 0, row.thought ?? 0);
			const at = (time.get(newest) as { time: number } | undefined)?.time;
			const picks = [row.said, row.thought].filter((rowid): rowid is number => typeof rowid === "number");
			return { s: row.s, n: row.n, best: 0, at, title: row.title === 1, picks };
		});
	}

	#conversationSet(expression: string, kinds: number[] | undefined): Set<number> {
		const filter = kinds === undefined ? "" : ` AND (rowid & 7) IN (${kinds.join(",")})`;
		return new Set(
			(
				this.#statement(
					`SELECT DISTINCT rowid >> ${CONV_BITS} AS s FROM (SELECT rowid FROM fts WHERE fts MATCH ?${filter} ORDER BY rowid DESC LIMIT ${MAX_MATCHES})`,
				).all(expression) as { s: number }[]
			).map(
				(row) => row.s,
			),
		);
	}

	/** For a conversation whose terms match only in different parts: the newest parts with any of them. */
	#spreadPicks(conversation: number, terms: Compiled[], kinds: number[] | undefined): number[] {
		const [low, high] = range(conversation);
		const filter = kinds === undefined ? "" : ` AND (rowid & 7) IN (${kinds.join(",")})`;
		return (
			this.#statement(`SELECT rowid FROM fts WHERE fts MATCH ? AND rowid BETWEEN ? AND ?${filter} ORDER BY rowid DESC LIMIT 20`).all(
				terms.map((term) => ftsExpression(term)).join(" OR "),
				low,
				high,
			) as { rowid: number }[]
		).map((row) => row.rowid);
	}
}

function tier(candidate: Candidate): number {
	if (candidate.spread) return 0;
	return candidate.exact ? 2 : 1;
}

/** Recent matches first among similar ones: x2.5 written today, x1.75 two weeks ago, toward x1. */
function recency(at: number, now: number): number {
	return 1 + 1.5 * 2 ** (-Math.max(0, now - at) / (14 * DAY));
}

/** How strongly a part ranks its conversation: its bm25 times its recency. */
function strength(bm25: number, at: number, now: number): number {
	return Math.max(-bm25, 0.5) * recency(at, now);
}

/**
 * Within a tier: the ranking part's bm25 and how many parts match, a title match counting more, times that part's
 * recency (what was said lately, not what is in a chat active lately); an archived chat half.
 */
function rank(conv: ConvRow, candidate: Candidate, now: number): number {
	const relevance = candidate.spread ? 1 : (Math.max(-candidate.best, 0.5) + 0.5 * Math.log2(1 + candidate.matches)) * (candidate.title ? 1.5 : 1);
	return relevance * recency(candidate.at, now) * (conv.archived === 1 ? 0.5 : 1);
}

/** The SQL condition of a scope, on `f.rowid` and the part's entry `p.entry`. */
function scopeSql(scope: Scope | undefined): string {
	if (scope === undefined) return "";
	if (scope.length === 0) return " AND 0";
	const each = scope.map(({ conversationId, upTo }) => {
		const [low, high] = range(Math.trunc(conversationId));
		return `(f.rowid BETWEEN ${low} AND ${high}${upTo === undefined ? "" : ` AND (p.entry IS NULL OR p.entry <= ${Math.trunc(upTo)})`})`;
	});
	return ` AND (${each.join(" OR ")})`;
}

/** Whether `text` has `needle` as written; without `caseSensitive`, in any case. */
function contains(text: string, needle: string, caseSensitive: boolean): boolean {
	return caseSensitive ? text.includes(needle) : text.toLowerCase().includes(needle.toLowerCase());
}

/** Where each term is in `text` as written, in order, without overlaps. */
function literalRanges(text: string, terms: Compiled[], caseSensitive: boolean): Range[] {
	const haystack = caseSensitive ? text : text.toLowerCase();
	const ranges: Range[] = [];
	terms.forEach((term, index) => {
		const needle = caseSensitive ? term.raw : term.raw.toLowerCase();
		if (needle === "") return;
		for (let at = haystack.indexOf(needle); at !== -1 && ranges.length < 1000; at = haystack.indexOf(needle, at + needle.length)) {
			ranges.push({ start: at, end: at + needle.length, term: index, kind: "exact" });
		}
	});
	ranges.sort((a, b) => a.start - b.start || b.end - a.end);
	let covered = -1;
	return ranges.filter((range) => {
		if (range.start < covered) return false;
		covered = range.end;
		return true;
	});
}
