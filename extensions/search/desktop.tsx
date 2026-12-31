import { currentWindow } from "nsh/desktop";
import { commands, extension, openPopup, over, popupIn } from "tau";
import { Chats } from "./Chats";

export default extension((tau) => {
  tau.add(commands, { id: "chats", title: "Search Chats…", order: 2, keys: "mod+p", more: true, run: (w) => openPopup(w, "search.chats") });
  tau.add(commands, { id: "archived", title: "Archived Chats…", order: 27, more: true, run: (w) => openPopup(w, "search.archived") });
  tau.add(over, () => {
    const w = currentWindow().id;
    return (
      <>
        <If when={popupIn(w, "search.chats")}><Chats /></If>
        <If when={popupIn(w, "search.archived")}><Chats archived /></If>
      </>
    );
  });
});
