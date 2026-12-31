// The editor of a message, with quotes as blocks (src/quotes.ts).

import { signal, Storage, untracked } from "nsh";
import { baseKeymap, command, createRichEditor, deleteRange, first, history, insertContentAt, insertMention, keymap, redo, RichEditor, RichEditorPlugin, type RichEditorRef, type RichEditorSession, setSuggestionOpen, setTextSelection, suggestion, undo, withMention } from "nsh/base";
import { isObject, say, stored } from "tau";
import { CHAT } from "tau/look";
import { MOD_KEY } from "tau/ui";
import { stop } from "./actions";
import { type FileRef, forget, hold, isThere, release } from "./file";
import { infoOf, onRestore } from "./home";
import { runningTurn, transcriptOf } from "./live";
import { fromDoc, type Node, quoteBlock, quotedWords, toDoc } from "./quotes";

const MAC = MOD_KEY === "Meta";
/** Longer pasted text becomes a file. */
const LONG = 12_000;
/** Up to this many words are quoted within the line. */
const INLINE = 40;

const SCHEMA = {
  nodes: [
    ["doc", { content: "block+" }],
    ["paragraph", { content: "inline*", group: "block" }],
    ["quote", { content: "paragraph+", group: "block", defining: true, selectable: false }],
    ["text", { group: "inline" }],
  ] as [string, Record<string, unknown>][],
  marks: { quoted: { inclusive: false } },
};

/** The space a node takes in ProseMirror's positions. */
const sizeOf = (n: Node): number => (n.text !== undefined ? n.text.length : n.type === "mention" ? 1 : 2 + (n.content ?? []).reduce((a, c) => a + sizeOf(c), 0));

/** Each returns whether it used the key. */
export interface Keys {
  send?: () => void;
  followUp?: () => void;
  escape?: () => boolean;
  up?: () => boolean;
  down?: () => boolean;
}

/** A message being written. It outlives the fields that show it. */
export class Draft {
  readonly editor: RichEditorSession;
  readonly empty = signal(true);
  readonly words = signal("");
  readonly files = signal<FileRef[]>([]);
  keys: Keys = {};
  /** A draft can show in two fields. The last one to bind gets the keys. */
  private bound: Keys[] = [];
  bind(keys: Keys) {
    this.bound = [...this.bound, keys];
    this.keys = keys;
    return () => {
      this.bound = this.bound.filter((k) => k !== keys);
      if (this.keys === keys) this.keys = this.bound.at(-1) ?? {};
    };
  }
  changed: () => void = () => {};
  /** If set, long pasted text is passed here. */
  long: ((text: string) => void) | undefined;
  /** The text typed after `@`, in a channel. */
  readonly naming = signal<{ query: string; from: number; to: number } | null>(null);
  /** Set while the list of names is open, which then takes the arrows and Return. */
  names: { step: (d: 1 | -1) => void; pick: () => void } | null = null;

  constructor(text = "", names = false) {
    const send = new RichEditorPlugin("send").captureKeys(["Enter", "Alt-Enter", "Escape", "ArrowUp", "ArrowDown"], (key) => {
      switch (key) {
        case "Enter":
          this.keys.send?.();
          return true;
        case "Alt-Enter":
          (this.keys.followUp ?? this.keys.send)?.();
          return true;
        case "Escape":
          return this.keys.escape?.() ?? false;
        case "ArrowUp":
          return this.keys.up?.() ?? false;
        default:
          return this.keys.down?.() ?? false;
      }
    });
    send.capturing = true;
    const whole = new RichEditorPlugin("whole").captureKeys(["Backspace"], () => {
      const before = this.quoteBefore();
      return before ? this.editor.run(deleteRange(before)) : false;
    });
    // Large deletions get their own undo step. ⌃K is implemented here, because the editor lacks it.
    const cuts = new RichEditorPlugin("cuts").captureKeys(["Alt-Backspace", "Mod-Backspace", "Alt-Delete", "Mod-x", ...(MAC ? ["Ctrl-k"] : [])], (key) => {
      this.step();
      return key === "Ctrl-k" && (this.cutLine(), true);
    });
    cuts.capturing = true;
    const pasted = new RichEditorPlugin("pasted").handlePaste((_, { text, html }) => {
      this.step();
      if (this.long && text.length >= LONG) {
        this.long(text);
        return true;
      }
      // Text copied from elsewhere is pasted without formatting. The editor's own keeps its quotes and mentions.
      if (!text || !html || html.includes("data-pm-slice")) return false;
      return this.editor.pasteText(text);
    });
    this.editor = createRichEditor({
      schema: withMention(SCHEMA),
      doc: toDoc(text) as never,
      plugins: [
        ...(names ? [suggestion({ key: "names", char: "@", anyPrefix: true, captureKeys: ["ArrowUp", "ArrowDown", "Enter", "Tab"] })] : []),
        send,
        whole,
        cuts,
        pasted,
        keymap({ "Mod-z": undo(), "Shift-Mod-z": redo(), "Shift-Enter": first([command("createParagraphNear"), command("liftEmptyBlock"), command("splitBlock")]) }),
        history(),
        baseKeymap(),
      ],
    });
    this.whole = whole;
    this.hears = names;
    this.listen();
  }

