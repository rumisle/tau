import { type Command, commands, extension } from "tau";
import { Panes } from "extensions/panes";
import * as S from "tau/workspace";
import { columnsOf, moveColumn, nextPreset, shareOf, stack, WIDTH } from "./columns";
import { centerColumn, Strips } from "./Strip";

const mine = (w: string) => columnsOf(S.tab(w)).find((c) => c.panes.includes(S.tab(w).focus));
const many = (w: string) => columnsOf(S.tab(w)).length > 1 && !!mine(w);
const arrange = (w: string, tree: ReturnType<typeof moveColumn>) => tree && S.arrange(w, tree);
function width(w: string, to: (share: number) => number) {
  const c = mine(w);
  if (c) S.moving(() => S.keepWith(w, WIDTH, Object.fromEntries(c.panes.map((p) => [p, Math.min(1, Math.max(0.1, to(shareOf(S.tab(w), c))))]))));
}

const COMMANDS: Command[] = [
  { id: "width", title: "Switch Column Width", keys: "alt+mod+r", run: (w) => width(w, nextPreset) },
  { id: "wider", title: "Widen Column", keys: "alt+mod+=", run: (w) => width(w, (x) => x + 0.1) },
  { id: "narrower", title: "Narrow Column", keys: "alt+mod+-", run: (w) => width(w, (x) => x - 0.1) },
  { id: "center", title: "Center Column", keys: "alt+mod+c", run: centerColumn },
  { id: "left", title: "Move Column Left", keys: "alt+shift+mod+[", run: (w) => arrange(w, moveColumn(S.tab(w), -1)) },
  { id: "right", title: "Move Column Right", keys: "alt+shift+mod+]", run: (w) => arrange(w, moveColumn(S.tab(w), 1)) },
  { id: "stack-left", title: "Stack Pane on the Left", keys: "alt+mod+,", run: (w) => arrange(w, stack(S.tab(w), -1)) },
  { id: "stack-right", title: "Stack Pane on the Right", keys: "alt+mod+.", run: (w) => arrange(w, stack(S.tab(w), 1)) },
];

export default extension((tau) => {
  tau.draw(Panes, Strips);
  for (const c of COMMANDS) tau.add(commands, { pane: true, can: many, ...c });
});
