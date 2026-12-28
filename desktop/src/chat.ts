// What the user can do in a chat.

import { Clipboard, untracked } from "nsh";
import { AlertDialog } from "nsh/base";
import type { Upload } from "../../client/src/outbox.ts";
import type { FileRef } from "./files";
import * as M from "./models";
import { failed, say } from "./notice";
import { requestOf } from "./server/entries";
import { chatInfo, chatOf, draftIn, type Host, labelOf, type Link, linkNamed, removeServer } from "./server/link";
import * as S from "./state";
import * as X from "./transcript";

type Mode = X.Queued["mode"];
const agentOf = (view: string) => {
  const choice = M.chosen(view);
  return choice && { model: M.keyOf(choice.model), thinkingLevel: choice.level };
};
const uses = (view: string) => {
  const choice = untracked(() => M.chosen(view));
  if (choice) M.used(choice.model);
};

export const linkOf = (view: string): Host | undefined => (chatOf(view) ?? draftIn(view))?.link ?? linkNamed(S.workspace().views[view]?.host ?? "");

const uploads = (files: FileRef[] | undefined): Upload[] =>
  (files ?? []).map((f) => ({ kind: f.photo ? "photo" : "file", key: f.path ?? `kept-${f.id}`, name: f.name, size: f.bytes ?? 0, mimeType: f.type, width: f.width, height: f.height, ...(f.id ? { serverId: f.id } : {}) }));

export function send(view: string, text: string, mode: Mode = "steer", files: FileRef[] = []) {
  const c = chatOf(view);
  const t = text.trim();
  const draft = draftIn(view);
  if (draft) {
    draft.link.outbox.enqueueCreate({ requestId: draft.request, autoTitle: true, agent: agentOf(view) });
    return void draft.link.outbox.enqueue({ text: t, uploads: uploads(files), createRequestId: draft.request });
  }
  if (!c || (!t && !files.length)) return;
  uses(view);
  c.link.outbox.enqueue({ text: t, uploads: uploads(files), conversationId: c.id, mode, showsInQueue: !!untracked(() => X.runningTurn(view)) });
}

const runsAs = (view: string, page: string) => {
  const choice = M.chosen(page);
  if (choice) M.runsOn(view, choice.model, choice.level);
};

export async function begin(page: string, link: Link, text: string, files: FileRef[] = []): Promise<boolean> {
  uses(page);
  const title = text.trim().split("\n")[0].slice(0, 80) || files[0]?.name || "New chat";
  const request = crypto.randomUUID();
  const agent = agentOf(page);
  const dialog = untracked(link.status) === "online" ? await link.newChat(request, { autoTitle: true, agent }) : "away";
  if (dialog === "refused") return false;
  if (dialog === "away") {
    const view = link.draftView(request);
    runsAs(view, page);
    link.outbox.enqueueCreate({ requestId: request, autoTitle: true, agent });
    link.outbox.enqueue({ text: text.trim(), uploads: uploads(files), createRequestId: request });
    S.replaceView(page, { id: view, kind: "chat", title, detail: "" });
    return true;
  }
  runsAs(link.view(dialog.conversation.id), page);
  link.outbox.enqueue({ text: text.trim(), uploads: uploads(files), conversationId: dialog.conversation.id });
  S.replaceView(page, { ...chatInfo(link, dialog), title });
  return true;
}

export function stop(view: string, now?: string) {
  const c = chatOf(view);
  if (!c) return;
  const { queue } = X.transcriptOf(view);
  const own = queue.flatMap((q) => requestOf(q.id) ?? []);
  const others = queue.filter((q) => q.submission !== undefined);
  // The server gives the texts back; the files are here already.
  for (const q of queue) if (q.files && requestOf(q.id) !== now) c.link.restored(c.id, "", q.files);
  c.link.outbox.interrupt(c.id, { restoring: own, sendNow: now }).then(
    () => {
      const left = new Set(X.transcriptOf(view).queue.map((q) => q.id));
      for (const q of others) if (!left.has(q.id)) c.link.restored(c.id, q.text);
    },
    () => {},
  );
}

export function retry(view: string) {
  const c = chatOf(view);
  void c?.link.ask(c.id, "conversation.continue", { requestId: crypto.randomUUID() }).catch(failed("Couldn't continue"));
}

