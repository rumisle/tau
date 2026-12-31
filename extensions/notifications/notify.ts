// Notifications for finished runs that the user has not seen.

import { type NotificationPermission, Notifications, signal, Storage, untracked } from "nsh";
import { focusedWindows, isPresent, open, read, server } from "tau";
import type { Dialog } from "tau/client";
import * as S from "tau/workspace";
import { chatInfo, chatPage } from "extensions/chat";

/** What was last known of each chat. */
const seen = new Map<string, { last: number; busy: boolean }>();
const showing = new Set<string>();

const looksAt = (chat: string) => isPresent() && S.shownPages(focusedWindows()).some((p) => S.same(p, chatPage(chat)));

/** `news`: false for changes from before we connected. */
export function tell(changed: Dialog[], news: boolean) {
  const key = untracked(() => server()?.key());
  for (const d of changed) {
    const id = `${key}/${d.conversation.id}`;
    const was = seen.get(id);
    seen.set(id, { last: d.last?.id ?? 0, busy: d.busy });
    if (d.unreadCount === 0 && showing.delete(id)) void Notifications.close(id).catch(() => {});
    if (!news || d.conversation.owner || d.hidden || d.busy || d.last?.role !== "assistant" || !d.unreadCount) continue;
    if (d.last.ended === "stopped" || untracked(() => S.isMuted(chatPage(id)))) continue;
    // Either it was seen working, or it has an answer that is new.
    if (d.last.id <= (was?.last ?? 0) && !was?.busy) continue;
    if (untracked(() => looksAt(id)) || !untracked(notifying)) continue;
    const chat = untracked(() => read(chatInfo)?.(id));
    showing.add(id);
    void Notifications.show({ id, title: chat?.title ?? "tau", body: chat?.line ?? "" }).catch(() => {});
  }
}

const KEY = "notify.v1";
export const notifying = signal(true);
void Storage.getItem(KEY).then((kept) => kept === "off" && notifying.set(false));
export function setNotifying(on: boolean) {
  notifying.set(on);
  void Storage.setItem(KEY, on ? "on" : "off");
}

/** The system asks only once, so the app explains first (Allow.tsx). */
export const allowed = signal<NotificationPermission>("unavailable");
export const askToNotify = async () => allowed.set(await Notifications.requestPermission().catch(() => "unavailable" as const));

export async function startNotifications() {
  allowed.set(await Notifications.permission().catch(() => "unavailable" as const));
  Notifications.on("press", ({ id }) => {
    showing.delete(id);
    open(chatPage(id));
    S.toFront(S.workspace().windows[0].id);
  });
}
