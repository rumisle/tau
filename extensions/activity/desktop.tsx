import { currentWindow } from "nsh/desktop";
import { commands, extension, openPopup, over, popupIn, read } from "tau";
import { chats } from "extensions/chat";
import { barButtons } from "extensions/tabs";
import { Activity } from "./Activity";

export default extension((tau) => {
  tau.add(commands, { id: "show", title: "Show Activity", order: 4, keys: "mod+.", run: (w) => openPopup(w, "activity.list") });
  tau.add(barButtons, {
    icon: "inbox",
    label: "Show Activity",
    command: "activity/show",
    lit: (w) => !!popupIn(w, "activity.list"),
    dot: () => (read(chats) ?? []).some((c) => !c.working && c.unread),
  });
  tau.add(over, () => {
    const w = currentWindow().id;
    return <If when={popupIn(w, "activity.list")}><Activity /></If>;
  });
});
