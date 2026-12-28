// Notifications for finished runs that the user has not seen.

import { type NotificationPermission, Notifications, signal, Storage, untracked } from "nsh";
import type { Dialog } from "../../../client/src/protocol.ts";
import * as S from "../state";
import { chatInfo, chatOf, titleOf } from "./link";
import { lastLine } from "./words";

/** What was last known of each chat. */
const seen = new Map<string, { last: number; busy: boolean }>();
const showing = new Set<string>();

/** `news`: false for changes from before we connected. */
export function tell(view: (id: number) => string, changed: Dialog[], news: boolean, looksAt: (id: number) => boolean) {
  for (const d of changed) {
    const id = view(d.conversation.id);
    const was = seen.get(id);
    seen.set(id, { last: d.last?.id ?? 0, busy: d.busy });
    if (d.unreadCount === 0 && showing.delete(id)) void Notifications.close(id).catch(() => {});
    if (!news || d.conversation.owner || d.hidden || d.busy || d.last?.role !== "assistant" || !d.unreadCount) continue;
    if (d.last.ended === "stopped" || S.isMuted(id)) continue;
    // Either it was seen working, or it has an answer that is new.
    if (d.last.id <= (was?.last ?? 0) && !was?.busy) continue;
    if (looksAt(d.conversation.id) || !untracked(notifying)) continue;
    showing.add(id);
    void Notifications.show({ id, title: titleOf(d), body: lastLine(d.last) }).catch(() => {});
  }
}

const KEY = "notify.v1";
export const notifying = signal(true);
void Storage.getItem(KEY).then((kept) => kept === "off" && notifying.set(false));
export function setNotifying(on: boolean) {
  notifying.set(on);
  void Storage.setItem(KEY, on ? "on" : "off");
}

/** The system asks only once, so the app explains first (src/ui/Setup.tsx). */
export const allowed = signal<NotificationPermission>("unavailable");
export const askToNotify = async () => allowed.set(await Notifications.requestPermission().catch(() => "unavailable" as const));

export async function startNotifications() {
  allowed.set(await Notifications.permission().catch(() => "unavailable" as const));
  Notifications.on("press", async ({ id }) => {
    const chat = chatOf(id);
    // Pressing a notification can start the app, whose chats load a moment later.
    if (chat && !chat.link.dialog(chat.id)) await chat.link.arrived;
    const d = chat?.link.dialog(chat.id);
    if (!chat || !d) return;
    showing.delete(id);
    S.bringToFront(chatInfo(chat.link, d), chat.link.name);
  });
}
