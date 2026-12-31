// The Harness tau serves: storage, models, tools, and tau's own documents.
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { clampThinkingLevel, type ModelThinkingLevel, type MutableModels } from "@earendil-works/pi-ai";
import { Accounts, AccountsService } from "./accounts.ts";
import { DEV_ACCOUNT_PROVIDER, devAccountIdentity, devAccountKeyUsage, devAccountProvider, devAccountUsage } from "./dev-accounts.ts";
import { createModels } from "@earendil-works/pi-ai/models";
import { builtinProviders, getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/all";
import { CatalogStore, catalogProvider, ModelCatalogs, type ModelCatalogOptions } from "./model-catalog.ts";
import {
	AgentDoc,
	createRegistry,
	defineDoc,
	defineExtension,
	Harness,
	type HarnessSettings,
	type ModelRef,
	MemoryStorage,
	type Report,
	type Storage,
	section,
} from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode";
import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import { CacheWarmer, type CacheWarmingMode } from "./cache.ts";
import { timeFirstTokens } from "./timing.ts";
import { type CompactionThreshold, compactionOverrides, DEFAULT_COMPACTION_THRESHOLD, FollowUpCompaction } from "./compaction.ts";
import { CompactionLog } from "./compactions.ts";
import { DEV_MODEL, devProvider } from "./dev-model.ts";
import { loadProviderFiles } from "./external-providers.ts";
import type { KeyFetcher, Usage } from "./plan-usage.ts";
import { Serial } from "./serial.ts";
import { skillsSection } from "./skills.ts";
import { contextFilesExtension } from "./context-files.ts";
import { subagentsOf } from "./extensions/api.ts";
import { Halves } from "./extensions/halves.ts";
import { History, historyExtension } from "./history.ts";
import { CommandFacts, codingTools } from "./commands.ts";
import { Commands, type CommandTimes } from "./bash.ts";
import { isTimeZone, systemTimeZone, timeHook } from "./time.ts";
import { CommandScopes } from "./scopes.ts";
import { FileStore } from "./files.ts";
import { sendFileExtension } from "./send-file.ts";
import { Channels } from "./channels.ts";
import { Timers } from "./timers.ts";
import { MemoryStore } from "./memory/store.ts";
import { MEMORY_EXTENSION, memoryExtension, selectsMemory } from "./memory/extension.ts";
import { Dreamer, type DreamScope } from "./memory/dream.ts";

/** Per-conversation metadata the chat list shows. */
export type MetaState = {
	title?: string;
	createdAt?: number;
	/** The server replaces the title after the first answer (src/titles.ts). */
	autoTitle?: boolean;
	/** The last entry the user has seen; later assistant messages count as unread. */
	read?: number;
	/** Marked unread by hand, as Telegram's "Mark as Unread"; reading the conversation clears it. */
	markedUnread?: boolean;
	/** Out of the main chat list, in Archived Chats. */
	archived?: boolean;
	/**
	 * Out of every chat list and search, on every device, by Hide. Kept, as every conversation is: durable deletes
	 * none.
	 */
	hidden?: boolean;
	/** A channel (src/channels.ts), by name: it runs no model, and the apps show it so. */
	channel?: string;
	/** A channel's members, by conversation ID, in the order they joined: whom the apps offer to @ there. */
	members?: number[];
	/** The members that joined quietly: only a message that names them reaches them. */
	quiet?: number[];
	/** Pinned to the top of its list, as Telegram pins chats: when, so later pins sit higher. */
	pinned?: number;
	/** A fork's: what the history it started with cost, in the conversations it came from. */
	spentBefore?: number;
	/** Timers of this chat that can still fire (src/timers.ts): the chat's menu offers its Timers. */
	timers?: number;
	/**
	 * Fires (their submissions) whose runs said they had nothing to tell (`timer quiet`), newest last: the answer each
	 * settles with neither pushes nor counts as unread.
	 */
	quietInputs?: number[];
	/**
	 * Request IDs withdrawn before any submission had them, newest last: a submit that arrives later with one is
	 * refused, so a message cancelled while its submit was in flight can never be admitted.
	 */
	withdrawn?: string[];
};
export const MetaDoc = defineDoc<MetaState>({
	kind: "tau.meta",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({}),
	checkpointWhen: () => false,
});

/** Identity of this storage; a client whose cache came from another one drops it. */
export const ServerDoc = defineDoc<{ id: string }>({
	kind: "tau.server",
	version: 1,
	scope: "session",
	initial: () => ({ id: "" }),
	checkpointWhen: () => false,
});

/** Conversations created per client request ID, so a retried `conversation.create` returns the first one. */
export const CreatesDoc = defineDoc<{ requests: Record<string, number>; order: string[] }>({
	kind: "tau.creates",
	version: 1,
	scope: "session",
	initial: () => ({ requests: {}, order: [] }),
	checkpointWhen: () => false,
});

/** Settings a client changes for the whole server. */
export const SettingsDoc = defineDoc<{
	defaultModel?: ModelRef;
	defaultThinkingLevel?: ModelThinkingLevel;
	/** When prompt caches are kept warm (src/cache.ts); "idle" until a client changes it. */
	cacheWarming?: CacheWarmingMode;
	/** When compaction starts (src/compaction.ts); 90% of the window, at most 700k tokens, until a client changes it. */
	compaction?: CompactionThreshold;
	/** Where the subagents extension's setting was before it was one. */
	subagentDepth?: number;
	/** The time zone the model reads times in (src/time.ts), an IANA name; the machine's until a client names one. */
	timeZone?: string;
	/**
	 * Memory (docs/memory.md): off until a client turns it on; dreams on the default model until a client names one, over
	 * the chats with memory on until a client widens them to every chat.
	 */
	memory?: { enabled?: boolean; enabledAt?: number; dreamModel?: ModelRef; dreamScope?: DreamScope };
}>({
	kind: "tau.settings",
	version: 1,
	scope: "session",
	initial: () => ({}),
	checkpointWhen: () => false,
});

export type HostOptions = {
	/** SQLite file; omitted: in memory. */
	database?: string;
	/** Default model for new conversations. */
	model?: ModelRef;
	/** Working directory of conversations that set none; default the home directory. */
	cwd?: string;
	/** The logins to model providers (src/accounts.ts); default none, in memory. */
	accounts?: Accounts;
	/** Instead of the global fetch, for the accounts' usage and profile requests: tests. */
	accountsFetch?: typeof fetch;
	/** pi.dev catalog overlay and background refresh; false for offline/test hosts. */
	modelCatalog?: ModelCatalogOptions | false;
	/** Speed of the dev model, for tests. */
	devTokensPerSecond?: number;
	/** A prompt cache lifetime for the dev model, in seconds, with prices to make warming it pay: to try warming. */
	devCacheTtl?: number;
	onReport?: (report: Report) => void;
	/** Global context-file directory (src/context-files.ts); default ~/.agents. */
	contextFilesAgentDir?: string;
	/** Whose `.agents/skills` the prompt lists besides the conversation directory's (src/skills.ts); default home. */
	skillsHome?: string;
	/** Where files are kept (src/files.ts); default beside the database (`tau.db`'s `tau.files`), or a temporary one. */
	files?: string;
	/** The largest file a message or `send_file` may carry; default 1 GB. */
	maxFileBytes?: number;
	/** Each bash command in its own systemd scope, in this slice (src/scopes.ts, docs/command-isolation.md); off when omitted. */
	commandScopes?: { slice?: string; boundTo?: string };
	/** How long a call waits for its command and when reports of it come (src/bash.ts); for tests. */
	commandTimes?: Partial<CommandTimes>;
	/** Provider files from outside tau (`--provider`, src/external-providers.ts), loaded in order. */
	providers?: readonly string[];
	/** Starts the server halves of extensions; default those that come with tau. */
	extensions?: (halves: Halves) => Promise<void>;
	/** The folder of the user's own, which the agent is told of. */
	extensionsDir?: string;
	/** Where a skipped provider file's reason goes; default stderr. */
	log?: (line: string) => void;
	/**
	 * The Harness clock, epoch milliseconds; default `Date.now`. Sleeping tasks (timers, docs/timers.md) store their
	 * deadlines on it, so tests move it instead of waiting, and every open of one database must use the same one.
	 */
	now?: () => number;
};

export type Host = {
	readonly harness: Harness;
	readonly storage: Storage;
	readonly models: MutableModels;
	/** Search misses can refresh the catalog; listing models alone never does. */
	readonly modelCatalogs: ModelCatalogs;
	/** The extensions every conversation's agent is made of (tools, sections, hooks). */
	readonly registry: ReturnType<typeof createRegistry>;
	/** The provider files loaded (`--provider`), and the ones skipped with why. */
	readonly providerFiles: { loaded: { id: string; file: string }[]; skipped: { file: string; reason: string }[] };
	/** The logins to model providers, their logins in progress and usage (docs/accounts.md). */
	readonly accounts: AccountsService;
	readonly serverId: string;
	/** The SQLite file, when not in memory. */
	readonly database?: string;
	/** The model new conversations get: the one set from a client, else `--model`. */
	readonly defaultModel: ModelRef;
	setDefaultModel(model: ModelRef): Promise<void>;
	/** The thinking level new conversations get, fitted to their model; "off" until a client sets one. */
	readonly defaultThinkingLevel: ModelThinkingLevel;
	setDefaultThinkingLevel(level: ModelThinkingLevel): Promise<void>;
	/** Orders the requests that change a conversation, across connections (src/serial.ts). */
	readonly serial: Serial;
	/** Keeps working conversations' prompt caches warm (src/cache.ts). */
	readonly cache: CacheWarmer;
	readonly cacheWarming: CacheWarmingMode;
	setCacheWarming(mode: CacheWarmingMode): Promise<void>;
	/** Compaction as a follow-up to the conversation's cached context (src/compaction.ts). */
	readonly compaction: FollowUpCompaction;
	readonly compactionThreshold: CompactionThreshold;
	/** What became of each compaction, for the app's card (src/compactions.ts). */
	readonly compactions: CompactionLog;
	setCompactionThreshold(threshold: CompactionThreshold): Promise<void>;
	/** The server halves of extensions (docs/extensions-server.md). */
	readonly halves: Halves;
	/** The time zone the model reads times in (src/time.ts): the one Settings name, else the machine's. */
	readonly timeZone: string;
	/** Whether `timeZone` is the machine's, because Settings name none. */
	readonly timeZoneIsSystem: boolean;
	/** Names the time zone; undefined goes back to the machine's. */
	setTimeZone(zone: string | undefined): Promise<void>;
	readonly cwd: string;
	/** The files messages refer to (src/files.ts). */
	readonly files: FileStore;
	/**
	 * Shrinks and converts images for the model (durable's Photon one, in a worker thread): an image the read tool
	 * returns, a photo past the limits.
	 */
	readonly images: ImageProcessor;
	/** history_read and history_search (src/history.ts); search once a server gives it the index. */
	readonly history: History;
	/** Timers (docs/timers.md): what Settings > Timers lists and does. */
	readonly timers: Timers;
	/** Memory (docs/memory.md): the store, the dreams, and the server's switch. */
	readonly memory: {
		readonly store: MemoryStore;
		readonly dreamer: Dreamer;
		readonly enabled: boolean;
		/** The model dreams run on when Settings name one. */
		readonly dreamModel: ModelRef | undefined;
		/** Which chats dreams read. */
		readonly dreamScope: DreamScope;
	};
	/** Turns memory on or off, names the dream model (null: the default model's again), widens or narrows what dreams read. */
	setMemory(change: { enabled?: boolean; dreamModel?: ModelRef | null; dreamScope?: DreamScope }): Promise<void>;
	close(): Promise<void>;
};

const PREAMBLE = `You are tau, a coding agent.
Use the tools to inspect and change files and run commands. You start in the working directory below; the user does not
pick one, so go where the work is (absolute paths, or \`cd\` in a command). In a repository, read its AGENTS.md first,
and look for its own skills in .agents/skills.
Files the user attaches are named at the start of their message, in <attachments>, each at its path: an <image> is also
shown to you, a <file> only named. They are kept with the chat, read-only: use them where they are, and copy one to
change it. send_file sends files to the user.
Words the user quotes from this chat are in <tau:quote>, their reply after each.

Time
- A user message starts with <time>: when it arrived. If the previous user message was 10 minutes or more before it,
  <time> also says how long before.
- A tool result that took 1 s or more ends with its wall time. Bash results add CPU time.`;

const APP_WORDS = `The user writes to you in tau's own app, and you can change it while it runs. When they ask for that, however they put it
(another look, a button, a shortcut, a command, a page, something shown with each answer or in the bar, what their agents cost today,
a tool for you), read {DIR}/README.md and do it there. It also says how to undo it or turn it off. Asked what you changed in the app, or about
something that was added to it (what happened to it, where it went, whether it works), run \`tau ext list\` first: every chat changes the
same app, so it is never just what you did in this one, and what fails is taken back after you are done. Do not look for tau's source code to change it. Most who ask do not write code: tell them in
plain words what they can see now and where, without file names, commands or the word extension.`;

export async function openHost(options: HostOptions = {}): Promise<Host> {
	const context = BACKGROUND_CONTEXT;
	const cwd = options.cwd ?? homedir();
	let defaultModel = options.model ?? DEV_MODEL;

	const accountsFile = options.accounts ?? new Accounts();
	const models = createModels({
		credentials: accountsFile,
		modelsStore: new CatalogStore(options.database === undefined ? undefined : `${options.database.replace(/\.db$/, "")}.models`),
	});
	const catalogOptions = options.modelCatalog || {};
	for (const provider of builtinProviders()) {
		models.setProvider(options.modelCatalog === false ? provider : catalogProvider(provider, getBuiltinModelDataGeneratedAt(), catalogOptions));
	}
	// Providers from outside tau, before the catalogs are restored, so theirs is restored from tau.models/ with the
	// rest; with their own catalogs, not pi.dev's. An id taken (a built-in's, the dev ones', a file's before) is refused.
	const external = await loadProviderFiles(options.providers ?? [], [...models.getProviders().map((provider) => provider.id), DEV_MODEL.provider, DEV_ACCOUNT_PROVIDER], options.log);
	const externalKeyUsage: Record<string, KeyFetcher> = {};
	const providerFiles: Host["providerFiles"] = { loaded: [], skipped: [...external.skipped] };
	for (const each of external.loaded) {
		try {
			models.setProvider(each.provider);
		} catch (error) {
			const reason = (error as Error).message;
			providerFiles.skipped.push({ file: each.file, reason });
			(options.log ?? console.error)(`[tau] provider file ${each.file} skipped: ${reason}`);
			continue;
		}
		providerFiles.loaded.push({ id: each.provider.id, file: each.file });
		const apiKey = each.usage.apiKey;
		if (apiKey !== undefined) externalKeyUsage[each.provider.id] = async (key, fetchImpl, signal) => (await apiKey(key, { fetch: fetchImpl, signal })) as Omit<Usage, "at">;
	}
	const modelCatalogs = new ModelCatalogs(models, catalogOptions);
	await modelCatalogs.restore();
	models.setProvider(devProvider({ tokensPerSecond: options.devTokensPerSecond, cacheTtl: options.devCacheTtl }).provider);
	let cacheWarming: CacheWarmingMode = "idle";
	const cache = new CacheWarmer({ mode: () => cacheWarming });
	// Provider errors that may pass are asked again for a long while, as pi does: an agent left working should not stop
	// for an overloaded provider. With 2 s doubling to a minute, 32 retries wait about half an hour.
	const retry = { maxRetries: 32, baseDelayMs: 2000, maxAgentDelayMs: 60_000 };
	const compaction = new FollowUpCompaction({ retry: () => retry, timeZone: () => timeZone ?? systemTimeZone() });
	let compactionThreshold: CompactionThreshold = DEFAULT_COMPACTION_THRESHOLD;
	let timeZone: string | undefined;

	const files = new FileStore(options.files ?? (options.database === undefined ? undefined : `${options.database.replace(/\.db$/, "")}.files`), {
		...(options.maxFileBytes === undefined ? {} : { maxBytes: options.maxFileBytes }),
	});
	const registry = createRegistry();
	// Without one, the read tool refuses an image past 2000 pixels or 4.5 MB instead of shrinking it, as pi's does.
	const images = await createNodePhotonImages();
	// durable's coding tools, a command's end explained by what the server saw of it (src/commands.ts).
	const scopes = options.commandScopes === undefined ? undefined : await CommandScopes.open(options.commandScopes);
	const commandFacts = new CommandFacts({
		...(options.database === undefined ? {} : { bootFile: `${options.database.replace(/\.db$/, "")}.boot`, database: options.database }),
		...(scopes === undefined ? {} : { scopes }),
	});
	// Each command's files beside the database (src/bash.ts); in memory, a directory of its own, removed on close.
	const commandsDir = options.database === undefined ? mkdtempSync(join(tmpdir(), "tau-commands-")) : `${options.database.replace(/\.db$/, "")}.commands`;
	const commands = new Commands({
		dir: commandsDir,
		facts: commandFacts,
		harness: () => {
			if (opened === undefined) throw new Error("The server is still starting");
			return opened.harness;
		},
		...(options.commandTimes === undefined ? {} : { times: options.commandTimes }),
	});
	registry.install(codingTools(images, commandFacts, commands));
	registry.install(sendFileExtension(files));
	registry.install(Channels);
	// history_read and history_search (docs/history.md), over the Harness once it is open.
	let opened: { harness: Harness; serverId: string; dreamer: Dreamer } | undefined;
	const history = new History(() => {
		if (opened === undefined) throw new Error("The server is still starting");
		return { harness: opened.harness, storage, serverId: opened.serverId, subagents: async (chat, readContext) => (await Promise.all(halves.inside(subagentsOf).map((each) => each(chat, readContext)))).flat(), outOfScope: (caller, readContext) => opened!.dreamer.outOfScope(caller, readContext) };
	});
	registry.install(historyExtension(history));
	registry.install(contextFilesExtension(options.contextFilesAgentDir));
	// Code mode (docs/codemode.md): the model's scripts call the tools, each script in a QuickJS worker of its own, and
	// `models.*`: the catalog (which models a subagent may run on), and classifier and image models for the providers
	// the server has logins or keys for.
	const sandbox = new CodemodeSandbox({ memoryLimitBytes: 256 * 1024 * 1024 });
	registry.install(createCodemodeExtension({ sandbox }));
	const tauExtension = defineExtension({
		name: "tau",
		sections: [
			section("preamble", () => PREAMBLE, { tag: false }),
			section("cwd", (input) => input.env?.cwd),
			section("app", () => options.extensionsDir && APP_WORDS.replaceAll("{DIR}", options.extensionsDir)),
			skillsSection(options.skillsHome),
		],
		hooks: [cache.hook, compaction.hook, timeHook(() => timeZone ?? systemTimeZone())],
	});
	registry.install(tauExtension);
	// Memory (docs/memory.md): selected only by chats created with it, so not in the default selection below.
	const memoryStore = new MemoryStore(options.database === undefined ? undefined : `${options.database.replace(/\.db$/, "")}.memory.db`);
	let memoryEnabled = false;
	let dreamModel: ModelRef | undefined;
	let dreamScope: DreamScope = "memory";
	const memory = memoryExtension({
		store: memoryStore,
		enabled: () => memoryEnabled,
		storage: () => storage,
	});
	registry.install(memory);
	// Timers (docs/timers.md): every top-level chat's; subagents go without (extensions/subagents/subagent.server.ts).
	const clock = options.now ?? Date.now;
	const timers = new Timers({ timeZone: () => timeZone ?? systemTimeZone(), now: clock, storage: () => storage }, () => {
		if (opened === undefined) throw new Error("The server is still starting");
		return opened.harness;
	});
	registry.install(timers.extension);
	const historyTools = registry.snapshot().extension("history")!;

	// A dev server's (the app's tests): a provider to sign in to without a browser, with usage.
	const devAccounts = options.devTokensPerSecond !== undefined;
	if (devAccounts) models.setProvider(devAccountProvider() as never);
	const accounts = new AccountsService({
		accounts: accountsFile,
		models,
		...(devAccounts ? { usage: { [DEV_ACCOUNT_PROVIDER]: devAccountUsage }, identities: { [DEV_ACCOUNT_PROVIDER]: devAccountIdentity } } : {}),
		keyUsage: { ...externalKeyUsage, ...(devAccounts ? { [DEV_ACCOUNT_PROVIDER]: devAccountKeyUsage } : {}) },
		deviceId: () => opened?.serverId ?? "tau",
		...(options.accountsFetch === undefined ? {} : { fetch: options.accountsFetch }),
	});
	// A provider whose catalog comes with the credential (a gateway's own list, asked with the key) is asked again when
	// the account in use for it changes: a key just added shows its models at once, not at the next four-hourly check.
	const inUse = (): Map<string, string | undefined> => new Map(models.getProviders().filter((provider) => provider.refreshModels !== undefined && provider.refreshModelsAuth !== "configured").map((provider) => [provider.id, accountsFile.activeId(provider.id)]));
	let following = inUse();
	const stopCatalogFollowing = accountsFile.onChange(() => {
		const now = inUse();
		const changed = [...now].filter(([id, active]) => active !== undefined && following.get(id) !== active).map(([id]) => id);
		following = now;
		if (changed.length > 0) void modelCatalogs.refreshProviders(changed);
	});

	let storage: Storage;
	if (options.database === undefined) storage = new MemoryStorage();
	else {
		mkdirSync(dirname(options.database), { recursive: true });
		storage = await openNodeSqliteStorage(options.database);
	}

	// The dev model's chats are short: a manual compaction there keeps little verbatim, so it has something to summarize.
	const ownOverrides = { [`${DEV_MODEL.provider}/${DEV_MODEL.modelId}`]: { keepRecentTokens: 200 } };
	// Every extension but memory, which a chat selects when it is created with it.
	const defaultExtensions = () => {
		const all = registry.snapshot().installed().filter((extension) => extension.name !== MEMORY_EXTENSION);
		// Whenever they were started, these have the place they always had: other tools, or in another order, are told to
		// the model of every chat.
		const early = all.filter((extension) => extension.name === "subagent" || extension.name === "subagent-reports");
		return early.length === 0 ? all : all.filter((extension) => !early.includes(extension)).flatMap((extension) => (extension.name === "coding-tools" ? [extension, ...early] : [extension]));
	};
	// Read by the harness at each use; the per-model thresholds are worked out again only when the setting changes.
	let settings: HarnessSettings = {};
	const updateSettings = () => {
		settings = { extensions: defaultExtensions(), toolExecution: "parallel", retry, compaction: { modelOverrides: compactionOverrides(models, compactionThreshold, ownOverrides) } };
	};
	updateSettings();
	// The user's come and go while the server runs (src/extensions).
	registry.subscribe(updateSettings);
	const harness = await Harness.open(
		storage,
		{
			models: cache.wrap(accounts.usage.wrap(timeFirstTokens(models))),
			registry,
			settings: () => settings,
			env: ({ cwd: conversationCwd }) => new NodeExecutionEnv({ cwd: conversationCwd ?? cwd, shellPath: commandFacts.shellPath }),
			...(options.now === undefined ? {} : { now: options.now }),
			conversationCreated: async (tx, conversation) => {
				const meta = await tx.doc(MetaDoc, conversation.id);
				meta.createdAt ??= Date.now();
			},
			onReport: (report) => {
				if (options.onReport !== undefined) options.onReport(report);
				else console.error(`[durable] ${report.kind}:`, report.error);
			},
		},
		context,
	);
	cache.attach(harness, async (id) => (await storage.conversation(id, context))?.owner !== undefined);
	compaction.attach(harness);
	const compactions = new CompactionLog(harness, storage, compaction);
	const serverId = await harness.commit(async (tx) => {
		const doc = await tx.doc(ServerDoc);
		if (doc.id === "") doc.id = randomUUID();
		return doc.id;
	}, context);
	const savedSettings = await harness.snapshot(SettingsDoc, context);
	if (savedSettings?.defaultModel !== undefined) defaultModel = savedSettings.defaultModel;
	let defaultThinkingLevel: ModelThinkingLevel = savedSettings?.defaultThinkingLevel ?? "off";
	if (savedSettings?.cacheWarming !== undefined) cacheWarming = savedSettings.cacheWarming;
	// A zone this runtime no longer knows reads as the machine's.
	if (savedSettings?.timeZone !== undefined && isTimeZone(savedSettings.timeZone)) timeZone = savedSettings.timeZone;
	if (savedSettings?.compaction !== undefined) {
		compactionThreshold = savedSettings.compaction;
		updateSettings();
	}
	memoryEnabled = savedSettings?.memory?.enabled === true;
	dreamModel = savedSettings?.memory?.dreamModel;
	dreamScope = savedSettings?.memory?.dreamScope ?? "memory";
	let memoryEnabledAt = savedSettings?.memory?.enabledAt;
	const dreamer = new Dreamer({
		store: memoryStore,
		harness: () => harness,
		storage: () => storage,
		enabled: () => memoryEnabled,
		enabledSince: () => memoryEnabledAt,
		scope: () => dreamScope,
		hasMemory: async (record, readContext) => selectsMemory(await harness.snapshot(AgentDoc, record.id, readContext)),
		timeZone: () => timeZone ?? systemTimeZone(),
		model: () => {
			const model = dreamModel ?? defaultModel;
			const found = models.getModel(model.provider, model.modelId);
			return { model, thinkingLevel: found === undefined ? defaultThinkingLevel : clampThinkingLevel(found, defaultThinkingLevel) };
		},
		extensions: () => [tauExtension, historyTools, memory],
		init: async (tx, id) => {
			const meta = await tx.doc(MetaDoc, id);
			meta.title = `Dream ${new Date().toISOString().slice(0, 10)}`;
			meta.hidden = true;
		},
	});
	opened = { harness, serverId, dreamer };
	accounts.start();
	if (options.modelCatalog !== false) modelCatalogs.start();
	// Before the chats go on, as a run may need them, or end and be told of by one.
	const halves = new Halves(harness, registry);
	if (savedSettings?.subagentDepth !== undefined) await halves.adopt("subagents", "depth", savedSettings.subagentDepth);
	await (options.extensions ?? ((all) => all.startBuiltIn()))(halves);
	// Continue runs the last process left unfinished.
	harness.resume();
	halves.ready();
	// Commands a previous run left watched: those that ended meanwhile, at once.
	void commands.start().catch((error) => console.error("[tau] commands not watched:", error));
	dreamer.start();

	return {
		harness,
		storage,
		models,
		modelCatalogs,
		registry,
		providerFiles,
		accounts,
		serverId,
		...(options.database === undefined ? {} : { database: options.database }),
		get defaultModel() {
			return defaultModel;
		},
		async setDefaultModel(model) {
			await harness.commit(async (tx) => {
				(await tx.doc(SettingsDoc)).defaultModel = model;
			}, context);
			defaultModel = model;
		},
		get defaultThinkingLevel() {
			return defaultThinkingLevel;
		},
		async setDefaultThinkingLevel(level) {
			await harness.commit(async (tx) => {
				(await tx.doc(SettingsDoc)).defaultThinkingLevel = level;
			}, context);
			defaultThinkingLevel = level;
		},
		serial: new Serial(),
		cache,
		get cacheWarming() {
			return cacheWarming;
		},
		async setCacheWarming(mode) {
			await harness.commit(async (tx) => {
				(await tx.doc(SettingsDoc)).cacheWarming = mode;
			}, context);
			cacheWarming = mode;
			cache.modeChanged();
		},
		compaction,
		compactions,
		get compactionThreshold() {
			return compactionThreshold;
		},
		halves,
		get timeZone() {
			return timeZone ?? systemTimeZone();
		},
		get timeZoneIsSystem() {
			return timeZone === undefined;
		},
		async setTimeZone(zone) {
			if (zone !== undefined && !isTimeZone(zone)) throw new Error(`Unknown time zone ${zone}`);
			await harness.commit(async (tx) => {
				const settings = await tx.doc(SettingsDoc);
				if (zone === undefined) delete settings.timeZone;
				else settings.timeZone = zone;
			}, context);
			timeZone = zone;
			// Wall-clock timers fire by the new zone's clock.
			await timers.zoneChanged();
		},
		async setCompactionThreshold(threshold) {
			await harness.commit(async (tx) => {
				(await tx.doc(SettingsDoc)).compaction = { ...threshold };
			}, context);
			compactionThreshold = threshold;
			updateSettings();
		},
		cwd,
		files,
		images,
		history,
		timers,
		memory: {
			store: memoryStore,
			dreamer,
			get enabled() {
				return memoryEnabled;
			},
			get dreamModel() {
				return dreamModel;
			},
			get dreamScope() {
				return dreamScope;
			},
		},
		async setMemory(change) {
			const turnedOn = change.enabled === true && !memoryEnabled;
			if (change.dreamScope !== undefined && change.dreamScope !== "memory" && change.dreamScope !== "all") throw new Error(`Unknown dream scope ${change.dreamScope}`);
			await harness.commit(async (tx) => {
				const settings = await tx.doc(SettingsDoc);
				const next = { ...settings.memory };
				if (change.enabled !== undefined) next.enabled = change.enabled;
				if (turnedOn) next.enabledAt = Date.now();
				if (change.dreamModel === null) delete next.dreamModel;
				else if (change.dreamModel !== undefined) next.dreamModel = change.dreamModel;
				if (change.dreamScope !== undefined) next.dreamScope = change.dreamScope;
				settings.memory = next;
			}, context);
			if (change.enabled !== undefined) memoryEnabled = change.enabled;
			if (turnedOn) memoryEnabledAt = (await harness.snapshot(SettingsDoc, context))?.memory?.enabledAt;
			if (change.dreamModel === null) dreamModel = undefined;
			else if (change.dreamModel !== undefined) dreamModel = change.dreamModel;
			if (change.dreamScope !== undefined) dreamScope = change.dreamScope;
			if (turnedOn) dreamer.plan();
		},
		close: async () => {
			dreamer.close();
			stopCatalogFollowing();
			await modelCatalogs.close();
			accounts.close();
			cache.close();
			compactions.close();
			halves.close();
			await harness.close(context);
			await sandbox.close();
			files.close();
			scopes?.close();
			commandFacts.close();
			commands.close();
			memoryStore.close();
			if (options.database === undefined) rmSync(commandsDir, { recursive: true, force: true });
		},
	};
}