export function resend(view: string, id: string) {
  const [c, draft] = [chatOf(view), draftIn(view)];
  const outbox = (c ?? draft)?.link.outbox;
  const item = outbox?.item(requestOf(id) ?? "");
  if (!outbox || item?.state.type !== "failed") return;
  const again = { text: item.text, uploads: item.uploads?.map((u) => (u.key.startsWith("kept-") ? u : { ...u, serverId: undefined })) };
  if (draft) {
    draft.link.outbox.enqueueCreate({ requestId: draft.request, autoTitle: true, agent: agentOf(view) });
    outbox.enqueue({ ...again, createRequestId: draft.request });
  } else if (item.state.code === "server_changed" && item.createRequestId === undefined) {
    // The chat was on another server, and its ID may mean another chat here, so the user says where the text goes.
    void Clipboard.writeText(item.text);
    return void say("Its chat was on another server. The message is copied.");
  } else outbox.enqueue({ ...again, conversationId: c!.id, editOf: item.editOf });
  outbox.discard(item.requestId);
}
export const discard = (view: string, id: string) => void linkOf(view)?.outbox.discard(requestOf(id) ?? "");

function withdraw(c: { link: Host; id: number }, q: X.Queued, then?: (text: string) => void) {
  void c.link
    .ask<{ result: string }>(c.id, "submission.abort", { submissionId: q.submission })
    .then(({ result }) => result === "aborted" && then?.(q.text), () => {});
}

export function unqueue(view: string, q: X.Queued) {
  const c = chatOf(view);
  const own = requestOf(q.id);
  if (!c) return;
  if (own) c.link.outbox.withdraw(own);
  else withdraw(c, q);
}

export function takeBack(view: string, q: X.Queued) {
  const c = chatOf(view);
  const own = requestOf(q.id);
  if (!c) return;
  if (q.files) c.link.restored(c.id, "", q.files);
  if (own) c.link.outbox.withdraw(own, { restore: true });
  else withdraw(c, q, (text) => c.link.restored(c.id, text));
}

export function toggleMode(view: string, q: X.Queued) {
  const c = chatOf(view);
  const own = requestOf(q.id);
  const mode: Mode = q.mode === "steer" ? "followUp" : "steer";
  if (!c) return;
  if (own) c.link.outbox.move(own, mode);
  else withdraw(c, q, (text) => c.link.outbox.enqueue({ text, conversationId: c.id, mode, showsInQueue: true }));
}

export function sendNow(view: string, q: X.Queued) {
  const c = chatOf(view);
  const own = requestOf(q.id);
  if (!c) return;
  if (own) stop(view, own);
  else
    withdraw(c, q, (text) => {
      stop(view);
      send(view, text);
    });
}

/** Edits a sent message, which makes a new version the chat goes on from. A message from before the last compaction
 * cannot be gone back to, so a fork opens beside the chat instead. */
export async function editMessage(w: string, view: string, turn: X.Turn, text: string, files: FileRef[] = turn.user?.files ?? []) {
  const c = chatOf(view);
  const t = text.trim();
  if (!c || (!t && !files.length)) return;
  if (turn.entry === undefined) {
    discard(view, turn.id);
    return send(view, t, "steer", files);
  }
  const kept = uploads(files.filter((f) => f.id || f.path));
  const at = c.link.beforeSummary(c.id, turn.entry);
  if (at === undefined) {
    c.link.outbox.enqueue({ text: t, uploads: kept, conversationId: c.id, editOf: turn.entry });
    return;
  }
  const dialog = await c.link.fork({ conversationId: c.id, at, title: forkOf(S.workspace().views[view]?.title ?? "Chat"), agent: agentOf(view) });
  if (!dialog) return;
  c.link.outbox.enqueue({ text: t, uploads: kept, conversationId: dialog.conversation.id });
  S.openBeside(w, chatInfo(c.link, dialog));
}

export function opensBeside(view: string, turn: string) {
  const c = chatOf(view);
  const entry = X.transcriptOf(view).items.find((i): i is X.Turn => i.id === turn && i.kind === "turn")?.entry;
  return !!c && entry !== undefined && c.link.beforeSummary(c.id, entry) !== undefined;
}

export function showVersion(view: string, turn: X.Turn, version: number) {
  const c = chatOf(view);
  const message = turn.versions?.messages?.[version];
  if (message !== undefined) void c?.link.ask(c.id, "conversation.version", { message }).catch(failed("Couldn't switch versions"));
}

export async function fork(w: string, view: string, turn: X.Turn) {
  const c = chatOf(view);
  if (!c) return;
  // Pressing again while the server is slow must not fork twice.
  const key = `${view} ${turn.id}`;
  if (forking.has(key)) return;
  forking.add(key);
  const dialog = await c.link.fork({ conversationId: c.id, at: turn.until, title: forkOf(S.workspace().views[view]?.title ?? "Chat"), agent: agentOf(view) });
  forking.delete(key);
  if (dialog) S.openBeside(w, chatInfo(c.link, dialog));
}
const forking = new Set<string>();
export function forkOf(title: string) {
  const [, name, n] = /^(.*?)(?: \(fork(?: (\d+))?\))?$/s.exec(title)!;
  const end = name === title ? " (fork)" : ` (fork ${Number(n ?? 1) + 1})`;
  return name.slice(0, 64 - end.length) + end;
}