  private readonly whole: RichEditorPlugin;
  private readonly hears: boolean;
  private stops: (() => void)[] = [];
  /** A listener added while a component renders ends with it, so a draft that outlives one must listen again. */
  listen() {
    for (const stop of this.stops) stop();
    this.stops = [];
    let keys = 0;
    if (this.hears) {
      this.stops.push(this.editor.on("transaction", () => {
        const s = this.editor.suggestion("names");
        const now = this.naming();
        // After a Latin letter, `@` is part of an email address. Chinese puts no space before a mention.
        if (s?.active && /[A-Za-z0-9_.-]/.test(this.before(s.range.from))) return this.nobody(true);
        if (!s?.active) {
          if (now) this.naming.set(null);
          return;
        }
        if (!now || now.query !== (s.query ?? "") || now.from !== s.range.from) this.naming.set({ query: s.query ?? "", from: s.range.from, to: s.range.to });
        if (s.keyCount !== keys && s.lastKey) {
          if (s.lastKey === "ArrowDown" || s.lastKey === "ArrowUp") this.names?.step(s.lastKey === "ArrowDown" ? 1 : -1);
          else this.names?.pick();
        }
        keys = s.keyCount;
      }));
    }
    const changed = () => {
      const now = this.text();
      if (now !== this.words()) this.changed();
      this.words.set(now);
      this.empty.set(!now);
      this.whole.capturing = !!this.quoteBefore();
    };
    this.stops.push(this.editor.on("revision", changed));
    changed();
  }

  /** Starts a new undo step, as ProseMirror's `closeHistory` does. */
  step() {
    this.editor.dispatch({ steps: [], meta: { closeHistory$: true } });
  }
  private cutLine() {
    const { pos } = this.at();
    const { here, after } = this.blocks(pos);
    if (here.node.type !== "paragraph") return;
    const end = here.to - 1;
    if (pos < end) this.editor.run(deleteRange({ from: pos, to: end }));
    else if (after?.node.type === "paragraph") this.editor.run(deleteRange({ from: pos, to: after.from + 1 }));
  }

  private before(pos: number): string {
    const { here } = this.blocks(pos);
    const text = (here.node.content ?? []).map((n) => (n.type === "text" ? ((n as { text?: string }).text ?? "") : "\ufffc")).join("");
    return text[pos - here.from - 2] ?? "";
  }

  place: RichEditorRef | undefined;
  focus(at?: RichEditorRef) {
    if (at) this.place = at;
    (this.place ?? this.editor).focus();
  }
  left(at: RichEditorRef | undefined) {
    if (this.place === at) this.place = undefined;
  }

  name(id: number, title: string) {
    const at = this.naming();
    if (at) this.editor.run(insertMention({ from: at.from, to: at.to }, `${id}`, title));
    this.focus();
  }
  nobody(none: boolean) {
    this.editor.run(setSuggestionOpen(!none, "names"));
  }

  addFiles(files: FileRef[]) {
    const all = [...this.files()];
    for (const f of files) {
      const twice = f.path && all.some((x) => (x.from ?? x.path) === (f.from ?? f.path));
      if (!twice) hold(f.path), all.push(f);
      else void forget(f.path!);
    }
    this.files.set(all);
    this.changed();
  }
  removeFile(file: FileRef) {
    release(file.path);
    if (file.path) void forget(file.path);
    this.files.set(this.files().filter((f) => f !== file));
    this.changed();
  }
  takeFiles() {
    const files = this.files();
    for (const f of files) release(f.path);
    this.files.set([]);
    this.changed();
    return files;
  }

  text() {
    return fromDoc(this.editor.doc as Node);
  }

