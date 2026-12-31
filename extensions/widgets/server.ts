import { BACKGROUND_CONTEXT, type ConversationId } from "tau/durable";
import { arr, extension, int, lit, map, obj, opt, str, tool, tools, union, unknown } from "tau/server";
import { change, type Made, report, send, source, type State, state, type Widget, widgets } from "./contract.ts";
import { GUIDE } from "./guide.server.ts";
import { merge } from "./merge.server.ts";

/** In characters. */
const PAGE = 1_000_000;
const STATE = 500_000;
const VALUE = 60_000;
/** Older versions are let go. */
const VERSIONS = 30;
const ERRORS = 20;

interface Live {
	value: State;
	revision: number;
	/** Of the newest version. */
	errors: string[];
}
const NEW: Live = { value: {}, revision: 0, errors: [] };

export default extension((tau) => {
	const all = tau.keep<Widget[]>("all", []);
	const last = tau.keep("last", 0);
	const live = (id: string) => tau.keep<Live>(`live.${id}`, NEW);
	const page = (id: string, version: number) => tau.keep(`page.${id}.${version}`, "");
	const find = (id: string | undefined): Widget => {
		const it = all().find((x) => x.id === id);
		if (it === undefined) throw new Error(id === undefined ? "Which widget? Give its id" : `There is no widget ${id}`);
		return it;
	};
	const read = (id: string, version: number) => {
		const html = page(id, version)();
		if (html === "") throw new Error(`Widget ${id} has no version ${version} any more`);
		return html;
	};

	/** The page first: what is listed is there. */
	async function write(id: string, version: number, html: string) {
		if (html.trim() === "") throw new Error("html is empty");
		if (html.length > PAGE) throw new Error(`A widget is at most ${PAGE} characters`);
		await page(id, version).change(() => html);
		await live(id).change((now) => void (now.errors = []));
		if (version > VERSIONS) await page(id, version - VERSIONS).change(() => "");
	}
	/** `html` makes it from the newest version, once that is there. */
	const next = (id: string, html: (now: Widget) => string, name?: string) =>
		alone(id, async () => {
			const now = find(id);
			const version = now.versions.length + 1;
			await write(id, version, html(now));
			await all.change((now) => {
				const it = now.find((x) => x.id === id);
				if (it === undefined) return;
				it.versions.push(Date.now());
				if (name !== undefined) it.name = name;
			});
			return version;
		});
	/** One after another for each widget, as a version is several commits. */
	const queues = new Map<string, Promise<unknown>>();
	function alone<T>(id: string, f: () => Promise<T>): Promise<T> {
		const mine = (queues.get(id) ?? Promise.resolve()).catch(() => {}).then(f);
		queues.set(id, mine);
		return mine;
	}
	async function patched(id: string, patch: State): Promise<number> {
		find(id);
		let revision = 0;
		await live(id).change((now) => {
			merge(now.value, patch);
			if (JSON.stringify(now.value).length > STATE) throw new Error(`The state of a widget is at most ${STATE} characters`);
			revision = now.revision += 1;
		});
		return revision;
	}

	tau.provide(widgets, () => all());
	tau.provide(state, (id) => {
		if (!all().some((x) => x.id === id)) return undefined;
		const { value, revision } = live(id)();
		return { value, revision };
	});
	tau.handle(source, ({ id, version }) => read(id, version));
	tau.handle(change, ({ id, patch }) => patched(id, patch));
	tau.handle(send, async ({ id, version, value, once }) => {
		const { name, chat } = find(id);
		const words = typeof value === "string" ? value : JSON.stringify(value);
		if (words.length > VALUE) throw new Error(`A widget sends at most ${VALUE} characters`);
		const conversation = await tau.harness.conversation(chat as ConversationId, BACKGROUND_CONTEXT);
		if (conversation === undefined) throw new Error("The chat of this widget is gone");
		await conversation.submit({ type: "input", content: `From “${name}” (widget ${id}, version ${version}): ${words}`, whenBusy: "steer", requestId: `widget:${id}:${once}` }, BACKGROUND_CONTEXT);
	});
	tau.handle(report, async ({ id, version, error }) => {
		if (find(id).versions.length !== version) return;
		const text = error.slice(0, 1000);
		const { errors } = live(id)();
		if (errors.length < ERRORS && !errors.includes(text)) await live(id).change((now) => void now.errors.push(text));
	});

	tau.add(
		tools,
		tool({
			name: "widget",
			about:
				"Makes a small web page for the user: a checklist, form, chart, calculator or other tool. It is a card in the chat, and opens beside it when they press that. Its state is kept, shared with their devices, and yours to read and change. Use it when something to look at or to use serves better than words, not for text. Read guide once in a chat before the first write. " +
				"Actions: guide; write (html, and name for a new widget, or id for the next version of one); edit (id, edits: each old text occurs exactly once); read (id, version?: the HTML); read_state (id: its state, and errors the page hit); change_state (id, patch: a JSON Merge Patch, null deletes a key); list; remove (id).",
			takes: obj({
				action: union([lit("guide"), lit("write"), lit("edit"), lit("read"), lit("read_state"), lit("change_state"), lit("list"), lit("remove")]),
				id: opt(str()),
				name: opt(str({ maxLength: 80 })),
				html: opt(str()),
				edits: opt(arr(obj({ old: str(), new: str() }))),
				version: opt(int()),
				patch: opt(map(unknown())),
			}),
			run: async ({ action, id, name, html, edits, version, patch }, api, context) => {
				const made = async (widget: string, at: number) => {
					await api.details({ widget, version: at } satisfies Made, context);
					return `Widget ${widget}, version ${at}. The user has a card for it in this chat, which opens it.`;
				};
				switch (action) {
					case "guide":
						return GUIDE;
					case "write": {
						if (html === undefined) throw new Error("write needs html");
						if (id !== undefined) return made(id, await next(id, () => html, name));
						if (name === undefined) throw new Error("A new widget needs a name");
						let fresh = "";
						await last.change((n) => ((fresh = String(n + 1)), n + 1));
						await write(fresh, 1, html);
						await all.change((now) => void now.push({ id: fresh, name, chat: Number(api.conversationId), versions: [Date.now()] }));
						return made(fresh, 1);
					}
					case "edit": {
						const it = find(id);
						if (!edits?.length) throw new Error("edit needs edits");
						const edited = (now: Widget) => {
							let text = read(now.id, now.versions.length);
							for (const { old, new: to } of edits) {
								const times = old === "" ? 0 : text.split(old).length - 1;
								if (times !== 1) throw new Error(`Nothing was changed. This occurs ${times} times, not once: ${old.slice(0, 200)}`);
								text = text.replace(old, () => to);
							}
							return text;
						};
						return made(it.id, await next(it.id, edited));
					}
					case "read": {
						const it = find(id);
						return read(it.id, version ?? it.versions.length);
					}
					case "read_state": {
						const { value, revision, errors } = live(find(id).id)();
						return JSON.stringify({ state: value, revision, errors });
					}
					case "change_state":
						if (patch === undefined) throw new Error("change_state needs patch");
						return `Done, revision ${await patched(find(id).id, patch as State)}`;
					case "list":
						return all().map((x) => `${x.id}: ${x.name}, version ${x.versions.length}${x.chat === Number(api.conversationId) ? ", of this chat" : ""}`).join("\n") || "There are none";
					case "remove": {
						const it = find(id);
						await alone(it.id, async () => {
							const { versions } = find(it.id);
							await all.change((now) => now.filter((x) => x.id !== it.id));
							await live(it.id).change(() => NEW);
							for (let v = Math.max(1, versions.length - VERSIONS); v <= versions.length; v++) await page(it.id, v).change(() => "");
						});
						return `Removed ${it.name}`;
					}
				}
			},
		}),
	);
});