export function compact(view: string) {
  const c = chatOf(view);
  void c?.link.ask(c.id, "conversation.compact", {}, false).catch(failed("Couldn't compact"));
}

export const startOf = (view: string) => {
  const start = linkOf(view)?.runs.start();
  return start ? M.refOf(start.model) : undefined;
};
export const modelsFor = (view: string) => linkOf(view)?.runs.offered() ?? [];

function ranOn(view: string, model: M.Model, level: M.Level) {
  M.runsOn(view, model, level);
  const draft = draftIn(view);
  draft?.link.outbox.updateCreate(draft.request, { agent: agentOf(view) });
}

export function choose(view: string, model: M.Model) {
  const c = chatOf(view);
  const level = M.fitted(model, M.choiceOf(view).level);
  M.used(model);
  if (c) void c.link.configure(c.id, model, level);
  else if (linkOf(view)) ranOn(view, model, level);
}

export function think(view: string, level: M.Level) {
  const c = chatOf(view);
  if (c) void c.link.configure(c.id, M.choiceOf(view).model, level);
  else if (linkOf(view)) ranOn(view, M.choiceOf(view).model, level);
}

export function rename(view: string, title: string) {
  const c = chatOf(view);
  const name = title.replace(/\s+/g, " ").trim().slice(0, 64);
  if (!c || !name) return;
  S.retitle({ [view]: name });
  void c.link.ask(c.id, "conversation.rename", { title: name }).catch(failed("Couldn't rename the chat"));
}

export function archive(link: Host, id: number) {
  void link.mark(id, { archived: true });
  say("Archived", 4000, { label: "Undo", run: () => void link.mark(id, { archived: false }) });
  S.undoable(() => link.mark(id, { archived: false }));
}

export const soleChat = (t: S.Tab) => {
  const views = [...new Set(Object.values(t.views))];
  return views.length === 1 ? chatOf(views[0]) : undefined;
};

export const isMarked = (t: S.Tab) => {
  const c = chatOf(t.views[t.focus]);
  return c ? !!c.link.watched(c.id)?.markedUnread : !!t.unread;
};
export function toggleUnread(w: string, id: string) {
  const t = S.session(w).tabs.find((x) => x.id === id);
  const c = t && chatOf(t.views[t.focus]);
  if (!t || !c) return S.toggleUnread(w, id);
  const d = c.link.dialog(c.id);
  void c.link.mark(c.id, { unread: !(d?.markedUnread || d?.unreadCount) });
}

export const isPinned = (view: string) => !!chatOf(view)?.link.watched(chatOf(view)!.id)?.pinned;
export function togglePin(view: string) {
  const c = chatOf(view);
  if (!c) return;
  const pinned = !!c.link.dialog(c.id)?.pinned;
  void c.link.mark(c.id, { pinned: pinned ? false : Date.now() });
  say(pinned ? "Unpinned" : "Pinned");
}

export const linkTo = (view: string, entry?: number) => {
  const c = chatOf(view);
  return c && `tau://${c.link.key() || "0"}/${c.id}${entry === undefined ? "" : `/${entry}`}`;
};
export function copyLink(view: string, entry?: number) {
  const link = linkTo(view, entry);
  if (link) void Clipboard.writeText(link).then(() => say("Link copied", 1500));
}

export const isArchived = (view: string | undefined) => {
  const c = view === undefined ? undefined : chatOf(view);
  return !!c?.link.watched(c.id)?.archived;
};

/** Archives the tab's chat and closes the tab, or just the focused pane if there are several. One undo brings back
 * both. */
export function archiveTab(w: string, t: S.Tab) {
  const sole = soleChat(t);
  const c = sole ?? chatOf(t.views[t.focus]);
  if (!c) return;
  if (c.link.dialog(c.id)?.archived) return void c.link.mark(c.id, { archived: false });
  void c.link.mark(c.id, { archived: true });
  const over = say("Archived", 4000, { label: "Undo", run: () => S.undoClose(w) });
  const back = () => (over(), void c.link.mark(c.id, { archived: false }));
  if (sole) S.closeTab(w, t.id, back);
  else S.closeFocused(w, back);
}

export async function removeHost(w: string, host: string, then?: () => void) {
  if (!linkNamed(host)) return;
  const { action } = await AlertDialog.show({
    title: `Remove ${labelOf(host)}?`,
    description: "Its sessions close here. Its chats stay on the server.",
    actions: [{ label: "Cancel", role: "cancel", id: "cancel" }, { label: "Remove", role: "destructive", id: "remove" }],
  });
  if (action !== "remove" || !linkNamed(host)) return;
  then?.();
  const on = S.workspace().sessions.filter((s) => s.host === host);
  if (on.length === S.workspace().sessions.length) S.newSession(w, "tau", "");
  for (const s of on) S.closeSession(w, s.id);
  removeServer(host);
}