  set(text: string) {
    this.editor.setContent(toDoc(text) as never);
    this.end();
  }

  end() {
    this.editor.run(setTextSelection(sizeOf(this.editor.doc as Node) - 3));
  }

  /** The end of the selection, whatever kind it is. */
  private at(): { pos: number; caret: boolean } {
    const s = this.editor.selection;
    if (s.type === "text" && s.head !== undefined) return { pos: s.head, caret: s.anchor === s.head };
    if (s.type === "node" && s.anchor !== undefined) return { pos: s.anchor + 1, caret: false };
    return { pos: sizeOf(this.editor.doc as Node) - 3, caret: false };
  }

  private blocks(pos: number) {
    let from = 0;
    const all = ((this.editor.doc as Node).content ?? []).map((node) => {
      const b = { node, from, to: from + sizeOf(node) };
      from = b.to;
      return b;
    });
    const i = Math.max(0, all.findIndex((b) => pos < b.to));
    return { before: all[i - 1], here: all[i], after: all[i + 1] };
  }

  private quoteBefore(): { from: number; to: number } | null {
    const { pos, caret } = this.at();
    if (!caret) return null;
    const { before, here } = this.blocks(pos);
    if (here.node.type === "quote") return null;
    if (pos > here.from + 1) {
      const mark = this.editor.getMarkRange(pos - 1, "quoted") as { from: number; to: number } | null;
      return mark?.to === pos ? mark : null;
    }
    return before?.node.type === "quote" ? { from: before.from, to: before.to } : null;
  }

  insert(words: string) {
    const { pos } = this.at();
    const tight = pos > this.blocks(pos).here.from + 1 && !/\s$/.test(this.text());
    this.editor.run(insertContentAt(pos, [{ type: "text", text: tight ? ` ${words}` : words }]));
    this.focus();
  }

  /** A few words go into the line; more become a block. Quotes are never nested. */
  quote(words: string) {
    const { editor } = this;
    const { pos } = this.at();
    const { here, after } = this.blocks(pos);
    const own = here.node.type !== "quote";
    if (own && pos > here.from + 1 && !words.includes("\n") && words.length <= INLINE) {
      editor.run(insertContentAt(pos, [quotedWords(words), { type: "text", text: " " }]));
    } else {
      // The quote replaces an empty line, and needs a line after it to write on.
      const empty = own && !here.node.content?.length;
      const from = empty ? here.from : here.to;
      const block = quoteBlock(words);
      const follows = after?.node.type === "paragraph";
      editor.run(insertContentAt(empty ? { from, to: here.to } : from, follows ? [block] : [block, { type: "paragraph" }]));
      editor.run(setTextSelection(from + sizeOf(block) + 1));
    }
    this.focus();
  }
}

/** While a message is being edited, quotes go there. */
export const edited = new Map<string, Draft>();
export const writing = (view: string) => edited.get(view) ?? draftOf(view);

const drafts = new Map<string, Draft>();
export function draftOf(view: string): Draft {
  let d = drafts.get(view);
  if (!d) {
    d = new Draft("", untracked(() => infoOf(view))?.kind === "channel");
    drafts.set(view, d);
    d.changed = save;
    queueMicrotask(() => d!.listen());
  }
  return d;
}

/** The message a chat is editing, by chat. Kept while the chat is not on screen. */
export const editing = signal<Record<string, string | undefined>>({});
export const edits = new Map<string, { turn: string; draft: Draft }>();
export function beginEdit(view: string, turn: string, text: string, files: FileRef[] = []) {
  const draft = new Draft(text);
  draft.files.set(files);
  draft.end();
  edits.set(view, { turn, draft });
  draft.changed = save;
  queueMicrotask(() => draft.listen());
  return draft;
}
/** Shows the editor of a message, or with `undefined` closes it for good. */
export function edit(view: string, turn: string | undefined) {
  if (edits.get(view)?.turn !== turn) edits.delete(view);
  editing.set({ ...untracked(editing), [view]: turn });
  save();
}

/** A message sent since the app started goes by its request here, and by its entry after the next start. */
function named(view: string, turn: string) {
  const sent = untracked(() => transcriptOf(view)).items.find((i) => i.id === turn);
  return sent?.kind === "turn" && sent.entry !== undefined ? `e${sent.entry}` : turn;
}

