// Links to chats (docs/links.md) and mentions of them in channels (docs/channels.md).

import { openUrl, signal, untracked, UrlScheme } from "nsh";
import { failed, open, say } from "tau";
import * as M from "tau/models";
import * as S from "tau/workspace";
import { chatPage } from "./contract";
import { draftOf } from "./Field";
import { openFind } from "./find";
import { home, viewOf } from "./home";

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
  if (untracked(home)?.key !== m[1].toLowerCase()) return void say("That chat is on a server that isn't connected here");
  openAt(w, `${m[1].toLowerCase()}/${m[2]}`, m[3] ? Number(m[3]) : undefined, /(?:^|&)q=([^&]*)/.exec(m[4] ?? "")?.[1]);
}

/** `tau://new?text=…&model=…` opens a new tab with the field filled in, not sent. */
function newChat(w: string, asked: URLSearchParams) {
  const front = () => S.tab(w).pages[S.tab(w).focus];
  if (front()?.kind !== S.NEW || !draftOf(viewOf(front())).empty()) S.newTab(w);
  const view = viewOf(front());
  const model = untracked(M.offered).find((m) => M.refOf(m) === asked.get("model"));
  if (model) M.runsOn(view, model, M.fitted(model, M.choiceOf(view).level));
  const text = asked.get("text");
  if (text) draftOf(view).set(text);
}

export function openAt(w: string, chat: string, entryId?: number, words?: string) {
  open(chatPage(chat));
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
