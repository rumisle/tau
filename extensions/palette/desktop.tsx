import { currentWindow } from "nsh/desktop";
import { commands, extension, openPopup, over, popupIn } from "tau";
import { PALETTE } from "tau/ui";
import { barButtons } from "extensions/tabs";
import { Palette } from "./Palette";

export default extension((tau) => {
  tau.add(commands, { id: "open", title: "Command Palette…", order: 1, keys: "shift+mod+p", run: (w) => openPopup(w, "palette.open") });
  tau.add(barButtons, { icon: PALETTE, label: "Command Palette", command: "palette/open", lit: (w) => !!popupIn(w, "palette.open") });
  tau.add(over, () => {
    const w = currentWindow().id;
    return <If when={popupIn(w, "palette.open")}><Palette w={w} /></If>;
  });
});