const KEY = "drafts";
const EDITS = "edits.v1";
type Kept = Record<string, { text: string; files: FileRef[] }>;
type KeptEdits = Record<string, { turn: string; text: string; files: FileRef[] }>;
let timer: ReturnType<typeof setTimeout> | undefined;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const kept: Kept = {};
    for (const [view, d] of drafts) if (d.words() || d.files().length) kept[view] = { text: d.words(), files: d.files() };
    void Storage.setItem(KEY, JSON.stringify(kept));
    const open: KeptEdits = {};
    for (const [view, { turn, draft }] of edits) open[view] = { turn: named(view, turn), text: draft.words(), files: draft.files() };
    void Storage.setItem(EDITS, JSON.stringify(open));
  }, 500);
}
export async function loadDrafts() {
  const isDraft = (d: unknown) => isObject(d) && typeof d.text === "string" && Array.isArray(d.files);
  const kept = await stored<Kept>(KEY, (x) => isObject(x) && Object.values(x).every(isDraft));
  const open = await stored<KeptEdits>(EDITS, (x) => isObject(x) && Object.values(x).every((d) => isDraft(d) && typeof (d as { turn?: unknown }).turn === "string"));
  const lost: string[] = [];
  // One that could not be copied cannot be read after a restart.
  const still = async (files: FileRef[]) => {
    const there = await Promise.all(files.map((f) => !f.path || isThere(f.path)));
    lost.push(...files.filter((_, i) => !there[i]).map((f) => f.name));
    return files.filter((_, i) => there[i]);
  };
  for (const [view, { text, files }] of Object.entries(kept ?? {})) giveBack(view, text, await still(files));
  for (const [view, { turn, text, files }] of Object.entries(open ?? {})) {
    if (untracked(editing)[view]) continue;
    beginEdit(view, turn, text, await still(files));
    edit(view, turn);
  }
  if (lost.length) say(lost.length === 1 ? `${lost[0]} has to be attached again` : `${lost.length} files have to be attached again`, 20_000);
}
/** Puts text back before what is there. Several in a row keep their order. */
export function giveBack(view: string, text: string, files: FileRef[] = []) {
  const draft = draftOf(view);
  draft.addFiles(files);
  if (!text) return;
  const now = draft.text();
  const last = given.get(view);
  const before = last && Date.now() - last.at < TOGETHER && now.startsWith(last.text) ? last.text : "";
  const back = before ? `${before}\n\n${text}` : text;
  const rest = now.slice(before.length).trimStart();
  given.set(view, { text: back, at: Date.now() });
  draft.set(rest ? `${back}\n\n${rest}` : back);
}
const given = new Map<string, { text: string; at: number }>();
const TOGETHER = 3000;
onRestore(giveBack, (old, now) => {
  const from = drafts.get(old);
  if (!from || (from.empty() && !from.files().length)) return;
  const [text, files] = [from.text(), from.takeFiles()];
  from.set("");
  giveBack(now, text, files);
});

export const stopRun = (view: string) => void (runningTurn(view) && stop(view));

export function clearDrafts() {
  for (const d of drafts.values()) d.set("");
}

export function Field(props: { draft: Draft; testID: string; placeholder: string; autoFocus?: boolean; onFocus?: () => void; onRef?: (field: RichEditorRef) => void; onFiles?: (files: { name: string; mime: string; data: Uint8Array }[], uris: string[]) => void }) {
  const height = signal(CHAT.line);
  return (
    <RichEditor
      ref={(r) => props.onRef?.(r)}
      testID={props.testID}
      editor={untracked(() => props.draft.editor)}
      autoFocus={props.autoFocus}
      placeholder={props.placeholder}
      showOnlyCurrent={false}
      onFocus={props.onFocus}
      onPasteFiles={(e) => props.onFiles?.(e.paste.files, e.paste.uris)}
      onContentSizeChange={(e) => height.set(Math.min(CHAT.composer.most, Math.max(CHAT.line, e.contentSize.height)))}
      style={{ height: height() }}
      classes={{
        content: "p-0",
        caret: "bg-brand",
        placeholder: "text-faint",
        nodes: {
          paragraph: "text-ink",
          mention: "text-brand",
          quote: "my-[3px] rounded-[6px] border-l-[2.5px] border-brand/60 bg-brand/[0.06] py-[4px] pl-[8px] pr-[10px]",
        },
        marks: { quoted: "rounded-[4px] bg-brand/[0.1]" },
      }}
      styles={{ nodes: { paragraph: { fontSize: CHAT.text, lineHeight: CHAT.line } } }}
    />
  );
}
