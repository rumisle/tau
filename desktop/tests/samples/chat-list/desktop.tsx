import { commands, extension, read, shells } from "tau";
import * as S from "tau/workspace";
import { chatPage, chats } from "extensions/chat";
import { ChatList, shown } from "./ChatList";

export default extension((tau) => {
  const step = (w: string, by: number) => {
    const all = read(chats) ?? [];
    const at = all.findIndex((c) => c.id === shown(w));
    if (all.length) S.visit(w, chatPage(all[at < 0 ? 0 : (at + by + all.length) % all.length].id));
  };
  tau.add(shells, { open: S.visit, Draw: () => <ChatList /> });
  tau.add(commands, { id: "next", title: "Next Chat", keys: "shift+mod+]", run: (w) => step(w, 1) });
  tau.add(commands, { id: "previous", title: "Previous Chat", keys: "shift+mod+[", run: (w) => step(w, -1) });
});
