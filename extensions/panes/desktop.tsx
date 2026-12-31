import { currentWindow, Window } from "nsh/desktop";
import { type Command, commands, extension, openPopup, over, popupIn } from "tau";
import { Rename } from "tau/menu";
import * as S from "tau/workspace";
import * as C from "./contract";
import { Ghost, Pane } from "./Pane";
import { Panes } from "./Panes";

const DIRS = ["left", "right", "up", "down"] as const;
const Dir = { left: "Left", right: "Right", up: "Up", down: "Down" };
const many = (w: string) => S.allPanes(S.tab(w)).length > 1;

const COMMANDS: Command[] = [
  { id: "split-right", title: "Split Pane Right", order: 34, pane: true, keys: "mod+d", run: (w) => S.splitFocused(w, "right") },
  { id: "split-down", title: "Split Pane Down", order: 35, pane: true, keys: "mod+shift+d", run: (w) => S.splitFocused(w, "down") },
  { id: "split-left", title: "Split Pane Left", order: 36, pane: true, keys: "mod+shift+left", run: (w) => S.splitFocused(w, "left") },
  { id: "split-up", title: "Split Pane Up", order: 37, pane: true, keys: "mod+shift+up", run: (w) => S.splitFocused(w, "up") },
  { id: "split", title: "Split Pane Best Fit", order: 38, pane: true, keys: "mod+enter", run: (w) => S.splitFocused(w, "auto") },
  ...DIRS.map((d): Command => ({ id: `focus-${d}`, title: `Focus Pane ${Dir[d]}`, order: 39, pane: true, keys: `alt+mod+${d}`, can: many, run: (w) => S.focusDir(w, d) })),
  { id: "next", title: "Focus Next Pane", order: 40, pane: true, keys: "mod+]", can: many, run: (w) => S.focusStep(w, 1) },
  { id: "previous", title: "Focus Previous Pane", order: 41, pane: true, keys: "mod+[", can: many, run: (w) => S.focusStep(w, -1) },
  ...DIRS.map((d): Command => ({ id: `move-${d}`, title: `Move Pane ${Dir[d]}`, order: 42, pane: true, keys: `alt+shift+mod+${d}`, can: many, run: (w) => S.moveFocused(w, d) })),
  { id: "rename", title: "Rename Pane…", order: 14, pane: true, more: true, run: (w) => openPopup(w, "panes.rename", S.tab(w).focus) },
  { id: "zoom", title: "Zoom Pane", order: 43, pane: true, keys: "mod+shift+enter", can: S.canZoom, run: S.toggleZoom },
  { id: "to-tab", title: "Move Pane to New Tab", order: 53, pane: true, can: many, run: S.paneToTab },
  { id: "balance", title: "Balance Panes", order: 54, pane: true, can: many, run: S.balance },
  { id: "float", title: "Float Pane", order: 55, pane: true, keys: "alt+mod+enter", can: many, run: S.toggleFloat },
  { id: "close", title: "Close Pane", order: 56, pane: true, keys: "mod+w", run: (w) => (S.canClose(w) ? S.closeFocused(w) : Window.get(w)?.close()) },
  { id: "undo", title: "Undo Close", order: 60, keys: "mod+shift+t", finds: "Reopen Closed Tab", run: S.undoClose },
];

export default extension((tau) => {
  tau.draw(C.Panes, Panes);
  tau.draw(C.Pane, Pane);
  tau.draw(C.Ghost, Ghost);
  for (const c of COMMANDS) tau.add(commands, c);
  tau.add(over, () => {
    const w = currentWindow().id;
    const pane = () => popupIn(w, "panes.rename")?.target;
    return (
      <If when={pane()}>
        {(p) => (
          <Rename
            current={() => S.paneTitle(S.tab(w), p())}
            restore={S.tab(w).titles?.[p()] ? "Restore Default Title" : undefined}
            onRename={(name) => {
              // A chat's name is its own, on every device.
              const its = S.renamerOf(S.tab(w).pages[p()]);
              if (name && its) its(name);
              else S.renamePane(w, p(), name);
            }}
          />
        )}
      </If>
    );
  });
});
