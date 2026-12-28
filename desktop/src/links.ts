// Links to chats (docs/links.md) and mentions of them in channels (docs/channels.md).

import { openUrl, signal, untracked, UrlScheme } from "nsh";
import { openFind } from "./find";
import { failed, say } from "./notice";
import { chatInfo, type Host, links } from "./server/link";
import * as M from "./models";
import * as S from "./state";
import { draftOf } from "./ui/chat/Field";

/** A new object each time, so going to the same place twice works. */
export const jumps = signal<Record<string, { entryId: number }>>({});

const TAU = /^tau:\/\/([0-9a-f]{8})\/(\d+)(?:\/(\d+))?\/?(?:\?(.*))?$/i;

export const isTauLink = (words: string) => /^tau:\/\/\S+$/i.test(words.trim());

export function openLink(url: string, w = S.workspace().windows[0].id) {
  const m = TAU.exec(url);
  const asks = /^tau:\/\/new\/?(?:\?(.*))?$/i.exec(url);
  if (asks) return newChat(w, new URLSearchParams(asks[1] ?? ""));
  // Opening it with the system would only bring it back here.
  if (!m && /^tau:/i.test(url)) return void say("Couldn't open the link");
  if (!m) return void openUrl(url).catch(failed("Couldn't open the link"));
  const link = untracked(links).find((l) => l.key() === m[1].toLowerCase());
  if (!link) return void say("That chat is on a server that isn't connected here");
  openAt(w, link, Number(m[2]), m[3] ? Number(m[3]) : undefined, /(?:^|&)q=([^&]*)/.exec(m[4] ?? "")?.[1]);
}

/** `tau://new?text=…&server=…&model=…` opens a new tab with the field filled in, not sent. */
function newChat(w: string, asked: URLSearchParams) {
  const all = untracked(links);
  const link = all.find((l) => l.key() === asked.get("server")?.toLowerCase()) ?? all.find((l) => l.name === S.session(w).host) ?? all[0];
  if (!link) return;
  if (S.session(w).host !== link.name) S.sessionOn(w, link.name);
  const front = S.viewOf(S.tab(w), S.tab(w).focus);
  if (front?.kind !== "new" || !draftOf(front.id).empty()) S.newTab(w);
  const view = S.tab(w).views[S.tab(w).focus];
  const model = untracked(link.runs.offered).find((m) => M.refOf(m) === asked.get("model"));
  if (model) M.runsOn(view, model, M.fitted(model, M.choiceOf(view).level));
  const text = asked.get("text");
  if (text) draftOf(view).set(text);
}

export function openAt(w: string, link: Host, id: number, entryId?: number, words?: string) {
  const d = link.dialog(id);
  S.bring(w, d ? chatInfo(link, d) : { id: link.view(id), kind: "chat", title: "Chat", detail: "" }, link.name);
  const pane = untracked(() => S.tab(w).focus);
  if (entryId === undefined) return;
  if (words) openFind(pane, decodeURIComponent(words.replace(/\+/g, " ")), entryId);
  else jumps.set({ ...untracked(jumps), [pane]: { entryId } });
}

export function listenForLinks() {
  UrlScheme.on("open", ({ url }) => {
    const w = S.workspace().windows[0].id;
    openLink(url, w);
    S.toFront(w);
  });
}
